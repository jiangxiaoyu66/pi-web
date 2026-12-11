// A session picked in the sidebar opens from the view cache (lib/session-view-cache.ts):
// its first history window is read before the chat switches to it, so the chat
// mounts with its messages instead of a "Loading session..." frame. The old
// session stays on screen while the read runs, at most SELECT_WAIT_MS.

import { peekSessionViewSnapshot, setSessionViewSnapshot, type SessionViewSnapshot } from "./session-view-cache";
import type { AgentMessage } from "./types";

/** Longest a pick keeps the old session on screen while its view is read. */
export const SELECT_WAIT_MS = 200;
/** A row hovered this long is read ahead; moving across rows reads none. */
export const HOVER_PREFETCH_MS = 100;

/** The fields of a `GET /api/sessions/[id]` reply a view snapshot keeps. */
export interface SessionViewRead {
  snapshotRevision?: string | null;
  treeFormat?: "summary";
  tree: unknown;
  leafId: string | null;
  context: {
    messages: AgentMessage[];
    entryIds?: string[];
    oldestEntryId: string | null;
    hasMore: boolean;
    turnsBefore?: number;
    thinkingLevel: string;
    model: { provider: string; modelId: string } | null;
  };
  stats?: unknown;
  totalActiveMs?: number;
}

/** The read the chat makes when it opens a session; `force` also checks the file for appends. */
export function sessionViewReadUrl(sessionId: string, force = false): string {
  const params = new URLSearchParams({ deferThinking: "1", deferMedia: "1", tree: "summary" });
  if (force) params.set("force", "1");
  return `/api/sessions/${encodeURIComponent(sessionId)}?${params}`;
}

/** The snapshot a read gives, or null for a read the cache cannot validate later. */
export function snapshotOfSessionRead(sessionId: string, read: SessionViewRead): Omit<SessionViewSnapshot, "savedAt"> | null {
  if (read.treeFormat !== "summary" || !read.snapshotRevision) return null;
  const entryIds = read.context.entryIds ?? [];
  return {
    sessionId,
    revision: read.snapshotRevision,
    messages: read.context.messages,
    entryIds,
    leafId: read.leafId,
    oldestEntryId: read.context.oldestEntryId,
    hasMore: read.context.hasMore,
    turnsBefore: read.context.turnsBefore ?? 0,
    summaryTree: read.tree,
    thinkingLevel: read.context.thinkingLevel,
    model: read.context.model,
    stats: read.stats,
    totalActiveMs: read.totalActiveMs,
    loadedEntryIds: entryIds,
  };
}

interface PrefetchRead {
  response: Promise<Response>;
  done: Promise<void>;
  controller: AbortController;
  epoch: number;
  consumed: boolean;
  settled: boolean;
}

// At most the selected navigation's handoff and one speculative row are retained.
// Completed responses have no TTL: consumption or a change of intent drops them.
const flights = new Map<string, PrefetchRead>();
let selectedReadId: string | undefined;
let committingSelectionId: string | undefined;

function discardRead(sessionId: string, entry: PrefetchRead): void {
  flights.delete(sessionId);
  entry.controller.abort();
}

/** One mount can adopt this intent's read, even if it finished before selection. */
export function getPrefetchedSessionViewRead(sessionId: string, signal?: AbortSignal): Promise<Response | undefined> | undefined {
  const entry = flights.get(sessionId);
  if (signal?.aborted || !entry || entry.consumed || entry.epoch !== navigationEpoch) return undefined;
  entry.consumed = true;
  if (entry.settled) flights.delete(sessionId);
  if (signal && !entry.settled) {
    const abort = () => {
      if (flights.get(sessionId) === entry) flights.delete(sessionId);
      entry.controller.abort();
    };
    signal.addEventListener("abort", abort, { once: true });
    void entry.done.finally(() => signal.removeEventListener("abort", abort));
  }
  return entry.response.then(
    (response) => response.ok && entry.epoch === navigationEpoch && !entry.controller.signal.aborted && !signal?.aborted
      ? response.clone() : undefined,
    () => undefined, // The mount retries failed speculative reads with its normal error handling.
  );
}

/** Reads a session's view into the cache unless it is there; one read per session at a time. */
export function prefetchSessionView(sessionId: string): Promise<void> {
  if (peekSessionViewSnapshot(sessionId)) return Promise.resolve();
  const inflight = flights.get(sessionId);
  if (inflight) return inflight.done;
  // The mount normally forces a disk-freshness check. A read it can adopt must
  // make that same check, including when an idle wrapper trails the file.
  for (const [id, entry] of flights) {
    if (id !== selectedReadId) discardRead(id, entry);
  }
  const controller = new AbortController();
  const response = fetch(sessionViewReadUrl(sessionId, true), { signal: controller.signal });
  const entry: PrefetchRead = {
    response, done: Promise.resolve(), controller, epoch: navigationEpoch, consumed: false, settled: false,
  };
  flights.set(sessionId, entry);
  let successful = false;
  const flight = (async () => {
    try {
      const res = await response;
      if (!res.ok) return;
      const snapshot = snapshotOfSessionRead(sessionId, await res.clone().json() as SessionViewRead);
      successful = true;
      // One stored meanwhile (the chat leaving this session) may hold a wider window.
      if (snapshot && entry.epoch === navigationEpoch && !controller.signal.aborted
        && !peekSessionViewSnapshot(sessionId)) setSessionViewSnapshot(snapshot);
    } catch {
      // The chat reads the session itself when it opens.
    }
  })();
  entry.done = flight;
  void flight.finally(() => {
    entry.settled = true;
    if (flights.get(sessionId) === entry && (entry.consumed || !successful)) {
      flights.delete(sessionId);
    }
  });
  return flight;
}

let hoverTimer: ReturnType<typeof setTimeout> | undefined;

/** A row the pointer rests on is read ahead after HOVER_PREFETCH_MS. */
export function prefetchSessionViewOnHover(sessionId: string): void {
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => { void prefetchSessionView(sessionId); }, HOVER_PREFETCH_MS);
}

export function cancelHoverPrefetch(): void {
  clearTimeout(hoverTimer);
}

let navigationEpoch = 0;

/** Any other session pick or new session: a pick still waiting for its view is dropped. */
export function noteSessionNavigation(): void {
  advanceNavigation(committingSelectionId);
}

function advanceNavigation(keepSessionId?: string): void {
  navigationEpoch++;
  cancelHoverPrefetch();
  selectedReadId = keepSessionId;
  for (const [id, entry] of flights) {
    if (id === keepSessionId && !entry.consumed) entry.epoch = navigationEpoch;
    else discardRead(id, entry);
  }
}

function commitSelection(sessionId: string, select: () => void): void {
  // AppShell synchronously notes navigation from inside select. That is this
  // same pick, not a departure; preserve its handoff across that notification.
  committingSelectionId = sessionId;
  try { select(); } finally { committingSelectionId = undefined; }
}

/**
 * Runs `select` once the session's view is cached, or after `maxWaitMs`, unless
 * another pick or navigation came first.
 */
export function selectWhenSessionViewReady(sessionId: string, select: () => void, maxWaitMs = SELECT_WAIT_MS): void {
  advanceNavigation(sessionId);
  const epoch = navigationEpoch;
  if (peekSessionViewSnapshot(sessionId)) {
    commitSelection(sessionId, select);
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, maxWaitMs); });
  void Promise.race([prefetchSessionView(sessionId), timeout]).then(() => {
    clearTimeout(timer);
    if (epoch === navigationEpoch) commitSelection(sessionId, select);
  });
}

/** Test seam: drop all module state. */
export function resetSessionViewPrefetchForTests(): void {
  for (const [id, entry] of flights) discardRead(id, entry);
  clearTimeout(hoverTimer);
  selectedReadId = undefined;
  committingSelectionId = undefined;
  navigationEpoch = 0;
}

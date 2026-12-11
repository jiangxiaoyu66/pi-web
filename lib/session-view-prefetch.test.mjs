import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const {
  getSessionViewSnapshot,
  peekSessionViewSnapshot,
  resetSessionViewCacheForTests,
  setSessionViewSnapshot,
} = await jiti.import("./session-view-cache.ts");
const {
  getPrefetchedSessionViewRead,
  noteSessionNavigation,
  prefetchSessionView,
  prefetchSessionViewOnHover,
  HOVER_PREFETCH_MS,
  resetSessionViewPrefetchForTests,
  selectWhenSessionViewReady,
  sessionViewReadUrl,
  snapshotOfSessionRead,
} = await jiti.import("./session-view-prefetch.ts");

function read(overrides = {}) {
  return {
    snapshotRevision: "rev-1",
    treeFormat: "summary",
    tree: [],
    leafId: "e2",
    context: {
      messages: [{ role: "user", content: "a" }, { role: "assistant", content: [] }],
      entryIds: ["e1", "e2"],
      oldestEntryId: "e1",
      hasMore: true,
      turnsBefore: 3,
      thinkingLevel: "high",
      model: { provider: "p", modelId: "m" },
    },
    stats: { tokens: 1 },
    totalActiveMs: 5,
    ...overrides,
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

// fetch stub: each call waits for the test to answer it.
function stubFetch() {
  const calls = [];
  globalThis.fetch = (url, options) => new Promise((resolve, reject) => {
    calls.push({
      url,
      signal: options?.signal,
      answer: (body, status = 200) => resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })),
      fail: (error) => reject(error),
    });
  });
  return calls;
}

function reset() {
  resetSessionViewCacheForTests();
  resetSessionViewPrefetchForTests();
}

test("the read is the chat's own, and its snapshot keeps the window and cursor", () => {
  assert.equal(sessionViewReadUrl("a b"), "/api/sessions/a%20b?deferThinking=1&deferMedia=1&tree=summary");
  assert.equal(sessionViewReadUrl("s", true), "/api/sessions/s?deferThinking=1&deferMedia=1&tree=summary&force=1");
  const snapshot = snapshotOfSessionRead("s1", read());
  assert.deepEqual(snapshot, {
    sessionId: "s1",
    revision: "rev-1",
    messages: read().context.messages,
    entryIds: ["e1", "e2"],
    leafId: "e2",
    oldestEntryId: "e1",
    hasMore: true,
    turnsBefore: 3,
    summaryTree: [],
    thinkingLevel: "high",
    model: { provider: "p", modelId: "m" },
    stats: { tokens: 1 },
    totalActiveMs: 5,
    loadedEntryIds: ["e1", "e2"],
  });
  assert.equal(snapshotOfSessionRead("s1", read({ snapshotRevision: null })), null);
  assert.equal(snapshotOfSessionRead("s1", read({ treeFormat: undefined })), null);
});

test("a cached session is selected at once, inside the pick's own event", () => {
  reset();
  const calls = stubFetch();
  setSessionViewSnapshot(snapshotOfSessionRead("s1", read()));
  let selected = 0;
  selectWhenSessionViewReady("s1", () => { selected++; });
  assert.equal(selected, 1);
  assert.equal(calls.length, 0);
});

test("an uncached session is selected once its read is cached", async () => {
  reset();
  const calls = stubFetch();
  let selected = 0;
  selectWhenSessionViewReady("s1", () => { selected++; }, 10_000);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, sessionViewReadUrl("s1", true));
  await flush();
  assert.equal(selected, 0, "the old session stays while the read runs");
  calls[0].answer(read());
  await flush();
  assert.equal(selected, 1);
  assert.equal(getSessionViewSnapshot("s1")?.revision, "rev-1");
});

test("a slow read selects after the wait, and a failed one selects too", async () => {
  reset();
  const calls = stubFetch();
  let selected = 0;
  selectWhenSessionViewReady("s1", () => { selected++; }, 20);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(selected, 1);
  calls[0].answer(read());
  await flush();
  assert.equal(selected, 1);

  selectWhenSessionViewReady("s2", () => { selected++; }, 10_000);
  calls[1].fail(new Error("offline"));
  await flush();
  assert.equal(selected, 2);
  assert.equal(peekSessionViewSnapshot("s2"), null);

  selectWhenSessionViewReady("s3", () => { selected++; }, 10_000);
  calls[2].answer({ error: "gone" }, 404);
  await flush();
  assert.equal(selected, 3);
});

test("a pending read is consumed once without losing fields outside the snapshot", async () => {
  reset();
  const calls = stubFetch();
  assert.equal(getPrefetchedSessionViewRead("s1"), undefined);
  const prefetch = prefetchSessionView("s1");
  const first = getPrefetchedSessionViewRead("s1");
  assert.equal(getPrefetchedSessionViewRead("s1"), undefined, "a second mount must revalidate");
  const body = read({ toolNames: ["read"], wrapperRebuilt: true });
  calls[0].answer(body);
  assert.deepEqual(await (await first).json(), body);
  await prefetch;
  assert.equal(calls.length, 1);
  assert.equal(getPrefetchedSessionViewRead("s1"), undefined);
});

test("a non-successful speculative response lets the mount retry", async () => {
  reset();
  const calls = stubFetch();
  const prefetch = prefetchSessionView("s1");
  const pending = getPrefetchedSessionViewRead("s1");
  calls[0].answer({ error: "unavailable" }, 503);
  assert.equal(await pending, undefined);
  await prefetch;
  assert.equal(peekSessionViewSnapshot("s1"), null);
});

test("a later pick or navigation drops a pick still waiting", async () => {
  reset();
  const calls = stubFetch();
  const picks = [];
  selectWhenSessionViewReady("s1", () => picks.push("s1"), 10_000);
  selectWhenSessionViewReady("s2", () => picks.push("s2"), 10_000);
  calls[0].answer(read());
  calls[1].answer(read());
  await flush();
  assert.deepEqual(picks, ["s2"]);

  selectWhenSessionViewReady("s3", () => picks.push("s3"), 10_000);
  noteSessionNavigation();
  calls[2].answer(read());
  await flush();
  assert.deepEqual(picks, ["s2"]);
});

test("one read per session at a time, and a snapshot stored meanwhile is kept", async () => {
  reset();
  const calls = stubFetch();
  const first = prefetchSessionView("s1");
  const second = prefetchSessionView("s1");
  assert.equal(calls.length, 1);
  // The chat left s1 meanwhile and cached its wider window.
  setSessionViewSnapshot({ ...snapshotOfSessionRead("s1", read()), revision: "rev-wide", entryIds: ["e0", "e1", "e2"] });
  calls[0].answer(read());
  await Promise.all([first, second]);
  assert.equal(peekSessionViewSnapshot("s1")?.revision, "rev-wide");
  await prefetchSessionView("s1");
  assert.equal(calls.length, 1, "a cached session is not read again");
});

for (const source of ["selection", "hover"]) {
  test(`a completed ${source} prefetch is handed to the selected mount only once`, async () => {
    reset();
    const calls = stubFetch();
    const body = read({ toolNames: ["read"], wrapperRebuilt: true });
    let mounted;
    const select = () => {
      // AppShell notes navigation synchronously as it commits the sidebar pick.
      noteSessionNavigation();
      mounted = getPrefetchedSessionViewRead("s1");
    };
    if (source === "hover") {
      prefetchSessionViewOnHover("s1");
      await new Promise((resolve) => setTimeout(resolve, HOVER_PREFETCH_MS + 20));
      calls[0].answer(body);
      await flush();
      selectWhenSessionViewReady("s1", select);
    } else {
      selectWhenSessionViewReady("s1", select);
      calls[0].answer(body);
      await flush();
    }
    assert.ok(mounted, "the mount must not issue a second forced GET");
    assert.deepEqual(await (await mounted).json(), body);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, sessionViewReadUrl("s1", true));
    assert.equal(getPrefetchedSessionViewRead("s1"), undefined);
    noteSessionNavigation();
    selectWhenSessionViewReady("s1", () => {});
    assert.equal(getPrefetchedSessionViewRead("s1"), undefined, "a later navigation revalidates the snapshot");
  });
}

test("a mount after the selection deadline joins the slow prefetch", async () => {
  reset();
  const calls = stubFetch();
  let mounted;
  selectWhenSessionViewReady("s1", () => {
    noteSessionNavigation();
    mounted = getPrefetchedSessionViewRead("s1");
  }, 0);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(mounted);
  calls[0].answer(read());
  assert.deepEqual(await (await mounted).json(), read());
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(getPrefetchedSessionViewRead("s1"), undefined);
});

test("a response completing after the deadline but before mount is still handed off", async () => {
  reset();
  const calls = stubFetch();
  selectWhenSessionViewReady("s1", () => { noteSessionNavigation(); }, 0);
  await new Promise((resolve) => setTimeout(resolve, 10));
  calls[0].answer(read());
  await flush();
  assert.deepEqual(await (await getPrefetchedSessionViewRead("s1")).json(), read());
  assert.equal(getPrefetchedSessionViewRead("s1"), undefined);
});

for (const failure of ["network", "http", "invalid-payload"]) {
  test(`a ${failure} prefetch failure leaves the mount's normal fallback available`, async () => {
    reset();
    const calls = stubFetch();
    let mounted = "not selected";
    selectWhenSessionViewReady("s1", () => {
      noteSessionNavigation();
      mounted = getPrefetchedSessionViewRead("s1");
    });
    if (failure === "network") calls[0].fail(new Error("offline"));
    else if (failure === "http") calls[0].answer({ error: "unavailable" }, 503);
    else calls[0].answer(null);
    await flush();
    assert.equal(await mounted, undefined);
    assert.equal(peekSessionViewSnapshot("s1"), null);
    assert.equal(getPrefetchedSessionViewRead("s1"), undefined);
  });
}

test("departing drops an unconsumed completed handoff before returning", async () => {
  reset();
  const calls = stubFetch();
  selectWhenSessionViewReady("s1", () => {});
  calls[0].answer(read());
  await flush();
  noteSessionNavigation();
  selectWhenSessionViewReady("s1", () => {});
  assert.equal(getPrefetchedSessionViewRead("s1"), undefined);
  assert.equal(calls.length, 1, "the snapshot still restores immediately; the mount must revalidate");
});

test("a rapid A to B pick aborts A and ignores its late result even when fetch ignores abort", async () => {
  reset();
  const calls = stubFetch();
  const picks = [];
  selectWhenSessionViewReady("a", () => picks.push("a"));
  selectWhenSessionViewReady("b", () => picks.push("b"));
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(getPrefetchedSessionViewRead("a"), undefined);
  calls[0].answer(read({ snapshotRevision: "old-a" }));
  calls[1].answer(read({ snapshotRevision: "new-b" }));
  await flush();
  assert.deepEqual(picks, ["b"]);
  assert.equal(peekSessionViewSnapshot("a"), null);
  assert.equal(peekSessionViewSnapshot("b")?.revision, "new-b");
  assert.equal((await (await getPrefetchedSessionViewRead("b")).json()).snapshotRevision, "new-b");
});

test("only the selected handoff and latest speculative row are retained", async () => {
  reset();
  const calls = stubFetch();
  selectWhenSessionViewReady("selected", () => {}, 0);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const first = prefetchSessionView("hover-a");
  const second = prefetchSessionView("hover-b");
  assert.equal(calls[0].signal.aborted, false, "hover must not evict the selected read");
  assert.equal(calls[1].signal.aborted, true);
  assert.equal(calls[2].signal.aborted, false);
  assert.equal(getPrefetchedSessionViewRead("hover-a"), undefined);
  calls[0].answer(read());
  calls[1].answer(read());
  calls[2].answer(read());
  await Promise.all([first, second]);
  assert.equal(peekSessionViewSnapshot("hover-a"), null);
  assert.ok(await getPrefetchedSessionViewRead("selected"));
  assert.ok(await getPrefetchedSessionViewRead("hover-b"));
});

test("navigation invalidates a consumed pending response and cancels delayed hover", async () => {
  reset();
  const calls = stubFetch();
  const prefetch = prefetchSessionView("a");
  const pending = getPrefetchedSessionViewRead("a");
  prefetchSessionViewOnHover("b");
  noteSessionNavigation();
  assert.equal(calls[0].signal.aborted, true);
  calls[0].answer(read());
  assert.equal(await pending, undefined);
  await prefetch;
  await new Promise((resolve) => setTimeout(resolve, HOVER_PREFETCH_MS + 20));
  assert.equal(calls.length, 1);
  assert.equal(peekSessionViewSnapshot("a"), null);
});

test("the adopting mount's lifetime signal aborts the original prefetch and replay falls back", async () => {
  reset();
  const calls = stubFetch();
  const prefetch = prefetchSessionView("s1");
  const lifetime = new AbortController();
  const pending = getPrefetchedSessionViewRead("s1", lifetime.signal);
  lifetime.abort();
  assert.equal(calls[0].signal.aborted, true, "abort must reach the speculative fetch itself");
  const replay = new AbortController();
  assert.equal(getPrefetchedSessionViewRead("s1", replay.signal), undefined);
  // A transport that ignores abort must not restore or hand off the old response.
  calls[0].answer(read());
  assert.equal(await pending, undefined);
  await prefetch;
  assert.equal(peekSessionViewSnapshot("s1"), null);
  assert.equal(getPrefetchedSessionViewRead("s1", replay.signal), undefined);
});

test("an already aborted mount cannot consume a prefetch intended for a live mount", async () => {
  reset();
  const calls = stubFetch();
  const prefetch = prefetchSessionView("s1");
  const abandoned = new AbortController();
  abandoned.abort();
  assert.equal(getPrefetchedSessionViewRead("s1", abandoned.signal), undefined);
  assert.equal(calls[0].signal.aborted, false);
  const live = getPrefetchedSessionViewRead("s1", new AbortController().signal);
  calls[0].answer(read());
  assert.deepEqual(await (await live).json(), read());
  await prefetch;
});

test("an old mount's abort cannot remove a newer prefetch for the same session", async () => {
  reset();
  const calls = stubFetch();
  const oldPrefetch = prefetchSessionView("s1");
  const oldMount = new AbortController();
  const oldRead = getPrefetchedSessionViewRead("s1", oldMount.signal);
  noteSessionNavigation();
  const newPrefetch = prefetchSessionView("s1");
  oldMount.abort();
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls[1].signal.aborted, false);
  const newRead = getPrefetchedSessionViewRead("s1");
  calls[0].fail(new Error("aborted"));
  calls[1].answer(read({ snapshotRevision: "new" }));
  assert.equal(await oldRead, undefined);
  assert.equal((await (await newRead).json()).snapshotRevision, "new");
  await Promise.all([oldPrefetch, newPrefetch]);
});

test("a completed unversioned response can be handed off without caching a snapshot", async () => {
  reset();
  const calls = stubFetch();
  const prefetch = prefetchSessionView("s1");
  const body = read({ snapshotRevision: null });
  calls[0].answer(body);
  await prefetch;
  assert.equal(peekSessionViewSnapshot("s1"), null);
  selectWhenSessionViewReady("s1", () => { noteSessionNavigation(); });
  await flush();
  assert.deepEqual(await (await getPrefetchedSessionViewRead("s1")).json(), body);
  assert.equal(calls.length, 1);
  assert.equal(getPrefetchedSessionViewRead("s1"), undefined);
});

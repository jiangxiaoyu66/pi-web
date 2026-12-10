"use client";

import { useCallback, useEffect, useState } from "react";
import type { SessionSkillRead } from "@/lib/session-skill-reads";

export interface SessionSkillReadsState {
  sessionId: string;
  reads: SessionSkillRead[];
  loading: boolean;
  error: boolean;
  retry: () => void;
}

const EMPTY_READS: SessionSkillRead[] = [];

/** Read-only branch statistics, independent of the transcript's paged window. */
export function useSessionSkillReads(sessionId: string | null, leafId: string | null, revision: unknown, enabled: boolean, openTail = false) {
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const [snapshot, setSnapshot] = useState<{ key: string; reads: SessionSkillRead[]; loading: boolean; error: boolean } | null>(null);
  const key = JSON.stringify([sessionId, leafId, openTail]);
  useEffect(() => {
    if (!sessionId || !enabled) return;
    const controller = new AbortController();
    // Coalesce a completed assistant call and its result; never poll an idle chat.
    const timer = setTimeout(() => {
      setSnapshot((previous) => ({ key, reads: previous?.key === key ? previous.reads : EMPTY_READS, loading: true, error: false }));
      const params = new URLSearchParams();
      if (leafId) params.set("leafId", leafId);
      if (openTail) params.set("openTail", "1");
      const query = params.toString() ? `?${params}` : "";
      void fetch(`/api/sessions/${encodeURIComponent(sessionId)}/skills${query}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const data = await response.json() as { reads: SessionSkillRead[] };
          if (!controller.signal.aborted) setSnapshot({ key, reads: data.reads, loading: false, error: false });
        })
        .catch(() => {
          if (!controller.signal.aborted) setSnapshot((previous) => ({ key, reads: previous?.key === key ? previous.reads : EMPTY_READS, loading: false, error: true }));
        });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [sessionId, leafId, revision, enabled, attempt, key, openTail]);
  const current = snapshot?.key === key ? snapshot : null;
  return { sessionId: sessionId ?? "", reads: current?.reads ?? EMPTY_READS, loading: enabled && (!current || current.loading), error: current?.error ?? false, retry };
}

"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";

interface Options {
  text: string;
  draftKey?: string;
  cwd?: string | null;
  model?: { provider: string; modelId: string } | null;
  thinkingLevel?: string;
  getText: () => string;
  replaceText: (text: string) => void;
  failureMessage: string;
}

/** Optimizes only an unchanged draft; cancellation also invalidates late responses. */
export function usePromptOptimize({ text, draftKey, cwd, model, thinkingLevel, getText, replaceText, failureMessage }: Options) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<{ before: string; after: string } | null>(null);
  const request = useRef<AbortController | null>(null);

  const invalidate = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setLoading(false);
    setError(null);
    setSnapshot(null);
  }, []);

  useLayoutEffect(() => {
    invalidate();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [draftKey, cwd, model?.provider, model?.modelId, thinkingLevel, invalidate]);

  useLayoutEffect(() => {
    // Explicit input events invalidate even when an edit returns to the same text.
    if (snapshot && text !== snapshot.after) setSnapshot(null);
    if (request.current) invalidate();
  }, [text, snapshot, invalidate]);

  const optimize = async () => {
    const before = getText();
    if (!before.trim() || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError(null);
    const isCurrent = () => request.current === controller && !controller.signal.aborted && getText() === before;
    try {
      const response = await fetch("/api/prompt-optimize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: before,
          ...(cwd ? { cwd } : {}),
          model: model ? { provider: model.provider, modelId: model.modelId } : null,
          ...(thinkingLevel && thinkingLevel !== "auto" ? { thinkingLevel } : {}),
        }),
        signal: controller.signal,
      });
      const data: unknown = await response.json();
      if (!response.ok) {
        const message = data && typeof data === "object" && "error" in data ? data.error : null;
        throw new Error(typeof message === "string" && message ? message : failureMessage);
      }
      if (!data || typeof data !== "object" || !("text" in data) || typeof data.text !== "string" || !data.text.trim()) {
        throw new Error(failureMessage);
      }
      if (!isCurrent()) return;
      request.current = null;
      setSnapshot({ before, after: data.text });
      replaceText(data.text);
    } catch (caught) {
      if (isCurrent()) setError(caught instanceof Error ? caught.message : failureMessage);
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const undo = () => {
    if (!snapshot || request.current || getText() !== snapshot.after) return;
    replaceText(snapshot.before);
    setSnapshot(null);
    setError(null);
  };

  return { optimize, undo, invalidate, loading, error, canUndo: !loading && snapshot !== null && text === snapshot.after };
}

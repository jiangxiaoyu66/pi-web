import { randomUUID } from "node:crypto";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ThinkingLevel } from "@earendil-works/pi-ai";
import {
  isRecord, MAX_PROMPT_TEXT_LENGTH, parseOptimizeModel, PromptOptimizeError,
  type OptimizeModel, type PromptOptimizeSettings,
} from "./prompt-optimize-settings";

export const PROMPT_OPTIMIZE_TIMEOUT_MS = 60_000;
const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export interface PromptOptimizeInput {
  text: string;
  cwd?: string;
  model?: OptimizeModel | null;
  thinkingLevel?: typeof THINKING_LEVELS[number];
}

export function parsePromptOptimizeInput(value: unknown): PromptOptimizeInput {
  if (!isRecord(value) || typeof value.text !== "string" || !value.text.trim()) {
    throw new PromptOptimizeError("text must be a non-empty string");
  }
  if (value.text.length > MAX_PROMPT_TEXT_LENGTH) throw new PromptOptimizeError("text is too long", 413);
  if (value.cwd !== undefined && (typeof value.cwd !== "string" || !value.cwd.trim() || value.cwd.length > 4096 || value.cwd.includes("\0"))) {
    throw new PromptOptimizeError("cwd must be a non-empty directory path");
  }
  if (value.thinkingLevel !== undefined && !THINKING_LEVELS.some((level) => level === value.thinkingLevel)) {
    throw new PromptOptimizeError("Invalid thinkingLevel");
  }
  return {
    text: value.text,
    ...(value.model !== undefined ? { model: value.model === null ? null : parseOptimizeModel(value.model) } : {}),
    ...(value.cwd !== undefined ? { cwd: value.cwd as string } : {}),
    ...(value.thinkingLevel !== undefined ? { thinkingLevel: value.thinkingLevel as PromptOptimizeInput["thinkingLevel"] } : {}),
  };
}

type OptimizeRuntime = Pick<ModelRuntime, "getModel" | "getProviderAuthStatus" | "completeSimple">;

/** Bound the whole operation, including runtime loading and providers that ignore abort. */
export async function withOptimizeDeadline<T>(
  signal: AbortSignal, operation: (signal: AbortSignal) => Promise<T>, timeoutMs = PROMPT_OPTIMIZE_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: () => void = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => {
      controller.abort();
      reject(new PromptOptimizeError("Prompt optimization was cancelled", 499));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => {
      controller.abort();
      reject(new PromptOptimizeError("Prompt optimization timed out", 504));
    }, timeoutMs);
    if (signal.aborted) onAbort();
  });
  try {
    return await Promise.race([cancelled, Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return operation(controller.signal);
    })]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}

export async function optimizePrompt(
  input: PromptOptimizeInput, settings: PromptOptimizeSettings, loadRuntime: () => Promise<OptimizeRuntime>, signal: AbortSignal,
): Promise<{ text: string }> {
  signal.throwIfAborted();
  const selected = settings.model ?? input.model;
  if (!selected) throw new PromptOptimizeError("Select a session model or configure a fixed optimization model", 422);
  const runtime = await loadRuntime();
  signal.throwIfAborted();
  const model = runtime.getModel(selected.provider, selected.modelId);
  if (!model) throw new PromptOptimizeError("Selected optimization model is unavailable", 422);
  if (!runtime.getProviderAuthStatus(selected.provider).configured) {
    throw new PromptOptimizeError("No credentials configured for the optimization provider", 422);
  }
  // cwd is metadata only: never load project files, instructions, or conversation history.
  const message = await runtime.completeSimple(model, {
    systemPrompt: settings.instruction,
    messages: [{ role: "user", content: input.text, timestamp: Date.now() }],
  }, {
    sessionId: randomUUID(), signal, timeoutMs: PROMPT_OPTIMIZE_TIMEOUT_MS,
    maxTokens: 8192, maxRetries: 0, cacheRetention: "none",
    ...(input.thinkingLevel && input.thinkingLevel !== "off" ? { reasoning: input.thinkingLevel as ThinkingLevel } : {}),
  });
  signal.throwIfAborted();
  if (message.stopReason !== "stop") {
    throw new PromptOptimizeError("Optimization model failed or returned an incomplete response", 502);
  }
  const text = message.content.filter((block) => block.type === "text").map((block) => block.text).join("").trim();
  if (!text) throw new PromptOptimizeError("Optimization model returned no text", 502);
  if (text.length > MAX_PROMPT_TEXT_LENGTH) throw new PromptOptimizeError("Optimized prompt exceeds the maximum length", 502);
  return { text };
}

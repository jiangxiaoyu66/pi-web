import { hasJsonContentType, isApiRequestAllowed } from "./request-security";
import { PromptOptimizeError } from "./prompt-optimize-settings";

export function checkOptimizeRequest(req: Request, json = true): void {
  if (!isApiRequestAllowed(req)) throw new PromptOptimizeError("Untrusted API request", 403);
  if (json && !hasJsonContentType(req)) throw new PromptOptimizeError("Content-Type must be application/json", 415);
}

/** Bound bytes before parsing, including requests without Content-Length. */
export async function readOptimizeJson(req: Request, signal: AbortSignal, maxBytes = 256_000): Promise<unknown> {
  if (Number(req.headers.get("content-length")) > maxBytes) throw new PromptOptimizeError("Request body is too large", 413);
  const reader = req.body?.getReader();
  if (!reader) throw new PromptOptimizeError("A JSON body is required");
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    let bytes = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        cancel();
        throw new PromptOptimizeError("Request body is too large", 413);
      }
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw new PromptOptimizeError("Invalid JSON body"); }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export function optimizeErrorResponse(error: unknown): Response {
  const known = error instanceof PromptOptimizeError;
  return Response.json({ error: known ? error.message : "Prompt optimization request failed" }, {
    status: known ? error.status : 500,
    headers: { "Cache-Control": "no-store" },
  });
}

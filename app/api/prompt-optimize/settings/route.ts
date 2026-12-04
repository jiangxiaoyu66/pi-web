import { readPromptOptimizeSettings, writePromptOptimizeSettings } from "@/lib/prompt-optimize-settings";
import { withOptimizeDeadline } from "@/lib/prompt-optimize";
import { checkOptimizeRequest, optimizeErrorResponse, readOptimizeJson } from "@/lib/prompt-optimize-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    checkOptimizeRequest(req, false);
    return Response.json(await readPromptOptimizeSettings(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return optimizeErrorResponse(error);
  }
}

export async function PUT(req: Request) {
  try {
    checkOptimizeRequest(req);
    return await withOptimizeDeadline(req.signal, async (signal) => {
      const value = await readOptimizeJson(req, signal);
      const settings = await writePromptOptimizeSettings(value, undefined, signal);
      signal.throwIfAborted();
      return Response.json(settings, { headers: { "Cache-Control": "no-store" } });
    });
  } catch (error) {
    return optimizeErrorResponse(error);
  }
}

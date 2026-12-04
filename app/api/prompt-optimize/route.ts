import { getModelRuntimeWithExtensions } from "@/lib/model-runtime";
import { optimizePrompt, parsePromptOptimizeInput, withOptimizeDeadline } from "@/lib/prompt-optimize";
import { readPromptOptimizeSettings } from "@/lib/prompt-optimize-settings";
import { checkOptimizeRequest, optimizeErrorResponse, readOptimizeJson } from "@/lib/prompt-optimize-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    checkOptimizeRequest(req);
    const result = await withOptimizeDeadline(req.signal, async (signal) => {
      const input = parsePromptOptimizeInput(await readOptimizeJson(req, signal));
      const settings = await readPromptOptimizeSettings();
      return optimizePrompt(input, settings, getModelRuntimeWithExtensions, signal);
    });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return optimizeErrorResponse(error);
  }
}

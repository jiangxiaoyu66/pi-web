import { NextResponse } from "next/server";
import { openSessionManager, resolveSessionPath } from "@/lib/session-reader";
import { getRpcSession } from "@/lib/rpc-manager";
import { collectSessionSkillReads } from "@/lib/session-skill-reads";
import type { SessionEntry } from "@/lib/types";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const rpc = getRpcSession(id);
    const liveRpc = rpc?.isAlive() ? rpc : undefined;
    const filePath = liveRpc ? null : await resolveSessionPath(id);
    if (!liveRpc && !filePath) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    const sm = liveRpc?.inner.sessionManager ?? openSessionManager(filePath!);
    const searchParams = new URL(req.url).searchParams;
    const leafId = searchParams.get("leafId") ?? sm.getLeafId();
    const openTail = searchParams.get("openTail");
    const branch = sm.getBranch(leafId ?? undefined);
    const reads = collectSessionSkillReads(
      branch as unknown as SessionEntry[],
      sm.getHeader()?.cwd ?? "",
      { openTail: openTail === "1" || openTail === "true" },
    );
    return NextResponse.json({ reads }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}

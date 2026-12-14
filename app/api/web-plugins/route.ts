import { NextResponse } from "next/server";
import { serializeWebCardValue } from "@/lib/web-card-json";
import { getLiveRpcSession } from "@/lib/rpc-manager";
import { isWebCardToolName, readWebCardModule, recalledWebCards, type WebCard, type WebCardModuleRef } from "@/lib/web-plugins";

export const dynamic = "force-dynamic";

// GET /api/web-plugins?session=<id>&cwd=<cwd>             the session's web cards (ADR 0008)
// GET /api/web-plugins?session=<id>&cwd=<cwd>&tool=<name> one card's module, as the browser runs it
// GET /api/web-plugins?session=<id>&request=<id>          the module a command's open custom request named
//
// A live session answers with its own cards: what its extensions registered for the tools pi
// registered. A session read without a runtime gets the cards its folder's last normal session
// loaded in this process, or none. A command's card exists only while its request is open in a
// live session. Nothing here starts a session, and only a file a loaded extension named, inside
// its tool's or command's own folder, is ever read.
function sessionCards(sessionId: string | null, cwd: string | null): Map<string, WebCard> {
  const live = sessionId ? getLiveRpcSession(sessionId) : undefined;
  if (live) return live.ui.getWebCards();
  return cwd ? recalledWebCards(cwd) : new Map();
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const dockId = url.searchParams.get("dock");
  if (dockId !== null || url.searchParams.get("docks") === "1") {
    const session = url.searchParams.get("session");
    const live = session ? getLiveRpcSession(session) : undefined;
    if (dockId !== null) {
      const card = live?.docks?.find(dockId);
      return card ? moduleResponse(card.module) : missingDock();
    }
    // The event stream can connect before asynchronous session_start handlers finish.
    if (live?.docks) await live.waitForStateRead();
    return dockList(session ? getLiveRpcSession(session)?.docks?.list() : undefined);
  }
  const requestId = url.searchParams.get("request");
  if (requestId !== null) {
    const sessionId = url.searchParams.get("session");
    const live = sessionId ? getLiveRpcSession(sessionId) : undefined;
    const card = live?.ui.getCustomUiCardModule(requestId);
    if (!card) return NextResponse.json({ error: "No card for this request" }, { status: 404 });
    return moduleResponse(card);
  }

  const cards = sessionCards(url.searchParams.get("session"), url.searchParams.get("cwd"));
  const tool = url.searchParams.get("tool");

  if (tool === null) {
    return NextResponse.json(
      { cards: Array.from(cards.keys()).sort() },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const card = isWebCardToolName(tool) ? cards.get(tool) : undefined;
  if (!card) return NextResponse.json({ error: "No card for this tool" }, { status: 404 });
  return moduleResponse(card);
}

function dockList(docks: unknown[] = []) {
  return NextResponse.json({ docks }, { headers: { "Cache-Control": "no-store" } });
}

function missingDock() {
  return NextResponse.json({ error: "Dock card not found" }, { status: 404 });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const { session, id, message } = body ?? {};
  if (typeof session !== "string" || !session || typeof id !== "string" || !id || message === undefined) {
    return NextResponse.json({ error: "Invalid dock message" }, { status: 400 });
  }
  if (!serializeWebCardValue(message).ok) {
    return NextResponse.json({ error: "Dock message is too large" }, { status: 413 });
  }
  const docks = getLiveRpcSession(session)?.docks;
  const card = docks?.find(id);
  if (!docks || !card) return missingDock();
  try {
    await card.onMessage(message);
  } catch {
    return NextResponse.json({ error: "Dock message handler failed" }, { status: 500 });
  }
  if (getLiveRpcSession(session)?.docks !== docks || docks.find(id) !== card) return missingDock();
  return dockList(docks.list());
}

function moduleResponse(card: WebCardModuleRef): Response {
  const loaded = readWebCardModule(card);
  if (!loaded.ok) return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  return new Response(loaded.code, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      // Opened directly, the module is text in a sandbox, never a script of this origin.
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Card-Version": loaded.version,
    },
  });
}

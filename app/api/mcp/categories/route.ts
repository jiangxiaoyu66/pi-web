import { categoryRoute } from "@/lib/category-route";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const handlers = categoryRoute("mcp");
export function GET(req: Request) { return handlers.GET(req); }
export const POST = handlers.POST;

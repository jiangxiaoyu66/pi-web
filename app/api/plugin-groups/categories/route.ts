import { categoryRoute } from "@/lib/category-route";

export const dynamic = "force-dynamic";
const route = categoryRoute("plugin-groups");

export function GET(request: Request) { return route.GET(request); }
export function POST(request: Request) { return route.POST(request); }

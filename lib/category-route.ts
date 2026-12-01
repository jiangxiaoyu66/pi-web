import { seedDisplayCategories } from './plugin-display-file';
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { isAbsolute } from "node:path";
import { cwdAccessRefusal } from "@/lib/file-access";
import { seedPluginGroupBucket } from "@/lib/plugin-group-model";
import { getMcpCategoryBucketKey, McpCategoryError, type McpCategoriesResponse, MCP_CATEGORIES_MAX_BYTES, parseMcpCategoriesRequest } from "@/lib/mcp-categories";
import { McpCategoriesFileError, readMcpCategories, updateMcpCategoriesFile, type CategoryDomain } from "@/lib/mcp-categories-file";

export function categoryRoute(domain: CategoryDomain) {
const headers = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const refusal = (reason: string, status: number) => json({ reason, error: `MCP categories: ${reason}` }, status);
function failure(error: unknown) {
  if (error instanceof McpCategoryError) return refusal(error.reason, 409);
  if (error instanceof McpCategoriesFileError) {
    return refusal(error.reason, error.reason === "invalid-request" ? 400 : error.reason === "too-large" ? 413 : error.reason === "unreadable" ? 500 : 409);
  }
  return refusal("internal", 500);
}

async function workspaceKey(req: Request) {
  const cwd = new URL(req.url).searchParams.get('cwd');
  if (!cwd || !isAbsolute(cwd) || cwd.length > 4096) return refusal('invalid-scope', 400);
  return await cwdAccessRefusal(cwd) ?? getMcpCategoryBucketKey('project', cwd);
}
function workspaceState(state: McpCategoriesResponse, key: string): McpCategoriesResponse {
  const bucket = state.preferences.buckets[key] ?? seedDisplayCategories(seedPluginGroupBucket(readMcpCategories('plugins').preferences, key));
  return { exists: Object.hasOwn(state.preferences.buckets, key), preferences: { version: 1, buckets: { [key]: bucket } } };
}
async function GET(req?: Request) {
  try {
    if (domain !== 'plugin-groups') return json(readMcpCategories(domain));
    if (!req) return refusal('invalid-scope', 400);
    const key = await workspaceKey(req);
    return typeof key === 'string' ? json(workspaceState(readMcpCategories(domain), key)) : key;
  } catch (error) { return failure(error); }
}

async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) return refusal("request-denied", 403);
  if (!hasJsonContentType(req)) return refusal("content-type", 415);
  // Bound streamed bytes too: Content-Length is optional and not trustworthy.
  const maxBytes = MCP_CATEGORIES_MAX_BYTES * 2;
  if (Number(req.headers.get("content-length")) > maxBytes) return refusal("too-large", 413);
  let body: unknown;
  const reader = req.body?.getReader();
  if (!reader) return refusal("invalid-request", 400);
  try {
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        void reader.cancel().catch(() => {});
        return refusal("too-large", 413);
      }
      chunks.push(value);
    }
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks)));
  } catch { return refusal("invalid-request", 400); }
  finally { reader.releaseLock(); }
  const request = parseMcpCategoriesRequest(body);
  if (!request || (domain !== "mcp" && "action" in request)) return refusal("invalid-request", 400);
  try {
    if (domain !== 'plugin-groups') return json(await updateMcpCategoriesFile(request, domain));
    const key = await workspaceKey(req);
    if (typeof key !== 'string') return key;
    if (!('operation' in request) || request.operation.bucketKey !== key) return refusal('invalid-scope', 400);
    return json(workspaceState(await updateMcpCategoriesFile(request, domain), key));
  } catch (error) { return failure(error); }
}
return { GET, POST };
}

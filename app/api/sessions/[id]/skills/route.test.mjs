import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": fileURLToPath(new URL("../../../../../", import.meta.url)) }, interopDefault: true });
const { GET } = await jiti.import("./route.ts");
const { SessionManager } = await jiti.import("@earendil-works/pi-coding-agent");
const { cacheSessionPath, invalidateSessionPathCache } = await jiti.import("../../../../../lib/session-reader.ts");

const user = { role: "user", content: "Review the project", timestamp: Date.now() };
const assistant = (id) => ({ role: "assistant", content: [{ type: "toolCall", id, name: "read", arguments: { path: "guide/SKILL.md" } }], stopReason: "toolUse", timestamp: Date.now() });
const get = (id, query = "") => GET(new Request(`http://localhost/api/sessions/${id}/skills${query}`), { params: Promise.resolve({ id }) });

async function scratch(t) {
  const root = await mkdtemp(join(tmpdir(), "pi-web-skill-reads-"));
  const previousRegistry = globalThis.__piSessions;
  const manager = SessionManager.create(join(root, "project"), join(root, "sessions"));
  const id = manager.getSessionId();
  globalThis.__piSessions = new Map();
  t.after(async () => {
    globalThis.__piSessions = previousRegistry;
    invalidateSessionPathCache(id);
    await rm(root, { recursive: true, force: true });
  });
  return { manager, id };
}

test("reads a complete persisted branch including pre-compaction history without changing the file", async (t) => {
  const { manager, id } = await scratch(t);
  const u = manager.appendMessage(user);
  const first = manager.appendMessage(assistant("first"));
  const oldLeaf = manager.appendMessage({ role: "toolResult", toolCallId: "first", toolName: "read", content: [], isError: true, timestamp: Date.now() });
  manager.branch(u);
  manager.appendMessage(assistant("selected"));
  for (let i = 0; i < 65; i++) manager.appendMessage(user);
  manager.appendCompaction("Earlier work", manager.getLeafId(), 1000);
  manager.appendMessage(assistant("after"));
  const path = manager.getSessionFile();
  cacheSessionPath(id, path);
  const before = await readFile(path, "utf8");
  const response = await get(id);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.deepEqual(Object.keys(body), ["reads"]);
  assert.deepEqual(body.reads.map((r) => r.toolCallId), ["selected", "after"]);
  assert.equal(body.reads[0].turnEntryId, u);
  assert.equal(body.reads[1].turnNumber, 67);
  assert.deepEqual(await (await get(id, "?openTail=1")).json(), body);
  assert.deepEqual((await (await get(id, `?leafId=${first}`)).json()).reads.map((r) => r.toolCallId), ["first"]);
  assert.deepEqual((await (await get(id, `?leafId=${oldLeaf}`)).json()).reads, []);
  assert.equal(await readFile(path, "utf8"), before);
  assert.equal(globalThis.__piSessions.size, 0);
});

test("uses the alive wrapper's selected branch, including unsaved sessions", async (t) => {
  const { manager, id } = await scratch(t);
  const u = manager.appendMessage(user);
  const a = manager.appendMessage(assistant("selected"));
  manager.branch(u);
  manager.appendMessage(assistant("other"));
  manager.branch(a);
  globalThis.__piSessions.set(id, { isAlive: () => true, inner: { sessionManager: manager } });
  assert.deepEqual((await (await get(id)).json()).reads.map((r) => r.toolCallId), ["selected"]);
  const empty = SessionManager.inMemory("/project");
  globalThis.__piSessions.set(id, { isAlive: () => true, inner: { sessionManager: empty } });
  assert.deepEqual(await (await get(id)).json(), { reads: [] });
});

test("keeps existing 404 and 500 error response shapes", async (t) => {
  const { id } = await scratch(t);
  // A null resolver is exercised by an invalid id without scanning a real agent directory.
  const previous = process.env.PI_CODING_AGENT_DIR;
  const root = await mkdtemp(join(tmpdir(), "pi-web-skills-missing-"));
  process.env.PI_CODING_AGENT_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const missing = await get("missing-session");
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "Session not found" });
  globalThis.__piSessions.set(id, { isAlive: () => true, inner: { sessionManager: { getLeafId() { throw new Error("Snapshot unavailable"); } } } });
  const failed = await get(id);
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: "Error: Snapshot unavailable" });
});

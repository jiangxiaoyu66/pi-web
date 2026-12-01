import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

test("plugin groups persist independently of MCP, cwd and runtime configuration", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-plugin-groups-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = root;
  try {
    const jiti = createJiti(import.meta.url, { moduleCache: false });
    const file = await jiti.import("./mcp-categories-file.ts");
    assert.equal(file.readMcpCategories("plugins").exists, false);
    assert.deepEqual(await readdir(root), []);
    const apply = operation => file.updateMcpCategoriesFile({ version: 1, operation }, "plugins");
    const bucketKey = '["global"]';
    await apply({ type: "create", bucketKey, id: "a", name: "Tools" });
    await apply({ type: "move", bucketKey, serverName: "npm:example", categoryId: "a" });
    await apply({ type: "rename", bucketKey, id: "a", name: "Renamed" });
    await apply({ type: "collapse", bucketKey, id: "a", collapsed: true });
    await apply({ type: "create", bucketKey: '["project","/a"]', id: "a", name: "Project" });
    const fresh = await createJiti(import.meta.url, { moduleCache: false }).import("./mcp-categories-file.ts");
    const state = fresh.readMcpCategories("plugins");
    assert.equal(state.preferences.buckets[bucketKey].assignments["npm:example"], "a");
    assert.deepEqual(state.preferences.buckets[bucketKey].collapsed, ["a"]);
    assert.equal(state.preferences.buckets['["project","/b"]'], undefined);
    assert.equal(file.readMcpCategories().exists, false);
    await apply({ type: "delete", bucketKey, id: "a" });
    assert.deepEqual(file.readMcpCategories("plugins").preferences.buckets[bucketKey].assignments, {});
    assert.deepEqual(await readdir(join(root, "pi-web")), ["plugins-categories.json"]);
    assert.ok(await readFile(file.getMcpCategoriesPath("plugins"), "utf8"));
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test("plugin client never migrates MCP browser data and uses its own endpoint", async () => {
  const { createMcpCategoriesClient } = await createJiti(import.meta.url).import("./mcp-categories-client.ts");
  const urls = [];
  const client = createMcpCategoriesClient({ domain: "plugins", storage() { throw Error("must not read"); },
    fetch: async url => { urls.push(url); return Response.json({ exists: false, preferences: { version: 1, buckets: {} } }); } });
  await client.refresh();
  assert.equal(client.getSnapshot().ready, true);
  assert.deepEqual(urls, ["/api/plugins/categories"]);
});

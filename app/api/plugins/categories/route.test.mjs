import assert from "node:assert/strict";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

test("plugin endpoint guards requests, refuses snapshot import, persists only plugin metadata", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-plugin-category-api-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = root;
  try {
    const { GET, POST } = await createJiti(import.meta.url, { alias: { "@": process.cwd() } }).import("./route.ts");
    const post = (body, headers = {}) => POST(new Request("http://localhost/api/plugins/categories", { method: "POST",
      headers: { host: "localhost", "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
    const body = { version: 1, operation: { type: "create", bucketKey: '["global"]', id: "a", name: "Tools" } };
    assert.equal((await (await GET()).json()).exists, false);
    assert.deepEqual(await readdir(root), []);
    assert.equal((await post(body, { origin: "https://evil.invalid" })).status, 403);
    assert.equal((await post(body, { "content-type": "text/plain" })).status, 415);
    assert.equal((await post({ version: 1, action: "import", preferences: { version: 1, buckets: {} } })).status, 400);
    assert.equal((await post(body)).status, 200);
    const response = await GET();
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await response.json()).preferences.buckets['["global"]'].categories[0].name, "Tools");
    assert.deepEqual(await readdir(join(root, "pi-web")), ["plugins-categories.json"]);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});

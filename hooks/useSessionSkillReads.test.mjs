import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createJiti } from "jiti";

const shim = fileURLToPath(new URL("./__fixtures__/react-hook-shim.mjs", import.meta.url));
const jiti = createJiti(import.meta.url, { alias: { react: shim } });
const { renderHook } = await import(pathToFileURL(shim).href);
const { useSessionSkillReads } = await jiti.import("./useSessionSkillReads.ts");
const originalFetch = globalThis.fetch;
const mounted = [];
test.afterEach(() => { for (const hook of mounted.splice(0)) hook.unmount(); globalThis.fetch = originalFetch; });
const read = (id) => ({ filePath: "/skills/a/SKILL.md", toolCallId: id, entryId: id, turnEntryId: "user", turnNumber: 1 });

function mount(t, initial = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let props = { id: "session-a", leaf: "leaf-a", revision: 1, enabled: true, openTail: false, ...initial };
  const requests = [];
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => requests.push({ url, init, resolve, reject }));
  const hook = renderHook((p) => useSessionSkillReads(p.id, p.leaf, p.revision, p.enabled, p.openTail), props);
  mounted.push(hook);
  return {
    hook, requests,
    update(next) { props = { ...props, ...next }; hook.rerender(props); },
    tick() { t.mock.timers.tick(150); hook.flush(); },
    async answer(index, reads, status = 200) {
      requests[index].resolve(new Response(JSON.stringify({ reads }), { status }));
      for (let n = 0; n < 12; n++) await Promise.resolve();
      hook.flush();
    },
  };
}

test("reads the complete selected branch once and preserves repeated call records", async (t) => {
  const c = mount(t); c.tick();
  assert.equal(c.requests[0].url, "/api/sessions/session-a/skills?leafId=leaf-a");
  await c.answer(0, [read("one"), read("two")]);
  assert.equal(c.hook.result.reads.length, 2);
  assert.equal(c.hook.result.loading, false);
  c.hook.rerender(); c.tick();
  assert.equal(c.requests.length, 1);
});

test("coalesces message changes and drops replies from an earlier session", async (t) => {
  const c = mount(t); c.update({ revision: 2 }); c.update({ revision: 3 }); c.tick();
  assert.equal(c.requests.length, 1);
  c.update({ id: "session-b" }); c.tick();
  assert.equal(c.requests[0].init.signal.aborted, true);
  await c.answer(0, [read("stale")]);
  assert.deepEqual(c.hook.result.reads, []);
  await c.answer(1, [read("fresh")]);
  assert.equal(c.hook.result.sessionId, "session-b");
  assert.equal(c.hook.result.reads[0].toolCallId, "fresh");
});

test("branch changes do not reuse another branch's counts", async (t) => {
  const c = mount(t); c.tick(); await c.answer(0, [read("old")]);
  c.update({ leaf: "leaf-b" });
  assert.deepEqual(c.hook.result.reads, []);
  assert.equal(c.hook.result.loading, true);
  c.tick(); await c.answer(1, []);
  assert.equal(c.hook.result.error, false);
});

test("active runs follow the live tail rather than a stale persisted leaf", async (t) => {
  const c = mount(t, { leaf: null, openTail: true }); c.tick();
  assert.equal(c.requests[0].url, "/api/sessions/session-a/skills?openTail=1");
  await c.answer(0, [read("live")]);
  assert.equal(c.hook.result.reads.length, 1);
});

test("failed refresh preserves known reads, exposes an error and supports retry", async (t) => {
  const c = mount(t); c.tick(); await c.answer(0, [read("known")]);
  c.update({ revision: 2 }); c.tick(); await c.answer(1, [], 500);
  assert.equal(c.hook.result.error, true);
  assert.equal(c.hook.result.reads[0].toolCallId, "known");
  c.hook.result.retry(); c.hook.flush(); c.tick(); await c.answer(2, []);
  assert.equal(c.hook.result.error, false);
  assert.deepEqual(c.hook.result.reads, []);
});

test("disabled chats make no request; unmount ignores an outstanding response", async (t) => {
  const c = mount(t, { enabled: false }); c.tick();
  assert.equal(c.requests.length, 0);
  c.update({ enabled: true }); c.tick();
  c.hook.unmount();
  assert.equal(c.requests[0].init.signal.aborted, true);
  await c.answer(0, [read("late")]);
  assert.deepEqual(c.hook.result.reads, []);
});

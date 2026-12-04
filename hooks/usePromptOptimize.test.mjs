import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createJiti } from "jiti";

const shimPath = fileURLToPath(new URL("./__fixtures__/react-hook-shim.mjs", import.meta.url));
const jiti = createJiti(import.meta.url, { alias: { react: shimPath } });
const { renderHook } = await import(pathToFileURL(shimPath).href);
const { usePromptOptimize } = await jiti.import("./usePromptOptimize.ts");

const mounted = [];
const originalFetch = globalThis.fetch;
test.afterEach(() => {
  for (const hook of mounted.splice(0)) hook.unmount();
  globalThis.fetch = originalFetch;
});

function composer(overrides = {}) {
  let text = "  Review the draft.\n";
  const replacements = [];
  const requests = [];
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => requests.push({ url, init, resolve, reject }));
  let props = {
    draftKey: "session-a", cwd: "/workspace/example",
    model: { provider: "example", modelId: "model-a" }, thinkingLevel: "high",
    failureMessage: "Could not optimize prompt.",
    getText: () => text,
    replaceText(next) { text = next; props.text = next; replacements.push(next); },
    text,
    ...overrides,
  };
  const hook = renderHook(usePromptOptimize, props);
  mounted.push(hook);
  const flush = () => hook.rerender(props);
  return {
    hook, requests, replacements, flush,
    get text() { return text; },
    edit(next) { hook.result.invalidate(); text = next; props = { ...props, text }; flush(); },
    switch(next) { props = { ...props, ...next }; flush(); },
    answer(index, body, status = 200) { requests[index].resolve(new Response(JSON.stringify(body), { status })); },
  };
}

test("posts only draft text and current model context, prevents duplicates, replaces without sending, and undoes", async () => {
  const c = composer();
  const pending = c.hook.result.optimize();
  c.flush();
  assert.equal(c.hook.result.loading, true);
  await c.hook.result.optimize();
  assert.equal(c.requests.length, 1);
  assert.equal(c.requests[0].url, "/api/prompt-optimize");
  assert.equal(c.requests[0].init.method, "POST");
  assert.deepEqual(JSON.parse(c.requests[0].init.body), {
    text: c.text, cwd: "/workspace/example", model: { provider: "example", modelId: "model-a" }, thinkingLevel: "high",
  });
  c.answer(0, { text: "Optimized draft." });
  await pending;
  c.flush();
  assert.equal(c.hook.result.loading, false);
  assert.equal(c.hook.result.canUndo, true);
  assert.deepEqual(c.replacements, ["Optimized draft."]);
  c.hook.result.undo();
  c.flush();
  assert.equal(c.text, "  Review the draft.\n");
  assert.equal(c.hook.result.canUndo, false);
});

test("automatic thinking is a UI choice and is omitted from the optimization API", async () => {
  const c = composer({ thinkingLevel: "auto" });
  const pending = c.hook.result.optimize();
  assert.equal("thinkingLevel" in JSON.parse(c.requests[0].init.body), false);
  c.answer(0, { text: "Optimized draft." });
  await pending;
  assert.equal(c.text, "Optimized draft.");
});

test("repeated optimizations undo only the latest operation", async () => {
  const c = composer();
  for (const [index, text] of ["First result.", "Second result."].entries()) {
    const pending = c.hook.result.optimize();
    c.answer(index, { text });
    await pending;
    c.flush();
  }
  c.hook.result.undo();
  c.flush();
  assert.equal(c.text, "First result.");
  const pending = c.hook.result.optimize();
  c.answer(2, { text: "Third result." });
  await pending;
  c.flush();
  c.hook.result.undo();
  assert.equal(c.text, "First result.");
});

test("manual editing clears undo even when the user returns to the optimized text", async () => {
  const c = composer();
  const pending = c.hook.result.optimize();
  c.answer(0, { text: "Optimized." });
  await pending;
  c.flush();
  const staleUndo = c.hook.result.undo;
  c.edit("Optimized with changes.");
  staleUndo();
  assert.equal(c.text, "Optimized with changes.");
  c.edit("Optimized.");
  assert.equal(c.hook.result.canUndo, false);
  c.hook.result.undo();
  assert.equal(c.text, "Optimized.");
});

for (const action of ["edit", "edit-and-return", "send", "session", "cwd", "model", "unmount"]) {
  test(`a late response cannot replace the draft after ${action}`, async () => {
    const c = composer();
    const before = c.text;
    const pending = c.hook.result.optimize();
    c.flush();
    if (action === "edit") c.edit("New draft.");
    if (action === "edit-and-return") { c.edit("Temporary."); c.edit(before); }
    if (action === "send") c.edit("");
    if (action === "session") c.switch({ draftKey: "session-b" });
    if (action === "cwd") c.switch({ cwd: "/workspace/other" });
    if (action === "model") c.switch({ model: { provider: "example", modelId: "model-b" } });
    if (action === "unmount") c.hook.unmount();
    assert.equal(c.requests[0].init.signal.aborted, true);
    c.answer(0, { text: "Stale result." });
    await pending;
    if (action !== "unmount") c.flush();
    assert.deepEqual(c.replacements, []);
  });
}

test("programmatic draft changes cancel optimization and clear an undo snapshot", async () => {
  const c = composer();
  const pending = c.hook.result.optimize();
  c.switch({ text: "Restored draft." });
  assert.equal(c.requests[0].init.signal.aborted, true);
  c.answer(0, { text: "Stale result." });
  await pending;
  assert.deepEqual(c.replacements, []);
  c.edit("Draft.");
  const next = c.hook.result.optimize();
  c.answer(1, { text: "Result." });
  await next;
  c.flush();
  assert.equal(c.hook.result.canUndo, true);
  c.switch({ text: "Restored again." });
  assert.equal(c.hook.result.canUndo, false);
});

test("an old response cannot clear a newer request's loading or install an error", async () => {
  const c = composer();
  const first = c.hook.result.optimize();
  c.edit("New draft.");
  const second = c.hook.result.optimize();
  c.flush();
  c.answer(0, { error: "Stale failure." }, 500);
  await first;
  c.flush();
  assert.equal(c.hook.result.loading, true);
  assert.equal(c.hook.result.error, null);
  c.answer(1, { text: "Fresh result." });
  await second;
  c.flush();
  assert.equal(c.text, "Fresh result.");
});

for (const failure of ["server", "network", "invalid", "empty", "non-json"]) {
  test(`${failure} failure preserves original text and exposes an error`, async () => {
    const c = composer();
    const before = c.text;
    const pending = c.hook.result.optimize();
    if (failure === "server") c.answer(0, { error: "Provider unavailable." }, 503);
    if (failure === "network") c.requests[0].reject(new Error("Network unavailable."));
    if (failure === "invalid") c.answer(0, { text: 123 });
    if (failure === "empty") c.answer(0, { text: "  " });
    if (failure === "non-json") c.requests[0].resolve(new Response("Service unavailable", { status: 502 }));
    await pending;
    c.flush();
    assert.equal(c.text, before);
    assert.deepEqual(c.replacements, []);
    assert.equal(c.hook.result.loading, false);
    assert.ok(c.hook.result.error);
    if (failure === "server") assert.equal(c.hook.result.error, "Provider unavailable.");
  });
}

test("empty drafts make no request even without a session model", async () => {
  const c = composer({ model: null });
  c.edit(" \n ");
  await c.hook.result.optimize();
  assert.equal(c.requests.length, 0);
});

for (const model of [null, undefined]) {
  test(`an absent session model (${model}) is posted as null and permits fixed-model optimization`, async () => {
    const c = composer({ model });
    const pending = c.hook.result.optimize();
    assert.equal(c.requests.length, 1);
    assert.deepEqual(JSON.parse(c.requests[0].init.body), {
      text: c.text, cwd: "/workspace/example", model: null, thinkingLevel: "high",
    });
    c.answer(0, { text: "Optimized with a fixed model." });
    await pending;
    c.flush();
    assert.equal(c.text, "Optimized with a fixed model.");
    assert.equal(c.hook.result.canUndo, true);
  });
}

test("a 422 for a missing follow-session model displays the error without changing the draft", async () => {
  const c = composer({ model: null });
  const before = c.text;
  const pending = c.hook.result.optimize();
  const error = "Select a session model to optimize this prompt.";
  c.answer(0, { error }, 422);
  await pending;
  c.flush();
  assert.equal(c.text, before);
  assert.deepEqual(c.replacements, []);
  assert.equal(c.hook.result.error, error);
  assert.equal(c.hook.result.loading, false);
});

test("optional context is omitted and extra model properties are never posted", async () => {
  const c = composer({ cwd: null, thinkingLevel: undefined, model: { provider: "example", modelId: "model-a", history: ["Private history."] } });
  const pending = c.hook.result.optimize();
  assert.deepEqual(JSON.parse(c.requests[0].init.body), { text: c.text, model: { provider: "example", modelId: "model-a" } });
  c.answer(0, { text: "Result." });
  await pending;
});

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createJiti } from "jiti";
import lockfile from "proper-lockfile";

const jiti = createJiti(import.meta.url);
const settings = await jiti.import("./prompt-optimize-settings.ts");
const { parsePromptOptimizeInput, optimizePrompt, withOptimizeDeadline } = await jiti.import("./prompt-optimize.ts");
const { checkOptimizeRequest, readOptimizeJson, optimizeErrorResponse } = await jiti.import("./prompt-optimize-http.ts");
const current = { provider: "example", modelId: "current-model" };
const fixed = { provider: "alternate", modelId: "fixed-model" };
const config = { instruction: "Improve the draft only.", model: null };
const input = { text: "Draft task", model: current };
const signal = new AbortController().signal;

function mockRuntime(response = { stopReason: "stop", content: [{ type: "text", text: " Improved draft " }] }) {
  const calls = [];
  return {
    calls,
    getModel: (...args) => { calls.push(["model", ...args]); return { id: args[1], provider: args[0] }; },
    getProviderAuthStatus: () => ({ configured: true }),
    completeSimple: async (...args) => { calls.push(["complete", ...args]); return response; },
  };
}

function request(body, headers = {}) {
  return new Request("http://localhost/api/prompt-optimize", {
    method: "POST", headers: { host: "localhost", "content-type": "application/json", ...headers }, body,
  });
}

test("settings defaults are complete and reads do not create a file", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "prompt-optimize-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "settings.json");
  assert.deepEqual(await settings.readPromptOptimizeSettings(path), { instruction: settings.DEFAULT_OPTIMIZE_INSTRUCTION, model: null });
  await assert.rejects(stat(path), { code: "ENOENT" });
  assert.ok(settings.DEFAULT_OPTIMIZE_INSTRUCTION.trim().length > 0);
});

test("settings persist globally, preserve unrelated keys, and support clearing the fixed model", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "prompt-optimize-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "settings.json");
  await writeFile(path, JSON.stringify({ unrelated: { enabled: true } }));
  const next = { ...config, model: fixed };
  assert.deepEqual(await settings.writePromptOptimizeSettings(next, path), next);
  assert.deepEqual(await settings.readPromptOptimizeSettings(path), next);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")).unrelated, { enabled: true });
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  await settings.writePromptOptimizeSettings(config, path);
  assert.deepEqual(await settings.readPromptOptimizeSettings(path), config);
  const before = await readFile(path, "utf8");
  await assert.rejects(settings.writePromptOptimizeSettings({ ...config, instruction: "  " }, path));
  assert.equal(await readFile(path, "utf8"), before);
});

test("cancelling a settings write waiting on the global lock preserves the file", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "prompt-optimize-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "settings.json");
  const before = JSON.stringify({ promptOptimize: config });
  await writeFile(path, before);
  const release = await lockfile.lock(path, { realpath: false });
  const controller = new AbortController();
  const pending = settings.writePromptOptimizeSettings({ ...config, model: fixed }, path, controller.signal);
  const rejected = assert.rejects(pending, { name: "AbortError" });
  try {
    // Let the lock attempt contend before releasing it to the cancelled writer.
    await new Promise((resolve) => setTimeout(resolve, 100));
    controller.abort();
  } finally {
    await release();
  }
  await rejected;
  assert.equal(await readFile(path, "utf8"), before);
});

test("corrupt settings fail explicitly and are not overwritten", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "prompt-optimize-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "settings.json");
  await writeFile(path, "invalid");
  await assert.rejects(settings.readPromptOptimizeSettings(path));
  await assert.rejects(settings.writePromptOptimizeSettings(config, path));
  assert.equal(await readFile(path, "utf8"), "invalid");
  await writeFile(path, JSON.stringify({ promptOptimize: { instruction: "", model: null } }));
  await assert.rejects(settings.readPromptOptimizeSettings(path), { status: 500 });
});

test("settings require the complete shape and bounded instruction", () => {
  for (const value of [null, [], {}, { instruction: "valid" }, { ...config, model: {} }, { ...config, instruction: " " }]) {
    assert.throws(() => settings.parsePromptOptimizeSettings(value));
  }
  assert.throws(() => settings.parsePromptOptimizeSettings({ ...config, instruction: "x".repeat(16_001) }), { status: 413 });
});

test("input validation rejects invalid or excessive fields and drops history", () => {
  for (const value of [null, [], {}, { ...input, text: " " }, { ...input, model: {} }, { ...input, cwd: 1 }, { ...input, cwd: "a\0b" }, { ...input, thinkingLevel: "invalid" }]) {
    assert.throws(() => parsePromptOptimizeInput(value));
  }
  assert.throws(() => parsePromptOptimizeInput({ ...input, text: "x".repeat(32_001) }), { status: 413 });
  assert.deepEqual(parsePromptOptimizeInput({ ...input, history: ["Private history"] }), input);
  assert.deepEqual(parsePromptOptimizeInput({ text: input.text }), { text: input.text });
  assert.deepEqual(parsePromptOptimizeInput({ text: input.text, model: null }), { text: input.text, model: null });
  for (const thinkingLevel of ["off", "minimal", "low", "medium", "high", "xhigh", "max"]) {
    assert.equal(parsePromptOptimizeInput({ ...input, thinkingLevel }).thinkingLevel, thinkingLevel);
  }
});

test("optimization sends only draft and instruction through completeSimple with fresh request IDs", async () => {
  const runtime = mockRuntime();
  const parsed = parsePromptOptimizeInput({ ...input, cwd: "/not/read", thinkingLevel: "high", history: ["secret"] });
  assert.deepEqual(await optimizePrompt(parsed, config, async () => runtime, signal), { text: "Improved draft" });
  assert.deepEqual(runtime.calls[0], ["model", current.provider, current.modelId]);
  const [, , context, options] = runtime.calls[1];
  assert.equal(context.systemPrompt, config.instruction);
  assert.equal(context.messages.length, 1);
  assert.equal(context.messages[0].content, input.text);
  assert.equal(context.messages[0].role, "user");
  assert.equal(context.tools, undefined);
  assert.equal(options.reasoning, "high");
  assert.equal(options.signal, signal);
  assert.equal(options.maxRetries, 0);
  assert.equal(options.cacheRetention, "none");
  assert.equal(options.timeoutMs, 60_000);
  await optimizePrompt(parsed, config, async () => runtime, signal);
  assert.notEqual(options.sessionId, runtime.calls[3][3].sessionId);
});

test("fixed model takes priority and works without a session model", async () => {
  for (const body of [input, { text: input.text, model: null }, { text: input.text }]) {
    const runtime = mockRuntime();
    await optimizePrompt(parsePromptOptimizeInput(body), { ...config, model: fixed }, async () => runtime, signal);
    assert.deepEqual(runtime.calls[0], ["model", fixed.provider, fixed.modelId]);
  }
});

test("missing both models returns an explicit 422 without loading the runtime", async () => {
  for (const body of [{ text: input.text, model: null }, { text: input.text }]) {
    await assert.rejects(optimizePrompt(parsePromptOptimizeInput(body), config, async () => {
      assert.fail("Runtime should not load without a model");
    }, signal), { status: 422, message: /Select a session model or configure a fixed optimization model/ });
  }
});

test("missing models and credentials fail without making a completion request", async () => {
  for (const patch of [{ getModel: () => undefined }, { getProviderAuthStatus: () => ({ configured: false }) }]) {
    const runtime = Object.assign(mockRuntime(), patch);
    await assert.rejects(optimizePrompt(input, config, async () => runtime, signal), { status: 422 });
    assert.equal(runtime.calls.some(([name]) => name === "complete"), false);
  }
});

test("provider errors, aborts, truncation, tools, empty and excessive output never succeed", async () => {
  for (const response of [
    ...["error", "aborted", "length", "toolUse"].map((stopReason) => ({ stopReason, content: [{ type: "text", text: "partial" }] })),
    { stopReason: "stop", content: [] },
    { stopReason: "stop", content: [{ type: "text", text: "  " }] },
    { stopReason: "stop", content: [{ type: "text", text: "x".repeat(32_001) }] },
  ]) {
    await assert.rejects(optimizePrompt(input, config, async () => mockRuntime(response), signal), { status: 502 });
  }
});

test("deadline covers stuck runtime setup and aborts providers that ignore signals", async () => {
  let operationSignal;
  await assert.rejects(withOptimizeDeadline(signal, (s) => {
    operationSignal = s;
    return new Promise(() => {});
  }, 10), { status: 504 });
  assert.equal(operationSignal.aborted, true);
  const controller = new AbortController();
  const pending = withOptimizeDeadline(controller.signal, () => new Promise(() => {}), 1000);
  controller.abort();
  await assert.rejects(pending, { status: 499 });
  let called = false;
  await assert.rejects(withOptimizeDeadline(controller.signal, async () => { called = true; }), { status: 499 });
  assert.equal(called, false);
});

test("HTTP guards reject cross-site and non-JSON requests", () => {
  checkOptimizeRequest(request("{}"));
  assert.throws(() => checkOptimizeRequest(request("{}", { "sec-fetch-site": "cross-site" })), { status: 403 });
  assert.throws(() => checkOptimizeRequest(request("{}", { "content-type": "text/plain" })), { status: 415 });
});

test("HTTP body parsing is bounded with and without Content-Length", async () => {
  assert.deepEqual(await readOptimizeJson(request(JSON.stringify(input)), signal), input);
  await assert.rejects(readOptimizeJson(request("{invalid"), signal), { status: 400 });
  await assert.rejects(readOptimizeJson(request("x".repeat(11)), signal, 10), { status: 413 });
  await assert.rejects(readOptimizeJson(request("{}", { "content-length": "999" }), signal, 10), { status: 413 });
});

test("HTTP errors redact unexpected provider details", async () => {
  const response = optimizeErrorResponse(new Error("private credential"));
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "Prompt optimization request failed" });
  const validation = optimizeErrorResponse(new settings.PromptOptimizeError("Invalid input", 400));
  assert.equal(validation.status, 400);
});

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { createAgentSession, createEventBus, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { createJiti } from "jiti";
import { capacityQuestions, capacityResult } from "./__fixtures__/question-form-capacity.mjs";
const jiti = createJiti(import.meta.url, { interopDefault: true, moduleCache: false });
const { AgentSessionWrapper } = await jiti.import("./rpc-manager.ts");
const { WebPluginHost, readWebCardModule } = await jiti.import("./web-plugins.ts");
const ROOT = resolve(import.meta.dirname, "../extensions/ask-user-form");
const questions = [
  { id: "confirm", title: "确认？", type: "confirm", required: true },
  { id: "multi", title: "多选", type: "multiselect", required: true, options: ["a", "b"] },
  { id: "optional", title: "选答", type: "editor" },
];
async function waitFor(condition) {
  const deadline = Date.now() + 10000;
  while (!condition()) { if (Date.now() > deadline) throw new Error("timed out"); await delay(15); }
}
async function ask(t, formQuestions = questions) {
  const dir = await mkdtemp(join(tmpdir(), "miro-form-card-"));
  const faux = fauxProvider({ models: [{ id: "form-test" }] });
  const modelRuntime = await ModelRuntime.create({ authPath: join(dir, "auth.json"), modelsPath: null, refreshOnCreate: false });
  modelRuntime.registerNativeProvider(faux.provider);
  const settingsManager = SettingsManager.inMemory({ extensions: [ROOT] });
  const eventBus = createEventBus(); const webPlugins = new WebPluginHost(eventBus);
  const resourceLoader = new DefaultResourceLoader({ cwd: dir, agentDir: dir, settingsManager, eventBus, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true });
  await resourceLoader.reload();
  const { session } = await createAgentSession({ cwd: dir, agentDir: dir, modelRuntime, model: faux.getModel("form-test"), sessionManager: SessionManager.inMemory(dir), settingsManager, resourceLoader });
  const wrapper = new AgentSessionWrapper(session, { webPlugins }); wrapper.start();
  t.after(async () => { wrapper.destroy(); await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); });
  wrapper.beginExtensionBinding(); await wrapper.waitUntilReady();
  const requests = [];
  wrapper.onEvent(event => { if (event.type === "extension_ui_request" && !event.closed && ["custom", "select", "input", "editor"].includes(event.method)) requests.push(event); });
  faux.setResponses([fauxAssistantMessage([fauxToolCall("ask_user_form", { mode: "wizard", questions: formQuestions }, { id: "form-call" })], { stopReason: "toolUse" }), fauxAssistantMessage([fauxText("done")])]);
  await wrapper.send({ type: "prompt", message: "ask" });
  await waitFor(() => requests.length);
  return { wrapper, requests, request: requests[0] };
}
const result = wrapper => wrapper.inner.messages.find(message => message.role === "toolResult");
test("official registration resolves a self-contained module inside the extension root", async t => {
  const { wrapper, request } = await ask(t);
  const card = wrapper.ui.getWebCards().get("ask_user_form");
  assert.equal(card.root, ROOT); assert.equal(card.entry, join(ROOT, "web/card.mjs"));
  const loaded = readWebCardModule(card); assert.equal(loaded.ok, true);
  // The Markdown entity decoder allocates one DOM node at module evaluation.
  // This only checks loading, not rendering or browser interaction.
  const previousDocument = globalThis.document;
  try {
    globalThis.document = { createElement: () => ({}) };
    const mod = await import(`data:text/javascript;base64,${Buffer.from(loaded.code).toString("base64")}`);
    assert.equal(typeof mod.default, "function");
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
  assert.deepEqual(request.webCard, { toolCallId: "form-call" });
  await wrapper.send({ type: "custom_ui_result", id: request.id, value: { answers: { confirm: false, multi: [] }, notes: {}, skipped: ["optional"] } });
  await waitFor(() => !wrapper.isRunning());
  assert.deepEqual(result(wrapper).details, { answers: { confirm: false, multi: [] }, notes: {}, skipped: ["optional"] });
});
test("host rejects 128 Ki + 1 without closing the request, then accepts a valid 128 Ki result", async t => {
  const { wrapper, request } = await ask(t, capacityQuestions);
  const limit = 128 * 1024;
  const oversized = capacityResult(limit + 1);
  await wrapper.send({ type: "custom_ui_result", id: request.id, value: oversized });
  assert.equal(wrapper.isRunning(), true);
  assert.equal(result(wrapper), undefined);
  const accepted = capacityResult(limit);
  assert.ok(Buffer.byteLength(JSON.stringify(accepted)) > limit, "the limit counts UTF-16, not UTF-8");
  await wrapper.send({ type: "custom_ui_result", id: request.id, value: accepted });
  await waitFor(() => !wrapper.isRunning());
  assert.deepEqual(result(wrapper).details, accepted);
});
test("forged card answers fail validation rather than granting permission", async t => {
  const { wrapper, request } = await ask(t);
  await wrapper.send({ type: "custom_ui_result", id: request.id, value: { answers: { confirm: "yes", multi: [] }, notes: {}, skipped: ["optional"] } });
  await waitFor(() => !wrapper.isRunning());
  assert.equal(result(wrapper).isError, true);
  assert.equal(result(wrapper).details?.answers, undefined);
});
test("card cancel, fallback Close (Esc) and Stop never open a second questionnaire", async t => {
  for (const type of ["custom_ui_result", "extension_ui_input", "abort"]) {
    const { wrapper, request, requests } = await ask(t);
    const command = type === "extension_ui_input" ? { type, id: request.id, data: "\x1b" }
      : type === "abort" ? { type } : { type, id: request.id };
    await wrapper.send(command);
    await waitFor(() => !wrapper.isRunning());
    assert.equal(requests.length, 1, type);
    if (type !== "abort") {
      assert.deepEqual(result(wrapper).details.answers, {});
      assert.match(result(wrapper).content[0].text, /取消整组/);
    }
  }
});

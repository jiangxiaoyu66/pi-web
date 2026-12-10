import { test } from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { capacityQuestions, capacityResult } from "./__fixtures__/question-form-capacity.mjs";
const jiti = createJiti(import.meta.url);
const { validateQuestionForm, validateQuestionResult } = await jiti.import("../extensions/ask-user-form/protocol.ts");
const extension = await jiti.import("../extensions/ask-user-form/index.ts");
const form = {
  version: 1, mode: "form", title: "测试 **Markdown**\n普通换行",
  questions: [
    { id: "single", title: "单选", type: "select", options: ["a", "b"], allowOther: false },
    { id: "multi", title: "多选", type: "multiselect", options: ["a", "b"] },
    { id: "confirm", title: "明确授权", type: "confirm" },
    { id: "input", title: "输入", type: "input" },
    { id: "editor", title: "编辑", type: "editor" },
  ],
};
const result = (answers = {}, skipped = form.questions.filter(q => !Object.hasOwn(answers, q.id)).map(q => q.id)) => ({ answers, notes: {}, skipped });
function register() {
  const tools = [], events = [];
  extension.default({ events: { emit: (...args) => events.push(args) }, registerCommand() {}, registerTool: tool => tools.push(tool) });
  return { tool: tools[0], tools, events };
}
const context = overrides => ({ hasUI: true, mode: "tui", ui: { notify() {} }, ...overrides });
test("form validation preserves Markdown, newlines, all types and both modes", () => {
  assert.deepEqual(validateQuestionForm(form), form);
  assert.deepEqual(validateQuestionForm({ ...form, mode: "wizard" }).questions, form.questions);
});
test("question validation rejects invalid fields, duplicate/unsafe ids and invalid choices", () => {
  for (const invalid of [
    { ...form, mode: "auto" }, { ...form, questions: [] },
    { ...form, questions: [form.questions[0], form.questions[0]] },
    ...["__proto__", "constructor", "prototype", "x".repeat(129)].map(id => ({ ...form, questions: [{ ...form.questions[0], id }] })),
    ...[["a", "a"], ["a", " "]].map(options => ({ ...form, questions: [{ ...form.questions[0], options }] })),
    { ...form, questions: [{ ...form.questions[0], required: "yes" }] },
  ]) assert.throws(() => validateQuestionForm(invalid));
});
test("one through eight questions accepted; zero and nine refused", () => {
  for (const n of [0, 1, 8, 9]) {
    const value = { ...form, questions: Array.from({ length: n }, (_, i) => ({ ...form.questions[2], id: `q${i}` })) };
    if (n === 1 || n === 8) assert.equal(validateQuestionForm(value).questions.length, n);
    else assert.throws(() => validateQuestionForm(value));
  }
});
test("false and explicit empty multi-select are answers, not skipped", () => {
  const value = result({ single: "a", multi: [], confirm: false, input: "hello", editor: "line 1\nline 2" });
  assert.deepEqual(validateQuestionResult(form, value), value);
});
test("the domain independently accepts exactly 128 Ki of serialized JSON and rejects one more unit", () => {
  const largeForm = { ...form, questions: capacityQuestions };
  const exact = capacityResult(128 * 1024);
  assert.deepEqual(validateQuestionResult(largeForm, exact), exact);
  assert.throws(() => validateQuestionResult(largeForm, capacityResult(128 * 1024 + 1)), /128 Ki/);
});
test("allowOther permits one custom value, never duplicate or multiple unlisted choices", () => {
  assert.deepEqual(validateQuestionResult(form, result({ multi: ["a", "custom"] })).answers.multi, ["a", "custom"]);
  for (const answers of [{ single: "custom" }, { multi: ["a", "a"] }, { multi: ["custom 1", "custom 2"] }]) assert.throws(() => validateQuestionResult(form, result(answers)));
  const restricted = { ...form, questions: form.questions.map(q => ({ ...q, allowOther: false })) };
  assert.throws(() => validateQuestionResult(restricted, result({ multi: ["custom"] })));
});
test("missing, conflicting, foreign, oversized answers and nonempty notes are refused", () => {
  for (const invalid of [result({}, []), result({ confirm: true }, form.questions.map(q => q.id)), result({ unknown: "x" }), { ...result(), skipped: [...result().skipped, "input"] }, { ...result(), notes: { input: "unexpected" } }, result({ confirm: "yes" }), result({ input: " " })]) assert.throws(() => validateQuestionResult(form, invalid));
  assert.throws(() => validateQuestionResult(form, result({ input: "x".repeat(140000) })), /总长度/);
  assert.throws(() => validateQuestionResult({ ...form, questions: form.questions.map(q => ({ ...q, required: true })) }, result()));
});
test("only ask_user_form registers an official card; ask_user_web is untouched", () => {
  const { tools, events } = register();
  assert.deepEqual(tools.map(t => t.name), ["ask_user_form"]);
  assert.deepEqual(events, [["pi-web/v1/tool-card", { tool: "ask_user_form", entry: "./web/card.mjs" }]]);
});
test("headless execution never invents an answer or opens UI", async () => {
  const { tool } = register();
  const response = await tool.execute("test", { questions: form.questions }, undefined, undefined, context({ hasUI: false }));
  assert.equal(response.details.headless, true);
  assert.deepEqual(response.details.answers, {});
  assert.deepEqual(response.details.skipped, form.questions.map(q => q.id));
});
test("tui capability opens custom, claims synchronously, and validates the card result", async () => {
  const { tool, events } = register();
  const ctx = context({ ui: { custom(factory) {
    return new Promise(resolve => {
      const component = factory({}, {}, {}, resolve);
      assert.deepEqual(events.at(-1), ["pi-web/v1/claim-ui", { toolCallId: "call" }]);
      assert.ok(component.render().join("\n").includes("共 5 题"));
      resolve(result({ confirm: false }));
    });
  } } });
  const response = await tool.execute("call", { mode: "wizard", questions: form.questions }, undefined, undefined, ctx);
  assert.equal(response.details.answers.confirm, false);
  await assert.rejects(extension.askNativeQuestions(form, context({ ui: { custom: async factory => { factory({}, {}, {}, () => {}); return result({ confirm: "yes" }); } } })), /是或否/);
});
test("an opened cancellation differs from a submitted group of skips and never falls back", async () => {
  const { tool } = register();
  let legacy = 0;
  const ctx = context({ ui: { select() { legacy++; }, custom(factory) { return new Promise(resolve => factory({}, {}, {}, resolve).handleInput("\x03")); } } });
  const cancelled = await tool.execute("call", { questions: form.questions }, undefined, undefined, ctx);
  assert.match(cancelled.content[0].text, /取消整组/);
  assert.equal(legacy, 0);
  assert.deepEqual(cancelled.details, result());
});
test("unsupported custom and explicit C allow compatibility; Stop never opens another questionnaire", async () => {
  assert.equal(await extension.askNativeQuestions(form, context({ ui: { custom: async () => undefined } })), "compatibility");
  const ctx = context({ ui: { custom(factory) { return new Promise(resolve => factory({}, {}, {}, resolve).handleInput("c")); } } });
  assert.equal(await extension.askNativeQuestions(form, ctx), "compatibility");
  await assert.rejects(extension.askNativeQuestions(form, context({ ui: { custom: async () => { throw new Error("stopped"); } } })), /stopped/);
  const { tool } = register();
  const abort = new AbortController(); let legacy = 0;
  await assert.rejects(tool.execute("call", { questions: form.questions }, abort.signal, undefined, context({ ui: {
    custom(factory) { factory({}, {}, {}, () => {}); abort.abort(); return Promise.resolve(undefined); },
    select() { legacy++; },
  } })), /abort/i);
  assert.equal(legacy, 0);
});
test("ordinary RPC uses standard dialogs; confirm false and cancellation stay distinct", async () => {
  const { tool } = register(); const questions = [form.questions[2]];
  const no = await tool.execute("call", { questions }, undefined, undefined, context({ mode: "rpc", ui: { select: async () => "否" } }));
  assert.deepEqual(no.details, { answers: { confirm: false }, notes: {}, skipped: [] });
  const cancelled = await extension.askLegacyQuestions({ ...form, questions }, context({ ui: { select: async () => undefined } }));
  assert.deepEqual(cancelled, { answers: {}, notes: {}, skipped: ["confirm"] });
});

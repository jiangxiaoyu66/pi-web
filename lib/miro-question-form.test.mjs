import { test } from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url);
const protocol = await jiti.import("../extensions/ask-user-form/protocol.ts");
const { encodeQuestionFrame, parseQuestionFrame, encodeQuestionResponse, parseQuestionResponse, validateQuestionForm, validateQuestionResult } = protocol;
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
function result(answers = {}, skipped = form.questions.filter(q => !Object.hasOwn(answers, q.id)).map(q => q.id)) {
  return { answers, notes: {}, skipped };
}
test("private frame round-trips markdown/newlines/control bytes without changing UI API", () => {
  const value = { ...form, title: "x\x07\x1b\n**bold**" };
  const frame = encodeQuestionFrame(value);
  assert.equal(frame.split("\x07").length, 2);
  assert.deepEqual(parseQuestionFrame([frame, "fallback"]), value);
});
test("unknown/malformed/oversized frames and ordinary ANSI are not interpreted", () => {
  assert.equal(parseQuestionFrame(["普通扩展输出"]), null);
  assert.equal(parseQuestionFrame([encodeQuestionFrame(form).replace('"version":1', '"version":2')]), null);
  assert.equal(parseQuestionFrame([protocol.QUESTION_FRAME_PREFIX + "{}\x07"]), null);
  assert.equal(parseQuestionFrame([protocol.QUESTION_FRAME_PREFIX + "x".repeat(140000) + "\x07"]), null);
});
test("question validation rejects duplicate ids/options, unsafe ids, empty labels, and invalid modes", () => {
  for (const invalid of [
    { ...form, mode: "auto" },
    { ...form, questions: [] },
    { ...form, questions: [form.questions[0], form.questions[0]] },
    { ...form, questions: [{ ...form.questions[0], id: "__proto__" }] },
    { ...form, questions: [{ ...form.questions[0], options: ["a", "a"] }] },
    { ...form, questions: [{ ...form.questions[0], options: ["a", " "] }] },
  ]) assert.throws(() => validateQuestionForm(invalid));
});
test("false and explicit empty multi-select are answers, not skipped", () => {
  const value = result({ single: "a", multi: [], confirm: false, input: "hello", editor: "line 1\nline 2" });
  assert.deepEqual(validateQuestionResult(form, value), value);
  assert.deepEqual(parseQuestionResponse(form, encodeQuestionResponse(value)), value);
});
test("other is a string/array item, single choice disallows unlisted values when configured", () => {
  assert.deepEqual(validateQuestionResult(form, result({ multi: ["a", "custom"] })).answers.multi, ["a", "custom"]);
  assert.throws(() => validateQuestionResult(form, result({ single: "custom" })));
  assert.throws(() => validateQuestionResult(form, result({ multi: ["a", "a"] })));
  assert.throws(() => validateQuestionResult(form, result({ multi: ["custom 1", "custom 2"] })));
  const restricted = { ...form, questions: form.questions.map(q => ({ ...q, allowOther: false })) };
  assert.throws(() => validateQuestionResult(restricted, result({ multi: ["custom"] })));
});
test("no missing, conflicting or foreign answers, notes or skipped ids accepted", () => {
  for (const invalid of [
    result({}, []), result({ confirm: true }, form.questions.map(q => q.id)),
    result({ unknown: "x" }), { ...result(), skipped: [...result().skipped, "input"] },
    { ...result(), notes: { input: "unexpected" } }, result({ confirm: "yes" }),
    result({ input: " " }),
  ]) assert.throws(() => validateQuestionResult(form, invalid));
  assert.throws(() => validateQuestionResult(form, result({ input: "x".repeat(140000) })), /总长度/);
  const required = { ...form, questions: form.questions.map(q => ({ ...q, required: true })) };
  assert.throws(() => validateQuestionResult(required, result()));
});

const extension = await jiti.import("../extensions/ask-user-form/index.ts");
function context(overrides = {}) {
  return { hasUI: true, mode: "rpc", ui: { notify() {} }, ...overrides };
}
test("new registration leaves ask_user_web untouched and advertises selectable modes", () => {
  const tools = [];
  extension.default({ registerCommand() {}, registerTool(tool) { tools.push(tool); } });
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, "ask_user_form");
  assert.match(tools[0].description, /wizard/);
});
test("headless execute does not invent answers or open UI", async () => {
  let tool;
  extension.default({ registerCommand() {}, registerTool(value) { tool = value; } });
  const response = await tool.execute("test", { questions: form.questions }, new AbortController().signal, undefined, context({ hasUI: false }));
  assert.equal(response.details.headless, true);
  assert.deepEqual(response.details.answers, {});
  assert.deepEqual(response.details.skipped, form.questions.map(q => q.id));
});
test("execute routes the AI-selected wizard mode into the native frame", async () => {
  let tool;
  let observed;
  extension.default({ registerCommand() {}, registerTool(value) { tool = value; } });
  const ctx = context({ ui: { custom(factory) {
    return new Promise(resolve => {
      const component = factory({}, {}, {}, resolve);
      observed = parseQuestionFrame(component.render());
      component.handleInput(encodeQuestionResponse(result({ confirm: false })));
    });
  } } });
  const response = await tool.execute("test", { mode: "wizard", questions: form.questions }, new AbortController().signal, undefined, ctx);
  assert.equal(observed.mode, "wizard");
  assert.equal(response.details.answers.confirm, false);
});
test("custom request submits only validated result, then settles once", async () => {
  let component;
  let calls = 0;
  const ctx = context({ ui: { notify() {}, custom(factory) {
    return new Promise(resolve => {
      component = factory({ requestRender() {} }, {}, {}, value => { calls++; resolve(value); });
    });
  } } });
  const pending = extension.askNativeQuestions(form, ctx);
  assert.deepEqual(parseQuestionFrame(component.render()), form);
  component.handleInput(encodeQuestionResponse(result({ confirm: "yes" })));
  assert.equal(calls, 0);
  component.handleInput(encodeQuestionResponse(result({ confirm: false, multi: ["b", "other"] })));
  component.handleInput("\x03");
  assert.equal((await pending).answers.confirm, false);
  assert.equal(calls, 1);
});
test("unsupported custom falls back, opened cancellation does not", async () => {
  assert.equal(await extension.askNativeQuestions(form, context({ ui: { custom: async () => undefined } })), "compatibility");
  const cancelled = context({ ui: { custom(factory) {
    return new Promise(resolve => factory({}, {}, {}, resolve).handleInput("\x03"));
  } } });
  assert.equal(await extension.askNativeQuestions(form, cancelled), undefined);
});
test("Stop exceptions propagate instead of opening compatibility dialogs", async () => {
  const ctx = context({ ui: { custom: async () => { throw new Error("stopped"); } } });
  await assert.rejects(extension.askNativeQuestions(form, ctx), /stopped/);
});
test("standard compatibility confirms distinguish false from cancellation", async () => {
  const confirmForm = { ...form, questions: [form.questions[2]] };
  const no = await extension.askLegacyQuestions(confirmForm, context({ ui: { select: async () => "否" } }));
  assert.deepEqual(no, { answers: { confirm: false }, notes: {}, skipped: [] });
  const cancel = await extension.askLegacyQuestions(confirmForm, context({ ui: { select: async () => undefined } }));
  assert.deepEqual(cancel, { answers: {}, notes: {}, skipped: ["confirm"] });
});

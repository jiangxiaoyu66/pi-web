import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { Script } from "node:vm";
import { createJiti } from "jiti";
import { capacityQuestions, capacityResult } from "../lib/__fixtures__/question-form-capacity.mjs";

const text = readFileSync(new URL("../extensions/ask-user-form/web/MiroQuestionForm.tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("MiroQuestionForm.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let otherInput;
let header;
let footer;
let answerFunction;
let submitFunction;
let modeButtons = [];
function visit(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "answer") answerFunction = node;
  if (ts.isFunctionDeclaration(node) && node.name?.text === "submit") submitFunction = node;
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "button" && node.openingElement.attributes.properties.some(attr => ts.isJsxAttribute(attr) && attr.name.getText(source) === "aria-pressed")) modeButtons.push(node);
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === "input"
    && node.attributes.properties.some(attr => ts.isJsxAttribute(attr) && attr.name.getText(source) === "aria-label" && attr.initializer?.getText(source) === '"自定义答案"')) otherInput = node;
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "header") header = node;
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "footer") footer = node;
  ts.forEachChild(node, visit);
}
visit(source);
function attribute(name) {
  return otherInput.attributes.properties.find(attr => ts.isJsxAttribute(attr) && attr.name.getText(source) === name)?.initializer;
}
function handler(name, question, update) {
  const expression = attribute(name).expression.getText(source);
  const js = ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function("question", "update", `return ${js}`)(question, update);
}
test("focusing Other selects it and clears the previous single choice without discarding typed text", () => {
  let draft = { selected: [1], other: false, none: true, otherText: "之前的自填内容" };
  handler("onFocus", { id: "q", type: "select" }, (id, patch) => {
    assert.equal(id, "q"); draft = { ...draft, ...patch };
  })();
  assert.deepEqual(draft, { selected: [], other: true, none: false, otherText: "之前的自填内容" });
  assert.equal(attribute("disabled").expression.getText(source), "submitted", "the field must be focusable before Other is checked");
});
test("focusing multi-select Other preserves selected options; typing also selects Other", () => {
  let draft = { selected: [0, 2], other: false, none: false };
  const update = (_, patch) => { draft = { ...draft, ...patch }; };
  handler("onFocus", { id: "q", type: "multiselect" }, update)();
  assert.deepEqual(draft.selected, [0, 2]);
  assert.equal(draft.other, true);
  handler("onChange", { id: "q", type: "multiselect" }, update)({ target: { value: "新自填" } });
  assert.equal(draft.otherText, "新自填");
  assert.equal(draft.other, true);
});
test("collapsed form preserves the original pending/title/summary/expand bar styling", () => {
  assert.match(text, /className="collapsed-title"/);
  assert.match(text, /className="collapsed-progress"/);
  assert.match(text, /aria-label=\{`展开问题表单，已答/);
  assert.match(text, /\.collapsed \{[^}]*width: min\(560px, 100%\)/);
  assert.match(text, /className="collapsed-label">待回答/);
  assert.match(text, /className="collapsed-expand">展开/);
  assert.match(text, /\.collapsed \{[^}]*box-shadow: 0 12px 32px rgba\(0,0,0,\.18\)/);
});
test("header uses two compact icon controls; cancellation is in the footer and clear/skip is absent", () => {
  const markup = header.getText(source);
  assert.equal((markup.match(/className="icon-button"/g) ?? []).length, 2);
  assert.equal((markup.match(/<svg /g) ?? []).length, 2);
  assert.match(markup, /aria-label=\{expanded \? "还原" : "放大"\}/);
  assert.match(markup, /aria-label="收起"/);
  assert.doesNotMatch(markup, /onClick=\{onCancel\}/);
  assert.match(footer.getText(source), /onClick=\{onCancel\}>取消/);
  assert.doesNotMatch(text, /跳过／清空答案/);
  assert.match(text, /\.header-actions \.icon-button \{[^}]*width: 28px; height: 28px/);
});

test("cancel and submit share a right-aligned action group while wizard navigation stays before it", () => {
  const groups = footer.children.filter(ts.isJsxElement);
  const actions = groups.find(node => node.openingElement.attributes.properties.some(attr => ts.isJsxAttribute(attr) && attr.name.getText(source) === "className" && attr.initializer?.text === "actions footer-actions"));
  assert.ok(actions);
  const buttons = actions.children.filter(node => ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "button");
  assert.equal(buttons.length, 2);
  assert.match(buttons[0].getText(source), /onClick=\{onCancel\}>取消/);
  assert.match(buttons[1].getText(source), /className="submit"/);
  assert.equal(groups.length, 1, "the cancel button must not remain outside its action group");
  assert.ok(footer.getText(source).indexOf('mode === "wizard"') < footer.getText(source).indexOf('className="actions footer-actions"'));
  assert.match(text, /\.footer-actions \{ margin-left: auto; \}/);
  assert.doesNotMatch(text, /button\.submit \{[^}]*margin-left: auto/);
});

function answersFor(form, drafts) {
  const code = ts.transpileModule(`(${answerFunction.getText(source)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Script(code).runInNewContext({ form, drafts });
}
test("answer projection distinguishes false, explicit empty multiselect, skipped and multiline drafts", () => {
  const form = { questions: [
    { id: "c", type: "confirm" }, { id: "m", type: "multiselect", options: ["a", "b"] },
    { id: "e", type: "editor" }, { id: "s", type: "select", options: ["a", "b"] },
  ] };
  const drafts = { c: { confirmed: false }, m: { none: true }, e: { text: "first\nsecond" }, s: { other: true, otherText: "custom" } };
  const answer = answersFor(form, drafts);
  assert.equal(answer(0), false);
  assert.equal(JSON.stringify(answer(1)), "[]");
  assert.equal(answer(2), "first\nsecond");
  assert.equal(answer(3), "custom");
  assert.equal(answersFor(form, {})(0), undefined);
  assert.equal(answersFor(form, {})(1), undefined);
});
test("the real submit handler leaves oversized drafts editable and sends after correction", async () => {
  const { validateQuestionResult } = await createJiti(import.meta.url).import("../extensions/ask-user-form/protocol.ts");
  const limit = 128 * 1024;
  const form = { version: 1, mode: "wizard", questions: capacityQuestions };
  const drafts = Object.fromEntries(Object.entries(capacityResult(limit + 1).answers).map(([id, text]) => [id, { text }]));
  const before = JSON.stringify(drafts);
  const sent = [], errors = [], submitted = [];
  const sentRef = { current: false };
  const code = ts.transpileModule(`(${submitFunction.getText(source)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const submit = new Script(code).runInNewContext({ form, drafts, sentRef, answer: answersFor(form, drafts), validateQuestionResult,
    Error, onSubmit: value => sent.push(value), setErrors() {}, setError: error => errors.push(error),
    setSubmitted: value => submitted.push(value), requestAnimationFrame() {},
  });
  submit();
  assert.match(errors.at(-1), /128 Ki/);
  assert.deepEqual(submitted, [false]);
  assert.equal(sentRef.current, false);
  assert.deepEqual(sent, []);
  assert.equal(JSON.stringify(drafts), before);
  drafts.q7.text = drafts.q7.text.slice(0, -1);
  submit();
  assert.equal(sentRef.current, true);
  assert.deepEqual(sent, [capacityResult(limit)]);
});

test("both mode controls change only mode, preserving all draft values", () => {
  let mode = "form";
  const drafts = { q: { text: "retained\ntext", otherText: "other", confirmed: false } };
  const before = JSON.stringify(drafts);
  for (const button of modeButtons) {
    const attr = button.openingElement.attributes.properties.find(attr => ts.isJsxAttribute(attr) && attr.name.getText(source) === "onClick");
    const code = ts.transpileModule(`(${attr.initializer.expression.getText(source)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    new Script(code).runInNewContext({ setMode: value => { mode = value; } })();
  }
  assert.equal(modeButtons.length, 2);
  assert.equal(mode, "wizard");
  assert.equal(JSON.stringify(drafts), before);
});

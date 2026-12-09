import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const text = readFileSync(new URL("./MiroQuestionForm.tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("MiroQuestionForm.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let otherInput;
let header;
let footer;
function visit(node) {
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

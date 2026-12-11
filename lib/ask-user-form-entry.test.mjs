import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Script } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { createJiti } from "jiti";
import { capacityQuestions, capacityResult } from "./__fixtures__/question-form-capacity.mjs";
const require = createRequire(import.meta.url);
const jiti = createJiti(import.meta.url);
const protocol = await jiti.import("../extensions/ask-user-form/protocol.ts");
const cardJson = await jiti.import("../extensions/ask-user-form/web/card-json.ts");
const source = readFileSync(new URL("../extensions/ask-user-form/web/entry.tsx", import.meta.url), "utf8");
function load(fill = false) {
  const rendered = []; let disposed = false;
  const styles = [];
  const document = {
    documentElement: { classList: { contains: name => name === "fill" && fill } },
    createElement: () => ({ textContent: "", remove() { styles.splice(styles.indexOf(this), 1); } }),
    head: { appendChild: style => styles.push(style) },
  };
  const exports = {};
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  new Script(code).runInNewContext({ exports, document, require(name) {
    if (name === "react-dom/client") return { createRoot: () => ({ render: value => rendered.push(value), unmount: () => { disposed = true; } }) };
    if (name.endsWith("MiroQuestionForm")) return { MiroQuestionForm() {} };
    if (name === "../protocol") return protocol;
    if (name.endsWith("/card-json")) return cardJson;
    return require(name);
  } });
  return { start: exports.default, rendered, styles, disposed: () => disposed };
}
test("streaming arguments do not fail the card; waiting mounts the complete wizard", () => {
  const h = load(); const sent = [];
  const base = { el: {}, waiting: false, tool: { args: undefined, status: "running" }, done: value => { sent.push(value); return true; }, cancel() {} };
  const card = h.start(base);
  assert.equal(h.rendered.length, 1);
  const args = { mode: "wizard", questions: [{ id: "q", title: "Q", type: "confirm" }] };
  card.update({ ...base, waiting: true, tool: { args, status: "running" } });
  const form = h.rendered.at(-1);
  assert.equal(form.props.inline, true);
  assert.equal(form.props.form.mode, "wizard");
  const value = { answers: { q: false }, notes: {}, skipped: [] };
  form.props.onSubmit(value);
  assert.equal(sent[0], value);
  card.dispose(); assert.equal(h.disposed(), true);
});
test("filled command cards suppress the inner title and dispose their layout style", () => {
  const h = load(true);
  const card = h.start({ el: {}, waiting: true, props: { title: "Questionnaire", questions: [{ id: "q", title: "Q", type: "confirm" }] }, done() {}, cancel() {} });
  assert.equal(h.rendered.at(-1).props.fill, true);
  assert.equal(h.rendered.at(-1).props.showTitle, false);
  assert.equal(h.styles.length, 1);
  assert.match(h.styles[0].textContent, /html.fill #card \{ height: 100%/);
  card.dispose();
  assert.equal(h.styles.length, 0);
  assert.equal(h.disposed(), true);
});
test("oversized answers fail visibly without truncation, submission or invented consent", () => {
  const h = load(); const sent = [];
  h.start({ el: {}, waiting: true, tool: { args: { questions: capacityQuestions } }, done(value) { sent.push(value); return true; } });
  const submit = h.rendered.at(-1).props.onSubmit;
  const value = capacityResult(128 * 1024 + 1);
  const draftBefore = JSON.stringify(value);
  assert.throws(() => submit(value), /128 Ki/);
  assert.deepEqual(sent, []);
  assert.equal(JSON.stringify(value), draftBefore);
  value.answers.q7 = value.answers.q7.slice(0, -1);
  submit(value);
  assert.deepEqual(sent, [capacityResult(128 * 1024)]);
});

import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Script, createContext } from "node:vm";
import ts from "typescript";
const require = createRequire(import.meta.url);
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const text = readFileSync(new URL("./ChatWindow.tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("ChatWindow.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const nodes = [];
function visit(node) { nodes.push(node); ts.forEachChild(node, visit); }
visit(source);
const process = nodes.find((n) => ts.isFunctionDeclaration(n) && n.name?.text === "ProcessDetailsGroup");
const compiled = ts.transpileModule(`${process.getText(source)}\nexports.ProcessDetailsGroup = ProcessDetailsGroup;`, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }).outputText;
const output = {};
new Function("require", "exports", "useState", "useLayoutEffect", "formatTurnDuration", "cacheMissSummaryText", "TRANSCRIPT_NOTICE_WARNING_COLOR", compiled)(require, output, (v) => [v, () => {}], () => {}, () => "1m", () => "", "orange");

test("process details no longer duplicate the finished turn's skill action", () => {
  const html = renderToStaticMarkup(React.createElement(output.ProcessDetailsGroup, { messageCount: 3, toolCallCount: 2, t: (s) => s }, "Details"));
  assert.doesNotMatch(html, /data-turn-skills/);
  assert.doesNotMatch(html, /<button[^>]*>(?:(?!<\/button>)[\s\S])*<button/);
  assert.match(text, /turnSkillsAction: skillsAction/);
});

const messageSource = ts.createSourceFile("MessageView.tsx", readFileSync(new URL("./MessageView.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let usageExpression;
function findUsage(node) {
  if (ts.isJsxExpression(node) && node.getText(messageSource).startsWith("{(stats.length > 0 || turnSkillsAction)")) usageExpression = node;
  ts.forEachChild(node, findUsage);
}
findUsage(messageSource);
assert.ok(usageExpression, "the actual assistant footer supplies the turn skill action");
const usageOutput = {};
const usageCompiled = ts.transpileModule(`function Footer({ stats, isStreaming, turnSkillsAction }) { return <>${usageExpression.getText(messageSource)}</>; } exports.Footer = Footer;`, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }).outputText;
new Function("require", "exports", "Fragment", "UsagePart", usageCompiled)(require, usageOutput, React.Fragment, ({ part }) => React.createElement("span", null, part));

test("finished skills share the Token/cost footer, including when usage counts are empty", () => {
  const turnSkillsAction = React.createElement("button", { "data-turn-skills": "u" }, "Skills read · 2");
  const render = (stats, isStreaming = false) => renderToStaticMarkup(React.createElement(usageOutput.Footer, { stats, isStreaming, turnSkillsAction }));
  const html = render(["↑100", "$0.01"]);
  assert.match(html, /↑100[\s\S]*\$0\.01[\s\S]*<span>·<\/span><button data-turn-skills="u">Skills read · 2<\/button>/);
  assert.match(render([]), /<button data-turn-skills="u">Skills read · 2<\/button>/);
  assert.doesNotMatch(render([]), /<span>·<\/span>/);
  assert.equal(render(["↑100"], true), "");
  assert.doesNotMatch(html, /<button[^>]*>(?:(?!<\/button>)[\s\S])*<button/);
});

const locateEffect = nodes.find((node) => ts.isCallExpression(node) && node.expression.getText(source) === "useEffect" && node.arguments[0]?.getText(source).includes("Ordinary search keeps its one-page budget"));
const locate = new Script(ts.transpileModule(`(${locateEffect.arguments[0].getText(source)})`, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText);
async function search(loadEarlier) {
  const calls = [];
  let target = null;
  const context = createContext({
    searchTarget: { sessionId: "s", entryId: "read-entry", loadEarlier }, loading: false, sessionBusy: false,
    AbortController, searchHistoryRef: { current: { entryIds: [], hasEarlierMessages: true, historyCursor: "page1" } },
    loadingOlderRef: { current: false }, scrollContainerRef: { current: null }, prevScrollDistanceRef: { current: null },
    loadOlderPage: async (_s, before) => { calls.push(before); return before === "page1" ? { entryIds: ["other"], hasMore: true, oldestEntryId: "page2" } : { entryIds: ["read-entry"], hasMore: false, oldestEntryId: "page3" }; },
    onSearchTargetHandled: () => {}, setVisibleCount: () => {}, setPendingSearchScroll: (value) => { target = value; },
  });
  locate.runInContext(context)();
  await new Promise((resolve) => setImmediate(resolve));
  return { calls, target, loading: context.loadingOlderRef.current };
}
test("skill jumps can load multiple older pages while normal search keeps its budget", async () => {
  const skill = await search(true);
  assert.deepEqual(skill.calls, ["page1", "page2"]);
  assert.equal(skill.target.entryId, "read-entry");
  assert.equal(skill.loading, false);
  const normal = await search(false);
  assert.deepEqual(normal.calls, ["page1"]);
  assert.equal(normal.target, null);
});

test("the toolbar handles a fresh composer with no skill snapshot", () => {
  const shell = ts.createSourceFile("AppShell.tsx", readFileSync(new URL("./AppShell.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declarations = [];
  function scan(n) { if (ts.isVariableDeclaration(n)) declarations.push(n); ts.forEachChild(n, scan); }
  scan(shell);
  const expr = declarations.find((n) => n.name.getText(shell) === "skillReads").initializer;
  const script = new Script(ts.transpileModule(`(${expr.getText(shell)})`, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText);
  assert.equal(script.runInNewContext({ skillReadsState: null, selectedSession: null }).length, 0);
  assert.equal(script.runInNewContext({ skillReadsState: { sessionId: "old", reads: [1] }, selectedSession: { id: "new" } }).length, 0);
});

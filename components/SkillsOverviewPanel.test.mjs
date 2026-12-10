import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { createJiti } = require("jiti");
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const tree = await jiti.import("../lib/skill-tree.ts");
const source = readFileSync(new URL("./SkillsOverviewPanel.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/skills-overview.css", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 } }).outputText;
const loaded = { exports: {} };
const mockRequire = (id) => {
  if (id.endsWith(".css")) return {};
  if (id === "@/lib/skill-tree") return tree;
  if (id === "@/hooks/useI18n") return { useI18n: () => ({ t: (key, params) => `${key}${params ? `:${JSON.stringify(params)}` : ""}` }) };
  if (id === "@/lib/frontmatter") return { parseFrontmatter: () => { throw new Error("Content is not fetched during static rendering"); } };
  if (id === "@/lib/fetch-json") return {};
  if (id === "./MarkdownBody") return { MarkdownBody: () => null };
  if (id === "./OpenInEditor") return { OpenInEditorButton: ({ target }) => React.createElement("span", { "data-editor-path": target.path }) };
  return require(id);
};
new Function("require", "module", "exports", compiled)(mockRequire, loaded, loaded.exports);
const { skillOverviewRecords, skillOverviewTree, SkillsOverviewPanel } = loaded.exports;
const skill = (name, root = "/opt/skills", scope = "global", kind = "local") => ({
  name, description: "Review a document", filePath: `${root}/${name}/SKILL.md`, baseDir: `${root}/${name}`, disableModelInvocation: false,
  sourceInfo: { scope: scope === "global" ? "user" : scope },
  grouping: { scope, kind, sourceKey: root, sourceLabel: kind === "plugin" ? "example-plugin" : root, rootKey: root, directorySegments: ["Writing"] },
});
const read = (filePath, turnEntryId = "turn-a", turnNumber = 1, toolCallId = "read-a") => ({ filePath, turnEntryId, turnNumber, toolCallId, entryId: toolCallId });
const a = skill("review");
const b = skill("draft");
const reads = [read(a.filePath), read(a.filePath, "turn-a", 1, "read-b"), read(a.filePath, "turn-b", 2, "read-c"), read("/old/skill/SKILL.md")];

test("session paths are unique while repeated read records are preserved", () => {
  const records = skillOverviewRecords([a, a, b], reads, "session");
  assert.deepEqual(records.available.map((s) => s.filePath), [a.filePath]);
  assert.deepEqual(records.historicalPaths, ["/old/skill/SKILL.md"]);
  assert.equal(reads.length, 4);
});

test("turn filtering uses entry identity rather than only turn numbers", () => {
  const records = skillOverviewRecords([a, b], reads, "turn", "turn-b");
  assert.deepEqual(records.available, [a]);
  assert.deepEqual(records.historicalPaths, []);
  assert.deepEqual(skillOverviewRecords([a], reads, "turn", "missing").available, []);
});

test("all view includes available unread skills and independent historical paths", () => {
  assert.deepEqual(skillOverviewRecords([a, b], reads, "all"), { available: [a, b], historicalPaths: ["/old/skill/SKILL.md"] });
});

test("one local root is flattened without inventing directory labels", () => {
  const [scope] = skillOverviewTree([a, b]);
  assert.equal(scope.children[0].type, "directory");
  assert.equal(scope.children[0].label, "Writing");
  assert.equal(scope.skills.length, 2);
  assert.equal(scope.children[0].leaves.length, 2);
});

test("multiple actual roots and plugin source identities stay distinguishable", () => {
  const [scope] = skillOverviewTree([a, skill("other", "/srv/skills"), skill("plugin", "/opt/plugin", "global", "plugin")]);
  assert.deepEqual(scope.children.map((node) => node.label), ["/opt/skills", "/srv/skills", "example-plugin"]);
  assert.ok(scope.children.every((node) => node.type === "source"));
});

test("unknown source metadata is not promoted to global scope", () => {
  const unknown = { ...a, grouping: undefined, sourceInfo: { scope: "temporary" } };
  assert.equal(skillOverviewTree([unknown])[0].scope, "path");
});

function render(overrides = {}) {
  return renderToStaticMarkup(React.createElement(SkillsOverviewPanel, { cwd: "/workspace", reads, onShowSession() {}, onJumpToRead() {}, onClose() {}, ...overrides }));
}

test("static loading view preserves history and every individual read jump", () => {
  const html = render();
  assert.match(html, /skillOverview.loading/);
  assert.match(html, /skillOverview.history/);
  assert.match(html, /data-editor-path="\/opt\/skills\/review\/SKILL.md"/);
  assert.match(html, /skillOverview.readCount:\{&quot;count&quot;:3\}/);
  assert.equal((html.match(/skillOverview.jumpToRead/g) ?? []).length, 3);
  assert.match(html, /skillOverview.search/);
  assert.match(html, /skillOverview.source/);
  assert.match(html, /aria-busy="true"/);
});

test("turn entry adds a third view and limits its tree to that turn", () => {
  const html = render({ turnEntryId: "turn-b" });
  assert.match(html, /skillOverview.turn/);
  assert.doesNotMatch(html, /class="skill-overview-name">\/old\/skill/);
  assert.doesNotMatch(render(), />skillOverview.turn </);
});

test("tree controls and document use independent bounded scrolling", () => {
  assert.match(css, /height: min\(600px, 75dvh\)/);
  assert.match(css, /\.skill-overview-tree, \.skill-overview-document[^}]*overflow: auto/);
  assert.match(css, /\.skill-overview-controls[^}]*flex-shrink: 0/);
  assert.match(css, /box-shadow: inset 2px 0 0 var\(--accent\)/);
  assert.match(source, /response.status === 404/);
  assert.doesNotMatch(source, /\/api\/files|method: "(?:POST|PATCH)"/);
});

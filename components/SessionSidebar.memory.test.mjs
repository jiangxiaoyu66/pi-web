import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("./SessionSidebar.tsx", import.meta.url), "utf8");
const parsed = ts.createSourceFile("SessionSidebar.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

function loadFunction(name, globals = {}) {
  const declaration = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(declaration, `${name} remains outside the render scope`);
  const { outputText } = ts.transpileModule(declaration.getText(parsed), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  });
  return vm.runInNewContext(`${outputText}\n${name}`, globals);
}

const family = (id, transient = false) => ({ root: { id, transient }, subagents: [{ id: `${id}-child` }] });
const familyIds = (item) => [item.root.id, ...item.subagents.map((child) => child.id)];

test("bound new-session operations keep identity, cwd, parent ordering and composer transfer", () => {
  const calls = [];
  const start = loadFunction("startNewSessionAtTarget", { createTempSessionId: () => "new:test" });
  const bound = start.bind(null,
    (...args) => calls.push(["new", ...args]),
    (project) => calls.push(["project", JSON.parse(JSON.stringify(project))]),
    (cwd) => calls.push(["cwd", cwd]));
  bound({ cwd: "/work/tree", projectRoot: "/work", projectKey: "work", carryComposer: true });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ["project", { cwd: "/work/tree", root: "/work", key: "work" }],
    ["cwd", "/work/tree"],
    ["new", "new:test", "/work/tree", "work", { carryComposer: true }],
  ]);
  calls.length = 0;
  bound({ cwd: "/other" });
  assert.equal(calls[0][0], "cwd", "an unknown project does not overwrite validated identity");
  assert.equal(calls[1][4], undefined, "ordinary new sessions do not carry the composer");
});

test("bound archive guard refuses a family with any running member", () => {
  const calls = [];
  const archive = loadFunction("archiveIdleFamily", { familyIds });
  const bound = archive.bind(null, (items) => calls.push(Array.from(items)), new Set(["busy-child"]));
  bound(family("busy"));
  assert.equal(calls.length, 0);
  const idle = family("idle");
  bound(idle);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], idle);
});

test("bound archive keeps transient filtering, unread rollback, Undo and focus recovery", async () => {
  const calls = [], pending = [], toasts = [];
  let marks = new Map([["one", 10], ["one-child", 11], ["keep", 12]]);
  const archive = loadFunction("archiveSessionFamilies", {
    Map, Set, familyIds,
    chunkForSessionUiRequests: (items) => [items],
    sessionRowTitle: (row) => row.id,
    shortTitle: (text) => text,
    TOAST_TITLE_MAX: 28,
  });
  const snapshot = [{ id: "one", pinnedAt: 42 }];
  const operations = {
    applyUiState: (request) => { calls.push(request); return new Promise((resolve) => pending.push(resolve)); },
    snapshotUiState: (ids) => { assert.deepEqual(Array.from(ids), ["one"]); return snapshot; },
    showToast: (_message, actions) => toasts.push(actions),
    focusAfterCommit: (target) => { calls.push(["focus", target()]); },
    familyRowButton: (id) => `row:${id}`,
    openArchiveView: () => calls.push("view"),
    restoreUnread: (entries) => { for (const [id, at] of entries) marks.set(id, at); },
    setUnreadMarks: (update) => { marks = update(marks); },
    t: (key) => key,
    unreadMarks: marks,
    unreadSessionIds: new Set(["one", "one-child"]),
  };
  archive.bind(null, operations)([family("one"), family("unsaved", true)]);
  assert.equal(calls[0].action, "set");
  assert.deepEqual(Array.from(calls[0].ids), ["one"]);
  assert.deepEqual([...marks], [["keep", 12]]);
  pending.shift()(false);
  await Promise.resolve();
  assert.equal(marks.get("one-child"), 11, "a refused write restores affected unread markers");
  marks.delete("one");
  toasts[0].find((action) => action.id === "undo").onClick();
  assert.equal(calls[1].action, "restore");
  assert.equal(calls[1].entries, snapshot, "Undo uses the click-time snapshot");
  assert.equal(marks.get("one"), 10);
  assert.deepEqual(calls[2], ["focus", "row:one"]);
  toasts[0].find((action) => action.id === "view").onClick();
  assert.equal(calls.at(-1), "view");
});

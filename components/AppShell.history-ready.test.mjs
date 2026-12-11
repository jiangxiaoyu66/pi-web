import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { renderHook, useState, useCallback, useEffect } from "../hooks/__fixtures__/react-hook-shim.mjs";

const shell = readFileSync(new URL("./AppShell.tsx", import.meta.url), "utf8");
const chat = readFileSync(new URL("./ChatWindow.tsx", import.meta.url), "utf8");
const sidebar = readFileSync(new URL("./SessionSidebar.tsx", import.meta.url), "utf8");
// Execute the production readiness block without mounting unrelated shell panels.
const readiness = shell.slice(shell.indexOf("  const historySessionId = selectedSession?.id ?? null;"), shell.indexOf("  const [sessionCatalog"));
const compiled = ts.transpileModule(`function readiness(selectedSession) {
  const selectedSessionRef = { current: selectedSession };
  ${readiness}
  return { deferSessionReads, handleHistoryReady };
}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
// The production callback uses a ref that stays current between renders.
const selectionRef = { current: null };
const runReadiness = new Function("useState", "useCallback", "selectionRef", `${compiled.replace("const selectedSessionRef = { current: selectedSession };", "const selectedSessionRef = selectionRef; selectedSessionRef.current = selectedSession;")} return readiness;`)(useState, useCallback, selectionRef);

test("main history readiness gates each selection, ignores stale callbacks and resets on revisit", () => {
  const hook = renderHook(runReadiness, { id: "a" });
  assert.equal(hook.result.deferSessionReads, true);
  const ready = hook.result.handleHistoryReady;
  ready("a");
  hook.flush();
  assert.equal(hook.result.deferSessionReads, false);
  hook.rerender({ id: "b" });
  assert.equal(hook.result.deferSessionReads, true);
  ready("a");
  hook.flush();
  assert.equal(hook.result.deferSessionReads, true);
  hook.rerender({ id: "a" });
  assert.equal(hook.result.deferSessionReads, true, "an earlier mount's readiness is not reused");
  ready("a");
  hook.flush();
  assert.equal(hook.result.deferSessionReads, false);
  hook.unmount();
});

test("no selected session releases reads immediately", () => {
  const hook = renderHook(runReadiness, null);
  assert.equal(hook.result.deferSessionReads, false);
  hook.unmount();
});

test("history settling releases secondary reads even when the history failed", () => {
  const effect = chat.match(/  useEffect\(\(\) => \{\n    if \(!loading && session\?\.id\) onHistoryReady\?\.\(session\.id\);\n  \}, \[loading, session\?\.id, onHistoryReady\]\);/);
  assert.ok(effect, "readiness follows hook loading, not composer or extension readiness");
  const run = new Function("useEffect", `return ({ loading, session, onHistoryReady }) => { ${effect[0]} };`)(useEffect);
  const reported = [];
  const onHistoryReady = (id) => reported.push(id);
  const hook = renderHook(run, { loading: true, session: { id: "a" }, onHistoryReady });
  assert.deepEqual(reported, []);
  hook.rerender({ loading: false, error: "Read failed", session: { id: "a" }, onHistoryReady });
  assert.deepEqual(reported, ["a"]);
  hook.unmount();
});

test("only the main chat releases the gate and deferred explorers do not mount", () => {
  assert.equal((shell.match(/onHistoryReady=\{handleHistoryReady\}/g) ?? []).length, 1);
  assert.match(shell, /deferSessionReads=\{deferSessionReads\}/);
  assert.match(sidebar, /useWorktreeListing\(selectedCwd, refreshKey, !readsDeferred\)/);
  assert.match(sidebar, /explorerCwd && !readsDeferred && \(\s*<FileExplorer/);
  assert.match(sidebar, /if \(readsDeferred\) flushSync\(\(\) => setPermittedExplorerCwd/,
    "imperative file actions mount the explorer within the user action");
  assert.doesNotMatch(sidebar, /onClickCapture=\{\(\) => \{\s*\/\/ Explicit file actions/,
    "blank panel clicks must not release secondary reads");
});

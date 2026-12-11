import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createJiti } from "jiti";
import { renderHook, useState } from "../hooks/__fixtures__/react-hook-shim.mjs";

const source = readFileSync(new URL("./SessionSidebar.tsx", import.meta.url), "utf8");
const gate = source.slice(source.indexOf("  const explorerCwd = selectedCwd ?? selectedCwdProp ?? null;"), source.indexOf("  const [homeDir"));
const compiled = ts.transpileModule(`function gate({ selectedCwd, selectedCwdProp = null, deferSessionReads }) {
  ${gate}
  return { explorerCwd, readsDeferred, setPermittedExplorerCwd };
}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const runGate = new Function("useState", `${compiled}; return gate;`)(useState);
const jiti = createJiti(import.meta.url, {
  tsconfigPaths: true,
  alias: { react: fileURLToPath(new URL("../hooks/__fixtures__/react-hook-shim.mjs", import.meta.url)) },
});
const { useWorktreeListing } = await jiti.import("../hooks/useWorktreeListing.ts");

function sidebarReads(props) {
  const gate = runGate(props);
  const worktrees = useWorktreeListing(props.selectedCwd, props.refreshKey, !gate.readsDeferred);
  return { ...gate, worktrees };
}

test("same-cwd session switches keep explorer eligible, upload state intact and worktrees unchanged", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url, signal: init.signal });
    return { json: async () => ({ projectRoot: "/project", projectKey: "project", isGit: true }) };
  };
  const hook = renderHook(sidebarReads, { selectedCwd: "/project", deferSessionReads: false });
  try {
    await new Promise((resolve) => setImmediate(resolve));
    hook.flush();
    // Use the production render predicate to track whether an explorer would
    // remain mounted. Its child-owned upload/expansion state must not be reset.
    const explorerState = { upload: "in-progress", expanded: new Set(["/project/src"]) };
    let mountedExplorer = explorerState;
    for (const pending of [true, false, true, false]) {
      hook.rerender({ selectedCwd: "/project", deferSessionReads: pending });
      if (!hook.result.explorerCwd || hook.result.readsDeferred) mountedExplorer = null;
      assert.equal(mountedExplorer, explorerState);
      assert.equal(mountedExplorer.upload, "in-progress");
      assert.equal(mountedExplorer.expanded.has("/project/src"), true);
    }
    assert.equal(requests.length, 1, "switching sessions is not a worktree refresh");
    assert.equal(requests[0].signal.aborted, false, "same-cwd gating does not restart the effect");
    assert.match(source, /explorerCwd && !readsDeferred && \(\s*<FileExplorer\s+ref=/,
      "the explorer has no session-derived remount key");
  } finally {
    hook.unmount();
    globalThis.fetch = originalFetch;
  }
});

test("a new cwd stays deferred and aborts the outgoing pending worktree read", () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = (url, init) => {
    requests.push({ url, signal: init.signal });
    return new Promise(() => {});
  };
  const hook = renderHook(sidebarReads, { selectedCwd: "/project", deferSessionReads: false });
  try {
    hook.rerender({ selectedCwd: "/other", deferSessionReads: true });
    assert.equal(hook.result.readsDeferred, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].signal.aborted, true);
    hook.rerender({ selectedCwd: "/other", deferSessionReads: false });
    assert.equal(hook.result.readsDeferred, false);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].url, "/api/worktrees?cwd=%2Fother");
  } finally {
    hook.unmount();
    globalThis.fetch = originalFetch;
  }
});

test("explicit permission is scoped to its cwd; no session or blank click is needed", () => {
  const hook = renderHook(runGate, { selectedCwd: "/project", deferSessionReads: true });
  assert.equal(hook.result.readsDeferred, true);
  hook.result.setPermittedExplorerCwd("/project");
  hook.flush();
  assert.equal(hook.result.readsDeferred, false);
  hook.rerender({ selectedCwd: "/other", deferSessionReads: true });
  assert.equal(hook.result.readsDeferred, true);
  hook.unmount();
  assert.doesNotMatch(source, /onClickCapture=\{/);
});

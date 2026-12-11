import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { createJiti } from "jiti";
import { renderHook, useState, useRef, useEffect, useCallback } from "../hooks/__fixtures__/react-hook-shim.mjs";

const source = readFileSync(new URL("./FileExplorer.tsx", import.meta.url), "utf8");
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { encodeFilePathForApi, joinFilePath } = await jiti.import("@/lib/file-paths");
const { errorMessage } = await jiti.import("@/lib/errors");
// Execute the production folder-read lifecycle without unrelated row JSX.
const entries = source.slice(source.indexOf("async function responseError("), source.indexOf("// Sends the target"));
const children = source.slice(source.indexOf("  const childrenReadRef ="), source.indexOf("  // The switch changes what every listing holds"));
assert.ok(entries && children);
const code = ts.transpileModule(`${entries}
function useChildren({ node, showHidden = false }) {
  const [children, setChildren] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);
  ${children}
  return { children, loaded, loading, loadError, loadChildren };
}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const useChildren = new Function("useState", "useRef", "useEffect", "useCallback", "encodeFilePathForApi", "joinFilePath", "errorMessage", `${code}; return useChildren;`)(useState, useRef, useEffect, useCallback, encodeFilePathForApi, joinFilePath, errorMessage);

test("replacing or leaving a folder read aborts its request and ignores late data", async (t) => {
  const reads = [];
  t.mock.method(globalThis, "fetch", (url, { signal }) => new Promise((resolve) => reads.push({ url, signal, resolve })));
  const hook = renderHook(useChildren, { node: { fullPath: "/repo/src" } });
  try {
    const first = hook.result.loadChildren();
    hook.flush();
    const second = hook.result.loadChildren(true);
    assert.equal(reads.length, 2);
    assert.equal(reads[0].signal.aborted, true);
    assert.equal(reads[1].signal.aborted, false);
    reads[1].resolve(Response.json({ entries: [{ name: "current.ts", isDir: false, size: 1 }] }));
    await second;
    hook.flush();
    assert.equal(hook.result.children[0].name, "current.ts");
    reads[0].resolve(Response.json({ entries: [{ name: "old.ts", isDir: false, size: 1 }] }));
    await first;
    hook.flush();
    assert.equal(hook.result.children[0].name, "current.ts");
    assert.equal(hook.result.loadError, null);
    const third = hook.result.loadChildren(true);
    hook.unmount();
    assert.equal(reads[2].signal.aborted, true);
    reads[2].resolve(Response.json({ entries: [] }));
    await third;
    hook.flush();
    assert.equal(hook.result.children[0].name, "current.ts");
    assert.equal(hook.result.loadError, null);
  } finally {
    hook.unmount();
  }
});

test("root directory listings use the same abortable read and cancel on replacement", () => {
  assert.match(source, /fetchEntries\(cwd, showHidden, controller\.signal\)/);
  assert.match(source, /\.finally\(\(\) => \{ if \(!controller\.signal\.aborted\) setLoading\(false\); \}\);\s*return \(\) => \{ controller\.abort\(\); \};/);
});

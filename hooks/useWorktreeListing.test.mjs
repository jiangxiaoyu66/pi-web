import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { renderHook } from "./__fixtures__/react-hook-shim.mjs";

const jiti = createJiti(import.meta.url, {
  tsconfigPaths: true,
  alias: { react: fileURLToPath(new URL("./__fixtures__/react-hook-shim.mjs", import.meta.url)) },
});
const { useWorktreeListing } = await jiti.import("./useWorktreeListing.ts");
const originalFetch = globalThis.fetch;
const requests = [];
const mounted = [];
test.beforeEach(() => {
  globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => {
    requests.push({ url, signal, resolve: (body) => resolve({ json: async () => body }), reject });
  });
});
test.afterEach(() => {
  for (const hook of mounted.splice(0)) hook.unmount();
  requests.length = 0;
  globalThis.fetch = originalFetch;
});
function render(cwd = "/project", enabled = true) {
  const hook = renderHook(({ cwd, enabled, refreshKey }) => useWorktreeListing(cwd, refreshKey, enabled), { cwd, enabled });
  mounted.push(hook);
  return hook;
}
async function settle(hook) {
  await new Promise((resolve) => setImmediate(resolve));
  hook.flush();
}
const listing = (cwd, extra = {}) => ({ projectRoot: cwd, projectKey: `project:${cwd}`, isGit: true, ...extra });

test("disabled history gate makes no reads until enabled, including refreshes", () => {
  const hook = render("/project", false);
  assert.equal(requests.length, 0);
  hook.result.reloadWorktrees();
  hook.flush();
  hook.rerender({ cwd: "/other", enabled: false, refreshKey: 1 });
  assert.equal(requests.length, 0);
  assert.equal(hook.result.worktreeLoadingCwd, null);
  hook.rerender({ cwd: "/other", enabled: true, refreshKey: 1 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/worktrees?cwd=%2Fother");
});

test("cwd changes, disable, refresh and unmount abort obsolete reads and ignore late answers", async () => {
  const hook = render();
  hook.rerender({ cwd: "/other", enabled: true });
  assert.equal(requests[0].signal.aborted, true);
  requests[0].resolve(listing("/project"));
  await settle(hook);
  assert.equal(hook.result.worktreeState, null);
  assert.equal(hook.result.worktreeLoadingCwd, "/other");
  hook.rerender({ cwd: "/other", enabled: false });
  assert.equal(requests[1].signal.aborted, true);
  requests[1].reject(new Error("Request aborted"));
  await settle(hook);
  assert.equal(hook.result.worktreeLoadingCwd, null);
  hook.rerender({ cwd: "/other", enabled: true });
  hook.result.reloadWorktrees();
  hook.flush();
  assert.equal(requests[2].signal.aborted, true);
  hook.unmount();
  assert.equal(requests[3].signal.aborted, true);
});

test("server identity, branch and subdirectory eligibility survive deferral", async () => {
  const hook = render("/project/src", false);
  hook.rerender({ cwd: "/project/src", enabled: true });
  requests[0].resolve(listing("/project", {
    projectKey: "server-identity", isTopLevel: false,
    currentWorktreePath: "/canonical/project", currentBranch: "feature/readiness",
    worktrees: [{ path: "/canonical/project", branch: "feature/readiness", isMain: true }],
  }));
  await settle(hook);
  assert.equal(hook.result.worktreeState.forCwd, "/project/src");
  assert.equal(hook.result.worktreeState.projectKey, "server-identity");
  assert.equal(hook.result.worktreeState.isTopLevel, false);
  assert.equal(hook.result.worktreeState.currentBranch, "feature/readiness");
  assert.equal(hook.result.currentWorktreePath, "/canonical/project");
});

test("failures settle loading and a later refresh recovers; no cwd makes no request", async () => {
  const hook = render(null);
  assert.equal(requests.length, 0);
  hook.rerender({ cwd: "/project", enabled: true });
  requests[0].reject(new TypeError("Network unavailable"));
  await settle(hook);
  assert.equal(hook.result.worktreeLoadingCwd, null);
  assert.equal(hook.result.worktreeState, null);
  hook.result.reloadWorktrees();
  hook.flush();
  requests[1].resolve(listing("/project", { isGit: false }));
  await settle(hook);
  assert.equal(hook.result.worktreeState.isGit, false);
  assert.equal(hook.result.nonGitCwdsRef.current.has("/project"), true);
});

test("completed same-cwd reads are not repeated by enabled toggles; explicit refresh still reads", async () => {
  const hook = render();
  requests[0].resolve(listing("/project"));
  await settle(hook);
  hook.rerender({ cwd: "/project", enabled: false });
  hook.rerender({ cwd: "/project", enabled: true });
  assert.equal(requests.length, 1);
  assert.equal(hook.result.worktreeState.forCwd, "/project");
  hook.rerender({ cwd: "/project", enabled: true, refreshKey: 1 });
  assert.equal(requests.length, 2, "external refresh keys still invalidate a settled read");
  requests[1].resolve(listing("/project"));
  await settle(hook);
  hook.result.reloadWorktrees();
  hook.flush();
  assert.equal(requests.length, 3, "manual refresh still lists immediately");
});

test("cross-cwd navigation invalidates the settled identity even when the incoming cwd is disabled", async () => {
  const hook = render();
  requests[0].resolve(listing("/project"));
  await settle(hook);
  hook.rerender({ cwd: "/other", enabled: false });
  assert.equal(requests.length, 1);
  hook.rerender({ cwd: "/project", enabled: true });
  assert.equal(requests.length, 2, "returning from another cwd retains the existing refresh-on-cwd behavior");
});

test("removed-worktree errors keep the missing cwd behavior", async () => {
  const hook = render();
  requests[0].resolve({ removedWorktree: true, error: "Removed worktree" });
  await settle(hook);
  assert.equal(hook.result.removedCwd, "/project");
  assert.equal(hook.result.worktreeState, null);
  assert.equal(hook.result.worktreeLoadingCwd, null);
});

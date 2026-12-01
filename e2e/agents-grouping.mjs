// Isolated browser fixtures only. Reuses 30142; never starts/restarts a server.
// Run: node e2e/agents-grouping.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { realpathSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { authenticateLocalContext, localBrowserAuth, localServerFetch } from "./local-server-auth.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const base = "http://127.0.0.1:30142";
const artifacts = join(root, "test-results/agents-grouping");
const checks = [], writes = [], errors = [];
let browser;
const pass = (text) => { checks.push(text); console.log(`PASS: ${text}`); };
const project = "/fixture/agents-grouping";
const id = "e2e-agents-grouping";
const timestamp = "2026-08-23T00:00:00.000Z";
const entry = { type: "message", id: "abc12345", parentId: null, timestamp, message: { role: "user", content: "Agents grouping fixture" } };
const info = { id, path: `/fixture/${id}.jsonl`, cwd: project, name: "Agents fixture", created: timestamp, modified: timestamp, messageCount: 1, firstMessage: entry.message.content };
const state = { version: 1, revision: 0, pinned: [], archived: [], projectOrder: [], projectNames: {}, readTimes: {} };
function profile(name, scope, enabled = true) {
  return { name, displayName: name, scope, enabled, description: `Fixture ${name}`, systemPrompt: `Prompt ${name}`, tools: ["read"], loadSkills: false, loadExtensions: false, inheritContext: false, runInBackground: true,
    ...(scope === "builtin" ? {} : { filePath: `${scope === "global" ? "/fixture/global" : project}/${scope}/agents/${name}.md` }) };
}
let profiles = [profile("general-purpose", "builtin"), profile("global-agent-with-a-very-long-unbroken-name-for-responsive-checks", "global"), profile("alpha", "project"), profile("beta", "project", false), profile("readonly", "workspace")];
let refuse = false;

try {
  // Refuse a wrong checkout before importing/launching a browser or authenticating.
  const probe = spawnSync("lsof", ["-nP", "-iTCP:30142", "-sTCP:LISTEN", "-t"], { encoding: "utf8" });
  assert.ifError(probe.error);
  const pids = [...new Set(probe.stdout.trim().split(/\s+/).filter(Boolean))];
  assert.ok(pids.length, "No existing listener on 30142; will not start a server");
  for (const pid of pids) {
    const result = spawnSync("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"], { encoding: "utf8" });
    assert.ifError(result.error);
    const cwd = result.stdout.split("\n").find(line => line.startsWith("n"))?.slice(1);
    assert.ok(cwd && realpathSync(cwd) === realpathSync(root), `30142 PID ${pid} cwd ${cwd} does not match ${root}; refusing browser run`);
  }
  assert.ok((await localServerFetch(`${base}/api/sessions`, { signal: AbortSignal.timeout(5000) })).ok, "Existing server unhealthy; will not restart");
  pass("listener cwd matches this repository");
  mkdirSync(artifacts, { recursive: true });
  const { chromium } = await import("playwright");
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });
  const context = await browser.newContext({ ...localBrowserAuth(base), viewport: { width: 1440, height: 1000 }, locale: "en-US", reducedMotion: "reduce", serviceWorkers: "block" });
  await authenticateLocalContext(context, base);
  await context.addInitScript(() => localStorage.setItem("pi-locale", "en"));
  // No API call after auth reaches the real server, including every profile write.
  await context.route("**/api/**", async route => {
    const req = route.request(), path = new URL(req.url()).pathname, method = req.method();
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    const json = data => route.fulfill({ contentType: "application/json", body: JSON.stringify(data) });
    if (!["GET", "HEAD", "OPTIONS"].includes(method)) writes.push({ path, method, body });
    if (path === "/api/subagents/profiles") {
      if (method === "GET") return json({ profiles });
      assert.equal(method, "PATCH", "Unexpected profile mutation (still intercepted)");
      const results = (body.profiles ?? [{ scope: body.scope, name: body.name }]).map(item => {
        const source = profiles.find(p => p.name === item.name && p.scope === item.scope);
        if (!source || source.scope === "workspace" || (refuse && source.name === "beta")) return { ...item, ok: false, error: "fixture write refused" };
        const saved = { ...source, enabled: body.enabled };
        profiles = profiles.map(p => p === source ? saved : p);
        return { ...item, ok: true, profile: saved };
      });
      return json(body.profiles ? { results } : { profile: results[0].profile });
    }
    if (path === "/api/subagents/settings") return json({ enabled: true, maxConcurrent: 10 });
    if (path === "/api/sessions") return json({ sessions: [info], runningSessionIds: [], awaitingInputSessionIds: [] });
    if (path === `/api/sessions/${id}`) return json({ sessionId: id, filePath: info.path, info, leafId: entry.id, tree: [{ entry, children: [] }], context: { messages: [entry.message], entryIds: [entry.id], hasMore: false, leafId: entry.id }, totalActiveMs: 0 });
    if (path.endsWith("/events")) return route.fulfill({ contentType: "text/event-stream", body: ": fixture idle\n\n" });
    if (path === "/api/sessions/ui-state") return json({ state });
    if (path === "/api/agent/running") return json({ runningSessionIds: [], awaitingInputSessionIds: [], completionNotificationSuppressedSessionIds: [], serverTime: Date.now() });
    if (path === "/api/models") return json({ models: [], modelList: [], defaultModel: null });
    if (path === "/api/project-trust") return json({ requiresTrust: false, trusted: true, decision: true, inherited: false, servers: [] });
    if (path === "/api/worktrees") return json({ projectRoot: project, projectKey: project, isGit: false, isTopLevel: true, currentWorktreePath: project, worktrees: [] });
    if (path.startsWith("/api/files/")) return json({ entries: [], path: project });
    if (path === "/api/git/status") return json({ files: [], isGit: false });
    return json({ success: true, running: false, awaitingInput: false, subagentsActive: false });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(String(error)));
  await page.goto(`${base}/?session=${id}`, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.getByRole("button", { name: "Settings", exact: true }).click({ timeout: 60000 });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Sub-agents", exact: true }).click();
  const tree = dialog.locator(".skill-group-tree");
  await tree.waitFor();
  const scope = tree.locator(":scope > .skill-group-tree-node").filter({ has: page.locator(".skill-group-tree-title", { hasText: /^▾project$|^▸project$/ }) });
  const heading = scope.locator(":scope > .skill-group-tree-heading");
  const row = name => tree.locator(".config-sidebar-item").filter({ hasText: name });
  const patches = () => writes.filter(w => w.path === "/api/subagents/profiles" && w.method === "PATCH");
  await row("alpha").click();
  await dialog.getByLabel("Description", { exact: true }).waitFor();
  assert.equal(await dialog.getByLabel("Description", { exact: true }).inputValue(), "Fixture alpha");
  await row("beta").click();
  assert.equal(await dialog.getByLabel("Description", { exact: true }).inputValue(), "Fixture beta");
  pass("selection switches the actual detail editor");
  await heading.getByRole("button").click();
  assert.equal(await row("alpha").count(), 0);
  refuse = true;
  await heading.getByRole("switch").click();
  await dialog.getByText("beta: fixture write refused", { exact: true }).waitFor();
  assert.deepEqual(patches().at(-1).body.profiles, [{ scope: "project", name: "alpha" }, { scope: "project", name: "beta" }]);
  assert.equal(patches().at(-1).body.enabled, true);
  assert.equal(await heading.getByRole("button").getAttribute("aria-expanded"), "false");
  pass("folded batch includes every descendant; partial failure stays visible outside fold");
  refuse = false;
  await heading.getByRole("switch").click();
  await page.waitForFunction(() => !document.body.textContent.includes("beta: fixture write refused"));
  await heading.getByRole("button").click();
  await row("alpha").click();
  const single = dialog.locator(".config-detail").getByRole("switch", { name: "Disable sub-agent", exact: true });
  await single.click();
  await dialog.locator(".config-detail").getByRole("switch", { name: "Enable sub-agent", exact: true }).waitFor();
  assert.equal(patches().at(-1).body.name, "alpha");
  pass("single switch remains functional after batch and selection changes");
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    // Narrowing preserves section level; enter and leave a real mobile detail.
    if (width < 640) {
      await row("beta").click();
      await dialog.locator(".config-detail").getByLabel("Description", { exact: true }).waitFor({ state: "visible" });
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), `${width}px detail overflow`);
      await dialog.locator(".settings-phone-back").click();
      await tree.waitFor({ state: "visible" });
    }
    const geometry = await dialog.evaluate(el => {
      const visible = [...el.querySelectorAll(".settings-dialog-main, .config-sidebar, .skill-group-tree, .skill-group-tree-heading, .config-sidebar-item")].filter(n => n.getClientRects().length);
      return visible.map(n => ({ cls: n.className, scroll: n.scrollWidth, client: n.clientWidth, left: n.getBoundingClientRect().left, right: n.getBoundingClientRect().right }));
    });
    assert.ok(geometry.every(n => n.scroll <= n.client + 1 && n.left >= -1 && n.right <= width + 1), `${width}px overflow: ${JSON.stringify(geometry)}`);
    await page.screenshot({ path: join(artifacts, `${width}.png`) });
    pass(`${width}px list/detail geometry without overflow`);
  }
  assert.deepEqual(errors, []);
  pass("no browser page errors; all API requests isolated by route fixtures");
} catch (error) {
  errors.push(String(error));
  console.error(String(error));
  process.exitCode = 1;
} finally {
  await browser?.close();
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(join(artifacts, "summary.json"), JSON.stringify({ status: process.exitCode ? "blocked-or-failed" : "passed", checks, errors, writes }, null, 2) + "\n");
}

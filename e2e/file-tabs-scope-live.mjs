// Reuse the running dev server; all application API traffic stays in memory.
// Run from the worktree: PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chrome node e2e/file-tabs-scope-live.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:30142";
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
assert.ok(executablePath, "Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to a standalone Chromium executable");
const root = fileURLToPath(new URL("../", import.meta.url));
const artifacts = resolve(root, "test-results/file-tabs-scope-live", new Date().toISOString().replace(/[:.]/g, "-"));
await mkdir(artifacts, { recursive: true });
const jiti = createJiti(import.meta.url, { fsCache: false });
const { emptySessionUiState, applySessionUiStateRequest } = await jiti.import("../lib/session-ui-state-shared.ts");
const cwd = "/fixture/scope-project";
const scopeKey = "pi-web:file-tabs-scope";
const entryId = "0123abcd";
const timestamp = "2026-01-01T00:00:00.000Z";
const files = new Map(["alpha.txt", "bravo.txt", "shared.txt"].map((name) => {
  const marker = `Fixture ${name} body`;
  const content = Array.from({ length: 300 }, (_, index) => `${marker} | line ${index + 1} | ${"sample text ".repeat(12)}`).join("\n");
  return [name, { marker, content, size: Buffer.byteLength(content) }];
}));
const sessions = new Map(["a", "b"].map((key) => {
  const name = `Saved fixture ${key.toUpperCase()}`;
  const id = `scope-live-${key}`;
  const own = key === "a" ? "alpha.txt" : "bravo.txt";
  const firstMessage = `${name} transcript: [Own file](./${own}) [Shared file](./shared.txt)`;
  return [id, { id, path: `${cwd}/${id}.jsonl`, cwd, projectRoot: cwd, projectKey: cwd, name, firstMessage, messageCount: 1, created: timestamp, modified: timestamp }];
}));
const sessionId = (key) => `scope-live-${key}`;
function sessionContext(session) {
  return {
    messages: [{ role: "user", content: [{ type: "text", text: session.firstMessage }], timestamp: Date.parse(timestamp) }],
    entryIds: [entryId], oldestEntryId: entryId, hasMore: false, turnsBefore: 0, model: null, thinkingLevel: "off",
  };
}
const apiHits = new Map();
const unexpected = new Set();
const blockedOutside = new Set();
const pageErrors = [];
let uiState = emptySessionUiState();
function json(route, body) { return route.fulfill({ json: body, headers: { "cache-control": "no-store" } }); }
function sse(route, body) { return route.fulfill({ body, contentType: "text/event-stream" }); }
async function mockApi(route, url) {
  const method = route.request().method();
  const path = url.pathname;
  const key = `${method} ${path}${path.startsWith("/api/files/") ? ` ${url.searchParams.get("type")}` : ""}`;
  apiHits.set(key, (apiHits.get(key) ?? 0) + 1);
  if (path === "/api/sessions/ui-state" && method === "POST") {
    uiState = applySessionUiStateRequest(uiState, route.request().postDataJSON(), Date.now()).state;
    return json(route, { state: uiState });
  }
  if (path === "/api/cwd/validate" && method === "POST" && route.request().postDataJSON()?.cwd === cwd) {
    return json(route, { valid: true, cwd, projectRoot: cwd, projectKey: cwd });
  }
  if (path === "/api/sessions/stats" && method === "POST") return json(route, { stats: {} });
  const leaseId = /^\/api\/agent\/([^/]+)\/lease$/.exec(path)?.[1];
  if (method === "POST" && sessions.has(leaseId)) return json(route, { success: true, running: false, awaitingInput: false, subagentsActive: false });
  if (method === "GET") {
    const running = { runningSessionIds: [], awaitingInputSessionIds: [], sessionListVersion: 1, sessionUiStateRevision: uiState.revision, serverNow: Date.now() };
    switch (path) {
      case "/api/sessions": return json(route, { ...running, sessions: [...sessions.values()] });
      case "/api/sessions/ui-state": return json(route, { state: uiState });
      case "/api/agent/running": return json(route, running);
      case "/api/home": return json(route, { home: "/fixture" });
      case "/api/open-in-explorer": return json(route, { supported: false, reason: "unsupported-platform", platform: "darwin" });
      case "/api/worktrees": return json(route, { projectRoot: cwd, projectKey: cwd, isGit: false, isTopLevel: true, currentWorktreePath: cwd, worktrees: [] });
      case "/api/git/status": return json(route, { files: [], isGit: false });
      case "/api/git/diff": return json(route, { supported: false });
      case "/api/models": return json(route, { models: [], modelList: [], defaultModel: null });
      case "/api/project-trust": return json(route, { requiresTrust: false, trusted: true, decision: true, inherited: false, servers: [] });
      case "/api/web-auth": return json(route, { enabled: false, authenticated: false });
      case "/api/queue-modes": return json(route, { steeringMode: "one-at-a-time", followUpMode: "one-at-a-time" });
      case "/api/notices": return json(route, { notices: {} });
      case "/api/tools/settings": return json(route, { isWindows: false, powerShellEnabled: false, builtinTools: [], codemode: "automatic", codemodeMode: "automatic", codemodeInlineBudget: 0 });
      case "/api/http-proxy": return json(route, { enabled: false, displayAddress: null, sources: [] });
    }
    const [, namespace, id, subroute] = /^\/api\/(sessions|agent)\/([^/]+)(\/[^/]+)?$/.exec(path) ?? [];
    const session = sessions.get(id);
    if (session && namespace === "sessions") {
      if (subroute === "/state") return json(route, { running: false });
      if (subroute === "/context") return json(route, { context: sessionContext(session), tail: 50, before: null, leafId: entryId });
      if (!subroute) {
        return json(route, {
          sessionId: id, info: session, leafId: entryId, filePath: `${cwd}/${id}.jsonl`,
          tree: [], treeFormat: "summary", snapshotRevision: `${id}-1`, context: sessionContext(session), totalActiveMs: 0,
          stats: { sessionId: id, userMessages: 1, assistantMessages: 0, toolCalls: 0, toolResults: 0, totalMessages: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, cost: 0 },
        });
      }
    }
    if (session && namespace === "agent" && subroute === "/events") {
      return sse(route, 'data: {"type":"connected"}\n\n');
    }
    if (session && namespace === "agent" && !subroute) return json(route, { idle: true, isStreaming: false });
    const type = url.searchParams.get("type");
    if (path === `/api/files${cwd}` && type === "list") {
      return json(route, { entries: [...files.keys()].map((name) => ({ name, isDir: false })) });
    }
    const fixturePrefix = `/api/files${cwd}/`;
    const file = path.startsWith(fixturePrefix) && files.get(path.slice(fixturePrefix.length));
    if (file && type === "read") return json(route, { content: file.content, language: "text", size: file.size, truncated: false, nextOffset: file.size });
    if (file && type === "meta") return json(route, { size: file.size, mtimeMs: 1 });
    if (file && type === "watch") return sse(route, ": fixture\n\n");
  }
  unexpected.add(key);
  return jsonDenied(route);
}
function jsonDenied(route) { return route.fulfill({ status: 403, json: { error: "Unmatched fixture API request" } }); }

async function fingerprints() {
  const paths = ["components/AppShell.tsx", "components/file-tab-state.ts", "hooks/useFileTabsScope.ts"];
  return Object.fromEntries(await Promise.all(paths.map(async (path) => [path, createHash("sha256").update(await readFile(resolve(root, path))).digest("hex")])));
}
const start = await fingerprints();
console.log(`Started ${new Date().toISOString()} | ${origin} | ${JSON.stringify(start)}`);
console.log(`Artifacts: ${relative(root, artifacts)}`);
// Chromium classifies route-fulfilled documents as having no local IP.
// The explicit request/WS allowlists below still constrain this browser.
const browser = await chromium.launch({ headless: true, executablePath, args: ["--disable-features=LocalNetworkAccessChecks"] });
let context;
let page;
let activeCase = "startup";
let passed = 0;
let failed = 0;
const total = 5;
try {
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "en-US", serviceWorkers: "block", storageState: {
    cookies: [], origins: [{ origin, localStorage: [{ name: "pi-locale", value: "en" }, { name: scopeKey, value: "session" }] }],
  } });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (url.origin === origin) {
      if (path === "/api" || path.startsWith("/api/")) return mockApi(route, url);
      if (request.method() === "GET" && (path === "/" || path === "/dev-sw-cleanup.js" || path === "/manifest.webmanifest" || path.startsWith("/_next/static/") || /^\/(?:favicon\.ico|(?:icons\/(?:[\w-]+\/)*|__nextjs_font\/)?[^/]+\.(?:svg|png|webp|woff2?))$/.test(path))) {
        const response = await route.fetch({ maxRedirects: 0 });
        if (response.status() >= 300 && response.status() < 400) {
          blockedOutside.add(`Redirect from ${path} (${response.status()})`);
          return route.fulfill({ status: 409, body: "Page or static redirect blocked by fixture" });
        }
        return route.fulfill({ response });
      }
    }
    blockedOutside.add(`${request.method()} ${url.origin}${path}`);
    return route.abort("blockedbyclient");
  });
  // The Next dev page uses this channel to complete React Flight hydration.
  // Allow only server-to-browser frames on the exact local dev channel.
  await context.routeWebSocket("**/*", (socket) => {
    const url = new URL(socket.url());
    if (url.origin !== "ws://127.0.0.1:30142" || url.pathname !== "/_next/hmr" || !url.searchParams.has("id")) {
      blockedOutside.add(`WebSocket ${url.origin}${url.pathname}`);
      socket.close();
      return;
    }
    socket.connectToServer();
    socket.onMessage(() => {});
  });
  await context.tracing.start({ screenshots: true, snapshots: true });
  page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() === "error" && message.text().includes("Maximum update depth exceeded") && !pageErrors.includes("React update loop")) pageErrors.push("React update loop");
  });
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const panel = page.locator("#file-panel");
  const viewer = panel.locator(".file-viewer-content");
  const row = (name) => page.locator(".file-tree-row").filter({ has: page.getByText(name, { exact: true }) });
  const fileTab = (name) => panel.getByRole("tab", { name, exact: true, includeHidden: true });
  const transcript = (key) => page.locator(".markdown-user-message").filter({ hasText: `Saved fixture ${key.toUpperCase()} transcript` });
  async function select(key) {
    await page.locator(`a.session-tree-main[href="?session=${sessionId(key)}"]`).click();
    await transcript(key).waitFor();
  }
  async function expectFile(name, scroll) {
    const marker = files.get(name).marker;
    await page.waitForFunction(({ name, marker, scroll }) => {
      const panel = document.querySelector("#file-panel.right-panel-open");
      const selected = panel?.querySelector('[role="tab"][aria-selected="true"]');
      const view = panel?.querySelector(".file-viewer-content");
      return selected?.getAttribute("aria-label") === name && view?.checkVisibility() &&
        view.clientWidth > 0 && view.clientHeight > 0 && view.textContent.includes(marker) &&
        (scroll === undefined || Math.abs(view.scrollTop - scroll) < 3);
    }, { name, marker, scroll }, { timeout: 8_000 }).catch((error) => { throw new Error(`Expected open panel, active ${name}, visible fixture body${scroll === undefined ? "" : ` and scroll ${scroll}`}`, { cause: error }); });
  }
  async function scrollViewer(amount) {
    const box = await viewer.boundingBox();
    assert.ok(box);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, amount);
    await page.waitForFunction((amount) => Math.abs((document.querySelector(".file-viewer-content")?.scrollTop ?? -1) - amount) < 3, amount);
    return viewer.evaluate((el) => el.scrollTop);
  }
  async function setScope(scope) {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
    await dialog.getByRole("button", { name: "General", exact: true }).click();
    const input = dialog.locator(`input[name="file-tabs-scope"][value="${scope}"]`);
    await input.locator("..").click();
    assert.ok(await input.isChecked());
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), scopeKey), scope);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
  }
  async function run(name, action) {
    activeCase = name;
    console.log(`RUN ${name}`);
    try {
      await action();
      passed++;
      console.log(`PASS ${name}`);
    } catch (error) {
      failed++;
      throw error;
    }
  }

  const response = await page.goto(`${origin}/?session=${sessionId("a")}`, { waitUntil: "domcontentloaded" });
  assert.equal(response?.status(), 200, "Page shell must load from the running dev server");
  assert.equal(new URL(page.url()).pathname, "/", "Page shell must be available without a personal login");
  await transcript("a").waitFor();
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), scopeKey), "session");
  let alphaScroll;
  await run("saved sessions: file tree A → B → A", async () => {
    await row("alpha.txt").click();
    await expectFile("alpha.txt");
    alphaScroll = await scrollViewer(760);
    await select("b");
    await fileTab("alpha.txt").waitFor({ state: "detached" });
    await page.locator("#file-panel.right-panel-closed").waitFor({ state: "attached" });
    await select("a");
    await expectFile("alpha.txt", alphaScroll);
    await select("b");
    await row("bravo.txt").click();
    await expectFile("bravo.txt");
    assert.equal(await viewer.getByText(files.get("alpha.txt").marker, { exact: false }).count(), 0);
    await select("a");
    await expectFile("alpha.txt", alphaScroll);
    await fileTab("bravo.txt").waitFor({ state: "detached" });
  });
  await run("project and session mode round trip", async () => {
    await setScope("project");
    await fileTab("alpha.txt").waitFor({ state: "detached" });
    await row("shared.txt").click();
    await expectFile("shared.txt");
    await setScope("session");
    await expectFile("alpha.txt", alphaScroll);
    await fileTab("shared.txt").waitFor({ state: "detached" });
    await setScope("project");
    await expectFile("shared.txt");
    await setScope("session");
    await expectFile("alpha.txt", alphaScroll);
  });
  await run("hidden file panel stays hidden on return", async () => {
    await panel.getByRole("button", { name: "Hide file panel", exact: true }).click();
    await page.locator("#file-panel.right-panel-closed").waitFor({ state: "attached" });
    await select("b");
    await expectFile("bravo.txt");
    await select("a");
    await page.locator("#file-panel.right-panel-closed").waitFor({ state: "attached" });
    // Wide desktop clips the mounted viewer behind a zero-width panel.
    await page.waitForFunction(() => document.querySelector("#file-panel.right-panel-closed")?.getBoundingClientRect().width === 0);
    await page.getByRole("button", { name: "Show file panel", exact: true }).click();
    await expectFile("alpha.txt", alphaScroll);
  });
  await run("chat link restores the active file, not just its tab", async () => {
    await transcript("a").getByRole("link", { name: "Shared file", exact: true }).click();
    await expectFile("shared.txt");
    const sharedScroll = await scrollViewer(390);
    await select("b");
    await expectFile("bravo.txt");
    await fileTab("shared.txt").waitFor({ state: "detached" });
    await select("a");
    await expectFile("shared.txt", sharedScroll);
    await fileTab("alpha.txt").waitFor({ state: "attached" });
  });
  await run("reload clears files and a newly opened file still restores", async () => {
    await page.waitForURL((url) => url.searchParams.get("session") === sessionId("a"), { waitUntil: "commit", timeout: 10_000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await transcript("a").waitFor();
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), scopeKey), "session");
    assert.equal(await panel.locator('[role="tab"]').count(), 0);
    await page.locator("#file-panel.right-panel-closed").waitFor({ state: "attached" });
    await row("alpha.txt").click();
    await expectFile("alpha.txt");
    await select("b");
    await fileTab("alpha.txt").waitFor({ state: "detached" });
    await select("a");
    await expectFile("alpha.txt");
  });
  assert.deepEqual([...unexpected], [], "Unmatched API requests were blocked");
  assert.deepEqual(pageErrors, [], "Unexpected page errors");
  await page.screenshot({ path: resolve(artifacts, "passed.png") });
} catch (error) {
  console.error(`FAILED at ${activeCase}:`, error);
  if (page) {
    const state = await page.evaluate(() => {
      const panel = document.querySelector("#file-panel");
      const view = panel?.querySelector(".file-viewer-content");
      return { panel: panel?.className, tabs: [...(panel?.querySelectorAll('[role="tab"]') ?? [])].map((tab) => [tab.getAttribute("aria-label"), tab.getAttribute("aria-selected")]), scrollTop: view?.scrollTop, visible: view?.checkVisibility(), projectScope: localStorage.getItem("pi-web:file-tabs-scope") };
    }).catch(() => null);
    console.error("Browser state:", JSON.stringify(state));
    await page.screenshot({ path: resolve(artifacts, "failure.png"), timeout: 5_000 }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  console.log(`Cases: ${passed} passed, ${failed} failed, ${total - passed - failed} not run`);
  console.log("Mock API hits:", JSON.stringify(Object.fromEntries(apiHits)));
  console.log("Blocked unmatched API:", JSON.stringify([...unexpected]));
  console.log("Blocked non-page/static traffic:", JSON.stringify([...blockedOutside]));
  console.log("Page errors:", JSON.stringify(pageErrors));
  await context?.tracing.stop({ path: resolve(artifacts, "trace.zip") }).catch((error) => console.error("Trace unavailable:", error.message));
  await browser.close();
  const end = await fingerprints();
  console.log(`Finished ${new Date().toISOString()} | ${JSON.stringify(end)}`);
  if (JSON.stringify(start) !== JSON.stringify(end)) {
    console.error("Source changed during this run; repeat before attributing the result to a specific revision.");
    process.exitCode = 1;
  }
}

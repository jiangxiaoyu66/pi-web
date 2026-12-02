// Focused regression: real app/server, isolated HOME + agent files, no model calls.
// Run: node e2e/file-tabs-scope.mjs (owns and stops its own dev server).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
try { await access(path.join(root, ".next/dev/lock")); throw Error("Use a checkout without an active dev server"); }
catch (error) { if (error.code !== "ENOENT") throw error; }
const artifacts = path.join(root, "test-results/file-tabs-scope");
await mkdir(artifacts, { recursive: true });
const temp = await mkdtemp(path.join(os.tmpdir(), "pi-file-scope-"));
const agentDir = path.join(temp, "agent");
const cwd = path.join(temp, "project");
const sessionDir = path.join(agentDir, "sessions", `--${cwd.replace(/[/\\:]/g, "-")}--`);
await mkdir(sessionDir, { recursive: true });
await mkdir(cwd, { recursive: true });
await writeFile(path.join(agentDir, "settings.json"), JSON.stringify({ packages: [], extensions: [], skills: [], theme: "dark", compaction: { enabled: false } }));
for (const name of ["shared.txt", "project.txt", "a.txt", "b.txt"]) {
  await writeFile(path.join(cwd, name), Array.from({ length: 500 }, (_, n) => `${name}: line ${n + 1}`).join("\n"));
}
const timestamp = new Date().toISOString();
for (const name of ["a", "b"]) {
  const id = `e2e-scope-${name}`;
  const entries = [
    { type: "session", version: 3, id, timestamp, cwd },
    { type: "session_info", id: "name", parentId: null, timestamp, name: `Scope session ${name.toUpperCase()}` },
    { type: "message", id: "msg", parentId: "name", timestamp, message: { role: "user", content: [
      { type: "text", text: `Scope ${name.toUpperCase()} links: [Shared](./shared.txt) [Project file](./project.txt) [Own file](./${name}.txt)` },
    ], timestamp: Date.now() } },
  ];
  await writeFile(path.join(sessionDir, `${id}.jsonl`), entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
}
const socket = createServer();
await new Promise((resolve, reject) => { socket.once("error", reject); socket.listen(0, "127.0.0.1", resolve); });
const port = socket.address().port;
await new Promise((resolve) => socket.close(resolve));
const base = `http://127.0.0.1:${port}`;
const log = createWriteStream(path.join(artifacts, "server.log"));
const child = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
  cwd: root, detached: true,
  env: { ...process.env, HOME: temp, PI_CODING_AGENT_DIR: agentDir, PI_WEB_PASSWORD: "", NEXT_TELEMETRY_DISABLED: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
child.stdout.pipe(log); child.stderr.pipe(log);
let browser;
let context;
let page;
const errors = [];
let mutations = 0;
try {
  let ready = false;
  for (let attempt = 0; attempt < 180; attempt++) {
    if (child.exitCode !== null) throw Error(`Dev server exited ${child.exitCode}; see ${artifacts}/server.log`);
    try { ready = (await fetch(`${base}/api/sessions`)).ok; } catch { /* still starting */ }
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.ok(ready, "isolated server started");
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "en-US" });
  await context.addInitScript(() => localStorage.setItem("pi-locale", "en"));
  await context.tracing.start({ screenshots: true, snapshots: true });
  page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (request.method() !== "POST") return;
    if (/\/api\/agent\/new(?:\?|$)/.test(request.url())) mutations++;
    if (/\/api\/agent\/e2e-scope-[ab](?:\?|$)/.test(request.url()) && /"type"\s*:\s*"(?:prompt|steer|follow_up)"/.test(request.postData() ?? "")) mutations++;
  });
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(180_000);
  await page.goto(`${base}/?session=e2e-scope-a`, { waitUntil: "domcontentloaded" });
  await page.locator(".markdown-user-message").filter({ hasText: "Scope A links" }).waitFor();
  const fileTab = (name) => page.getByRole("tab", { name, exact: true });
  const link = (name) => page.locator(".markdown-user-message").getByRole("link", { name, exact: true });
  async function select(name) {
    await page.locator(`a.session-tree-main[href="?session=e2e-scope-${name}"]`).click();
    await page.locator(".markdown-user-message").filter({ hasText: `Scope ${name.toUpperCase()} links` }).waitFor();
  }
  async function setScope(scope) {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
    await dialog.getByRole("button", { name: "General", exact: true }).click();
    const input = dialog.locator(`input[name="file-tabs-scope"][value="${scope}"]`);
    await input.locator("..").click();
    await input.waitFor({ state: "attached" });
    assert.equal(await input.isChecked(), true);
    assert.equal(await page.evaluate(() => localStorage.getItem("pi-web:file-tabs-scope")), scope);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
  }
  async function scrollTo(value) {
    const scroller = page.locator(".file-viewer-content");
    await scroller.waitFor();
    await scroller.evaluate((el, top) => { el.scrollTop = top; el.dispatchEvent(new Event("scroll")); }, value);
    return scroller.evaluate((el) => el.scrollTop);
  }
  async function expectScroll(value) {
    await page.waitForFunction((top) => Math.abs((document.querySelector(".file-viewer-content")?.scrollTop ?? -1000) - top) < 3, value);
  }

  // Project is the unchanged default, and same-project chats share it.
  await link("Project file").click();
  await fileTab("project.txt").waitFor();
  await select("b"); await fileTab("project.txt").waitFor();
  assert.equal(await fileTab("project.txt").count(), 1);

  // Session workspace starts empty; A/B keep separate same-file scroll positions.
  await setScope("session");
  assert.equal(await page.getByRole("tab").count(), 0);
  await link("Shared").click(); await fileTab("shared.txt").waitFor();
  const scrollB = await scrollTo(900);
  assert.ok(scrollB > 500);
  await select("a");
  assert.equal(await page.getByRole("tab").count(), 0);
  await link("Own file").click(); await fileTab("a.txt").waitFor();
  await link("Shared").click(); await fileTab("shared.txt").waitFor();
  const scrollA = await scrollTo(350);
  await select("b"); await fileTab("shared.txt").waitFor();
  assert.equal(await fileTab("a.txt").count(), 0);
  await expectScroll(scrollB);
  await select("a"); await fileTab("a.txt").waitFor();
  await expectScroll(scrollA);

  // Mode round trips restore the old set, including active file and scroll.
  await setScope("project"); await fileTab("project.txt").waitFor();
  assert.equal(await fileTab("a.txt").count(), 0);
  await setScope("session"); await fileTab("a.txt").waitFor(); await expectScroll(scrollA);
  await page.screenshot({ path: path.join(artifacts, "session-mode.png") });

  // A second browser tab follows the preference; reload does not retain tabs.
  const second = await context.newPage();
  await second.goto(`${base}/?session=e2e-scope-b`, { waitUntil: "domcontentloaded" });
  await second.locator(".markdown-user-message").filter({ hasText: "Scope B links" }).waitFor();
  await second.evaluate(() => { localStorage.setItem("pi-web:file-tabs-scope", "project"); });
  await fileTab("project.txt").waitFor();
  await second.close();
  await setScope("session"); await fileTab("a.txt").waitFor();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".markdown-user-message").filter({ hasText: "Scope A links" }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("pi-web:file-tabs-scope")), "session");
  assert.equal(await page.getByRole("tab").count(), 0);
  assert.equal(mutations, 0, "no session creation or model prompt calls");
  assert.deepEqual(errors, []);
  console.log("PASS: default project sharing; session tab/scroll isolation; mode round trips; cross-tab setting sync; reload lifetime; no model calls");
} catch (error) {
  if (page) await page.screenshot({ path: path.join(artifacts, "failure.png"), fullPage: true }).catch(() => {});
  console.error(`Artifacts: ${artifacts}`);
  throw error;
} finally {
  await context?.tracing.stop({ path: path.join(artifacts, "trace.zip") }).catch(() => {});
  await browser?.close();
  try { process.kill(-child.pid, "SIGTERM"); } catch { /* already exited */ }
  await Promise.race([new Promise((resolve) => child.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 5000))]);
  try { process.kill(-child.pid, "SIGKILL"); } catch { /* exited */ }
  log.end();
  await rm(temp, { recursive: true, force: true });
}

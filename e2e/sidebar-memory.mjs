// Run against an existing app: node e2e/sidebar-memory.mjs [url] [--report-only] [--with-ui]
// --with-ui exercises the sidebar before sampling in the same tab; use 100 rounds for this check.
// Judge the memory thresholds on a production build (e.g. http://127.0.0.1:30143).
// The default dev URL is useful for diagnostics only: React dev queues may retain arrays.
// Optional env: SIDEBAR_MEMORY_URL, CHROMIUM_EXECUTABLE_PATH, SIDEBAR_MEMORY_REPORT,
// SIDEBAR_MEMORY_ROUNDS (default 200), SIDEBAR_MEMORY_CHECKPOINTS (e.g. 20,50,100,200).
// The final checkpoint must match the round count. JSON is written to stdout.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const rowsPerResponse = 80;
const maxLiveArrays = 8;
const fixtureCwd = "/tmp/sidebar-memory-example";
const pollDelay = 100;
const quietMs = 1500;
const fixtureName = (row, version) => `Fixture ${row}, generation ${version}`;
const describe = (error) => error instanceof Error ? error.message : String(error);

async function bounded(label, ms, run) {
  let timer;
  try {
    return await Promise.race([
      run(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} exceeded ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function fixture(version, sequence) {
  return Array.from({ length: rowsPerResponse }, (_, row) => ({
    id: `memory-fixture-${row}`,
    path: `${fixtureCwd}/session-${row}.jsonl`,
    cwd: fixtureCwd,
    name: fixtureName(row, version),
    created: "2025-01-01T00:00:00.000Z",
    modified: new Date(Date.UTC(2025, 0, 1) + version * 1000 + row).toISOString(),
    messageCount: 2,
    firstMessage: `Response ${sequence} row ${row}: ${"abcdefghijklmnopqrstuvwxyz".repeat(19)}`,
    transient: false,
    projectRoot: fixtureCwd,
    projectKey: fixtureCwd,
  }));
}

const report = {
  status: "error", reportOnly: false, rowsPerResponse, maxLiveArrays, pollDelay, quietMs,
  samples: [], checks: [], pageErrors: [], routeErrors: [], api: {},
};
let browser;
let stopping = false;
function checkpoints() {
  const rounds = Number(process.env.SIDEBAR_MEMORY_ROUNDS ?? 200);
  const targets = process.env.SIDEBAR_MEMORY_CHECKPOINTS?.split(",").map(Number)
    ?? [Math.min(20, Math.floor(rounds / 8)), Math.floor(rounds / 4), Math.floor(rounds / 2), rounds];
  if (!Number.isInteger(rounds) || rounds < 40 || rounds > 800 || targets.length < 3 || targets.length > 8
    || targets.at(-1) !== rounds || targets.some((target, index) => !Number.isInteger(target) || target <= (targets[index - 1] ?? 0))) {
    throw new Error("Use 40–800 rounds and 3–8 increasing, positive integer checkpoints ending at the total rounds.");
  }
  return targets;
}

async function checkSidebarActions(page, getUiState) {
  const timeout = 15_000;
  const panel = page.locator("#session-sidebar-panel-sessions");
  const row = (id) => panel.locator(`[data-row-key="session:group:${id}"]`);
  const id = `memory-fixture-${rowsPerResponse - 1}`;
  const otherId = `memory-fixture-${rowsPerResponse - 2}`;
  const currentRow = (id) => row(id).locator('.session-tree-main[aria-current="true"]');
  const draftHero = page.locator(".new-session-hero");
  const composer = page.locator(".chat-input-textarea");
  const pass = (name) => report.uiChecks.push({ name, pass: true });
  const select = async (id) => {
    const detail = page.waitForResponse((res) => res.ok() && res.request().method() === "GET"
      && new URL(res.url()).pathname.endsWith(`/api/sessions/${id}`), { timeout });
    await Promise.all([detail, row(id).locator("a.session-tree-main").click({ timeout })]);
    await currentRow(id).waitFor({ state: "visible", timeout });
    await page.waitForURL((url) => url.searchParams.get("session") === id, { timeout });
  };
  const uiWrite = (action, match) => page.waitForResponse((res) => {
    const request = res.request();
    if (!res.ok() || request.method() !== "POST" || !new URL(res.url()).pathname.endsWith("/api/sessions/ui-state")) return false;
    const body = request.postDataJSON();
    return body?.action === action && match(body);
  }, { timeout });

  await select(id);
  await draftHero.waitFor({ state: "hidden", timeout });
  pass("Select a saved session in place with mocked empty history");
  await panel.locator(".session-tree-group-toggle").hover({ timeout });
  await panel.getByRole("button", { name: /^New session in / }).click({ timeout });
  await draftHero.waitFor({ state: "visible", timeout });
  await composer.waitFor({ state: "visible", timeout });
  await currentRow(id).waitFor({ state: "hidden", timeout });
  assert.equal(await composer.inputValue({ timeout }), "");
  pass("Project New opens an empty composer without sending a prompt");
  await select(otherId);
  await row(id).click({ button: "right", timeout });
  const archive = page.getByRole("menuitem", { name: /^Archive\b/ });
  await archive.waitFor({ state: "visible", timeout });
  await currentRow(otherId).waitFor({ state: "visible", timeout });
  pass("Right-click opens the inactive row menu without changing selection");
  await Promise.all([
    uiWrite("set", (body) => body.archived === true && body.ids.includes(id)),
    archive.click({ timeout }),
  ]);
  assert.ok(getUiState().sessions[id]?.archivedAt, "Archive persisted to the mock state");
  await row(id).waitFor({ state: "hidden", timeout });
  await page.getByRole("button", { name: "Undo", exact: true }).waitFor({ state: "visible", timeout });
  pass("Archive hides the row and persists its flag in the mock");
  await Promise.all([
    uiWrite("restore", (body) => body.entries.some((entry) => entry.id === id && entry.archivedAt === null)),
    page.getByRole("button", { name: "Undo", exact: true }).click({ timeout }),
  ]);
  assert.equal(getUiState().sessions[id]?.archivedAt, undefined);
  await row(id).waitFor({ state: "visible", timeout });
  await currentRow(otherId).waitFor({ state: "visible", timeout });
  pass("Undo clears the mock archive flag and restores the row without changing selection");
}

async function run() {
  const args = process.argv.slice(2);
  report.reportOnly = args.includes("--report-only");
  const withUi = args.includes("--with-ui");
  const urls = args.filter((arg) => arg !== "--report-only" && arg !== "--with-ui");
  if (urls.length > 1 || urls.some((arg) => arg.startsWith("-"))) {
    throw new Error("Usage: node e2e/sidebar-memory.mjs [url] [--report-only] [--with-ui]");
  }
  if (withUi) report.uiChecks = [];
  const uiStateRules = withUi ? await import("../lib/session-ui-state-shared.ts") : null;
  let uiState = { version: 1, revision: 0, sessions: {}, projects: {} };
  const url = new URL(urls[0] ?? process.env.SIDEBAR_MEMORY_URL ?? "http://127.0.0.1:30142");
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("Use an HTTP(S) app URL without credentials, query, or fragment");
  }
  report.url = url.href;
  report.note = "Use a production build for memory assertions; React dev queues can retain fixture arrays.";
  const targets = checkpoints();
  report.targets = targets;
  const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH;
  try {
    browser = await chromium.launch({ headless: true, executablePath, timeout: 15_000 });
  } catch (error) {
    if (/Executable doesn't exist/i.test(describe(error))) {
      throw new Error("Playwright's browser executable is missing. Set CHROMIUM_EXECUTABLE_PATH to an existing Chromium executable; this test does not install browsers.");
    }
    throw error;
  }
  report.chromium = browser.version();
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  page.on("pageerror", (error) => report.pageErrors.push(describe(error)));

  let polls = 0;
  let listResponses = 0;
  let frozenPolls = 0;
  let versionLimit = withUi ? 0 : targets[0];
  await page.addInitScript(({ pollDelay }) => {
    const nativeTimeout = window.setTimeout.bind(window);
    // Match the sidebar's `() => void poll()` timer without changing other delays.
    window.setTimeout = (fn, delay, ...args) => {
      const isPoll = delay === 2500 && typeof fn === "function" && /^\s*\(\s*\)\s*=>\s*void\b/.test(Function.prototype.toString.call(fn));
      return nativeTimeout(fn, isPoll ? pollDelay : delay, ...args);
    };
    localStorage.setItem("pi-web:locale", "en");
    const refs = [];
    const json = Response.prototype.json;
    Response.prototype.json = async function () {
      const data = await json.call(this);
      if (Array.isArray(data?.sessions) && Number.isInteger(data.sidebarMemoryFixture)) {
        refs.push(new WeakRef(data.sessions));
      }
      return data;
    };
    window.sidebarMemoryMeasure = () => ({ decoded: refs.length, alive: refs.filter((ref) => ref.deref() !== undefined).length });
  }, { pollDelay });

  await context.route("**/*", async (route) => {
    try {
      const request = route.request();
      const requested = new URL(request.url());
      if (requested.origin !== url.origin) return await route.abort();
      const apiIndex = requested.pathname.indexOf("/api/");
      if (apiIndex < 0 && !requested.pathname.endsWith("/api")) {
        return await (request.method() === "GET" ? route.continue() : route.abort());
      }
      const endpoint = apiIndex < 0 ? "/api" : requested.pathname.slice(apiIndex);
      const key = `${request.method()} ${endpoint}`;
      report.api[key] = (report.api[key] ?? 0) + 1;
      const method = request.method();
      const fixtureSession = endpoint.match(/^\/api\/sessions\/memory-fixture-(\d+)(\/context)?$/);
      const fixtureAgent = endpoint.match(/^\/api\/agent\/memory-fixture-(\d+)(\/events|\/lease)?$/);
      if (withUi && method === "GET" && fixtureSession) {
        const info = fixture(polls, 0)[Number(fixtureSession[1])];
        assert.ok(info, "Unknown mock session");
        const context = { messages: [], entryIds: [], hasMore: false, leafId: null };
        return await route.fulfill({ json: fixtureSession[2] ? context : {
          sessionId: info.id, filePath: info.path, info, leafId: null, tree: [], context, totalActiveMs: 0,
        } });
      }
      if (withUi && fixtureAgent?.[2] === "/events" && method === "GET") {
        return await route.fulfill({ contentType: "text/event-stream", body: ": idle fixture\n\n" });
      }
      if (withUi && fixtureAgent && (method === "GET" || (method === "POST" && fixtureAgent[2] === "/lease"))) {
        return await route.fulfill({ json: { running: false, awaitingInput: false, subagentsActive: false } });
      }
      if (withUi && method !== "GET" && method !== "HEAD" && !["/api/sessions/ui-state", "/api/cwd/validate"].includes(endpoint)) {
        report.routeErrors.push(`Unexpected write: ${key}`);
        return await route.fulfill({ status: 403, json: { error: "Unsupported fixture write" } });
      }
      let data = {};
      switch (endpoint) {
        case "/api/sessions": {
          const sequence = ++listResponses;
          data = { sessions: fixture(polls, sequence), sessionListVersion: polls, runningSessionIds: [], sidebarMemoryFixture: sequence };
          break;
        }
        case "/api/agent/running": {
          if (polls < versionLimit) polls++;
          else frozenPolls++;
          const version = polls;
          data = {
            sessionListVersion: version, runningSessionIds: version % 2 ? ["memory-fixture-0"] : [],
            awaitingInputSessionIds: [], subagentsActiveSessionIds: [], sessionUiStateRevision: uiState.revision, serverNow: Date.now(),
          };
          break;
        }
        case "/api/sessions/ui-state": {
          if (uiStateRules && method === "POST") {
            const parsed = uiStateRules.parseSessionUiStateRequest(request.postDataJSON());
            assert.ok(parsed.ok, parsed.error);
            const { state, changed } = uiStateRules.applySessionUiStateRequest(uiState, parsed.request, Date.now());
            uiState = { ...state, revision: uiState.revision + Number(changed) };
          }
          data = { state: uiState };
          break;
        }
        case "/api/models": data = { models: [], modelList: [] }; break;
        case "/api/home": data = { home: "/tmp" }; break;
        case "/api/open-in-explorer": data = { supported: false }; break;
        case "/api/cwd/validate": data = { valid: true, cwd: fixtureCwd, projectRoot: fixtureCwd, projectKey: fixtureCwd, isGit: false }; break;
        case "/api/worktrees": data = { worktrees: [], isGit: false }; break;
        case "/api/web-auth": data = { enabled: false, authenticated: true }; break;
        case "/api/app-update": data = { updateAvailable: false }; break;
        default: if (endpoint.startsWith("/api/files/")) data = { entries: [] };
      }
      await route.fulfill({ status: 200, json: data });
    } catch (error) {
      if (!stopping) report.routeErrors.push(describe(error));
      await route.abort().catch(() => {});
    }
  });

  const navigation = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 60_000 });
  if (!navigation?.ok()) throw new Error(`App navigation failed (HTTP ${navigation?.status() ?? "unknown"})`);
  const tree = page.locator(".session-tree");
  await tree.first().waitFor({ state: "visible", timeout: 20_000 });
  if (withUi) await checkSidebarActions(page, () => uiState);
  for (const target of targets) {
    versionLimit = target;
    // Cap the version and running state at this checkpoint. A visible row
    // proves the final catalog was committed before the quiet window starts.
    try {
      await tree.getByText(fixtureName(rowsPerResponse - 1, target), { exact: true })
        .waitFor({ state: "visible", timeout: 90_000 });
    } catch (error) {
      report.progress = { target, polls, listResponses };
      throw error;
    }
    const settleDeadline = Date.now() + 12_000;
    let frozenPollsDuringQuiet;
    for (;;) {
      const before = { listResponses, frozenPolls };
      await sleep(quietMs);
      frozenPollsDuringQuiet = frozenPolls - before.frozenPolls;
      if (listResponses === before.listResponses && frozenPollsDuringQuiet >= 2) break;
      if (Date.now() >= settleDeadline) {
        report.progress = { target, polls, listResponses, frozenPollsDuringQuiet };
        throw new Error(`No quiet list window with active frozen polling at checkpoint ${target}`);
      }
    }
    await bounded("Heap sampling", 15_000, async () => {
      const listResponsesBeforeGc = listResponses;
      await cdp.send("HeapProfiler.collectGarbage");
      await cdp.send("HeapProfiler.collectGarbage");
      const { usedSize, totalSize } = await cdp.send("Runtime.getHeapUsage");
      const weak = await page.evaluate(() => window.sidebarMemoryMeasure());
      if (listResponses !== listResponsesBeforeGc) throw new Error(`List changed during GC at checkpoint ${target}`);
      const sample = { polls, listResponses, frozenPollsDuringQuiet, ...weak, heapUsedBytes: usedSize, heapTotalBytes: totalSize };
      report.samples.push(sample);
      console.error(`Sidebar memory sample: ${JSON.stringify(sample)}`);
    });
  }

  const [warm, early, ...later] = report.samples;
  const last = later.at(-1);
  const check = (category, name, pass) => report.checks.push({ category, name, pass });
  check("workload", "A fresh catalog was decoded for each poll window", report.samples.every((sample, index) => {
    const previous = report.samples[index - 1] ?? { decoded: 0, polls: 0 };
    return sample.polls === targets[index] && sample.decoded - previous.decoded >= sample.polls - previous.polls - 2;
  }));
  check("workload", "No browser or route errors", report.pageErrors.length === 0 && report.routeErrors.length === 0);
  check("memory", "Live response arrays stay bounded after warm-up", [early, ...later].every((sample) => sample.alive <= maxLiveArrays));
  check("memory", "Live arrays do not accumulate with additional refreshes", later.every((sample) => sample.alive - early.alive <= 4));
  // Compare late growth per decoded response instead of total heap size. Allow
  // ordinary runtime and WeakRef bookkeeping growth, not a catalog per poll.
  const heapGrowthPerResponse = (last.heapUsedBytes - early.heapUsedBytes) / Math.max(1, last.decoded - early.decoded);
  report.trend = { warmupHeapBytes: warm.heapUsedBytes, lateHeapGrowthBytes: last.heapUsedBytes - early.heapUsedBytes, heapGrowthPerResponse, maxBytesPerResponse: 256 * rowsPerResponse };
  check("memory", "Late heap growth per response stays below catalog scale", heapGrowthPerResponse <= report.trend.maxBytesPerResponse);
  if (process.env.SIDEBAR_MEMORY_HEAP) {
    const output = createWriteStream(process.env.SIDEBAR_MEMORY_HEAP);
    cdp.on("HeapProfiler.addHeapSnapshotChunk", ({ chunk }) => output.write(chunk));
    await bounded("Heap snapshot", 60_000, () => cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false }));
    await new Promise((resolve, reject) => { output.once("error", reject); output.end(resolve); });
  }
  report.status = report.checks.every((item) => item.pass) ? "passed" : "failed";
  if (report.checks.some((item) => !item.pass && (!report.reportOnly || item.category !== "memory"))) process.exitCode = 1;
}

try {
  await run();
} catch (error) {
  report.error = describe(error);
  process.exitCode = 1;
} finally {
  stopping = true;
  try {
    if (browser) await bounded("Browser cleanup", 15_000, () => browser.close());
  } catch (error) {
    report.cleanupError = describe(error);
    report.status = "error";
    process.exitCode = 1;
  }
  const json = `${JSON.stringify(report, null, 2)}\n`;
  console.log(json.trimEnd());
  if (process.env.SIDEBAR_MEMORY_REPORT) {
    try {
      await writeFile(process.env.SIDEBAR_MEMORY_REPORT, json);
    } catch (error) {
      console.error(`Could not write JSON report: ${describe(error)}`);
      process.exitCode = 1;
    }
  }
}

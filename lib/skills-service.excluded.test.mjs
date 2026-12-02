import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { createJiti } from "jiti";

// Skills that are installed and resolved but kept out of the effective list by Pi's own
// settings. The listing is the SDK's: `DefaultPackageManager.resolve()` keeps excluded paths
// as `enabled: false`, and that is the only place Pi records them. Same isolation as
// skills-service.integration.test.mjs; every env var is set before anything is imported.
// realpath: trust.json keys are real paths, and macOS tmpdir() is a /var → /private/var symlink.
const root = await realpath(await mkdtemp(join(tmpdir(), "pi-web-skills-excluded-")));
await mkdir(join(root, ".git"));
const agentDir = join(root, "agent");
const home = join(root, "home");
const project = join(root, "project");
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.PI_OFFLINE = "1";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() }, tsconfigPaths: true });
const { loadSkillsWithInstallInfo } = await jiti.import("./skills-service.ts");
const { loadProjectCapabilitiesSnapshot, toggleCapability, batchToggleCapabilities } = await jiti.import("./miro-project-capabilities.ts");
const { buildCapabilityTree, filterCapabilityRows, computeStats } = await jiti.import("./miro-capability-tree.ts");

async function put(path, ...lines) {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, lines.join("\n") + "\n");
}
const skill = (dir, name, extra = []) => put(join(dir, name, "SKILL.md"), "---", `name: ${name}`, `description: ${name} skill`, ...extra, "---", "body");
async function pkg(dir, name, names) {
  await put(join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", pi: { skills: ["./skills"], extensions: ["./ext"] } }));
  for (const n of names) await skill(join(dir, "skills"), n, []);
}
const settings = async (path) => JSON.parse(await readFile(path, "utf8"));

await mkdir(home, { recursive: true });
await mkdir(join(project, ".pi"), { recursive: true });
// Global bare skills: one enabled, one manual-only, two excluded by the project's `skills` list.
await skill(join(agentDir, "skills"), "g-on");
await skill(join(agentDir, "skills"), "g-manual", ["disable-model-invocation: true"]);
await skill(join(agentDir, "skills"), "g-off");
await skill(join(agentDir, "skills"), "g-manual-off", ["disable-model-invocation: true"]);
// A package excluded as a whole by the project's `packages` entry; its extension must never run.
await pkg(join(agentDir, "npm", "node_modules", "@x", "excluded"), "@x/excluded", ["x-a", "x-b"]);
await put(join(agentDir, "npm", "node_modules", "@x", "excluded", "ext", "index.js"), 'throw new Error("extension executed"); globalThis.__piWebExcludedTestRan = true;');
// Project bare skills: one enabled, one excluded.
await skill(join(project, ".pi", "skills"), "p-on");
await skill(join(project, ".pi", "skills"), "p-off");
await writeFile(join(agentDir, "trust.json"), JSON.stringify({ [project]: true }));
await put(join(agentDir, "settings.json"), JSON.stringify({ packages: ["npm:@x/excluded"] }));
// The 大总管 shape: the global bare directory listed in the project's `skills`, then excluded by glob.
await put(join(project, ".pi", "settings.json"), JSON.stringify({
  skills: [join(agentDir, "skills"), "!**/g-off/**", "!**/g-manual-off/**", "!**/p-off/**"],
  packages: [{ source: "npm:@x/excluded", autoload: false, skills: ["!**"] }],
}));

after(() => rm(root, { recursive: true, force: true }));

const tri = (row) => (row.excluded ? "excluded" : row.manualOnly ? "manual" : row.enabled ? "on" : "?");

test("the effective list is unchanged and the excluded list is exactly what Pi resolves as not enabled", async () => {
  const response = await loadSkillsWithInstallInfo(project);
  const names = (list) => list.map((s) => s.name).sort();
  assert.deepEqual(names(response.skills), ["g-manual", "g-on", "p-on"]);
  assert.deepEqual(names(response.excluded), ["g-manual-off", "g-off", "p-off", "x-a", "x-b"]);
  assert.ok(response.excluded.every((s) => !response.skills.some((e) => e.filePath === s.filePath)), "a path is either effective or excluded");
  // Source and scope are the SDK's own, not inferred.
  assert.deepEqual(response.excluded.find((s) => s.name === "x-a").excluded, { source: "npm:@x/excluded", scope: "project" });
  assert.deepEqual(response.excluded.find((s) => s.name === "g-off").excluded, { source: "local", scope: "project" });
  assert.deepEqual(response.excluded.find((s) => s.name === "p-off").excluded, { source: "auto", scope: "project" });
  // Parsed like any loaded skill: description, and the manual flag that applies once enabled.
  assert.equal(response.excluded.find((s) => s.name === "g-manual-off").disableModelInvocation, true);
  assert.equal(response.excluded.find((s) => s.name === "g-off").description, "g-off skill");
  // Grouped by the same rules as the effective list: an excluded skill sits where it would once enabled.
  const gOn = response.skills.find((s) => s.name === "g-on"), gOff = response.excluded.find((s) => s.name === "g-off");
  assert.equal(gOff.grouping.scope, "global", "project filtering does not relocate the inherited installation");
  assert.equal(gOff.grouping.sourceKey, gOn.grouping.sourceKey);
  assert.equal(response.excluded.find((s) => s.name === "x-a").grouping.kind, "plugin");
  // Read-only and extension-free.
  assert.equal(globalThis.__piWebExcludedTestRan, undefined, "listing never imports extension code");
  assert.deepEqual(await settings(join(project, ".pi", "settings.json")), {
    skills: [join(agentDir, "skills"), "!**/g-off/**", "!**/g-manual-off/**", "!**/p-off/**"],
    packages: [{ source: "npm:@x/excluded", autoload: false, skills: ["!**"] }],
  });
  assert.deepEqual(await settings(join(agentDir, "trust.json")), { [project]: true });
});

test("a recoverable global exclusion appears in Settings but never grants runtime membership", async () => {
  const path = join(agentDir, "skills", "g-manual", "SKILL.md");
  const file = join(agentDir, "settings.json"), original = await settings(file);
  try {
    await put(file, JSON.stringify({ ...original, skills: [`-${path}`] }));
    const runtime = await loadSkillsWithInstallInfo(home);
    const inventory = await loadSkillsWithInstallInfo(home, true);
    assert.equal(runtime.skills.some(s => s.filePath === path), false);
    assert.deepEqual(inventory.excluded, runtime.excluded);
    const row = inventory.skills.find(s => s.filePath === path);
    assert.equal(row?.globallyLoaded, false);
    assert.equal(row.currentProjectLoaded, false);
    assert.equal(row.disableModelInvocation, true);
  } finally {
    await put(file, JSON.stringify(original));
  }
});

test("a globally disabled manual skill stays effective when explicitly loaded by the project", async () => {
  const path = join(agentDir, "skills", "g-manual", "SKILL.md");
  const globalFile = join(agentDir, "settings.json"), projectFile = join(project, ".pi", "settings.json");
  const globalSettings = await settings(globalFile), projectSettings = await settings(projectFile);
  try {
    await put(globalFile, JSON.stringify({ ...globalSettings, skills: [`-${path}`] }));
    await put(projectFile, JSON.stringify({ ...projectSettings, skills: [...projectSettings.skills, path, `+${path}`] }));
    const runtime = await loadSkillsWithInstallInfo(project);
    const inventory = await loadSkillsWithInstallInfo(project, true);
    const effective = runtime.skills.find(s => s.filePath === path);
    assert.equal(effective?.disableModelInvocation, true);
    assert.equal(effective.globallyLoaded, undefined);
    const rows = inventory.skills.filter(s => s.filePath === path);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].globallyLoaded, false);
    assert.notEqual(rows[0].currentProjectLoaded, false);
    assert.equal(rows[0].disableModelInvocation, true);
    assert.equal(rows[0].grouping.scope, "global");
    assert.deepEqual(inventory.excluded, runtime.excluded);
  } finally {
    await put(globalFile, JSON.stringify(globalSettings));
    await put(projectFile, JSON.stringify(projectSettings));
  }
});

test("an untrusted folder excludes nothing extra: project settings do not apply, global ones still do", async () => {
  await writeFile(join(agentDir, "trust.json"), "{}");
  try {
    const response = await loadSkillsWithInstallInfo(project);
    // Project `.pi/skills` and the project's exclusions are both ignored; the package stays
    // excluded by the project entry only, so with that gone its skills are back.
    assert.deepEqual(response.skills.map((s) => s.name).sort(), [..."g-manual g-manual-off g-off g-on x-a x-b".split(" ")]);
    assert.deepEqual(response.excluded, []);
    assert.equal(response.projectResourcesLoaded, false);
  } finally {
    await writeFile(join(agentDir, "trust.json"), JSON.stringify({ [project]: true }));
  }
});

test("project skill panel: three states are told apart, excluded rows are read-only, counted and findable, and write nothing", async () => {
  const response = await loadSkillsWithInstallInfo(project);
  let patches = 0;
  globalThis.fetch = async (url) => {
    const body = url.startsWith("/api/skills?") ? response
      : url.startsWith("/api/subagents/profiles?") ? { profiles: [] }
      : url.startsWith("/api/mcp?") ? { servers: [], mcp: { available: false }, project: { trust: { decision: true, trusted: true } } }
      : url.startsWith("/api/miro/project-overrides?") ? { skills: {}, agents: {} }
      : url.startsWith("/api/plugins?") ? { packages: [], standaloneExtensions: [] }
      : url.startsWith("/api/miro/project-role-fields?") ? { roles: {} }
      : (() => { patches++; throw new Error(`unexpected fetch ${url}`); })();
    return { ok: true, json: async () => body };
  };
  try {
    const { rows } = await loadProjectCapabilitiesSnapshot(project);
    const skills = rows.filter((row) => row.kind === "Skill");
    const by = Object.fromEntries(skills.map((row) => [row.name, row]));
    assert.deepEqual(Object.fromEntries(skills.map((row) => [row.name, tri(row)])), {
      "g-on": "on", "g-manual": "manual", "p-on": "on",
      "g-off": "excluded", "g-manual-off": "excluded", "p-off": "excluded", "x-a": "excluded", "x-b": "excluded",
    });
    assert.equal(new Set(skills.map((row) => row.id)).size, 8, "one row per skill");
    for (const name of ["g-off", "g-manual-off", "p-off", "x-a", "x-b"]) {
      const row = by[name];
      assert.equal(row.canToggle, false); assert.equal(row.canReset, false); assert.equal(row.enabled, false);
      assert.equal(row.inactive, undefined, "installed and resolved: not filed under 未生效来源");
      assert.deepEqual(Object.keys(row.skill.excluded).sort(), ["scope", "source"], "only the SDK's facts, no reason");
      await assert.rejects(toggleCapability(project, row, true), /不支持/);
    }
    // Config path names the file by the SDK's scope and source kind; which pattern matched is not claimed.
    assert.equal(by["g-off"].skill.configPath, ".pi/settings.json（skills 过滤）");
    assert.equal(by["p-off"].skill.configPath, ".pi/settings.json（skills 过滤）");
    assert.equal(by["x-a"].skill.configPath, ".pi/settings.json（packages 条目的 skills 过滤）");
    assert.match(by["g-manual-off"].status, /排除优先.*\/skill:g-manual-off 手动调用/);
    // Statistics: in the total, never active; search finds them; the 已启用 filter leaves them out.
    const stats = computeStats(skills);
    assert.equal(stats.total, 8); assert.equal(stats.active, 3, "manual-only skills are loaded"); assert.equal(stats.customized, 0);
    const flat = [];
    (function walk(nodes) { for (const node of nodes) { flat.push(...node.leaves); walk(node.children); } })(buildCapabilityTree("Skill", skills, { cwd: project }));
    assert.equal(flat.length, 8, "every skill has a place in the sidebar");
    assert.deepEqual(flat.filter((row) => row.inactive), []);
    assert.deepEqual(filterCapabilityRows(skills, { kind: "Skill", filter: "all", query: "x-" }).map((row) => row.name).sort(), ["x-a", "x-b"]);
    assert.deepEqual(filterCapabilityRows(skills, { kind: "Skill", filter: "active", query: "" }).map((row) => row.name).sort(), ["g-manual", "g-on", "p-on"]);
    // Batch operations treat them as unsupported and write nothing.
    assert.deepEqual(await batchToggleCapabilities(project, skills, true), { updated: 0, skipped: { duplicate: 0, unsupported: 8, unchanged: 0 }, failures: [] });
    assert.equal(patches, 0);
    assert.equal((await settings(join(project, ".pi", "settings.json"))).packages.length, 1);
  } finally { delete globalThis.fetch; }
});

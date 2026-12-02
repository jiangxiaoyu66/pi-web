import { DefaultPackageManager, getAgentDir, loadSkills, SettingsManager, type ResolvedResource } from "@earendil-works/pi-coding-agent";
import { realpathSync } from "node:fs";
import { basename, dirname, resolve, relative } from "node:path";
import { getGlobalSettingsPath, readGlobalSettings, updateGlobalSettings } from "./global-settings-file";
import type { SkillInfo } from "./api-types";

type Settings = ReturnType<SettingsManager["getGlobalSettings"]>;

// Deliberately exclude project configuration from both discovery and authorization.
async function resources(settings: Settings, agentDir: string) {
  const settingsManager = SettingsManager.inMemory(settings, { projectTrusted: false });
  const manager = new DefaultPackageManager({ cwd: agentDir, agentDir, settingsManager });
  return (await manager.resolve(async () => "skip")).skills.filter(r => r.metadata.scope === "user" && r.path.endsWith(".md"));
}

function rule(r: ResolvedResource) {
  // Absolute for local resources: ~/.agents and the agent directory can have identical relative paths.
  return `-${r.metadata.origin === "package" ? relative(r.metadata.baseDir!, r.path) : r.path}`;
}

// Pi config can also write a relative path, or the directory containing SKILL.md.
function excludes(entry: string, r: ResolvedResource, agentDir: string) {
  if (!entry.startsWith("-")) return false;
  const target = resolve(r.metadata.baseDir ?? agentDir, entry.slice(1));
  return target === r.path || (basename(r.path) === "SKILL.md" && target === dirname(r.path));
}

function packageEntry(settings: Settings, r: ResolvedResource) {
  return settings.packages?.find(p => (typeof p === "string" ? p : p.source) === r.metadata.source);
}
function entries(settings: Settings, r: ResolvedResource) {
  if (r.metadata.origin !== "package") return settings.skills;
  const pkg = packageEntry(settings, r);
  return typeof pkg === "object" ? pkg.skills : undefined;
}

function canonical(path: string) {
  try { return realpathSync(path); } catch { return path; }
}

export async function managementSkills(loaded: SkillInfo[], agentDir = getAgentDir()) {
  const settings = await readGlobalSettings(getGlobalSettingsPath(agentDir), s => s as Settings);
  const list = [...loaded];
  const indices = new Map(loaded.map((s, i) => [canonical(s.filePath), i]));
  for (const r of await resources(settings, agentDir)) {
    const key = canonical(r.path);
    const index = indices.get(key) ?? -1;
    const recoverable = entries(settings, r)?.some(p => excludes(p, r, agentDir));
    if (index >= 0 && (r.enabled || recoverable)) {
      list[index] = { ...list[index], globallyLoaded: r.enabled };
    } else if (index < 0 && !r.enabled && recoverable) {
      const skill = loadSkills({ cwd: agentDir, agentDir, includeDefaults: false, skillPaths: [r.path] }).skills[0];
      if (skill) {
        indices.set(key, list.length);
        list.push({ ...skill, sourceInfo: r.metadata, globallyLoaded: false, currentProjectLoaded: false });
      }
    }
  }
  return list;
}

export async function setGlobalSkillLoading(filePath: string, enabled: boolean, agentDir = getAgentDir()) {
  const settingsPath = getGlobalSettingsPath(agentDir);
  const snapshot = await readGlobalSettings(settingsPath, s => s as Settings);
  const before = await resources(snapshot, agentDir);
  const target = before.find(r => r.path === filePath) ?? before.find(r => canonical(r.path) === canonical(filePath));
  if (!target) throw new Error("Not a global skill resource");
  if (target.enabled === enabled) return;
  const exact = rule(target);
  const old = entries(snapshot, target) ?? [];
  if (enabled && !old.some(p => excludes(p, target, agentDir))) throw new Error("Disabled by another Pi filter");
  const next = enabled ? old.filter(p => !excludes(p, target, agentDir)) : [...old, exact];
  const proposed = structuredClone(snapshot);
  if (target.metadata.origin === "package") {
    const pkg = packageEntry(proposed, target);
    if (!pkg) throw new Error("Package changed; refresh Skills");
    const updated = { ...(typeof pkg === "string" ? { source: pkg } : pkg), skills: next.length ? next : undefined };
    if (!next.length) delete updated.skills;
    proposed.packages = proposed.packages!.map(p => p !== pkg ? p : Object.keys(updated).length === 1 ? updated.source : updated);
  } else proposed.skills = next;
  // Package manifest filters, symlinks and precedence can make a seemingly local edit affect other resources.
  const expected = new Set(before.filter(r => r === target ? enabled : r.enabled).map(r => r.path));
  const actual = (await resources(proposed, agentDir)).filter(r => r.enabled);
  if (actual.length !== expected.size || actual.some(r => !expected.has(r.path))) {
    throw new Error("Conflicting Pi resource filters; settings unchanged");
  }
  if (!enabled) {
    // The resource paths may change as expected but still expose a shadowed name.
    // Use Pi's skill parser and collision order on the already resolved global paths.
    const load = (skillPaths: string[]) => loadSkills({ cwd: agentDir, agentDir, includeDefaults: false, skillPaths }).skills;
    const targetPath = canonical(target.path);
    const winner = load(before.filter(r => r.enabled).map(r => r.path)).find(s => canonical(s.filePath) === targetPath);
    if (winner && load(actual.map(r => r.path)).some(s => s.name === winner.name && canonical(s.filePath) !== targetPath)) {
      throw new Error(`Cannot disable skill ${JSON.stringify(winner.name)}: another global skill with the same name would load instead. Settings unchanged.`);
    }
  }
  await updateGlobalSettings(settingsPath, current => {
    if (JSON.stringify(current) !== JSON.stringify(snapshot)) throw new Error("Settings changed; refresh Skills");
    if (target.metadata.origin === "package") current.packages = proposed.packages;
    else current.skills = proposed.skills;
  });
}

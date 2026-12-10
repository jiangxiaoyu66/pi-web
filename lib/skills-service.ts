import { DefaultPackageManager, DefaultResourceLoader, SettingsManager, getAgentDir, loadSkills } from "@earendil-works/pi-coding-agent";
import { realpathSync } from "node:fs";
import type { SkillInfo, SkillsResponse } from "@/lib/api-types";
import { annotateSkillsWithInstallInfo } from "@/lib/skill-lock";
import { annotateSkillGrouping } from "@/lib/skill-grouping";
import { getProjectTrustStatus, projectTrustReloadOptions } from "@/lib/project-trust";

import { managementSkills } from "./global-skill-loading";

export async function loadSkillsWithInstallInfo(cwd: string, management = false): Promise<SkillsResponse> {
  const agentDir = getAgentDir();
  // Extensions add skills only through `resources_discover` at session_start,
  // which a listing never runs, so loading them here would only import every
  // extension for nothing (#1226).
  const loader = new DefaultResourceLoader({ cwd, agentDir, noExtensions: true });
  await loader.reload(projectTrustReloadOptions(cwd, agentDir));
  const { skills, diagnostics } = loader.getSkills();
  const inheritedByPath = await inheritedSkillMetadata(cwd, agentDir);
  const withOrigins = skills.map(skill => ({ ...skill, sourceInfo: inheritedByPath.get(resourceKey(skill.filePath)) ?? skill.sourceInfo }));
  return {
    skills: annotateSkillGrouping(
      annotateSkillsWithInstallInfo(management ? await managementSkills(withOrigins as SkillInfo[], agentDir) : withOrigins as SkillInfo[], { cwd, agentDir }),
      { cwd, agentDir },
    ),
    diagnostics,
    projectResourcesLoaded: getProjectTrustStatus(cwd, agentDir).trusted,
    excluded: await loadExcludedSkills(cwd, agentDir, skills.map(s => s.filePath), { cwd, agentDir }),
  };
}

/**
 * Skills that are installed and resolved, but kept out of `getSkills()` by Pi's
 * own settings — a `!glob` in `skills`, or a package's `skills` filter.
 *
 * The list and every fact on it come from the SDK. `DefaultPackageManager.resolve()`
 * keeps excluded paths with `enabled: false` instead of dropping them, which is
 * the only place Pi records them; each one is then parsed with the same
 * `loadSkills` call the loader uses, so name, description and
 * `disable-model-invocation` read exactly as they would once enabled. Nothing is
 * inferred about *why* a path is excluded: the SDK does not say which pattern
 * matched, so a reason shown here would be a guess.
 *
 * `onMissing` returns `"skip"`, as `readPlugins` does: a configured package that
 * is not installed is reported by /api/plugins and is never installed from a
 * listing. `resolve()` reads the file system and settings only; it imports no
 * extension code.
 *
 * `sourceInfo` is the SDK's own path metadata for the excluded entry, in the
 * shape the loader puts on loaded skills, so the sidebar groups an excluded
 * skill under the same scope and source as it would once enabled.
 */
export async function loadExcludedSkills(
  cwd: string,
  agentDir: string,
  loadedPaths: readonly string[],
  grouping: Parameters<typeof annotateSkillGrouping>[1],
): Promise<SkillInfo[]> {
  const settingsManager = SettingsManager.create(cwd, agentDir, {
    projectTrusted: getProjectTrustStatus(cwd, agentDir).trusted,
  });
  const packageManager = new DefaultPackageManager({ cwd, agentDir, settingsManager });
  const resolved = await packageManager.resolve(async () => "skip");
  // Resolve the inherited catalog separately: a project override can replace the
  // SDK metadata for the same resource, but does not move its installation.
  const inheritedByPath = await inheritedSkillMetadata(cwd, agentDir);
  // The effective list wins: a path already loaded (through a symlink, or as the
  // winner of a name collision) is not "excluded", whatever else resolves to it.
  const loaded = new Set(loadedPaths.map(path => resourceKey(path)));
  const excluded: SkillInfo[] = [];
  const seen = new Set<string>();
  for (const resource of resolved.skills) {
    if (resource.enabled || loaded.has(resourceKey(resource.path))) continue;
    const { skills } = loadSkills({ cwd, agentDir, skillPaths: [resource.path], includeDefaults: false });
    // Parsed by the SDK itself, exactly as the loader would: an excluded SKILL.md
    // reads under the name Pi gives it (frontmatter name, else its directory),
    // so nothing here invents one. A path Pi cannot load at all stays unlisted.
    for (const skill of skills) {
      const key = resourceKey(skill.filePath);
      if (loaded.has(key) || seen.has(key)) continue;
      seen.add(key);
      const origin = inheritedByPath.get(key) ?? resource.metadata;
      excluded.push({ ...skill, sourceInfo: { ...origin }, excluded: { source: resource.metadata.source, scope: resource.metadata.scope } } as SkillInfo);
    }
  }
  return annotateSkillGrouping(excluded, grouping);
}

async function inheritedSkillMetadata(cwd: string, agentDir: string) {
  const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: false });
  const inherited = await new DefaultPackageManager({ cwd, agentDir, settingsManager }).resolve(async () => "skip");
  return new Map(inherited.skills.filter(r => r.metadata.scope === 'user').map(r => [resourceKey(r.path), r.metadata]));
}

function resourceKey(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

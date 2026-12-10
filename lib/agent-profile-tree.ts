import type { SubagentProfile } from "./subagents";

export interface AgentProfileGroup {
  id: string;
  label: string;
  directory?: string;
  scope: SubagentProfile["scope"];
  profiles: SubagentProfile[];
  leaves: SubagentProfile[];
  children: AgentProfileGroup[];
}

const roleDirectories = new Set([
  "agents", "frontend", "backend", "architect", "product", "runtime", "tester",
  "coordinator", "computer", "development", "editing", "knowledge", "research", "tasks",
]);

/** Localize known role labels without changing source paths or group identities. */
export function agentDirectoryLabel(label: string, translate: import("./i18n/types").Translate): string {
  return roleDirectories.has(label) ? translate(`agents.directory.${label}` as import("./i18n/types").MessageKey) : label;
}

/** Display only: directories come exclusively from discovered sources. */
export function buildAgentProfileTree(profiles: SubagentProfile[]): AgentProfileGroup[] {
  return (["builtin", "global", "project", "workspace"] as const).flatMap((scope) => {
    const items = profiles.filter((p) => p.scope === scope);
    if (!items.length) return [];
    const root: AgentProfileGroup = { id: JSON.stringify([scope]), label: scope, scope, profiles: items, leaves: [], children: [] };
    for (const profile of items) {
      const directory = profile.filePath?.replace(/[/\\][^/\\]+$/, "");
      if (!directory) { root.leaves.push(profile); continue; }
      let child = root.children.find((c) => c.directory === directory);
      if (!child) {
        child = { id: JSON.stringify([scope, directory]), label: directory.split(/[/\\]/).pop() || directory, directory, scope, profiles: [], leaves: [], children: [] };
        root.children.push(child);
      }
      child.profiles.push(profile);
      child.leaves.push(profile);
    }
    return [root];
  });
}

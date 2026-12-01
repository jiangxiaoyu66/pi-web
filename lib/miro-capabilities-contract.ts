import type { SubagentProfile } from './subagents';

/**
 * Visual & semantic classification of how a capability row relates to global defaults
 * inside the currently selected project.
 *
 * - `inherited`: purely follows global/builtin defaults (neutral, zero visual noise)
 * - `project-only`: defined solely in `<cwd>/.pi/` (emerald accent)
 * - `forced-on`: inherited item explicitly forced ON in this project (blue accent)
 * - `blocked`: inherited item explicitly blocked/disabled in this project (amber-orange accent)
 * - `role-tuned`: inherited subagent with sparse `.pi/role-fields/<name>.json` overrides (violet accent)
 * - `role-forked`: project `.pi/agents/<name>.md` overriding a global/builtin role of the same name (violet accent)
 */
export type CustomizationKind =
  | 'inherited'
  | 'project-only'
  | 'forced-on'
  | 'blocked'
  | 'role-tuned'
  | 'role-forked';

export type FilterMode = 'all' | 'customized' | 'active';

export interface CapabilityTreeStats {
  total: number;
  active: number;
  customized: number;
  blocked: number;
  forcedOn: number;
  projectOnly: number;
  tuned: number;
}

export interface SkillDirectoryStats {
  /** Real descendant folders represented by skills in the current view; excludes this node. */
  total: number;
  /** A directory is enabled only when all of its visible descendant skills are enabled. */
  active: number;
  partial: number;
}

export interface CapabilityGroupNode<TRow = unknown> {
  id: string;
  label: string;
  nodeKind: 'project-only' | 'scope' | 'source' | 'package' | 'directory' | 'category' | 'builtin';
  depth: number;
  defaultCollapsed?: boolean;
  skillDirectories?: SkillDirectoryStats;
  sourceTitle?: string;
  /** Direct leaf rows owned by this node. */
  leaves: TRow[];
  /** Nested child groups (e.g., skill directories under local root). */
  children: CapabilityGroupNode<TRow>[];
  /** Flattened descendant rows (leaves + all children's allRows) for batch actions & stats. */
  allRows: TRow[];
  /** Aggregated customization & effective stats bubbled up from allRows. */
  stats: CapabilityTreeStats;
}

export type RoleFieldOverrideMap = Partial<
  Pick<
    SubagentProfile,
    | 'model'
    | 'thinking'
    | 'tools'
    | 'skills'
    | 'extensions'
    | 'loadSkills'
    | 'loadExtensions'
    | 'codemode'
    | 'mcp'
    | 'mcpServers'
  >
>;

export interface ProjectCustomizationSummary {
  projectOnly: number;
  overridden: number;
  totalCustomized: number;
}

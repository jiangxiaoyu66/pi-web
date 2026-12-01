import { buildAgentProfileTree } from './agent-profile-tree';
import { PLUGIN_PACKAGE_SCOPES } from './plugin-sidebar-model';
import type { CapabilityKind, CapabilityRow } from './miro-project-capabilities';
import type { CapabilityGroupNode, FilterMode, ProjectCustomizationSummary } from './miro-capabilities-contract';
import { buildSkillSidebar } from './miro-skill-sidebar';
import { computeStats } from './miro-capability-stats';
import { categoryForServer, getMcpCategoryBucketKey, type McpCategoryBucket, type McpCategoryPreferences } from './mcp-categories';

/** Accept the persisted global bucket, as well as an already selected bucket. */
export type McpCategoriesState = McpCategoryPreferences | { global?: McpCategoryBucket };

export { computeStats };

export function filterCapabilityRows(rows: readonly CapabilityRow[], opts: { kind: CapabilityKind; filter: FilterMode; query: string; mcpCategories?: McpCategoriesState | null }): CapabilityRow[] {
  const query = opts.query.trim().toLowerCase();
  const bucket = globalBucket(opts.mcpCategories);
  return rows.filter(row => row.kind === opts.kind
    && (opts.filter !== 'customized' || row.isProjectCustomized)
    && (opts.filter !== 'active' || (!row.inactive && row.enabled))
    && (!query || [row.name, row.source, row.skill?.sourceLabel, row.skill?.plugin,
      ...(row.rawSkill?.grouping?.directorySegments ?? []),
      row.kind === 'MCP' && bucket ? bucket.categories.find(category => category.id === categoryForServer(bucket, row.key))?.name : undefined].some(value => value?.toLowerCase().includes(query))));
}

function globalBucket(state?: McpCategoriesState | null): McpCategoryBucket | undefined {
  return state ? ('buckets' in state ? state.buckets[getMcpCategoryBucketKey('global')] : state.global) : undefined;
}
type Node = CapabilityGroupNode<CapabilityRow>;
function group(id: string, label: string, nodeKind: Node['nodeKind'], depth: number, leaves: CapabilityRow[], children: Node[] = [], defaultCollapsed?: boolean): Node {
  const allRows = [...leaves, ...children.flatMap(child => child.allRows)];
  return { id, label, nodeKind, depth, leaves, children, allRows, stats: computeStats(allRows), ...(defaultCollapsed !== undefined ? { defaultCollapsed } : {}) };
}

export function buildCapabilityTree(kind: CapabilityKind, rows: readonly CapabilityRow[], options?: { mcpCategories?: McpCategoriesState | null; cwd?: string }): Node[] {
  if (kind === 'Skill') return buildSkillSidebar(rows);
  const selected = rows.filter(row => row.kind === kind);
  const live = selected.filter(row => !row.inactive);
  const inactive = selected.filter(row => row.inactive);
  const result: Node[] = [];
  const add = (id: string, label: string, nodeKind: Node['nodeKind'], leaves: CapabilityRow[], collapsed?: boolean) => {
    if (leaves.length) result.push(group(`${kind}:${id}`, label, nodeKind, 0, leaves, [], collapsed));
  };
  if (kind === 'MCP') {
    add('project', '本项目专属', 'project-only', live.filter(row => row.definition));
    const inherited = live.filter(row => !row.definition);
    const bucket = globalBucket(options?.mcpCategories);
    const buckets = new Map<string | null, CapabilityRow[]>();
    for (const row of inherited) {
      const id = bucket ? categoryForServer(bucket, row.key) : null;
      buckets.set(id, [...(buckets.get(id) ?? []), row]);
    }
    for (const category of bucket?.categories ?? []) {
      result.push(group(`MCP:category:${category.id}`, category.name, 'category', 0, buckets.get(category.id) ?? [], [], bucket?.collapsed?.includes(category.id)));
    }
    add('uncategorized', '未分类', 'category', buckets.get(null) ?? []);
  } else if (kind === '子代理') {
    const addAgents = (id: string, label: string, nodeKind: Node['nodeKind'], items: CapabilityRow[]) => {
      if (!items.length) return;
      // Reuse settings' discovered-directory identities, but retain project rows
      // (and their project-only enabled/canToggle state) for every action.
      const byProfile = new Map(items.flatMap(row => row.profile ? [[row.profile, row] as const] : []));
      const roots = buildAgentProfileTree([...byProfile.keys()]);
      const leaves = roots.flatMap(root => root.leaves.flatMap(profile => byProfile.get(profile) ?? []));
      const children = roots.flatMap(root => root.children.map(directory => ({
        ...group(`子代理:directory:${directory.id}`, directory.label, 'directory', 1,
          directory.leaves.flatMap(profile => byProfile.get(profile) ?? [])),
        sourceTitle: directory.directory,
      })));
      result.push(group(`子代理:${id}`, label, nodeKind, 0, leaves, children));
    };
    addAgents('project', '本项目专属与已派生', 'project-only', live.filter(row => row.profile?.scope === 'project'));
    addAgents('global', '继承自全局', 'scope', live.filter(row => row.profile?.scope === 'global' || row.profile?.scope === 'workspace'));
    addAgents('builtin', '内置角色', 'builtin', live.filter(row => row.profile?.scope === 'builtin'));
  } else if (kind === '插件') {
    add('extensions', '扩展', 'source', live.filter(row => row.plugin?.form === 'extension'));
    for (const scope of PLUGIN_PACKAGE_SCOPES) {
      add(scope, scope === 'project' ? '项目' : '全局', 'scope',
        live.filter(row => row.plugin?.form === 'package' && row.plugin.scope === scope));
    }
  } else {
    add('global', '继承自全局', 'scope', live);
  }
  add('inactive', '未生效来源', 'scope', inactive, true);
  return result;
}

export function summarizeProjectCustomization(rows: readonly CapabilityRow[]): ProjectCustomizationSummary {
  const stats = computeStats(rows);
  return { projectOnly: stats.projectOnly, overridden: stats.customized - stats.projectOnly, totalCustomized: stats.customized };
}

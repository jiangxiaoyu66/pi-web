import { pluginPackageEnabled, pluginExtensionEnabled } from './plugin-sidebar-model';
import type { McpResponse, McpServerInfo, PluginsResponse, SkillInfo, SkillsResponse } from './api-types';
import type { SubagentProfile } from './subagents';
import type { CustomizationKind, RoleFieldOverrideMap, ProjectCustomizationSummary } from './miro-capabilities-contract';
import { summarizeProjectCustomization } from './miro-capability-tree';
import { mcpRowStateLabelKey, mcpSessionStateView } from '../components/mcp-config-helpers';
import { mcpServerTarget } from '../lib/mcp-server-display';
import { maskArgs, maskCommand, maskUrl } from '../lib/mcp-secrets';

type Overrides = Record<'skills' | 'agents', Record<string, boolean>>;
export type CapabilityKind = 'Skill' | '子代理' | 'MCP' | '插件' | '提示词';
export const capabilityKinds: readonly CapabilityKind[] = ['Skill', '子代理', 'MCP', '插件', '提示词'];

/** A profile with every field of the source kept, as the settings page's duplicate does. */
export function projectCopyOf(profile: SubagentProfile, name: string): Omit<SubagentProfile, 'scope' | 'filePath'> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(profile)) if (key !== 'scope' && key !== 'filePath') copy[key] = Array.isArray(value) ? [...value] : value;
  return { ...(copy as Omit<SubagentProfile, 'scope' | 'filePath'>), name };
}

/** What a project copy of a profile is named, as the settings page names a duplicate. */
export function copyName(taken: (name: string) => boolean, name: string): string {
  const base = name.replace(/-copy(?:-\d+)?$/, '');
  if (!taken(base)) return `${base}-copy`;
  for (let n = 2; ; n++) if (!taken(`${base}-copy-${n}`)) return `${base}-copy-${n}`;
}

export interface McpDetail {
  transport: 'stdio' | 'http';
  /** The command line or URL as the settings page shows it: masked here again, whatever the listing revealed. */
  target?: string;
  envNames: string[];
  headerNames: string[];
  /** Variables the entry names, never their values. */
  variables: string[];
  commandFields: number;
  fileEnabled: boolean;
  blockKey?: import("./i18n/types").MessageKey;
  history?: { labelKey: import("./i18n/types").MessageKey; toolCount?: number };
  oauth: boolean;
  signedIn?: boolean;
  masked: boolean;
  overrideKeys: string[];
}
export interface PluginDetail {
  /** `package`: one configured source and what it provided. `extension`: a single top-level file. */
  form: 'package' | 'extension';
  scope: 'global' | 'project';
  status: 'loaded' | 'installed' | 'missing' | 'disabled';
  enabled: boolean;
  version?: string;
  packageName?: string;
  description?: string;
  installedPath?: string;
  counts?: { extensions: number; skills: number; prompts: number; themes: number };
  resources: { kind: string; name: string; relativePath: string }[];
  filtered?: boolean;
}
export interface SkillMeta { baseDir: string; scope: 'project' | 'global' | 'path'; grouping: 'plugin' | 'local' | 'path'; sourceLabel: string; description: string; plugin?: string;
  /** Where Pi's own configuration decides this skill's availability and model visibility. */
  configPath: string;
  /** Set on an excluded skill: the SDK's `source`/`scope` for the excluded path. */
  excluded?: { source: string; scope: string };
}
export interface CapabilityRow {
  id: string; cwd: string; key: string; kind: CapabilityKind; name: string;
  profile?: SubagentProfile; choice: 'inherit' | 'on' | 'off'; source: string;
  status: string; canToggle: boolean; enabled: boolean; canReset: boolean; definition?: boolean;
  customization: CustomizationKind;
  isProjectCustomized: boolean;
  hasRoleFieldOverrides?: boolean;
  roleFieldKeys?: string[];
  rawSkill?: SkillsResponse['skills'][number];
  rawMcp?: McpServerInfo;
  pluginScope?: 'global' | 'project';
  trusted?: boolean;
  original: boolean | null;
  originalManual?: boolean;
  /** A skill the SDK loaded but keeps out of the model's catalog (`disable-model-invocation`): `/skill:name` only. */
  manualOnly?: boolean;
  /**
   * An installed skill that Pi's own settings keep out of the effective list. Resolved
   * by the SDK with `enabled: false`; `skill.excluded` carries the SDK's source and
   * scope. Pi does not report which setting matched, so no reason is attached.
   */
  excluded?: { source: string; scope: string };
  skillBlocked?: boolean;
  sourceLabel?: string;
  canEditRoleFields?: boolean;
  inactive?: 'shadowed' | 'untrusted';
  skill?: SkillMeta; mcp?: McpDetail; plugin?: PluginDetail;
}

async function request(url: string, options?: RequestInit): Promise<Response> {
  const response = await fetch(url, { cache: 'no-store', ...options });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || `请求失败 (${response.status})`);
  }
  return response;
}
async function read<T>(url: string): Promise<T> {
  return (await request(url)).json();
}
const endpoint = '/api/miro/project-overrides';
const state = (enabled: boolean) => enabled ? '已启用' : '已停用';
const scopes = { project: '项目', workspace: '工作区', global: '全局', builtin: '内置' };

/**
 * Display facts of an MCP entry. Env and header values never reach the browser
 * (the listing sends names only); the command, arguments and URL are masked
 * once more here with the listing's own rules, so a project nobody trusted yet
 * shows in this dialog no more than the settings page shows.
 */
export function mcpDetail(s: McpServerInfo, mcp: Pick<McpResponse, 'mcp' | 'project'>): McpDetail {
  const command = s.command !== undefined ? maskCommand(s.command) : undefined;
  const args = s.args !== undefined ? maskArgs(s.args) : undefined;
  const shown = {
    transport: s.transport,
    command: command?.value,
    args: args?.args,
    url: s.url !== undefined ? maskUrl(s.url).value : undefined,
  };
  return {
    transport: s.transport ?? (s.url !== undefined ? 'http' : 'stdio'),
    target: mcpServerTarget(shown),
    envNames: s.envNames,
    headerNames: s.headerNames,
    variables: s.variableReferences.flatMap(reference => reference.variables),
    commandFields: s.commandFields.length,
    fileEnabled: s.enabled,
    blockKey: s.invalidError ? 'mcp.state.invalid' : s.webPasswordField ? 'mcp.state.web-password' :
      !mcp.mcp.available ? 'mcp.state.mcp-off' : mcp.project?.trust?.decision !== true ? 'mcp.state.not-trusted' :
      s.scope === 'global' && s.shadowedByProject ? 'mcp.state.replaced' : s.scope === 'global' && s.overriddenByProject ? 'mcp.state.overridden' :
      !s.projectEnabled && (s.scope === 'global' || s.enabled || (s.override && !s.override.keys.includes('enabled'))) ? 'projectMcp.noOptIn' : undefined,
    history: !s.status ? undefined : s.status.origin === 'test'
      ? { labelKey: mcpRowStateLabelKey(s.status.state, s.status), toolCount: s.status.toolCount }
      : { labelKey: mcpSessionStateView(s.status).key },
    oauth: s.usesOAuth,
    ...(s.signedIn !== undefined ? { signedIn: s.signedIn } : {}),
    masked: s.masked || command?.masked === true || args?.masked === true,
    overrideKeys: s.override?.keys ?? [],
  };
}

export async function loadCapabilities(cwd: string): Promise<CapabilityRow[]> {
  return (await loadProjectCapabilitiesSnapshot(cwd)).rows;
}

export interface ProjectCapabilitiesSnapshot {
  cwd: string;
  rows: CapabilityRow[];
  trusted: boolean;
  projectTrust: McpResponse['project'] | undefined;
  mcpResponse: McpResponse;
  skills: SkillsResponse['skills'];
  summary: ProjectCustomizationSummary;
}

export async function loadProjectCapabilitiesSnapshot(cwd: string): Promise<ProjectCapabilitiesSnapshot> {
  if (!cwd.trim()) throw new Error('请选择项目');
  const query = `?cwd=${encodeURIComponent(cwd)}`;
  const [[skills, excluded, diagnostics], { profiles }, mcp, overrides, plugins, roleFieldsResponse] = await Promise.all([
    read<SkillsResponse>(`/api/skills${query}`).then((r): [SkillInfo[], SkillInfo[], SkillsResponse['diagnostics']] => [r.skills, r.excluded ?? [], r.diagnostics]),
    read<{ profiles: SubagentProfile[] }>(`/api/subagents/profiles${query}`),
    read<McpResponse>(`/api/mcp${query}`), read<Overrides>(endpoint + query),
    read<PluginsResponse>(`/api/plugins${query}`),
    read<{ roles: Record<string, RoleFieldOverrideMap> }>(`/api/miro/project-role-fields${query}`).catch(() => ({ roles: {} as Record<string, RoleFieldOverrideMap> })),
  ]);
  const trusted = mcp.project?.trust?.decision === true;
  function availability(map: Record<string, boolean>, key: string, inherited: boolean, definition = false, projectDefault = false) {
    const canReset = Object.hasOwn(map, key);
    const enabled = trusted && (canReset ? map[key] : projectDefault);
    const choice: CapabilityRow['choice'] = canReset ? map[key] ? 'on' : 'off' : definition ? inherited ? 'on' : 'off' : 'inherit';
    return { cwd, key, choice, definition, canReset: !definition && canReset, enabled, original: definition ? null : inherited, canToggle: true, status: `${definition ? canReset && !trusted ? '项目自身状态 · 未明确信任，忽略设置' : '项目自身状态' : canReset ? trusted ? '项目覆盖' : '未明确信任，忽略覆盖' : '项目默认停用'} · ${state(enabled)}` };
  }
  const priority = { builtin: 0, global: 1, workspace: 2, project: 3 };
  const winners = new Map<string, SubagentProfile>();
  for (const p of profiles) {
    if (priority[p.scope] >= 2 && !mcp.project?.trust?.trusted) continue;
    const key = p.name.toLowerCase();
    if (!winners.has(key) || priority[p.scope] > priority[winners.get(key)!.scope]) winners.set(key, p);
  }
  const agents = [...winners.values(), ...profiles.filter(p => winners.get(p.name.toLowerCase()) !== p)];
  const flagsByAgent = Object.fromEntries(Object.entries(overrides.agents).map(([name, enabled]) => [name.toLowerCase(), enabled]));
  const agentLabels = agents.map(p => p.displayName || p.name);
  const skillMeta = (s: SkillsResponse['skills'][number]): SkillMeta => ({
    baseDir: s.baseDir, scope: s.grouping?.scope ?? (s.sourceInfo?.scope === 'user' ? 'global' : s.sourceInfo?.scope === 'project' ? 'project' : 'path'),
    grouping: s.grouping?.kind ?? 'local', sourceLabel: s.grouping?.sourceLabel ?? s.sourceInfo?.source ?? '', description: s.description, plugin: s.grouping?.kind === 'plugin' ? s.grouping.sourceLabel : undefined,
    ...(s.excluded ? { excluded: s.excluded } : {}),
    configPath: s.grouping?.kind === 'plugin' && s.grouping.sourceLabel
      ? `${s.grouping.sourceLabel}（全局或项目 settings.json 的 packages 过滤）`
      : s.grouping?.scope === 'project' || s.sourceInfo?.scope === 'project' ? '.pi/settings.json（skills）'
      : s.grouping?.scope === 'global' || s.sourceInfo?.scope === 'user' ? '~/.pi/agent/settings.json（skills）'
      : 'settings.json（skills 路径条目）',
  });
  /**
   * Skills follow the Pi SDK alone: the listing is what `DefaultResourceLoader`
   * loads for this folder, so `enabled` means loaded, including manual-only
   * skills. `disable-model-invocation` remains a separate fact. Nothing here reads
   * or writes a project skill switch; the official settings own that.
   */
  const skillState = (s: SkillsResponse['skills'][number], meta: SkillMeta) => {
    const manualOnly = s.disableModelInvocation === true;
    const enabled = true;
    const status = `${manualOnly ? '已加载 · 仅手动调用（/skill:' + s.name + '）' : '已加载 · 模型可见'}${meta.grouping === 'plugin' ? ` · 插件包 · ${meta.sourceLabel}` : ''}`;
    return { cwd, key: s.name, choice: 'inherit' as const, canToggle: false, canReset: false, enabled, original: null, originalManual: manualOnly, manualOnly, skillBlocked: false, status };
  };
  /**
   * The third skill state. These rows are not `inactive`: the skill is installed and
   * resolved, Pi just excludes it, so it counts in the scope's total and is found by
   * search, while reading as not enabled. There is no switch: enabling it means editing
   * Pi's settings, which this panel only points at (see `excludedConfigPath`).
   */
  const excludedSkillState = (s: SkillInfo) => ({
    cwd, key: s.name, choice: 'inherit' as const, canToggle: false, canReset: false, enabled: false, original: null, originalManual: false, manualOnly: false,
    skillBlocked: false, excluded: s.excluded, status: `已安装 · 被 Pi 配置排除${s.disableModelInvocation ? `（排除优先：启用后也仅 /skill:${s.name} 手动调用）` : '（不加载、模型不可见）'}`,
  });
  /**
   * Which settings file holds the entry that can exclude this skill. Stated by scope and
   * by the SDK's source kind only: `npm:`/git packages are filtered through a `packages`
   * entry, a directory or file listed in `skills` through that list. Which pattern matched
   * is not reported by Pi, so it is not named here.
   */
  const excludedConfigPath = (s: SkillInfo): string => {
    const file = s.excluded?.scope === 'project' ? '.pi/settings.json' : s.excluded?.scope === 'user' ? '~/.pi/agent/settings.json' : '全局或项目 settings.json';
    return /^(npm:|git|https?:)/.test(s.excluded?.source ?? '') ? `${file}（packages 条目的 skills 过滤）` : `${file}（skills 过滤）`;
  };
  type BaseRow = Omit<CapabilityRow, 'customization' | 'isProjectCustomized'>;
  const baseRows: BaseRow[] = [
    ...skills.map((s): BaseRow => {
      const meta = skillMeta(s);
      const row = skillState(s, meta);
      return { ...row, id: `skill:${s.filePath}`, kind: 'Skill', name: s.name, source: s.filePath, skill: meta, rawSkill: s };
    }),
    ...[...new Map((diagnostics ?? []).flatMap(({ collision }) => collision?.resourceType === 'skill' && collision.winnerPath !== collision.loserPath && !skills.some(s => s.filePath === collision.loserPath)
      ? [[collision.loserPath, collision] as const] : [])).values()].map((s): BaseRow => ({
        id: `skill:${s.loserPath}`, cwd, key: s.name, kind: 'Skill', name: s.name, source: s.loserPath, choice: 'inherit',
        original: null, sourceLabel: s.loserSource, inactive: 'shadowed', enabled: false, canToggle: false, canReset: false, status: `被遮蔽 · 生效来源：${s.winnerPath}`,
      })),
    ...(excluded ?? []).map((s): BaseRow => ({
      ...excludedSkillState(s), id: `skill:${s.filePath}`, kind: 'Skill', name: s.name, source: s.filePath,
      skill: { ...skillMeta(s), configPath: excludedConfigPath(s) }, rawSkill: s,
    })),
    ...agents.map((p): BaseRow => {
      const key = p.name.toLowerCase();
      const parent = profiles.filter(other => other.name.toLowerCase() === key && other.scope !== 'project').sort((a, b) => priority[b.scope] - priority[a.scope])[0];
      const definition = p.scope === 'project' && !parent;
      const row = availability(flagsByAgent, key, p.enabled, definition, (p.scope === 'project' || (p.scope === 'builtin' && p.inheritInProjects === true)) && p.enabled);
      if (!row.canReset && !definition && p.scope === 'builtin' && p.inheritInProjects) row.status = `默认继承内置角色 · ${state(row.enabled)}`;
      if (p.scope === 'project' && parent) row.original = parent.enabled;
      const inactive = priority[p.scope] >= 2 && !mcp.project?.trust?.trusted ? 'untrusted' : winners.get(key) !== p ? 'shadowed' : undefined;
      return { ...row, ...(inactive ? { inactive, enabled: false, canToggle: false, canReset: false, status: inactive === 'shadowed' ? '被更高优先级的同名角色遮蔽' : '项目未受信任，未加载' } : {}),
        profile: p, canEditRoleFields: trusted && !inactive && p.scope !== 'project', source: `${scopes[p.scope]} · ${p.filePath || p.name}`,
        id: `agent:${p.scope}:${p.filePath ?? p.name}`, kind: '子代理', name: agentLabels.indexOf(p.displayName || p.name) === agentLabels.lastIndexOf(p.displayName || p.name)
          ? p.displayName || p.name : `${p.displayName || p.name} (${scopes[p.scope]}: ${p.name})` };
    }),
    // A sparse project override is the global server's effective configuration,
    // not another source. Keep its scoped identity for testing and project-only
    // writes; retain separate rows only for full definitions or ignored overrides.
    ...mcp.servers.filter(s => !(trusted && s.scope === 'global' && s.overriddenByProject &&
      mcp.servers.some(other => other.scope === 'project' && other.name === s.name && other.override && !other.invalidError)))
      .map((s): BaseRow => {
      const definition = s.scope === 'project' && !s.override;
      const inactive = trusted && s.scope === 'global' && (s.shadowedByProject || s.overriddenByProject) ? 'shadowed' : !trusted && s.scope === 'project' ? 'untrusted' : undefined;
      const canToggle = !inactive && trusted && mcp.mcp.available && !s.invalidError && (!s.webPasswordField || s.enabled);
      const base = s.scope === 'project' && !definition ? mcp.servers.find(other => other.scope === 'global' && other.name === s.name) : s;
      const enabled = !inactive && mcp.mcp.available && !s.invalidError && !s.webPasswordField && s.projectEnabled === true;
      return { cwd, key: s.name, id: `mcp:${s.scope}:${s.name}`, kind: 'MCP', name: s.name, definition, mcp: mcpDetail(s, mcp), rawMcp: s,
        source: s.sourcePath, choice: definition || s.override?.keys.includes('enabled') ? s.projectEnabled ? 'on' : 'off' : 'inherit', original: definition ? null : base?.enabled ?? null, inactive, enabled, canToggle, canReset: !definition && !inactive && trusted && mcp.mcp.available && !!s.override?.keys.includes('enabled'),
        status: inactive === 'shadowed' ? '由项目同名配置接管' : `${definition ? '项目定义' : s.override?.keys.includes('enabled') ? '项目覆盖' : '继承全局'} · ${s.invalidError ? `配置无效：${s.invalidError}` : !trusted && s.scope === 'project' ? '项目未受信任，未加载' :
          s.webPasswordField ? '引用 Web 密码，不连接' : !mcp.mcp.available ? mcp.mcp.error : state(enabled)}${!trusted && s.scope === 'global' ? ' · 未明确信任，不可写项目配置' : ''}` };
    }),
    // These are the same configuration flags as Settings, not a per-project loading policy.
    ...plugins.packages.map((p): BaseRow => {
      const enabled = pluginPackageEnabled(p);
      return { cwd, key: `${p.scope}:${p.source}`, id: `plugin:${p.scope}:${p.source}`, kind: '插件', name: p.source,
        source: p.installedPath ?? p.source, choice: 'inherit', original: enabled, enabled, canToggle: false, canReset: false,
        status: `插件包 · ${scopes[p.scope]} · 配置${state(enabled)}${p.filtered && enabled ? ' · 已过滤' : ''}`,
        plugin: { form: 'package', scope: p.scope, status: p.status, enabled, version: p.version, packageName: p.packageName, description: p.description, installedPath: p.installedPath,
          counts: p.counts, resources: p.resources, filtered: p.filtered } };
    }),
    ...plugins.standaloneExtensions.map((x): BaseRow => {
      const enabled = pluginExtensionEnabled(x);
      return { cwd, key: `${x.scope}:${x.path}`, id: `extension:${x.scope}:${x.path}`, kind: '插件', name: x.name, source: x.path,
        choice: 'inherit', original: enabled, enabled, canToggle: false, canReset: false, status: `独立扩展 · ${scopes[x.scope]} · 配置${state(enabled)}`,
        plugin: { form: 'extension', scope: x.scope, status: enabled ? 'loaded' : 'disabled', enabled, resources: [{ kind: 'extension', name: x.name, relativePath: x.relativePath }] } };
    }),
  ];
  const rows: CapabilityRow[] = baseRows.map(row => {
    const patch = trusted && row.kind === '子代理' && row.profile?.scope !== 'project' && Object.hasOwn(roleFieldsResponse?.roles ?? {}, row.key)
      ? roleFieldsResponse.roles[row.key] : undefined;
    const roleFieldKeys = patch ? Object.keys(patch) : [];
    const hasRoleFieldOverrides = roleFieldKeys.length > 0;
    const customization: CustomizationKind = row.inactive ? 'inherited'
      : row.definition ? 'project-only'
      : row.profile?.scope === 'project' ? 'role-forked'
      : trusted && row.choice === 'off' ? 'blocked'
      : trusted && row.choice === 'on' ? 'forced-on'
      : hasRoleFieldOverrides ? 'role-tuned' : 'inherited';
    return { ...row, trusted, customization, isProjectCustomized: !row.inactive && customization !== 'inherited',
      ...(row.plugin ? { pluginScope: row.plugin.scope } : {}),
      ...(hasRoleFieldOverrides ? { hasRoleFieldOverrides, roleFieldKeys } : {}) };
  });
  return { cwd, rows, trusted, projectTrust: mcp.project, mcpResponse: mcp, skills, summary: summarizeProjectCustomization(rows) };
}

/**
 * Writes a copy of an inherited profile into the selected project's own
 * `.pi/agents/` only. `createOnly` makes the route refuse (409) when the
 * project already holds a profile of that name, so an existing project copy,
 * or one made meanwhile, is never replaced. The global and workspace sources
 * are not touched: the project's file wins by name.
 */
export async function createProjectCopy(cwd: string, row: CapabilityRow, profile: Omit<SubagentProfile, 'scope' | 'filePath'>, createOnly = true): Promise<void> {
  if (!cwd.trim() || cwd !== row.cwd || !row.profile || row.inactive) throw new Error('此能力不支持该项目操作');
  const body: Record<string, unknown> = { cwd, scope: 'project', profile };
  if (createOnly) body.createOnly = true;
  else if (row.profile.scope === 'project') body.expectedProjectProfile = row.profile;
  else throw new Error('只能更新此项目的角色副本');
  await request('/api/subagents/profiles', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

export async function toggleCapability(cwd: string, row: CapabilityRow, enabled: boolean | null = !row.enabled): Promise<void> {
  if (!cwd.trim() || cwd !== row.cwd || row.inactive || !['Skill', '子代理', 'MCP'].includes(row.kind) || (row.definition && enabled === null) || !(enabled === null ? row.canReset : row.canToggle)) throw new Error('此能力不支持该项目操作');
  const mcp = row.kind === 'MCP';
  const key = row.kind === '子代理' ? row.key.toLowerCase() : row.key;
  const body = !mcp ? { cwd, kind: row.kind === 'Skill' ? 'skills' : 'agents', name: key, enabled } :
    row.definition ? { cwd, scope: 'project', name: row.key, action: enabled ? 'enable' : 'disable' } :
    { cwd, name: row.key, action: 'set-in-project', enabled };
  await request(mcp ? '/api/mcp' : endpoint, { method: mcp ? 'POST' : 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

export interface BatchSkipCounts {
  duplicate: number;
  unsupported: number;
  unchanged: number;
}

export function planBatchToggleCapabilities(cwd: string, rows: readonly CapabilityRow[], enabled: boolean | null) {
  const targets: CapabilityRow[] = [];
  const skipped: BatchSkipCounts = { duplicate: 0, unsupported: 0, unchanged: 0 };
  const seen = new Set<string>();
  const choice = enabled === null ? 'inherit' : enabled ? 'on' : 'off';
  for (const row of rows) {
    if (row.cwd !== cwd || row.inactive || !['Skill', '子代理', 'MCP'].includes(row.kind)) { skipped.unsupported++; continue; }
    const key = JSON.stringify([row.kind, row.kind === '子代理' ? row.key.toLowerCase() : row.key]);
    if (seen.has(key)) { skipped.duplicate++; continue; }
    // An already inherited row is a no-op even when no override exists to delete.
    const writable = enabled === null ? !row.definition && (row.canReset || (row.choice === 'inherit' && row.canToggle)) : row.canToggle;
    if (!writable) { skipped.unsupported++; continue; }
    seen.add(key);
    if (row.choice === choice) { skipped.unchanged++; continue; }
    targets.push(row);
  }
  return { targets, skipped };
}

export function formatBatchConfirmMessage(group: string, enabled: boolean | null, plan: { targets: readonly CapabilityRow[]; skipped: BatchSkipCounts }, filtered = false): string {
  const count = plan.targets.length;
  const scope = filtered ? `「${group}」组内当前匹配的 ${count} 项能力` : `「${group}」组内的 ${count} 项能力`;
  const lead = enabled === null ? `将${scope}在本项目恢复为「跟随上级」？` : `在本项目${enabled ? '启用' : '停用'}${scope}？`;
  const already = enabled === null ? '已跟随上级' : enabled ? '已启用' : '已停用';
  const notes = ['不影响其他项目'];
  const skips: string[] = [];
  if (plan.skipped.unchanged > 0) skips.push(`${plan.skipped.unchanged} 项${already}`);
  if (plan.skipped.unsupported > 0) skips.push(`${plan.skipped.unsupported} 项不适用此操作`);
  if (skips.length > 0) notes.push(`另 ${skips.join('、')}，将跳过`);
  return `${lead}（${notes.join('；')}）`;
}

export function formatBatchSkipped(skipped: BatchSkipCounts): string {
  const parts: string[] = [];
  if (skipped.unchanged > 0) parts.push(`无变化 ${skipped.unchanged}`);
  if (skipped.unsupported > 0) parts.push(`不适用 ${skipped.unsupported}`);
  if (skipped.duplicate > 0) parts.push(`重复 ${skipped.duplicate}`);
  return parts.join(' / ');
}

export async function batchToggleCapabilities(cwd: string, rows: readonly CapabilityRow[], enabled: boolean | null) {
  if (!cwd.trim()) throw new Error('批量操作必须指定单一项目');
  const { targets, skipped } = planBatchToggleCapabilities(cwd, rows, enabled);
  const report = { updated: 0, skipped, failures: [] as { id: string; name: string; source: string; error: string }[] };
  for (const row of targets) {
    try { await toggleCapability(cwd, row, enabled); report.updated++; }
    catch (error) { report.failures.push({ id: row.id, name: row.name, source: row.source, error: error instanceof Error ? error.message : String(error) }); }
  }
  return report;
}

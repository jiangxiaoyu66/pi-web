import type { CapabilityRow } from './miro-project-capabilities';
import type { CapabilityGroupNode, SkillDirectoryStats } from './miro-capabilities-contract';
import { computeStats } from './miro-capability-stats';


type Node = CapabilityGroupNode<CapabilityRow>;
export function uniqueSidebarSkills(rows: readonly CapabilityRow[]): CapabilityRow[] {
  const result = new Map<string, CapabilityRow>();
  for (const row of rows) {
    if (row.kind !== 'Skill') continue;
    const key = row.rawSkill?.filePath || row.source || row.id;
    const existing = result.get(key);
    if (!existing || (existing.inactive && !row.inactive)) result.set(key, row);
  }
  return [...result.values()];
}

function group(id: string, label: string, nodeKind: Node['nodeKind'], depth: number,
  leaves: CapabilityRow[], children: Node[], sourceTitle?: string): Node {
  const allRows = [...leaves, ...children.flatMap(child => child.allRows)];
  const stats = computeStats(allRows);
  const skillDirectories: SkillDirectoryStats = { total: 0, active: 0, partial: 0 };
  for (const child of children) {
    const dirs = child.skillDirectories!;
    skillDirectories.total += dirs.total;
    skillDirectories.active += dirs.active;
    skillDirectories.partial += dirs.partial;
    if (child.nodeKind !== 'directory') continue;
    skillDirectories.total++;
    if (child.stats.active === child.stats.total) skillDirectories.active++;
    else if (child.stats.active > 0) skillDirectories.partial++;
  }
  return { id, label, nodeKind, depth, leaves, children, allRows, stats, skillDirectories, sourceTitle };
}

const scopeLabels = { project: '本项目专属', global: '全局来源', path: '额外路径' };
type Scope = keyof typeof scopeLabels;
type Location = { kind: 'package' | 'directory'; name: string; path: string; key: string };
const container = /^(?:skills|\.pi|\.agents|node_modules)$/i;
const segments = (path: string) => path.replace(/\\/g, '/').split('/');

function locate(row: CapabilityRow): Location | undefined {
  const skill = row.rawSkill;
  if (!skill) return;
  const metadata = skill.grouping;
  const info = skill.sourceInfo;
  const packageOrigin = metadata?.kind === 'plugin' || info?.origin === 'package';
  const packageSource = metadata?.sourceKey || info?.source || '';
  const packageName = packageOrigin && /^npm:((?:@[^/@]+\/)?[^/@]+)(?:@.*)?$/.exec(packageSource)?.[1];
  const packageRoot = info?.packageRoot || info?.baseDir;
  if (packageName) {
    return { kind: 'package', name: packageName, path: packageRoot || packageSource, key: packageRoot || packageSource };
  }

  const file = skill.filePath;
  if (!/^(?:\/|[a-z]:[\\/]|\\\\)/i.test(file)) return;
  const windows = /^(?:[a-z]:|\\\\)/i.test(file);
  const posix = windows ? file.replace(/\\/g, '/') : file;
  const parent = posix.split('/');
  const filename = parent.pop();
  if (filename?.toLowerCase() === 'skill.md') parent.pop();
  if (parent.includes('..') || parent.includes('.')) return;
  // A configured root is a boundary, not a group: never fall back to its parent.
  const relative = metadata?.kind === 'local' ? metadata.directorySegments : packageOrigin ? metadata?.packageDirectorySegments : undefined;
  const minLength = relative ? parent.length - relative.length : windows ? (posix.startsWith('//') ? 4 : 1) : 1;
  while (parent.length > minLength) {
    const name = parent.at(-1)!;
    // With unknown roots, config containers are the boundary between skill paths and unrelated ancestors.
    if (!relative && container.test(name)) return;
    if (name && !container.test(name)) {
      const path = parent.join('/');
      return { kind: 'directory', name, path: windows && file.includes('\\') ? path.replace(/\//g, '\\') : path,
        key: windows ? path.toLowerCase() : path };
    }
    parent.pop();
  }
}

function shortestLabel(at: Location, siblings: readonly Location[]) {
  const sameName = siblings.filter(other => other !== at && other.name === at.name);
  if (!sameName.length) return at.name;
  const own = segments(at.path);
  for (let count = 2; count <= own.length; count++) {
    const label = own.slice(-count).join('/');
    if (label && !sameName.some(other => segments(other.path).slice(-count).join('/') === label)) return label;
  }
  return at.path;
}

/** One actual parent (or npm package) per skill, inside its loader scope. */
export function buildSkillSidebar(rows: readonly CapabilityRow[]): Node[] {
  const unique = uniqueSidebarSkills(rows);
  const scopes = new Map<Scope, { direct: CapabilityRow[]; groups: Map<string, { at: Location; leaves: CapabilityRow[] }> }>();
  for (const row of unique) {
    if (row.inactive) continue;
    const info = row.rawSkill?.sourceInfo;
    const sdkScope = info?.scope ?? info?.source;
    const scope = row.rawSkill?.grouping?.scope ?? row.skill?.scope
      ?? (sdkScope === 'user' ? 'global' : sdkScope === 'project' || row.definition ? 'project' : 'path');
    let section = scopes.get(scope);
    if (!section) { section = { direct: [], groups: new Map() }; scopes.set(scope, section); }
    const at = locate(row);
    if (!at) { section.direct.push(row); continue; }
    const id = JSON.stringify(['skill-sidebar', scope, at.kind, at.kind === 'package' ? at.name : '', at.key]);
    let entry = section.groups.get(id);
    if (!entry) { entry = { at, leaves: [] }; section.groups.set(id, entry); }
    entry.leaves.push(row);
  }
  const result = (Object.keys(scopeLabels) as Scope[]).flatMap(scope => {
    const section = scopes.get(scope);
    if (!section) return [];
    const siblings = [...section.groups.values()].map(({ at }) => at);
    const children = [...section.groups].map(([id, { at, leaves }]) =>
      group(id, shortestLabel(at, siblings), at.kind, 1, leaves, [], at.path));
    const local = new Map<string, { leaves: CapabilityRow[]; children: Node[] }>();
    const bucket = (row: CapabilityRow) => {
      const meta = row.rawSkill?.grouping;
      if (meta?.kind !== 'local') return;
      let value = local.get(meta.sourceKey);
      if (!value) { value = { leaves: [], children: [] }; local.set(meta.sourceKey, value); }
      return value;
    };
    const direct = section.direct.filter(row => {
      const target = bucket(row);
      if (target) target.leaves.push(row);
      return !target;
    });
    const sources = children.filter(child => {
      const target = bucket(child.leaves[0]);
      if (target) target.children.push({ ...child, depth: 2 });
      return !target;
    });
    const roots = [...local].map(([path, value]) => group(JSON.stringify([scope, 'local', path]), '本地技能', 'source', 1, value.leaves, value.children, path));
    return [group(`skill-sidebar:${scope}`, scopeLabels[scope], 'scope', 0, direct, [...roots, ...sources])];
  });
  const inactive = unique.filter(row => row.inactive);
  if (inactive.length) result.push(group('skill-sidebar:inactive', '未生效来源', 'scope', 0, inactive, []));
  return result;
}

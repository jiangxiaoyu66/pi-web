import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import lockfile from 'proper-lockfile';
import { DefaultPackageManager, SettingsManager, getAgentDir, loadSkills } from '@earendil-works/pi-coding-agent';
import { getProjectTrustStatus } from './project-trust';
import { serializeByKey } from './key-serializer';
import { writePrivateFileAtomicSync } from './atomic-file';

export type SkillChoice = 'inherit' | 'load' | 'unload';
type Document = Record<string, unknown>;
const queue = Symbol.for('pi-web:project-skill-settings');
function fail(message = '已有复杂配置，无法安全修改；请手动编辑 .pi/settings.json。'): never { throw new Error(message); }
function location(cwd: string) {
  const dir = join(cwd, '.pi');
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) fail('拒绝符号链接或非目录 .pi');
  return { dir, file: join(dir, 'settings.json') };
}
function read(cwd: string) {
  const { file } = location(cwd);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { text: null, data: {} as Document };
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128 * 1024) fail('配置必须是有限大小的普通文件，不能是链接');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file));
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('无效的项目 settings.json');
  return { text, data: data as Document };
}
function strings(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(x => typeof x === 'string')) fail();
  return value as string[];
}

/** Plan only the CLI's exact-path forms. Never rewrite globs or ordinary package filters. */
export function planSkillSettings(data: Document, path: string, source: string | null, packagePath: string | null, choice: SkillChoice) {
  const next = structuredClone(data);
  let current: string[];
  let set: (values: string[]) => void;
  let plain = false;
  if (source !== null) {
    if (!source.startsWith('npm:') || !packagePath || packagePath.startsWith('../') || isAbsolute(packagePath)) fail('此包来源暂不支持项目加载操作');
    const packages = next.packages === undefined ? [] : next.packages;
    if (!Array.isArray(packages)) fail();
    // Same-name/version aliases need identity-aware merging; refuse rather than replace them.
    const identity = source.replace(/@[^@/]+$/, '');
    const matches = packages.flatMap((p, i) => {
      const s = typeof p === 'string' ? p : p?.source;
      if (typeof s !== 'string') return fail();
      return s.replace(/@[^@/]+$/, '') === identity ? [i] : [];
    });
    if (matches.length > 1) fail();
    const index = matches[0];
    const pkg = index === undefined ? { source, autoload: false } : packages[index];
    if (!pkg || typeof pkg !== 'object' || pkg.source !== source || pkg.autoload !== false) fail();
    current = strings(pkg.skills);
    path = packagePath;
    set = values => {
      if (values.length) pkg.skills = values; else delete pkg.skills;
      if (index === undefined) { if (values.length) packages.push(pkg); }
      else if (Object.keys(pkg).every(k => k === 'source' || k === 'autoload')) packages.splice(index, 1);
      if (packages.length) next.packages = packages; else delete next.packages;
    };
  } else {
    current = strings(next.skills);
    plain = true;
    set = values => { if (values.length) next.skills = values; else delete next.skills; };
  }
  // Existing rules for other resources may be retained only when exact. No broad rules.
  if (current.some(x => !x.startsWith('+') && !x.startsWith('-') && x !== path && !(plain && isAbsolute(x) && current.filter(p => p === '+' + x || p === '-' + x).length === 1))) fail();
  if (current.some(x => /[!*?\[\]{}]/.test(x))) fail();
  // Relative/home-expanded aliases could conflict with a new absolute rule.
  // Do not pretend a force-include overrides an existing force-exclude.
  if (plain && current.some(x => (x.startsWith('+') || x.startsWith('-')) && !isAbsolute(x.slice(1)))) fail();
  const positives = current.filter(x => x === '+' + path).length;
  const negatives = current.filter(x => x === '-' + path).length;
  const plains = current.filter(x => x === path).length;
  if (positives + negatives > 1 || plains > 1 || (plain && plains && positives + negatives !== 1)) fail();
  const previous: SkillChoice = positives ? 'load' : negatives ? 'unload' : 'inherit';
  const values = current.filter(x => x !== path && x !== '+' + path && x !== '-' + path);
  if (choice !== 'inherit') {
    if (plain) values.push(path);
    values.push((choice === 'load' ? '+' : '-') + path);
  }
  set(values);
  return { next, previous };
}

async function inspect(cwd: string, path: string, data: Document, agentDir: string) {
  if (!isAbsolute(cwd) || !isAbsolute(path)) fail('无效路径');
  if (!getProjectTrustStatus(cwd, agentDir).trusted) fail('项目未受信任，不能修改加载配置');
  // We already own the settings-file lock during PATCH. SDK's disk storage
  // would try to acquire that same lock even for a read. Supply a read-only
  // snapshot storage instead; filtering still runs entirely in the SDK.
  const settingsManager = SettingsManager.fromStorage({
    withLock(scope, fn) {
      const file = join(agentDir, 'settings.json');
      const text = scope === 'project' ? JSON.stringify(data) : lstatSync(file, { throwIfNoEntry: false }) ? readFileSync(file, 'utf8') : undefined;
      return fn(text);
    },
  }, { projectTrusted: true });
  if (settingsManager.drainErrors().length) fail('无法读取 Pi 配置');
  const resources = await new DefaultPackageManager({ cwd, agentDir, settingsManager }).resolve(async () => 'skip');
  const resource = resources.skills.find(r => r.path === path);
  if (!resource) fail('技能不在 SDK 已解析资源中');
  const parsed = loadSkills({ cwd, agentDir, skillPaths: [path], includeDefaults: false }).skills;
  if (parsed.length !== 1) fail('技能无法加载');
  const otherPaths = resources.skills.filter(r => r.enabled && r.path !== path).map(r => r.path);
  if (loadSkills({ cwd, agentDir, skillPaths: otherPaths, includeDefaults: false }).skills.some(s => s.name === parsed[0].name)) fail('同名技能存在遮蔽风险，拒绝修改');
  const meta = resource.metadata;
  const source = meta.origin === 'package' ? meta.source : null;
  const packagePath = source && meta.baseDir ? relative(meta.baseDir, path).split('\\').join('/') : null;
  const { previous } = planSkillSettings(data, path, source, packagePath, 'inherit');
  return { choice: previous, loaded: resource.enabled, manualOnly: parsed[0].disableModelInvocation, source, packagePath };
}

export async function readProjectSkillControl(cwd: string, path: string, agentDir = getAgentDir()) {
  const before = read(cwd);
  return inspect(cwd, path, before.data, agentDir);
}

export async function patchProjectSkillControl(cwd: string, path: string, choice: SkillChoice, expected: string, agentDir = getAgentDir()) {
  const result = await patchProjectSkillControls(cwd, [{ path, choice, expected }], agentDir);
  return result.controls[0];
}

export async function patchProjectSkillControls(cwd: string, items: Array<{ path: string; choice: SkillChoice; expected: string }>, agentDir = getAgentDir()) {
  if (!items.length || items.length > 1000 || new Set(items.map(item => item.path)).size !== items.length || items.some(item => !['inherit', 'load', 'unload'].includes(item.choice) || !['inherit', 'load', 'unload'].includes(item.expected))) fail('无效操作');
  if (!getProjectTrustStatus(cwd, agentDir).trusted) fail('项目未受信任');
  const { dir, file } = location(cwd);
  mkdirSync(dir, { recursive: true });
  return serializeByKey(queue, file, async () => {
    let compromised = false;
    const release = await lockfile.lock(file, { realpath: false, stale: Infinity, update: 1000, retries: { retries: 10, minTimeout: 25, maxTimeout: 500 }, onCompromised: () => { compromised = true; } });
    try {
      const before = read(cwd);
      let next = before.data;
      // Check every expected choice against the same locked snapshot before planning.
      const controls = await Promise.all(items.map(item => inspect(cwd, item.path, before.data, agentDir)));
      for (let i = 0; i < items.length; i++) {
        const item = items[i], control = controls[i];
        if (control.choice !== item.expected) fail('项目覆盖已变化，请刷新后重试');
        next = planSkillSettings(next, item.path, control.source, control.packagePath, item.choice).next;
      }
      if (compromised || read(cwd).text !== before.text) fail('配置已变化，请刷新后重试');
      if (!getProjectTrustStatus(cwd, agentDir).trusted) fail('项目信任已变化');
      const output = JSON.stringify(next, null, 2) + '\n';
      if (Buffer.byteLength(output) > 128 * 1024) fail('配置超过大小限制');
      if (JSON.stringify(next) !== JSON.stringify(before.data)) writePrivateFileAtomicSync(file, output);
      return { controls: await Promise.all(items.map(async item => ({ ...await readProjectSkillControl(cwd, item.path, agentDir), reloadRequired: true }))), reloadRequired: true };
    } finally { await release(); }
  });
}

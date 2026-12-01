import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import lockfile from 'proper-lockfile';
import { serializeByKey } from './key-serializer';
import { writePrivateFileAtomicSync } from './atomic-file';

export type PluginDisplayEntry = { purpose: string; deprecated: boolean; category?: string; source?: string; archived?: string; companion?: boolean };
export type PluginDisplayState = { version: 1; imported?: boolean; entries: Record<string, PluginDisplayEntry> };
const MAX = 262144;
const path = () => join(getAgentDir(), 'pi-web', 'plugin-display.json');
function bounded(file: string): unknown {
  if (!lstatSync(file).isFile()) throw Error('Not a regular file');
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX) throw Error('Invalid file size');
    const bytes = Buffer.alloc(MAX + 1);
    let n = 0;
    while (n < bytes.length) { const count = readSync(fd, bytes, n, bytes.length - n, null); if (!count) break; n += count; }
    if (n > MAX) throw Error('File too large');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, n)));
  } finally { closeSync(fd); }
}
function text(s: unknown, max: number): s is string { return typeof s === 'string' && s.length <= max && !/[\u0000-\u0008]/u.test(s) && s.isWellFormed(); }
export function validDisplayEntry(value: unknown): value is PluginDisplayEntry {
  if (!value || typeof value !== 'object') return false;
  const e = value as PluginDisplayEntry;
  return text(e.purpose, 4000) && typeof e.deprecated === 'boolean' && (e.category === undefined || text(e.category, 200)) && (e.source === undefined || text(e.source, 4096)) && (e.archived === undefined || text(e.archived, 4096)) && (e.companion === undefined || typeof e.companion === 'boolean');
}
export function readPluginDisplay(): PluginDisplayState {
  let value;
  try { value = bounded(path()) as PluginDisplayState; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, entries: {} }; throw e; }
  if (value.version !== 1 || !value.entries || Array.isArray(value.entries) || !Object.entries(value.entries).every(([k,v]) => text(k, 10000) && validDisplayEntry(v))) throw Error('Corrupt display metadata');
  return value;
}
export async function updatePluginDisplay(update: (state: PluginDisplayState) => void) {
  const file = path();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  return serializeByKey(Symbol.for('pi-web:plugin-display'), file, async () => {
    let compromised = false;
    const release = await lockfile.lock(file, { realpath: false, stale: Infinity, update: 1000, retries: 5, onCompromised: () => { compromised = true; } });
    try {
      const state = readPluginDisplay(); update(state);
      const json = JSON.stringify(state, null, 2) + '\n';
      if (Buffer.byteLength(json) > MAX || compromised) throw Error('Display metadata cannot be saved');
      writePrivateFileAtomicSync(file, json); return state;
    } finally { await release(); }
  });
}
export function seedDisplayCategories(bucket: import('./mcp-categories').McpCategoryBucket) {
  const entries = readPluginDisplay().entries;
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry.category || Object.hasOwn(bucket.assignments, key)) continue;
    let category = bucket.categories.find(c => c.name.toLocaleLowerCase() === entry.category!.toLocaleLowerCase());
    if (!category) {
      let id = `archive:${entry.category}`;
      while (bucket.categories.some(c => c.id === id)) id += ':';
      category = { id, name: entry.category }; bucket.categories.push(category);
    }
    bucket.assignments[key] = category.id;
  }
  return bucket;
}

/** Explicit one-time import; never reads archive source or backup contents. */
export async function seedCurrentPluginDisplay() {
  const settings = bounded(join(getAgentDir(), 'settings.json')) as { packages?: Array<string | {source: string}> };
  const categories: Record<string, string> = {
    'pi-browser-use': '浏览器与电脑', 'pi-computer-use': '浏览器与电脑', 'pi-scheduler': 'Agent 与任务',
    'pi-codex-accounts': '运行与管理', 'pi-file-tracker': '文件与代码', 'pi-file-diff': '文件与代码',
    'pi-statusline': '运行与管理', 'pi-ralph-loop': 'Agent 与任务', 'agent-fleet': 'Agent 与任务',
  };
  return updatePluginDisplay(state => {
    for (const item of settings.packages ?? []) {
      const source = typeof item === 'string' ? item : item.source;
      if (!text(source, 4096)) continue;
      const name = source.replace(/^npm:/, '').replace(/@[^/@]+$/, '').split('/').pop()!;
      const category = categories[name] || '运行与管理';
      state.entries[JSON.stringify(['global','package',source])] ??= { purpose: category, category, deprecated: false };
    }
    for (const [name, category] of [['ask-user-web','交互与输入'],['security','运行与管理'],['filter-output','运行与管理']]) {
      const source = join(getAgentDir(),'extensions', `${name}.ts`);
      try { if (!lstatSync(source).isFile()) continue; } catch { continue; }
      state.entries[JSON.stringify(['global','extension',source])] ??= { purpose: category, category, deprecated: false };
    }
  });
}

export async function importPluginArchive() {
  const manifest = bounded(join(getAgentDir(), 'plugin-archive', 'manifest.json')) as { local: Array<{original: string; archived: string; purpose: string; group: string}>; packages: Array<{source: string; purpose: string; group: string}> };
  if (!Array.isArray(manifest.local) || !Array.isArray(manifest.packages) || manifest.local.length + manifest.packages.length > 500) throw Error('Invalid archive manifest');
  return updatePluginDisplay(state => {
    if (state.imported) return;
    for (const item of manifest.local) {
      const entry = { source: item.original, archived: item.archived, purpose: item.purpose, category: item.group, deprecated: true, companion: item.original.includes('skill-config-wizard') };
      if (!validDisplayEntry(entry)) throw Error('Invalid local archive record');
      state.entries[JSON.stringify(['global', 'extension', item.original])] ??= entry;
    }
    for (const item of manifest.packages) {
      const entry = { source: item.source, purpose: item.purpose, category: item.group, deprecated: true, ...(item.source === 'npm:pi-mcp-adapter' ? { archived: 'npm cache (not configured)' } : {}) };
      if (!validDisplayEntry(entry)) throw Error('Invalid package archive record');
      state.entries[JSON.stringify(['global', 'package', item.source])] ??= entry;
    }
    state.imported = true;
  });
}

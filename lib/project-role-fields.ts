import { lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readRegularFileText } from './regular-file';
import { writePrivateFileAtomicSync } from './atomic-file';
import type { SubagentProfile } from './subagents';

type Fields = Partial<Pick<SubagentProfile, 'model' | 'thinking' | 'tools' | 'skills' | 'extensions' | 'loadSkills' | 'loadExtensions' | 'codemode' | 'mcp' | 'mcpServers'>>;
const fail = (): never => { throw new Error('Invalid role field override'); };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 256 && v.trim() === v && !/[\x00-\x1f]/.test(v);
const tools = ['read','bash','powershell','edit','write','grep','find','ls'];
function fields(value: unknown): Fields {
  if (!record(value)) return fail();
  for (const [k,v] of Object.entries(value)) {
    switch (k) {
      case 'model': if (!text(v)) fail(); break;
      case 'thinking': if (!['off','minimal','low','medium','high','xhigh','max'].includes(String(v)) || typeof v !== 'string') fail(); break;
      case 'codemode': if (v !== 'inherit' && v !== 'on' && v !== 'off') fail(); break;
      case 'mcp': if (v !== 'on' && v !== 'off') fail(); break;
      case 'loadSkills': case 'loadExtensions': if (typeof v !== 'boolean') fail(); break;
      case 'tools': case 'skills': case 'extensions': case 'mcpServers':
        if (!Array.isArray(v) || v.length > 256 || !v.every(s => text(s) && (k !== 'tools' || tools.includes(s) || /^ext:[^\s]+$/.test(s)))) fail(); break;
      default: fail();
    }
  }
  return value as Fields;
}
function location(cwd: string, name: string) {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(name) || name.length > 180) return fail();
  const dir = join(cwd,'.pi','role-fields');
  for (const p of [join(cwd,'.pi'),dir]) {
    const s = lstatSync(p,{throwIfNoEntry:false}); if (s && !s.isDirectory()) fail();
  }
  const file = join(dir,name.toLowerCase()+'.json');
  const stat = lstatSync(file,{throwIfNoEntry:false});
  if (stat && (!stat.isFile() || stat.nlink !== 1)) fail();
  return { dir,file,stat };
}
export function readRoleFields(cwd: string,name: string): Fields {
  const {file,stat} = location(cwd,name);
  return stat ? fields(JSON.parse(readRegularFileText(file,65536) || fail())) : {};
}
export function replaceRoleFields(cwd: string,name: string,value: unknown) {
  const result = fields(value), data = JSON.stringify(result,null,2)+'\n';
  if (Buffer.byteLength(data)>65536) fail();
  const {dir,file} = location(cwd,name);
  mkdirSync(dir,{recursive:true}); writePrivateFileAtomicSync(file,data);
  return result;
}
/** Read sparse overrides once; malformed or unsafe entries never enter the snapshot. */
export function listProjectRoleFields(cwd: string): Record<string, Fields> {
  const result: Record<string, Fields> = {};
  const dir = join(cwd, '.pi', 'role-fields');
  for (const path of [join(cwd, '.pi'), dir]) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return result;
    if (!stat.isDirectory()) fail();
  }
  for (const entry of readdirSync(dir).sort()) {
    if (!/^[a-z0-9][a-z0-9._-]*\.json$/i.test(entry)) continue;
    const name = entry.slice(0, -5).toLowerCase();
    if (name.length > 180) continue;
    try {
      const file = join(dir, entry);
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.nlink !== 1) continue;
      const patch = fields(JSON.parse(readRegularFileText(file, 65536) || fail()));
      if (Object.keys(patch).length) Object.defineProperty(result, name, { value: patch, enumerable: true, configurable: true });
    } catch { /* Ignore invalid individual overrides, without exposing file contents. */ }
  }
  return result;
}

export function applyRoleFields(profile: SubagentProfile, patch: Fields): SubagentProfile {
  return { ...profile,...patch,
    ...(patch.tools ? {tools:patch.tools.filter(t=>tools.includes(t) && !profile.disallowedTools?.includes(t)),extensionTools:patch.tools.filter(t=>t.startsWith('ext:'))} : {}),
  };
}

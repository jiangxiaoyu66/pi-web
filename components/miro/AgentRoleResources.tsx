'use client';

import { useEffect, useState } from 'react';
import type { PluginsResponse, SkillsResponse } from '@/lib/api-types';
import type { CapabilityRow } from '@/lib/miro-project-capabilities';
import { buildCapabilityTree } from '@/lib/miro-capability-tree';
import { readJsonOrThrow } from '@/lib/fetch-json';
import { RoleResourceList } from './RoleResourceList';

/** Fail closed for ambiguous/path-scoped skills when editing a global profile. */
export function globalRoleSkill(skill: SkillsResponse['skills'][number]): boolean {
  return skill.grouping?.scope === 'global' || (!skill.grouping && skill.sourceInfo?.scope === 'user');
}

export function AgentRoleResources({ kind, cwd, project, enabled, value, onChange }: {
  kind: 'skills' | 'extensions'; cwd: string; project: boolean; enabled: boolean;
  value?: string[]; onChange: (value: string[] | undefined) => void;
}) {
  const [rows, setRows] = useState<CapabilityRow[]>([]);
  const [names, setNames] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [extra, setExtra] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(''); setRows([]); setNames([]);
    (async () => {
      const response = await fetch(`/api/${kind === 'skills' ? 'skills' : 'plugins'}?${new URLSearchParams({ cwd })}`, { signal: controller.signal, cache: 'no-store' });
      if (kind === 'skills') {
        const data = await readJsonOrThrow<SkillsResponse>(response);
        setRows(data.skills.filter(s => project || globalRoleSkill(s)).map(s => ({
          id: s.filePath, cwd, key: s.name, kind: 'Skill', name: s.name, source: s.filePath,
          choice: 'inherit', status: '', canToggle: false, enabled: true, canReset: false, original: null,
          customization: 'inherited', isProjectCustomized: false,
          skill: { baseDir: s.baseDir, scope: s.grouping?.scope ?? (s.sourceInfo?.scope === 'user' ? 'global' : 'project'), grouping: s.grouping?.kind ?? 'local', sourceLabel: s.grouping?.sourceLabel ?? '', description: s.description, configPath: '' },
        })));
      } else {
        const data = await readJsonOrThrow<PluginsResponse>(response);
        setNames([...new Set([
          ...data.packages.filter(p => project || p.scope === 'global').flatMap(p => p.resources.filter(r => r.kind === 'extension').map(r => r.name)),
          ...data.standaloneExtensions.filter(e => project || e.scope === 'global').map(e => e.name),
        ])]);
      }
    })().catch(e => { if (!controller.signal.aborted) setError(String(e)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [cwd, project, kind]);
  return <div style={{ display: 'grid', gap: 10, minWidth: 0 }}>
    <select aria-label={`${kind}名单模式`} value={value === undefined ? 'all' : 'list'} onChange={e => onChange(e.target.value === 'all' ? undefined : value ?? [])}>
      <option value="all">全部（未指定名单）</option><option value="list">指定名单（空列表不加载）</option>
    </select>
    <button type="button" onClick={() => onChange([])}>不加载任何{kind === 'skills' ? '技能' : '扩展'}</button>
    {loading && <span role="status">正在加载资源目录…</span>}
    {error && <span role="alert">资源目录不可用：{error}；已有名单保留，可手动编辑。</span>}
    {kind === 'skills' ? <RoleResourceList kind="skills" groups={buildCapabilityTree('Skill', rows, { cwd })} enabled={enabled} value={value} onChange={onChange} onReset={() => onChange(undefined)} /> :
      <div>{[...new Set([...names, ...(value ?? [])])].map(name => <label key={name} style={{ display: 'block' }}>
        <input type="checkbox" checked={value === undefined || value.includes(name)} disabled={!enabled} onChange={e => {
          const selected = value ?? names;
          onChange(e.target.checked ? [...new Set([...selected, name])] : selected.filter(n => n !== name));
        }} />{name}
      </label>)}</div>}
    <div><input aria-label={`${kind}手动名称`} value={extra} onChange={e => setExtra(e.target.value)} placeholder="资源名称（不是路径）" />
      <button type="button" disabled={!extra.trim() || extra.trim().length > 256} onClick={() => { onChange([...new Set([...(value ?? []), extra.trim()])]); setExtra(''); }}>添加名称</button></div>
    <small>未指定名单表示全部；空名单表示不加载。加载开关关闭时名单仍会保留。{!project && '目录仅列出明确属于全局的资源。'}</small>
  </div>;
}

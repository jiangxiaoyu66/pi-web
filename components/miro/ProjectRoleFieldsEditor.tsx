'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type { SubagentProfile } from '@/lib/subagents';
import type { RoleFieldOverrideMap } from '@/lib/miro-capabilities-contract';
import { RoleResourceList, type RoleResourceCatalog } from './RoleResourceList';
import { RoleSettingsTabs } from './RoleSettingsTabs';
import styles from './ProjectRoleFieldsEditor.module.css';

export interface ProjectRoleFieldsEditorProps {
  cwd: string;
  name: string;
  baseProfile?: SubagentProfile;
  promptPanel?: ReactNode;
  availableSkills?: readonly string[];
  catalog?: RoleResourceCatalog;
  disabled?: boolean;
  onSaved?: () => void;
}

export const ROLE_TOOLS = ['read', 'bash', 'powershell', 'edit', 'write', 'grep', 'find', 'ls'] as const;
export const ROLE_THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
type Field = keyof RoleFieldOverrideMap;
export function hasRoleOverride(fields: RoleFieldOverrideMap, key: Field): boolean {
  return Object.prototype.hasOwnProperty.call(fields, key) && fields[key] !== undefined;
}
export function updateRoleOverride<K extends Field>(fields: RoleFieldOverrideMap, key: K, value: RoleFieldOverrideMap[K]): RoleFieldOverrideMap {
  const next = { ...fields };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}
export function roleOverridesDirty(fields: RoleFieldOverrideMap, saved: RoleFieldOverrideMap): boolean {
  const canonical = (value: RoleFieldOverrideMap) => JSON.stringify(Object.keys(value).sort().map(key => [key, value[key as Field]]));
  return canonical(fields) !== canonical(saved);
}
export function roleSkillsMode(skills: readonly string[] | undefined): 'inherit' | 'list' | 'empty' {
  return skills === undefined ? 'inherit' : skills.length ? 'list' : 'empty';
}
export function roleOverrideError(fields: RoleFieldOverrideMap): string {
  const text = (v: string) => v.length > 0 && v.length <= 256 && v.trim() === v && !/[\x00-\x1f]/.test(v);
  if (fields.model !== undefined && !text(fields.model)) return '模型名称须为 1–256 个字符，且不能包含首尾空格或控制字符';
  for (const key of ['tools', 'skills', 'extensions', 'mcpServers'] as const) {
    const list = fields[key];
    if (list && (list.length > 256 || list.some(v => !text(v) || (key === 'tools' && !ROLE_TOOLS.includes(v as typeof ROLE_TOOLS[number]) && !/^ext:[^\s]+$/.test(v))))) return `${key} 列表无效（最多 256 项，扩展工具须使用 ext:名称）`;
  }
  return '';
}
function baseline(value: unknown): string {
  if (value === undefined) return '未指定（使用运行时默认值）';
  if (typeof value === 'boolean') return value ? '开启' : '关闭';
  if (value === 'on') return '开启';
  if (value === 'off') return '关闭';
  if (value === 'inherit') return '跟随父会话';
  if (Array.isArray(value)) return value.length ? value.join('、') : '空列表';
  return String(value);
}

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}
function InlineSegment<T extends string>({ ariaLabel, value, options, onChange }: {
  ariaLabel: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
}) {
  return <div role="radiogroup" aria-label={ariaLabel} className={styles.segment}>
    {options.map(option => <button key={option.value} type="button" role="radio" aria-checked={value === option.value}
      className={styles.segmentOption} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

interface RoleToolChipsProps {
  value: readonly string[]; onChange?: (value: string[]) => void; readOnly?: boolean;
}
export function RoleToolChips({ value, onChange, readOnly = false }: RoleToolChipsProps) {
  const [extra, setExtra] = useState('');
  const extras = value.filter(v => !ROLE_TOOLS.includes(v as typeof ROLE_TOOLS[number]));
  return <div className={styles.stack}>
    <div className={styles.chips}>
      {[...ROLE_TOOLS, ...extras].map(tool => <label key={tool} className={`${styles.chip} ${readOnly ? styles.inheritedChip : ''}`}>
        <input type="checkbox" checked={value.includes(tool)} disabled={readOnly} onChange={e => onChange?.(e.target.checked ? [...value, tool] : value.filter(v => v !== tool))} />
        <span>{tool}</span>
      </label>)}
    </div>
    {!readOnly && <div className={styles.actions}>
      <input aria-label="扩展工具选择器" placeholder="ext:扩展名称" value={extra} onChange={e => setExtra(e.target.value)} />
      <button type="button" disabled={!/^ext:[^\s]+$/.test(extra) || extra.length > 256} onClick={() => { onChange?.([...new Set([...value, extra])]); setExtra(''); }}>添加扩展工具</button>
    </div>}
  </div>;
}

interface RoleSkillsPickerProps {
  value: string[] | undefined; availableSkills?: readonly string[]; onChange: (skills: string[] | undefined) => void;
}
export function RoleSkillsPicker({ value, availableSkills = [], onChange }: RoleSkillsPickerProps) {
  // An explicitly selected, not-yet-filled list stays editable even while its value is [].
  const [listing, setListing] = useState(false);
  const mode = value !== undefined && listing ? 'list' : roleSkillsMode(value);
  return <div className={styles.stack}>
    <select aria-label="指定技能模式" value={mode} onChange={e => {
      setListing(e.target.value === 'list');
      onChange(e.target.value === 'inherit' ? undefined : e.target.value === 'empty' ? [] : value ?? []);
    }}>
      <option value="inherit">跟随全局</option><option value="list">按列表指定</option><option value="empty">空列表（不加载任何技能）</option>
    </select>
    {mode === 'list' && <>
      <div className={styles.chips}>{[...new Set([...availableSkills, ...(value ?? [])])].map(skill => <label key={skill} className={styles.chip}>
        <input type="checkbox" checked={value?.includes(skill) ?? false} onChange={e => onChange(e.target.checked ? [...(value ?? []), skill] : value?.filter(v => v !== skill) ?? [])} />{skill}
      </label>)}</div>
    </>}
  </div>;
}

interface RoleOverrideRowProps {
  fields: RoleFieldOverrideMap; baseProfile?: SubagentProfile; field: Field; label: string; onRestore: () => void;
  layout?: 'stack' | 'inline';
  hideBaselineValue?: boolean;
  children: ReactNode;
}
export function RoleOverrideRow({ fields, baseProfile, field, label, onRestore, layout = 'stack', hideBaselineValue, children }: RoleOverrideRowProps) {
  const tuned = hasRoleOverride(fields, field);
  if (layout === 'inline') {
    return <div className={`${styles.row}${tuned ? ` ${styles.tuned}` : ''}`} data-field={field} data-tuned={tuned} data-layout="inline">
      <div className={styles.inlineHeader}>
        <div className={styles.heading}>
          <strong>{label}</strong>
          {tuned && <span className={styles.badge}>已微调</span>}
        </div>
        {!tuned && <p className={styles.muted}>跟随全局：{baseline(baseProfile?.[field])}</p>}
      </div>
      <div className={styles.inlineControl}>
        {children}
        {tuned && <button type="button" className={styles.restoreBtn} onClick={onRestore} aria-label={`${label}：恢复继承`}>恢复继承</button>}
      </div>
    </div>;
  }
  return <div className={`${styles.row}${tuned ? ` ${styles.tuned}` : ''}`} data-field={field} data-tuned={tuned}>
    <div className={styles.heading}>
      <strong>{label}</strong>
      {tuned && <><span className={styles.badge}>已微调</span><button type="button" className={styles.restoreBtn} onClick={onRestore} aria-label={`${label}：恢复继承`}>恢复继承</button></>}
    </div>
    {!tuned && <p className={styles.muted}>跟随全局{!hideBaselineValue && `：${baseline(baseProfile?.[field])}`}</p>}
    {children}
  </div>;
}

export function ProjectRoleFieldsEditor(props: ProjectRoleFieldsEditorProps) {
  return <Editor key={JSON.stringify([props.cwd, props.name])} {...props} />;
}
function Editor({ cwd, name, baseProfile, promptPanel, availableSkills, catalog, disabled, onSaved }: ProjectRoleFieldsEditorProps) {
  const [fields, setFields] = useState<RoleFieldOverrideMap>({});
  const [saved, setSaved] = useState<RoleFieldOverrideMap>({});
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [models, setModels] = useState<{ id: string; provider: string; name: string }[]>([]);
  const [modelFallback, setModelFallback] = useState(false);
  const [reload, setReload] = useState(0);
  const url = '/api/miro/project-role-fields';
  useEffect(() => {
    const abort = new AbortController();
    setLoaded(false); setError('');
    (async () => {
      const response = await fetch(`${url}?${new URLSearchParams({ cwd, name })}`, { signal: abort.signal });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '加载微调失败');
      if (!abort.signal.aborted) { setFields(data.fields); setSaved(data.fields); setLoaded(true); }
    })().catch(e => { if (!abort.signal.aborted) setError(String(e)); });
    return () => abort.abort();
  }, [cwd, name, reload]);
  useEffect(() => {
    const abort = new AbortController();
    (async () => {
      const response = await fetch(`/api/models?${new URLSearchParams({ cwd })}`, { signal: abort.signal });
      const data = await response.json();
      if (!response.ok || !data.modelList?.length) throw Error();
      if (!abort.signal.aborted) setModels(data.modelList);
    })().catch(() => { if (!abort.signal.aborted) setModelFallback(true); });
    return () => abort.abort();
  }, [cwd]);
  const dirty = roleOverridesDirty(fields, saved);
  const validation = roleOverrideError(fields);
  const locked = disabled || busy || !loaded;
  const tunedCount = Object.keys(fields).length;
  function update<K extends Field>(key: K, value: RoleFieldOverrideMap[K]) {
    setFields(previous => updateRoleOverride(previous, key, value)); setMessage('');
  }
  function row(key: Field, label: string, children: ReactNode, layout: 'stack' | 'inline' = 'stack') {
    return <RoleOverrideRow fields={fields} baseProfile={baseProfile} field={key} label={label} layout={layout} hideBaselineValue={key === 'skills' && !!catalog} onRestore={() => update(key, undefined)}>{children}</RoleOverrideRow>;
  }
  async function save() {
    if (locked || validation || !dirty) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd, name, fields }) });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '保存失败');
      setFields(data.fields); setSaved(data.fields); setMessage('已保存'); onSaved?.();
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  const booleanRow = (key: 'loadSkills' | 'loadExtensions', label: string) => row(key, label,
    <InlineSegment ariaLabel={label} value={fields[key] === undefined ? '' : String(fields[key])}
      options={[{ value: '', label: '跟随全局' }, { value: 'true', label: '开启' }, { value: 'false', label: '关闭' }]}
      onChange={v => update(key, v === '' ? undefined : v === 'true')} />, 'inline');
  const tunedTabs = {
    model: hasRoleOverride(fields, 'model') || hasRoleOverride(fields, 'thinking') || hasRoleOverride(fields, 'tools') || hasRoleOverride(fields, 'codemode'),
    skills: hasRoleOverride(fields, 'loadSkills') || hasRoleOverride(fields, 'skills'),
    mcp: hasRoleOverride(fields, 'mcp') || hasRoleOverride(fields, 'mcpServers'),
    extensions: hasRoleOverride(fields, 'loadExtensions'),
  };
  return <section className={styles.editor} aria-label={`${name} · 项目字段微调`}>
    <RoleSettingsTabs disabled={locked} tunedTabs={tunedTabs} panels={{ prompt: promptPanel, model: <>
      <div className={styles.twoCol}>
        {row('model', '模型', modelFallback
          ? <><input aria-label="模型" placeholder="provider/modelId（留空恢复继承）" value={fields.model ?? ''} onChange={e => update('model', e.target.value || undefined)} /><small className={styles.muted}>模型列表不可用，可手动填写模型名称。</small></>
          : <select aria-label="模型" value={fields.model ?? ''} onChange={e => update('model', e.target.value || undefined)}><option value="">跟随全局</option>
            {fields.model && !models.some(m => `${m.provider}/${m.id}` === fields.model) && <option value={fields.model}>{fields.model}</option>}
            {models.map(m => <option key={`${m.provider}/${m.id}`} value={`${m.provider}/${m.id}`}>{m.name} · {m.provider}/{m.id}</option>)}
          </select>)}
        {row('thinking', '思考强度', <select aria-label="思考强度" value={fields.thinking ?? ''} onChange={e => update('thinking', (e.target.value || undefined) as RoleFieldOverrideMap['thinking'])}><option value="">跟随全局</option>{ROLE_THINKING.map(level => <option key={level}>{level}</option>)}</select>)}
        {row('codemode', '代码模式', <select aria-label="代码模式" value={fields.codemode ?? ''} onChange={e => update('codemode', (e.target.value || undefined) as RoleFieldOverrideMap['codemode'])}><option value="">跟随全局</option><option value="inherit">跟随父会话</option><option value="on">开启</option><option value="off">关闭</option></select>)}
      </div>
      {row('tools', '工具权限', fields.tools === undefined
        ? <div className={styles.stack}>
          <RoleToolChips value={[...(baseProfile?.tools ?? []), ...(baseProfile?.extensionTools ?? [])]} readOnly />
          <div><button type="button" className={styles.subtleBtn} onClick={() => update('tools', [...(baseProfile?.tools ?? []), ...(baseProfile?.extensionTools ?? [])])}>自定义工具</button></div>
        </div>
        : <RoleToolChips value={fields.tools} onChange={value => update('tools', value)} />)}
    </>, skills: <>
      {booleanRow('loadSkills', '加载技能')}
      {row('skills', '指定技能', catalog ? <RoleResourceList kind="skills" enabled={fields.loadSkills ?? baseProfile?.loadSkills ?? false} groups={catalog.skills} value={fields.skills ?? baseProfile?.skills} onChange={value => update('skills', value)} /> : <RoleSkillsPicker value={fields.skills} availableSkills={availableSkills} onChange={value => update('skills', value)} />)}
    </>, mcp: <>
      {row('mcp', '连接 MCP', <InlineSegment ariaLabel="连接 MCP" value={fields.mcp ?? ''}
        options={[{ value: '', label: '跟随全局' }, { value: 'on', label: '开启' }, { value: 'off', label: '关闭' }]}
        onChange={v => update('mcp', (v || undefined) as RoleFieldOverrideMap['mcp'])} />, 'inline')}
      {catalog && row('mcpServers', 'MCP 服务器', <RoleResourceList kind="mcp" enabled={(fields.mcp ?? baseProfile?.mcp) === 'on'} groups={catalog.mcp} value={fields.mcpServers ?? baseProfile?.mcpServers} onChange={value => update('mcpServers', value)} />)}
    </>, extensions: booleanRow('loadExtensions', '加载扩展') }} />
    <div className={styles.footerBar}>
      <div role="status" className={`${styles.statusText} ${dirty ? styles.statusDirty : message ? styles.statusSaved : ''}`}>
        {!loaded && !error ? '正在加载…' : busy ? '正在保存…' : message || (dirty ? '有未保存改动' : '与已保存内容一致')}
      </div>
      <fieldset disabled={locked} className={styles.footerActions}>
        <button type="button" className={styles.subtleBtn} disabled={!tunedCount} onClick={() => { setFields({}); setMessage(''); }}>全部恢复跟随全局</button>
        <button type="button" className={dirty ? styles.primary : styles.subtleBtn} disabled={!dirty || !!validation} onClick={save}>保存微调</button>
      </fieldset>
    </div>
    {(error || validation) && <p role="alert" className={styles.alert}>{error || validation}</p>}
    {!loaded && error && <div><button type="button" disabled={disabled} onClick={() => setReload(v => v + 1)}>重新加载</button></div>}
    <details><summary>查看生成的稀疏覆盖 JSON</summary><pre>{JSON.stringify(fields, null, 2)}</pre></details>
  </section>;
}

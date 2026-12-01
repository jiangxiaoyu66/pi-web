'use client';

import { useState, type ReactNode } from 'react';
import type { SubagentProfile } from '@/lib/subagents';
import type { RoleFieldOverrideMap } from '@/lib/miro-capabilities-contract';
import { ProjectRoleFieldsEditor, ROLE_THINKING, RoleSkillsPicker, RoleToolChips, roleOverrideError } from './ProjectRoleFieldsEditor';
import { RoleResourceList, type RoleResourceCatalog } from './RoleResourceList';
import { RoleSettingsTabs } from './RoleSettingsTabs';
import styles from './ProjectRoleFieldsEditor.module.css';

export interface ProjectSubagentDetailProps {
  cwd: string;
  sourceInfo?: ReactNode;
  profile: SubagentProfile;
  /** 若项目存在同名上级角色，此角色是独立派生副本。 */
  hasParentSource?: boolean;
  inactive?: 'shadowed' | 'untrusted';
  trusted: boolean;
  editable: boolean;
  busy?: boolean;
  availableSkills?: readonly string[];
  catalog?: RoleResourceCatalog;
  onMutated: (options?: { selectProjectRoleName?: string }) => Promise<void> | void;
}
export interface ProjectSubagentCreateFormProps {
  cwd: string;
  existingNames?: readonly string[];
  availableSkills?: readonly string[];
  catalog?: RoleResourceCatalog;
  onCreated: (name: string) => Promise<void> | void;
  onCancel: () => void;
}
export function validateProjectRoleName(name: string, existingNames: readonly string[] = []): string {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name) || name.length > 180) return '角色 ID 须为 1–180 个字母、数字、点、下划线或连字符，且以字母或数字开头';
  if (existingNames.some(existing => existing.toLowerCase() === name.toLowerCase())) return '已有同名角色，请更换角色 ID';
  return '';
}
export function projectRoleDetailMode(profile: Pick<SubagentProfile, 'scope'>): 'complete' | 'sparse' {
  return profile.scope === 'project' ? 'complete' : 'sparse';
}
export function newProjectRole(): SubagentProfile {
  return {
    name: '', displayName: '', description: '', systemPrompt: '', tools: ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'],
    loadSkills: true, loadExtensions: false, mcp: 'off', inheritContext: false, runInBackground: false,
    promptMode: 'replace', enabled: true, scope: 'project',
  };
}
export function projectRolePayload(cwd: string, profile: SubagentProfile, expectedProjectProfile?: SubagentProfile) {
  // Never send source metadata as writable fields. Preserve all other authored settings.
  const { scope: _scope, filePath: _filePath, ...writable } = profile;
  void _scope; void _filePath;
  return { cwd, scope: 'project' as const, profile: { ...writable,
    ...(expectedProjectProfile?.skills !== undefined && writable.skills === undefined ? { skills: null } : {}),
    ...(expectedProjectProfile?.mcpServers !== undefined && writable.mcpServers === undefined ? { mcpServers: null } : {}),
  },
    ...(expectedProjectProfile ? { expectedProjectProfile } : { createOnly: true }) };
}
/** Only the prompt panel owns these draft fields; other tabs use persisted overrides. */
export async function projectRoleCopyPayload(cwd: string, profile: SubagentProfile, draft: SubagentProfile) {
  const response = await fetch(`/api/miro/project-role-fields?${new URLSearchParams({ cwd, name: profile.name })}`);
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '加载微调失败');
  const fields: RoleFieldOverrideMap = data.fields;
  const effective = { ...profile, ...fields,
    ...(fields.tools !== undefined ? {
      tools: fields.tools.filter(tool => !tool.startsWith('ext:') && !profile.disallowedTools?.includes(tool)),
      extensionTools: fields.tools.filter(tool => tool.startsWith('ext:')),
    } : {}),
    description: draft.description, systemPrompt: draft.systemPrompt,
  };
  return projectRolePayload(cwd, effective);
}
async function mutateProfile(method: 'PUT' | 'DELETE', body: unknown): Promise<void> {
  const response = await fetch('/api/subagents/profiles', {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '操作失败');
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className={styles.fieldGroup}><span className={styles.fieldLabel}>{label}</span>{children}</div>;
}
function SwitchRow({ label, hint, showHint, checked, onChange }: { label: string; hint?: string; showHint?: boolean; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className={styles.switchCard}>
    <span className={styles.switchMeta}>
      <strong>{label}</strong>
      {hint && <span className={showHint ? styles.muted : 'sr-only'}>{hint}</span>}
    </span>
    <input type="checkbox" role="switch" className={styles.switchInput} checked={checked} onChange={e => onChange(e.target.checked)} />
  </label>;
}
function ProfileFields({ draft, setDraft, availableSkills, catalog, compact = false, creating = false, disabled, promptInfo }:  {
  draft: SubagentProfile; setDraft: (draft: SubagentProfile) => void; availableSkills?: readonly string[]; catalog?: RoleResourceCatalog; compact?: boolean; creating?: boolean; disabled?: boolean; promptInfo?: ReactNode;
}) {
  const update = <K extends keyof SubagentProfile>(key: K, value: SubagentProfile[K]) => setDraft({ ...draft, [key]: value });
  const common = <>
    {!compact && <Field label="显示名称"><input aria-label="显示名称" value={draft.displayName} onChange={e => update('displayName', e.target.value)} /></Field>}
    <Field label="角色说明"><textarea aria-label="角色说明" rows={2} value={draft.description} onChange={e => update('description', e.target.value)} /></Field>
    <Field label="系统提示词"><textarea aria-label="系统提示词" rows={8} value={draft.systemPrompt} onChange={e => update('systemPrompt', e.target.value)} /></Field>
  </>;
  const tools = !compact && <div className={styles.row}><div className={styles.heading}><strong>工具权限</strong></div><RoleToolChips value={[...draft.tools, ...(draft.extensionTools ?? [])]} onChange={tools => setDraft({ ...draft, tools: tools.filter(t => !t.startsWith('ext:')), extensionTools: tools.filter(t => t.startsWith('ext:')) })} /></div>;
  const skills = <>
    <SwitchRow label="加载技能" checked={draft.loadSkills} onChange={checked => update('loadSkills', checked)} />
    {catalog ? <div className={styles.row}><div className={styles.heading}><strong>指定技能</strong></div><RoleResourceList kind="skills" enabled={draft.loadSkills} groups={catalog.skills} value={draft.skills} onChange={skills => update('skills', skills)} onReset={draft.skills === undefined ? undefined : () => update('skills', undefined)} /></div> : !creating && <div className={styles.row}><div className={styles.heading}><strong>指定技能</strong></div><RoleSkillsPicker value={draft.skills} availableSkills={availableSkills} onChange={skills => {
      const next = { ...draft };
      if (skills === undefined) delete next.skills; else next.skills = skills;
      setDraft(next);
    }} /></div>}
  </>;
  const mcp = <>
    <SwitchRow label="连接 MCP" showHint hint="允许子代理调用项目启用的 MCP 工具服务" checked={draft.mcp === 'on'} onChange={checked => update('mcp', checked ? 'on' : 'off')} />
    {catalog && <div className={styles.row}><div className={styles.heading}><strong>MCP 服务器</strong></div><RoleResourceList kind="mcp" enabled={draft.mcp === 'on'} groups={catalog.mcp} value={draft.mcpServers} onChange={names => update('mcpServers', names)} onReset={draft.mcpServers === undefined ? undefined : () => update('mcpServers', undefined)} /></div>}
  </>;
  if (compact) return common;
  if (creating) return <>{common}{tools}{skills}{mcp}</>;
  return <><RoleSettingsTabs disabled={disabled} panels={{ prompt: <>{promptInfo}{common}</>, model: <>
      <div className={styles.twoCol}>
        <div className={styles.row}><div className={styles.heading}><strong>模型</strong></div><input aria-label="模型" placeholder="provider/modelId（留空使用默认模型）" value={draft.model ?? ''} onChange={e => update('model', e.target.value || undefined)} /></div>
        <div className={styles.row}><div className={styles.heading}><strong>思考强度</strong></div><select aria-label="思考强度" value={draft.thinking ?? ''} onChange={e => update('thinking', (e.target.value || undefined) as SubagentProfile['thinking'])}><option value="">使用默认值</option>{ROLE_THINKING.map(level => <option key={level}>{level}</option>)}</select></div>
        <div className={styles.row}><div className={styles.heading}><strong>代码模式</strong></div>
          <select aria-label="代码模式" value={draft.codemode ?? ''} onChange={e => update('codemode', (e.target.value || undefined) as SubagentProfile['codemode'])}><option value="">使用默认值</option><option value="inherit">跟随父会话</option><option value="on">开启</option><option value="off">关闭</option></select>
        </div>
      </div>
      {tools}
    </>, skills, mcp, extensions: <SwitchRow label="加载扩展" hint="允许子代理加载扩展插件能力" checked={draft.loadExtensions} onChange={checked => update('loadExtensions', checked)} /> }} /></>;
}
function draftError(draft: SubagentProfile): string {
  return roleOverrideError({ model: draft.model, tools: [...draft.tools, ...(draft.extensionTools ?? [])], skills: draft.skills, mcpServers: draft.mcpServers });
}

export function ProjectSubagentDetail(props: ProjectSubagentDetailProps) {
  return <Detail key={JSON.stringify([props.cwd, props.profile.scope, props.profile.name, props.profile])} {...props} />;
}
function Detail({ cwd, sourceInfo, profile, hasParentSource, inactive, trusted, editable, busy, availableSkills, catalog, onMutated }: ProjectSubagentDetailProps) {
  const [draft, setDraft] = useState<SubagentProfile>(() => ({ ...profile }));
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const locked = !trusted || !editable || !!inactive || busy || working;
  const validation = draftError(draft);
  async function save(derive: boolean) {
    if (locked || validation) return;
    setWorking(true); setError(''); setMessage('');
    try {
      const payload = derive ? await projectRoleCopyPayload(cwd, profile, draft) : projectRolePayload(cwd, draft, profile);
      await mutateProfile('PUT', payload);
      setMessage(derive ? '已派生为项目独立角色' : '已保存项目角色');
      await onMutated({ selectProjectRoleName: profile.name });
    } catch (e) { setError(String(e)); } finally { setWorking(false); }
  }
  async function remove() {
    if (locked || !confirmDelete) return;
    setWorking(true); setError('');
    try {
      await mutateProfile('DELETE', { cwd, scope: 'project', name: profile.name });
      setConfirmDelete(false); await onMutated();
    } catch (e) { setError(String(e)); } finally { setWorking(false); }
  }
  const status = <>{working && <p role="status" className={styles.statusText}>正在处理…</p>}{message && <p role="status" className={styles.statusSaved}>{message}</p>}{(error || validation) && <p role="alert" className={styles.alert}>{error || validation}</p>}</>;
  const unavailable = !trusted || inactive;
  if (projectRoleDetailMode(profile) === 'sparse') {
    return <section className={styles.editor} data-mode="sparse">
      {unavailable ? <p className={styles.muted}>{!trusted || inactive === 'untrusted' ? '项目尚未受信任，不能修改此角色。' : '此来源已被同名角色覆盖，不能微调。'}</p> : <>
        <ProjectRoleFieldsEditor cwd={cwd} name={profile.name} baseProfile={profile} availableSkills={availableSkills} catalog={catalog} disabled={locked} onSaved={() => { void onMutated(); }} promptPanel={<>{sourceInfo}
        <details><summary>高级：需要修改系统提示词或角色说明？派生为本项目独立角色</summary>
          <div className={styles.detailsBody}>
            <p className={styles.muted}>将在 <code>.pi/agents/{profile.name}.md</code> 生成独立副本，保留其他 Tab 已保存的配置（不包含未保存的编辑），之后不再跟随全局提示词同步，可随时删除副本恢复继承。</p>
            <form onSubmit={e => { e.preventDefault(); void save(true); }}>
              <fieldset disabled={locked} className={styles.fieldset}>
                <ProfileFields draft={draft} setDraft={setDraft} availableSkills={availableSkills} catalog={catalog} compact />
                <div><button type="submit" className={styles.primary} disabled={!!validation}>派生为本项目独立角色</button></div>
              </fieldset>
            </form>
            {status}
          </div>
        </details></>} />
      </>}
    </section>;
  }
  const deleteLabel = hasParentSource ? '删除项目副本并恢复继承' : '删除角色';
  return <section className={styles.editor} data-mode="complete">
    {confirmDelete && <div role="group" aria-label="确认删除项目角色" className={styles.confirmation}>
      <p>{hasParentSource ? '确认删除独立副本？项目副本的修改将丢失，并恢复继承上级角色。' : '确认删除角色？此操作不可撤销。'}</p>
      <div className={styles.actions}><button type="button" className={styles.dangerBtn} disabled={locked} onClick={remove}>确认删除</button><button type="button" className={styles.subtleBtn} disabled={working} onClick={() => setConfirmDelete(false)}>取消</button></div>
    </div>}
    {unavailable && <p className={styles.muted}>此角色当前未生效，仅供查看。</p>}
    <form onSubmit={e => { e.preventDefault(); void save(false); }}>
      <div className={styles.fieldset}>
        <ProfileFields draft={draft} setDraft={setDraft} availableSkills={availableSkills} catalog={catalog} disabled={locked} promptInfo={<>{sourceInfo}<div className={`${styles.notice} ${hasParentSource ? '' : styles.projectOnly}`}><span>{hasParentSource ? <>已在本项目独立派生（<code>.pi/agents/{profile.name}.md</code>），已覆盖同名全局角色且不再同步全局更新</> : '本项目专属角色'}</span><div><button type="button" disabled={locked} onClick={() => setConfirmDelete(true)}>{deleteLabel}</button></div></div></>} />
        <div className={styles.footerBar}>
          <div className={styles.statusText}>{status}</div>
          <div className={styles.footerActions}><button type="submit" className={styles.primary} disabled={locked || !!validation}>保存项目角色</button></div>
        </div>
      </div>
    </form>
  </section>;
}

export function ProjectSubagentCreateForm(props: ProjectSubagentCreateFormProps) {
  return <CreateForm key={props.cwd} {...props} />;
}
function CreateForm({ cwd, existingNames, availableSkills, catalog, onCreated, onCancel }: ProjectSubagentCreateFormProps) {
  const [draft, setDraft] = useState(newProjectRole);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nameError = validateProjectRoleName(draft.name, existingNames);
  const validation = nameError || draftError(draft);
  async function create() {
    if (busy || validation) return;
    setBusy(true); setError('');
    try {
      await mutateProfile('PUT', projectRolePayload(cwd, draft));
      await onCreated(draft.name);
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  return <form className={styles.editor} aria-label="新建项目专属角色" onSubmit={e => { e.preventDefault(); void create(); }}>
    <p className={styles.muted}>仅在当前项目生效，保存至 <code>{cwd}/.pi/agents/{draft.name || '<name>'}.md</code></p>
    <fieldset disabled={busy} className={styles.fieldset}>
      <Field label="角色 ID"><input aria-label="角色 ID" aria-invalid={!!draft.name && !!nameError} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="my-project-agent" /></Field>
      {draft.name && nameError && <p role="alert" className={styles.alert}>{nameError}</p>}
      <ProfileFields draft={draft} setDraft={setDraft} availableSkills={availableSkills} catalog={catalog} creating />
      <div className={styles.actions}><button type="submit" className={styles.primary} disabled={!!validation}>保存项目角色</button><button type="button" className={styles.subtleBtn} onClick={onCancel}>取消</button></div>
    </fieldset>
    {busy && <p role="status" className={styles.statusText}>正在创建…</p>}
    {error && <p role="alert" className={styles.alert}>{error}</p>}
    {!nameError && draftError(draft) && <p role="alert" className={styles.alert}>{draftError(draft)}</p>}
  </form>;
}

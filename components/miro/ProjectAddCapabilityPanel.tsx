"use client";

import { useRef, useState } from 'react';
import type { McpResponse, McpTestResult, SkillSearchResult } from '@/lib/api-types';
import { copyText } from '@/lib/clipboard';
import { OpenInEditorButton } from '../OpenInEditor';
import { ConfigButton } from '../SettingsUi';
import { McpAddServer, type McpAddActionRequest } from '../McpAddServer';
import { EMPTY_MCP_ADD_DRAFT, type McpAddDraft } from '../mcp-add-helpers';
import { postMcpAction, postMcpTest, type McpActionFailure } from '../mcp-config-helpers';
import styles from './ProjectAddCapabilityPanel.module.css';

export interface ProjectAddCapabilityPanelProps {
  kind: 'Skill' | 'MCP';
  cwd: string;
  trusted: boolean;
  mcpResponse?: McpResponse;
  onAdded: () => Promise<void> | void;
  onCancel: () => void;
  onOpenGlobalSettings?: (section: 'skills' | 'mcp') => void;
}

export function projectCapabilityPath(cwd: string, relative: string) {
  return `${cwd.replace(/[\\/]+$/, '')}/${relative}`;
}

async function postJson<T>(url: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
  return data as T;
}

export function installProjectSkill(cwd: string, source: string) {
  return postJson('/api/skills/install', { cwd, scope: 'project', package: source.trim() });
}

export function searchProjectSkills(query: string) {
  return postJson<{ results: SkillSearchResult[] }>('/api/skills/search', { query: query.trim() });
}

export function addProjectMcp(cwd: string, request: McpAddActionRequest) {
  return postMcpAction({ ...request, scope: 'project' }, cwd);
}

/** A synchronous guard also blocks double presses before React commits busy. */
function useOperation() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError(''); setNotice('');
    try { await work(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { lock.current = false; setBusy(false); }
  }
  return { busy, error, notice, setNotice, run };
}

export function ProjectPathActions({ path, isDirectory = false }: { path: string; isDirectory?: boolean }) {
  const [status, setStatus] = useState('');
  return <span className={styles.pathActions}>
    <ConfigButton size="small" aria-label={`复制路径：${path}`} onClick={() => {
      void copyText(path).then(() => setStatus('已复制路径'), () => setStatus('复制失败，请手动复制路径'));
    }}>复制路径</ConfigButton>
    <OpenInEditorButton target={{ path, isDirectory }} />
    {status && <span role="status">{status}</span>}
  </span>;
}

export function ProjectAddCapabilityPanel(props: ProjectAddCapabilityPanelProps) {
  return <AddCapabilityContent key={`${props.cwd}\0${props.kind}`} {...props} />;
}

function AddCapabilityContent({ kind, cwd, trusted, mcpResponse, onAdded, onCancel, onOpenGlobalSettings }: ProjectAddCapabilityPanelProps) {
  const [source, setSource] = useState('');
  const [results, setResults] = useState<SkillSearchResult[] | null>(null);
  const [draft, setDraft] = useState<McpAddDraft>({ ...EMPTY_MCP_ADD_DRAFT, scope: 'project' });
  const [failure, setFailure] = useState<McpActionFailure | null>(null);
  const op = useOperation();
  const target = projectCapabilityPath(cwd, kind === 'Skill' ? '.pi/skills' : '.pi/mcp.json');
  const install = (value: string) => op.run(async () => {
    await installProjectSkill(cwd, value);
    op.setNotice('已添加到本项目');
    await onAdded();
  });
  return <section className={styles.panel} aria-label={`添加${kind}到本项目`}>
    <header className={styles.header}><strong>添加{kind}到本项目</strong><ConfigButton size="small" disabled={op.busy} onClick={onCancel}>取消</ConfigButton></header>
    <p className={styles.target}>项目专属 · <code>{target}</code></p>
    {!trusted && <p className={styles.warning}>项目资源需信任后才会加载；在线安装技能也需要先信任项目。</p>}
    {kind === 'MCP' ? mcpResponse ? <div className={styles.projectMcp}>
      <McpAddServer data={mcpResponse} cwd={cwd} draft={draft} busy={op.busy} controlsBusy={op.busy} failure={failure}
        onDraftChange={next => { if (!op.busy) { setDraft({ ...next, scope: 'project' }); setFailure(null); } }}
        onSubmit={request => { void op.run(async () => {
          setFailure(null);
          const result = await addProjectMcp(cwd, request);
          if (!result.ok) { setFailure(result.error); return; }
          op.setNotice('已添加到本项目');
          await onAdded();
        }); }} />
    </div> : <p role="status">正在加载项目 MCP 配置…</p> : <>
      <form className={styles.form} onSubmit={event => { event.preventDefault(); if (trusted && source.trim()) void install(source); }}>
        <label className={styles.field}>在线搜索 / 按来源安装到本项目
          <input value={source} disabled={op.busy} onChange={event => { setSource(event.target.value); setResults(null); }}
            placeholder="owner/repo 或搜索词" />
        </label>
        <div className={styles.actions}>
          {kind === 'Skill' && <ConfigButton disabled={op.busy || !source.trim()} onClick={() => { void op.run(async () => {
            const data = await searchProjectSkills(source); setResults(data.results);
          }); }}>在线搜索</ConfigButton>}
          <ConfigButton type="submit" variant="primary" disabled={op.busy || !trusted || !source.trim()}>{op.busy ? '处理中…' : '安装到本项目'}</ConfigButton>
        </div>
      </form>
      {results && <ul className={styles.results} aria-label="Skill 搜索结果">
        {results.length === 0 && <li>未找到技能，可改用 owner/repo 来源安装。</li>}
        {results.map(result => <li key={result.package}><span><code>{result.package}</code><small>{result.installs}</small></span>
          <ConfigButton size="small" disabled={op.busy || !trusted} onClick={() => { void install(result.package); }}>安装到本项目</ConfigButton></li>)}
      </ul>}
      {kind === 'Skill' && <section className={styles.local} aria-label="本地新建技能">
        <strong>本地新建</strong><p>在项目目录下新建 .pi/skills/&lt;技能名&gt;/SKILL.md。若目录不存在，请先在编辑器创建。</p>
        <ProjectPathActions path={target} isDirectory />
        <OpenInEditorButton target={{ path: cwd, isDirectory: true }} />
        <span className={styles.muted}>打开项目目录（编辑器在本机运行）</span>
        <ConfigButton size="small" disabled={op.busy} onClick={() => { void op.run(async () => { await onAdded(); op.setNotice('已重新读取项目能力'); }); }}>已新建，刷新项目能力</ConfigButton>
      </section>}
    </>}
    {op.error && <p role="alert" className={styles.error}>{op.error}</p>}
    {op.notice && <p role="status">{op.notice}</p>}
    {onOpenGlobalSettings && <ConfigButton variant="ghost" size="small" onClick={() => onOpenGlobalSettings(kind === 'Skill' ? 'skills' : 'mcp')}>管理全局{kind}</ConfigButton>}
  </section>;
}

export interface ProjectMcpTestActionProps {
  cwd: string;
  name: string;
  scope: 'global' | 'project';
  disabled?: boolean;
  onTested?: () => Promise<void> | void;
}

export function ProjectMcpTestAction(props: ProjectMcpTestActionProps) {
  return <McpTestContent key={`${props.cwd}\0${props.scope}\0${props.name}`} {...props} />;
}

function McpTestContent({ cwd, name, scope, disabled, onTested }: ProjectMcpTestActionProps) {
  const op = useOperation();
  const [result, setResult] = useState<McpTestResult | null>(null);
  return <section className={styles.panel} aria-label="MCP 连接诊断">
    <ConfigButton disabled={disabled || op.busy} onClick={() => { void op.run(async () => {
      setResult(null);
      const answer = await postMcpTest({ name, scope }, cwd);
      if (answer.ok) setResult(answer.data.result);
      else throw new Error(answer.error.error);
      await onTested?.();
    }); }}>{op.busy ? '测试连接中…' : '测试连接'}</ConfigButton>
    {disabled && <p className={styles.muted}>当前不可测试，请检查项目信任及 MCP 配置。</p>}
    {result && <div role="status">
      <p>{result.timedOut ? '连接超时' : result.state === 'connected' ? '连接成功' : result.state === 'needs-auth' ? '需要登录授权' : '连接失败'} · 工具数：{result.tools.length}</p>
      {result.error && <p className={styles.error}>{result.error}</p>}
      {result.stderr && <pre className={styles.diagnostic}>{result.stderr}</pre>}
    </div>}
    {op.error && <p role="alert" className={styles.error}>{op.error}</p>}
  </section>;
}

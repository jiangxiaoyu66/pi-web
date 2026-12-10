'use client';

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { parseFrontmatter } from '../../lib/frontmatter';
import { ProjectSkillLoadingControl } from './ProjectSkillLoadingControl';
import { MarkdownBody } from '../MarkdownBody';
import {
  capabilityKinds, batchToggleCapabilities, formatBatchConfirmMessage, formatBatchSkipped,
  planBatchToggleCapabilities, loadProjectCapabilitiesSnapshot, toggleCapability,
  type CapabilityKind, type CapabilityRow, type ProjectCapabilitiesSnapshot,
} from '../../lib/miro-project-capabilities';
import { useI18n } from '../../hooks/useI18n';
import { projectSummaryCounts } from '../../lib/miro-capability-stats';
import { agentDirectoryLabel } from '../../lib/agent-profile-tree';
import { buildCapabilityTree, filterCapabilityRows } from '../../lib/miro-capability-tree';
import { uniqueSidebarSkills } from '../../lib/miro-skill-sidebar';
import type { CapabilityGroupNode, FilterMode } from '../../lib/miro-capabilities-contract';
import { useMcpCategories } from '../../hooks/useMcpCategories';
import { PluginCategoryViews } from '../PluginCategoryViews';
import { pluginGroupKey } from '../../lib/plugin-group-model';
import { ConfigScopeTag, ConfigSidebarItem, ConfigSidebarText, ConfigStatusDot } from '../SettingsUi';
import { CapabilitySwitch, CapabilityTreeList, DiffFilterBar } from './CapabilityPrimitives';
import { CapabilitySourceRow } from './CapabilitySourceRow';
import type { RoleResourceCatalog } from './RoleResourceList';
import { ProjectSubagentDetail, ProjectSubagentCreateForm } from './ProjectSubagentDetail';
import { ProjectAddCapabilityPanel, ProjectMcpTestAction } from './ProjectAddCapabilityPanel';
import ProjectPromptPanel from './ProjectPromptPanel';
import styles from './ProjectCapabilitiesDialog.module.css';

type Project = { root: string; name: string };
type SettingsSection = 'skills' | 'mcp' | 'plugins' | 'agents';
type Props = {
  cwd: string; name: string; projects: Project[]; settingsCwd?: string | null;
  onSettings: (section: SettingsSection) => void; onClose: () => void;
};
const settingsSection: Record<CapabilityKind, SettingsSection> = { Skill: 'skills', MCP: 'mcp', 插件: 'plugins', 子代理: 'agents', 提示词: 'skills' };
const kindLabel: Record<CapabilityKind, string> = { Skill: '技能', 子代理: '子代理', MCP: 'MCP', 插件: '插件', 提示词: '项目指令' };
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const statusText = (row: CapabilityRow) => row.inactive === 'shadowed' ? '同名来源优先，当前条目不可用' : row.inactive === 'untrusted' ? '项目未受信任，当前条目不可用' : row.excluded ? '已安装 · 被 Pi 配置排除' : row.enabled ? '已启用' : '已停用';
const treeRow = (row: CapabilityRow) => ({ ...row, ...(row.kind === 'Skill' ? { enabled: !row.excluded && !row.inactive, canToggle: !row.inactive } : {}), statusText: statusText(row), sourceText: row.source });
function displayTree(node: CapabilityGroupNode<CapabilityRow>, translate: import("@/lib/i18n/types").Translate): CapabilityGroupNode<ReturnType<typeof treeRow>> {
  const label = node.id.startsWith('子代理:directory:') ? agentDirectoryLabel(node.label, translate)
    : node.nodeKind === 'scope' && node.label === '继承自全局' ? '全局来源' : node.label;
  return { ...node, label, leaves: node.leaves.map(treeRow), allRows: node.allRows.map(treeRow), children: node.children.map(child => displayTree(child, translate)) };
}

function SkillPreview({ cwd, filePath }: { cwd: string; filePath: string }) {
  const [result, setResult] = useState<{ content: string } | { error: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch(`/api/skills/content?${new URLSearchParams({ cwd, filePath })}`, { signal: controller.signal });
        const data = await res.json();
        if (!res.ok || typeof data.content !== 'string') throw new Error(data.error || `HTTP ${res.status}`);
        if (!controller.signal.aborted) setResult({ content: data.content });
      } catch (error) { if (!controller.signal.aborted) setResult({ error: message(error) }); }
    }
    void load();
    return () => controller.abort();
  }, [cwd, filePath]);
  return !result ? <p role="status">读取中…</p> : 'error' in result ? <p role="alert">{result.error}</p> : <MarkdownBody cwd={filePath.slice(0, filePath.lastIndexOf('/'))} className={styles.preview}>{parseFrontmatter(result.content).rest.trim()}</MarkdownBody>;
}

function Facts({ children }: { children: ReactNode }) {
  return <dl className={styles.facts}>{children}</dl>;
}

function ProjectContent({ selected, options, onSelectProject, kind, setKind, onSettings, onClose, titleId }: {
  selected: Project; options: Project[]; onSelectProject: (root: string) => void;
  kind: CapabilityKind; setKind: (kind: CapabilityKind) => void;
  onSettings: Props['onSettings']; onClose: () => void; titleId: string;
}) {
  const [snapshot, setSnapshot] = useState<ProjectCapabilitiesSnapshot | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const generation = useRef(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [pane, setPane] = useState<'list' | 'detail'>('list');
  const [promptFileCount, setPromptFileCount] = useState(0);
  const { preferences } = useMcpCategories();
  const detail = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const panelId = useId();
  const { t } = useI18n();
  const cwd = selected.root;
  const refresh = useCallback(async () => {
    const version = ++generation.current;
    const next = await loadProjectCapabilitiesSnapshot(cwd);
    if (version === generation.current) { setSnapshot(next); setError(''); }
    return next;
  }, [cwd]);
  useEffect(() => {
    let stopped = false;
    void refresh().catch(error => { if (!stopped) setError(message(error)); });
    return () => { stopped = true; generation.current++; };
  }, [refresh]);
  const reportFiles = useCallback(({ fileCount }: { fileCount: number }) => setPromptFileCount(fileCount), []);
  const rows = snapshot?.rows ?? [];
  const trusted = snapshot?.trusted === true;
  const sidebarRows = [...rows.filter(row => row.kind !== 'Skill'), ...uniqueSidebarSkills(rows).map(row => ({ ...row, enabled: !row.excluded && !row.inactive }))];
  const projectStats = projectSummaryCounts(sidebarRows);
  const kindRows = sidebarRows.filter(row => row.kind === kind);
  const stats = projectSummaryCounts(kindRows);
  const filteredRows = filterCapabilityRows(kindRows, { kind, filter, query, mcpCategories: preferences });
  const tree = buildCapabilityTree(kind, kind === 'Skill' ? filteredRows.map(row => ({ ...row, enabled: !row.excluded && !row.inactive, canToggle: !row.inactive })) : filteredRows, { mcpCategories: preferences, cwd }).map(node => displayTree(node, t));
  const selectedRow = filteredRows.find(row => row.id === selectedId);
  const fallbackId = filteredRows[0]?.id ?? null;
  useEffect(() => {
    if (adding || selectedRow || kind === '提示词') return;
    setSelectedId(fallbackId);
    // Selection is independent of mobile navigation: initial loads never push a phone into detail.
  }, [adding, selectedRow, fallbackId, kind]);
  useEffect(() => {
    if (pane === 'detail' && window.matchMedia('(max-width: 640px)').matches) detail.current?.focus({ preventScroll: true });
  }, [pane]);

  function selectRow(row: CapabilityRow) {
    returnFocus.current = document.activeElement as HTMLButtonElement;
    setSelectedId(row.id);
    setAdding(false);
    setPane('detail');
    if (detail.current) detail.current.scrollTop = 0;
  }

  function openSettings(section = settingsSection[kind]) { onClose(); onSettings(section); }

  const capabilityTree = <CapabilityTreeList nodes={tree} naturalGroups={kind === '子代理'} selectedId={selectedId} editable={trusted && kind !== '插件'} busy={busy} directSkillsOnly={kind === 'Skill'} revealMatchingSkills={kind === 'Skill' && !!query.trim()}
    onSelect={selectRow}
    onQuickAction={(row, next) => { if (kind === 'Skill') void skillBatch(row.name, [row], next); else void update(() => toggleCapability(cwd, row, next)); }}
    onGroupBatch={kind === '插件' ? undefined : (label, groupRows, action) => { if (kind === 'Skill') void skillBatch(label, groupRows, action); else void batch(label, groupRows, action); }} />;
  const pluginIdentity = (row: CapabilityRow) => row.plugin ? pluginGroupKey(row.plugin.scope, row.plugin.form, row.plugin.form === 'extension' ? row.source : row.name) : null;
  const categorized = filteredRows.flatMap(row => {
    const key = pluginIdentity(row);
    if (!key || !row.plugin) return [];
    return [{ key, label: row.name, scope: row.plugin.scope,
      groupable: row.plugin.form === 'extension' ? !row.source.startsWith('builtin:') : Boolean(row.plugin.installedPath),
      content: <ConfigSidebarItem key={row.id} active={row.id === selectedId} title={row.source} onClick={() => selectRow(row)}>
        <ConfigStatusDot active={row.enabled} /><ConfigSidebarText className="is-grow">{row.name}</ConfigSidebarText>
        <ConfigScopeTag scope={row.plugin.scope}>{row.plugin.scope === 'project' ? '项目' : '全局'}</ConfigScopeTag>
      </ConfigSidebarItem> }];
  });
  function resetView(nextKind: CapabilityKind) {
    setKind(nextKind); setSelectedId(null); setAdding(false); setPane('list');
    setQuery(''); setFilter('all'); setNotice('');
    if (list.current) list.current.scrollTop = 0;
  }
  function back() {
    setPane('list'); setAdding(false);
    returnFocus.current?.focus({ preventScroll: true });
  }
  function beginSkillWrite() {
    if (writing.current) return false;
    writing.current = true; setBusy(true); return true;
  }
  function endSkillWrite() { writing.current = false; setBusy(false); }
  async function mutated(options?: { selectProjectRoleName?: string }) {
    const next = await refresh();
    const role = options?.selectProjectRoleName && next.rows.find(row => row.profile?.scope === 'project' && row.profile.name === options.selectProjectRoleName);
    if (role) {
      setQuery(''); setFilter('all'); setSelectedId(role.id); setAdding(false); setPane('detail');
    }
  }
  async function update(work: () => Promise<void>) {
    if (writing.current) return;
    writing.current = true; setBusy(true); setNotice('');
    try { await work(); await refresh(); }
    catch (error) { setError(message(error)); }
    finally { writing.current = false; setBusy(false); }
  }
  async function skillBatch(label: string, groupRows: readonly CapabilityRow[], enabled: boolean) {
    if (writing.current || !groupRows.length) return;
    if (groupRows.length >= 5 && !window.confirm(`确定${enabled ? '加载' : '关闭'} ${label} 中 ${groupRows.length} 项技能？`)) return;
    await update(async () => {
      if (groupRows.some(row => row.inactive)) throw new Error('分组包含不可操作的技能（例如被遮蔽），未修改任何技能。');
      const items = await Promise.all(groupRows.map(async row => {
        const res = await fetch(`/api/miro/project-skills?${new URLSearchParams({ cwd, filePath: row.source })}`);
        const data = await res.json();
        if (!res.ok) throw new Error(`${row.name}：${data.error || `HTTP ${res.status}`}；未修改任何技能。`);
        return { filePath: row.source, choice: enabled ? 'load' : 'unload', expected: data.choice };
      }));
      const res = await fetch('/api/miro/project-skills', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd, items }) });
      const data = await res.json();
      if (!res.ok) throw new Error(`${data.error || `HTTP ${res.status}`}；请重新读取后重试。`);
      setNotice('项目技能加载配置已保存；已有会话请手动 /reload 或新建会话。');
    });
  }
  async function batch(label: string, groupRows: readonly CapabilityRow[], enabled: boolean) {
    if (writing.current) return;
    const plan = planBatchToggleCapabilities(cwd, groupRows, enabled);
    if (!plan.targets.length) { setNotice(`无变化${formatBatchSkipped(plan.skipped) ? ` · ${formatBatchSkipped(plan.skipped)}` : ''}`); return; }
    if (plan.targets.length >= 5 && !window.confirm(formatBatchConfirmMessage(label, enabled, plan, !!query.trim() || filter !== 'all'))) return;
    await update(async () => {
      const report = await batchToggleCapabilities(cwd, groupRows, enabled);
      const skipped = formatBatchSkipped(report.skipped);
      setNotice(`更新 ${report.updated} · 失败 ${report.failures.length}${skipped ? ` · 跳过：${skipped}` : ''}${report.failures.length ? ` · ${report.failures.map(item => `${item.name}：${item.error}`).join('；')}` : ''}`);
    });
  }
  const roleCatalog: RoleResourceCatalog = {
    skills: buildCapabilityTree('Skill', rows.filter(row => row.kind === 'Skill'), { cwd }),
    mcp: buildCapabilityTree('MCP', rows.filter(row => row.kind === 'MCP'), { mcpCategories: preferences, cwd }),
  };
  return <>
    <header className={styles.header}>
      <h2 id={titleId}>项目能力</h2>
      <select className={styles.projectPicker} aria-label="查看项目" value={cwd} disabled={busy} onChange={event => onSelectProject(event.target.value)}>
        {options.map(project => <option key={project.root} value={project.root}>{project.name}{options.some(other => other.root !== project.root && other.name === project.name) ? ` · ${project.root}` : ''}</option>)}
      </select>
      {snapshot && <span className={styles.summary}>已启用 {projectStats.active}/{projectStats.total}</span>}
      <button type="button" className={styles.settingsLink} onClick={() => openSettings()}>全局设置 ↗</button>
      <button type="button" className={styles.close} aria-label="关闭" onClick={onClose}>×</button>
    </header>
    <div role="tablist" aria-label="能力分类" className={styles.tabs}>
      {capabilityKinds.map(item => {
        const counts = projectSummaryCounts(sidebarRows.filter(row => row.kind === item));
        return <button type="button" role="tab" id={`${panelId}-${item}`} aria-controls={panelId} aria-selected={kind === item} tabIndex={kind === item ? 0 : -1} key={item} disabled={busy}
          onClick={() => { if (kind !== item) resetView(item); }} onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const index = capabilityKinds.indexOf(item);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? capabilityKinds.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : capabilityKinds.length - 1)) % capabilityKinds.length;
            resetView(capabilityKinds[next]); document.getElementById(`${panelId}-${capabilityKinds[next]}`)?.focus();
          }}>
          {kindLabel[item]}{item === '提示词' ? promptFileCount > 0 && <span className={styles.tabCount}>{promptFileCount}</span> : <span className={styles.tabCount} aria-label={`已启用 ${counts.active} / ${counts.total}`}>{counts.active}/{counts.total}</span>}
        </button>;
      })}
    </div>
    {error && <div className={styles.error} role="alert">{error} <button type="button" disabled={busy} onClick={() => { void refresh().catch(error => setError(message(error))); }}>重新读取</button></div>}
    {notice && <div className={styles.report} role="status">{notice}</div>}
    <div className={kind === '提示词' ? styles.promptPane : styles.split} id={panelId} role="tabpanel" aria-labelledby={`${panelId}-${kind}`} data-pane={pane}>
      {kind === '提示词' ? <ProjectPromptPanel cwd={cwd} onFilesLoaded={reportFiles} /> : <>
        <aside className={styles.sidebar} aria-label={`${kindLabel[kind]}列表`}>
          <div className={styles.filters}>
            <DiffFilterBar query={query} onQueryChange={setQuery} filter={filter} onFilterChange={mode => { setFilter(mode); setPane('list'); }} counts={{ all: stats.total, active: stats.active }} />
            {kind === 'Skill' && <p className={styles.hint}>技能加载遵循 Pi 配置；开关不改变「仅手动调用」权限。不支持的来源会拒绝整个操作并说明原因。</p>}
          </div>
          <div className={styles.list} ref={list}>
            {!snapshot ? <p role="status">{error ? '读取失败，请重试。' : '读取中…'}</p> : kind === '插件'
              ? <PluginCategoryViews cwd={cwd} rows={categorized} selected={selectedRow ? pluginIdentity(selectedRow) : null} source={capabilityTree} />
              : capabilityTree}

          </div>
          <footer className={styles.addFooter}>{kind === '插件' ? <button type="button" onClick={() => openSettings('plugins')}>在全局设置中管理插件 ↗</button> : <button type="button" disabled={busy || !snapshot} onClick={event => { returnFocus.current = event.currentTarget; setAdding(true); setPane('detail'); }}>+ 添加到本项目</button>}</footer>
        </aside>
        <section className={styles.detailPane} aria-label={`${kindLabel[kind]}详情`} tabIndex={-1} ref={detail}>
          <button type="button" className={styles.back} onClick={back}>‹ 返回列表</button>
          {snapshot && !trusted && <p className={styles.trustNotice}>项目尚未受信任：信任后才能更改启用状态和使用 .pi/ 资源。</p>}
          {adding && kind !== '插件' ? kind === '子代理' ? <ProjectSubagentCreateForm cwd={cwd} existingNames={rows.flatMap(row => row.profile?.scope === 'project' ? [row.profile.name] : [])} catalog={roleCatalog}
            onCreated={name => mutated({ selectProjectRoleName: name })} onCancel={() => { setAdding(false); setPane('list'); }} /> :
            <ProjectAddCapabilityPanel kind={kind} cwd={cwd} trusted={trusted} mcpResponse={snapshot?.mcpResponse} onAdded={() => mutated()} onCancel={() => { setAdding(false); setPane('list'); }} onOpenGlobalSettings={openSettings} />
            : selectedRow ? <article key={selectedRow.id} className={styles.detail}>
              <header className={styles.detailHeader}><h3>{selectedRow.name}</h3>
                {selectedRow.kind === 'Skill'
                  ? <span className={styles.skillState} data-skill-state={selectedRow.excluded ? 'excluded' : selectedRow.manualOnly ? 'manual' : 'enabled'} data-manual-only={selectedRow.manualOnly || undefined}>{selectedRow.excluded ? '被 Pi 配置排除' : selectedRow.manualOnly ? '仅手动调用' : '已加载'}</span>
                  : !selectedRow.plugin && <CapabilitySwitch checked={selectedRow.enabled && !selectedRow.inactive}
                disabled={busy || !trusted || !!selectedRow.inactive || !selectedRow.canToggle} label={`${selectedRow.name} 在本项目启用`}
                onChange={enabled => { void update(() => toggleCapability(cwd, selectedRow, enabled)); }} />}
              </header>
              {selectedRow.plugin ? <code className={styles.sourcePath}>{selectedRow.source}</code> : !selectedRow.profile && <CapabilitySourceRow row={selectedRow} onNotice={setNotice} />}
              {selectedRow.inactive && <p className={styles.hint}>{statusText(selectedRow)}</p>}
              {selectedRow.kind === 'Skill' && <div className={styles.skillOwnership}>
                <p className={styles.hint}>{selectedRow.status}。加载状态使用 Pi 官方 settings.json 过滤；仅手动调用由技能自身的 <code>disable-model-invocation</code> 决定，本面板不会修改技能文件。</p>
                {!selectedRow.inactive && <ProjectSkillLoadingControl key={selectedRow.source} revision={snapshot} cwd={cwd} filePath={selectedRow.source} disabled={busy || !trusted} beginWrite={beginSkillWrite} endWrite={endSkillWrite} onSaved={() => refresh()} />}
                <p className={styles.hint}>官方配置位置：<code>{selectedRow.skill?.configPath}</code></p>
                <button type="button" className={styles.settingsLink} onClick={() => openSettings('skills')}>查看全局技能与调用权限 ↗</button>
              </div>}
              {selectedRow.kind === 'Skill' && <SkillPreview key={selectedRow.source} cwd={cwd} filePath={selectedRow.source} />}
              {selectedRow.mcp && <>
                <Facts>
                  <div><dt>传输方式</dt><dd>{selectedRow.mcp.transport}</dd></div><div><dt>目标</dt><dd>{selectedRow.mcp.target || '未提供'}</dd></div>
                  <div><dt>{t(selectedRow.rawMcp?.override ? 'projectMcp.merged' : 'projectMcp.file')}</dt><dd>{t(selectedRow.mcp.fileEnabled ? 'projectMcp.on' : 'projectMcp.off')}</dd></div>
                  <div><dt>{t('projectMcp.project')}</dt><dd>{t(selectedRow.enabled ? 'projectMcp.on' : 'projectMcp.off')}{selectedRow.mcp.blockKey && ` · ${t(selectedRow.mcp.blockKey)}`}</dd></div>
                  <div><dt>{t('projectMcp.history')}</dt><dd>{t(selectedRow.mcp.history?.labelKey ?? 'projectMcp.noRecord')}{selectedRow.mcp.history?.toolCount !== undefined && ` · ${t('projectMcp.tools', { count: selectedRow.mcp.history.toolCount })}`}</dd></div>
                  <div><dt>OAuth</dt><dd>{selectedRow.mcp.oauth ? selectedRow.mcp.signedIn ? '已登录' : '需要授权' : '不使用'}</dd></div>
                  <div><dt>环境变量</dt><dd>{selectedRow.mcp.envNames.join('、') || '无'}</dd></div><div><dt>请求头</dt><dd>{selectedRow.mcp.headerNames.join('、') || '无'}</dd></div>
                  <div><dt>变量引用</dt><dd>{selectedRow.mcp.variables.join('、') || '无'}</dd></div><div><dt>覆写字段</dt><dd>{selectedRow.mcp.overrideKeys.join('、') || '无'}</dd></div>
                </Facts>
                <p className={styles.hint}>配置启用不代表已连接；环境变量与请求头仅显示名称。</p>
                <ProjectMcpTestAction cwd={cwd} name={selectedRow.key} scope={selectedRow.rawMcp?.scope ?? 'global'} disabled={busy || !trusted || !!selectedRow.inactive || !snapshot?.mcpResponse.mcp.available} onTested={() => mutated()} />
              </>}
              {selectedRow.profile && <ProjectSubagentDetail sourceInfo={<CapabilitySourceRow row={selectedRow} onNotice={setNotice} />} cwd={cwd} profile={selectedRow.profile} trusted={trusted} editable={true} busy={busy} inactive={selectedRow.inactive}
                catalog={roleCatalog} hasParentSource={!selectedRow.definition && selectedRow.profile.scope === 'project'} onMutated={mutated} />}
              {selectedRow.plugin && <>
                <p className={styles.inheritedPlugin}>{selectedRow.plugin.scope === 'project'
                  ? '既有项目插件 · 仅供查看，原配置保留。' : '仅显示全局设置的配置状态，不代表本项目单独启用。'}</p>
                <p>{selectedRow.plugin.description} {selectedRow.plugin.version}</p>
                <ul className={styles.resources} aria-label="插件资源">{selectedRow.plugin.resources.map((resource, index) => <li key={index}><strong>{resource.kind} · {resource.name}</strong><code>{resource.relativePath}</code></li>)}</ul>
              </>}
            </article> : <p className={styles.hint}>{snapshot ? '没有匹配的能力，可调整筛选或添加到本项目。' : '正在读取项目能力…'}</p>}
        </section>
      </>}
    </div>
  </>;
}

export default function ProjectCapabilitiesDialog({ cwd, name, projects, onSettings, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [kind, setKind] = useState<CapabilityKind>('Skill');
  const [root, setRoot] = useState(cwd);
  const options = Array.from(new Map([...projects, { root: cwd, name }].map(project => [project.root, project])).values());
  const selected = options.find(project => project.root === root) ?? { root: cwd, name };
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby={titleId} className={styles.dialog} onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className={styles.layout}><ProjectContent key={selected.root} selected={selected} options={options} onSelectProject={setRoot} kind={kind} setKind={setKind} onSettings={onSettings} onClose={onClose} titleId={titleId} /></div>
  </dialog>;
}

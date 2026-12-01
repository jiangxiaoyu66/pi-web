import { useEffect, useId, useState, type ReactNode } from "react";
import type { PluginDisplayState, PluginDisplayEntry } from '@/lib/plugin-display-file';
import { useI18n } from "@/hooks/useI18n";
import { usePluginGroupCategories } from "@/hooks/usePluginCategories";
import { inheritPluginCategories, pluginDisplayEntry, type PluginGroupScope } from "@/lib/plugin-group-model";
import { CategoryList } from "./McpCategoryList";
import { ConfigStatusDot, ConfigSidebarText } from './SettingsUi';

export type PluginCategoryRow = { key: string; label: string; scope: PluginGroupScope; actualState?: string; groupable?: boolean; content: ReactNode };

function GroupedPlugins({ cwd, rows, selected, metadata }: { cwd: string; rows: readonly PluginCategoryRow[]; selected: string | null; metadata: PluginDisplayState['entries'] }) {
  const { t } = useI18n();
  const groups = usePluginGroupCategories(cwd);
  const preferences = { ...groups.preferences, buckets: Object.fromEntries(Object.entries(groups.preferences.buckets).map(([key, bucket]) => [key,
    inheritPluginCategories(bucket, rows.map(row => row.key), metadata)])) };
  return <CategoryList hideEmptyCategories scope="project" cwd={cwd} scopeName={t('plugins.workspaceGroups')}
    uncategorizedName={t('plugins.ungrouped')} selected={selected}
    servers={rows.map(row => ({ ...row, name: row.key }))} displayName={row => row.label}
    serverKey={row => row.key} isGroupable={row => row.groupable !== false}
    categoryState={{ ...groups, preferences }}
    renderServer={row => <div className="plugin-category-row">{row.content}</div>}
  />;
}

function PurposePlugins({ cwd, rows, selected }: { cwd: string; rows: readonly PluginCategoryRow[]; selected: string | null }) {
  const { t } = useI18n();
  const [state, setState] = useState<PluginDisplayState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const refresh = () => { void fetch(`/api/plugins/display?cwd=${encodeURIComponent(cwd)}`).then(async r => { if (!r.ok) throw Error(t('plugins.displayError')); return r.json(); }).then(s => { if (live) { setState(s); setError(''); } }).catch(e => { if (live) setError(String(e.message)); }); };
    refresh(); window.addEventListener('focus', refresh);
    return () => { live = false; window.removeEventListener('focus', refresh); };
  }, [t, cwd]);
  async function save(key: string, entry: PluginDisplayEntry) {
    if (busy) return;
    setBusy(true); setError('');
    try { const r = await fetch(`/api/plugins/display?cwd=${encodeURIComponent(cwd)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, purpose: entry.purpose, deprecated: entry.deprecated }) }); if (!r.ok) throw Error(t('plugins.displayError')); setState(await r.json()); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  if (!state) return <p role="status">{error || t('plugins.displayLoading')}</p>;
  const known = new Set(rows.map(r => r.key));
  const archiveRows: PluginCategoryRow[] = Object.entries(state.entries).filter(([key,e]) => e.archived && !known.has(key)).map(([key,e]) => ({ key, label: e.source?.split('/').pop() || key, scope: 'global', groupable: true, content: <button type="button" className="config-sidebar-item" title={e.source} aria-label={e.source} onClick={event => { const detail = event.currentTarget.closest('.plugin-category-row')?.querySelector('details'); if (detail) detail.open = !detail.open; }}><ConfigStatusDot active={false} /><ConfigSidebarText className="is-grow is-muted">{e.source?.split('/').pop()}</ConfigSidebarText></button> }));
  const all = [...rows, ...archiveRows].map(row => {
    const inherited = pluginDisplayEntry(state.entries, row.key);
    const entry = state.entries[row.key] ?? (inherited ? { purpose: inherited.purpose, deprecated: inherited.deprecated } : { purpose: '', deprecated: false });
    return { ...row, content: <>{row.content}
      <details className="plugin-purpose-detail"><summary aria-label={`${JSON.parse(row.key)[2]} · ${t('plugins.displayDetails')}`} title={JSON.parse(row.key)[2]}>ⓘ</summary>
        <div className="plugin-purpose-fields">
        <div>{entry.purpose}</div><div>{row.actualState}</div>
        {!entry.archived && <p>{t(JSON.parse(row.key)[1] === 'extension' ? 'plugins.configurationHint' : 'plugins.resolutionHint')}</p>}
        <div>{t(entry.deprecated ? 'plugins.managementDeprecated' : 'plugins.managementActive')} · {t(row.scope === 'global' ? 'skills.scope.global' : 'skills.scope.project')}</div>
        {entry.companion && <div>{t('plugins.companionSkill')}</div>}
        <p>{entry.source || JSON.parse(row.key)[2]}</p>
        {entry.archived ? <><p>{t('plugins.archiveReadonly')}</p><p>{entry.archived}</p></> : <form onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); void save(row.key, { ...entry, purpose: String(data.get('purpose') || ''), deprecated: data.get('deprecated') === 'on' }); }}>
          <label>{t('plugins.purpose')}<textarea name="purpose" defaultValue={entry.purpose} maxLength={4000} style={{ width: '100%' }} /></label>
          <label><input type="checkbox" name="deprecated" defaultChecked={entry.deprecated} />{t('plugins.managementDeprecated')}<small style={{ display: 'block', color: 'var(--text-muted)' }}>{t('plugins.managementHint')}</small></label>
          <button type="submit" disabled={busy}>{t('plugins.displaySave')}</button>
        </form>}
        </div>
      </details>
    </> };
  });
  return <>{error && <p role="alert">{error}</p>}<div className="plugin-purpose-tree">{[false, true].map(deprecated => <details className="plugin-management-section" key={String(deprecated)} open><summary>{t(deprecated ? 'plugins.managementDeprecated' : 'plugins.managementActive')}</summary>
    <GroupedPlugins cwd={cwd} metadata={state.entries} rows={all.filter(row => Boolean(pluginDisplayEntry(state.entries, row.key)?.deprecated) === deprecated)} selected={selected} />
  </details>)}</div></>;
}

export type PluginListView = 'source' | 'groups';

export function PluginCategoryViews({ cwd, rows, selected, source, view: controlledView, onViewChange }: {
  cwd: string; rows: readonly PluginCategoryRow[]; selected: string | null; source: ReactNode;
  view?: PluginListView; onViewChange?: (view: PluginListView) => void;
}) {
  const { t } = useI18n();
  const [localView, setLocalView] = useState<PluginListView>('groups');
  const view = controlledView ?? localView;
  const setView = onViewChange ?? setLocalView;
  const id = useId();
  return <>
    <div className="config-scope-switch is-small" role="tablist" aria-label={t('plugins.view')}>
      {(['source', 'groups'] as const).map(tab => <button key={tab} id={`${id}-${tab}`} type="button" role="tab"
        className="config-scope-switch-option" aria-controls={`${id}-panel`} aria-selected={view === tab} tabIndex={view === tab ? 0 : -1}
        onClick={() => setView(tab)} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 'source' : event.key === 'End' ? 'groups' : tab === 'source' ? 'groups' : 'source';
          setView(next);
          document.getElementById(`${id}-${next}`)?.focus();
        }}>
        {tab === 'source' ? t('plugins.bySource') : t('plugins.byGroup')}
      </button>)}
    </div>
    <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${view}`}>
      {view === 'source' ? source : <PurposePlugins key={cwd} cwd={cwd} rows={rows} selected={selected} />}
    </div>
  </>;
}

"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { CapabilityGroupNode, FilterMode } from "../../lib/miro-capabilities-contract";
import styles from "./CapabilityPrimitives.module.css";

export interface DiffFilterBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  filter: FilterMode;
  onFilterChange: (mode: FilterMode) => void;
  counts: { all: number; active: number };
  searchPlaceholder?: string;
  searchLabel?: string;
  activeLabel?: string;
}
export function DiffFilterBar({ query, onQueryChange, filter, onFilterChange, counts, searchPlaceholder = '搜索能力', searchLabel = searchPlaceholder, activeLabel = '已启用' }: DiffFilterBarProps) {
  return <div className={styles.filterBar}>
    <input type="search" aria-label={searchLabel} placeholder={searchPlaceholder} value={query} onChange={event => onQueryChange(event.target.value)} />
    <div className={styles.filters} role="group" aria-label="能力筛选">
      {(['all', 'active'] as const).map(mode => <button key={mode} type="button" aria-pressed={filter === mode} onClick={() => onFilterChange(mode)}>
        {mode === 'all' ? '全部' : activeLabel} <span className={styles.filterCount}>{counts[mode]}</span>
      </button>)}
    </div>
  </div>;
}

export function CapabilitySwitch({ checked, partial, disabled, label, hint, onChange, selection = false }: {
  checked: boolean; partial?: boolean; disabled?: boolean; label: string; hint?: string; onChange: (enabled: boolean) => void; selection?: boolean;
}) {
  return <button type="button" role={selection ? 'checkbox' : 'switch'} aria-label={!selection && partial ? `${label}（部分启用；点击全部启用）` : label}
    aria-checked={selection && partial ? 'mixed' : checked} data-partial={partial || undefined} disabled={disabled} title={hint} aria-description={hint}
    className={`config-switch ${styles.enableSwitch}`} onClick={() => { if (!disabled) onChange(!checked); }}>
    <span className="config-switch-knob" aria-hidden="true" />
  </button>;
}

export interface CapabilityTreeRowData {
  id: string;
  name: string;
  enabled: boolean;
  inactive?: 'shadowed' | 'untrusted';
  canToggle: boolean;
  statusText: string;
  sourceText: string;
}
export interface CapabilityTreeListProps<TRow extends CapabilityTreeRowData> {
  nodes: readonly CapabilityGroupNode<TRow>[];
  /** Nested source/directory containers with ordinary scrolling, as Agents settings. */
  naturalGroups?: boolean;
  selectedId: string | null;
  editable: boolean;
  busy?: boolean;
  /** Show the full hierarchy even when its individual lists of direct skills are closed. */
  directSkillsOnly?: boolean;
  /** During skill search, reveal the already-filtered direct leaves without changing fold state. */
  revealMatchingSkills?: boolean;
  emptyText?: string;
  onSelect: (row: TRow) => void;
  onQuickAction?: (row: TRow, enabled: boolean) => void;
  onGroupBatch?: (groupLabel: string, rows: readonly TRow[], enabled: boolean) => void;
  renderGroupAside?: (node: CapabilityGroupNode<TRow>) => ReactNode;
  renderLeaf?: (row: TRow) => ReactNode;
}
export function GroupIcon({ nodeKind, label, collapsed }: { nodeKind: CapabilityGroupNode['nodeKind']; label: string; collapsed: boolean }) {
  if (nodeKind === 'project-only' || nodeKind === 'scope' || nodeKind === 'builtin') return null;
  const common = { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, className: styles.groupIcon, 'aria-hidden': true };
  // Package icon for npm/plugin sources
  if (nodeKind === 'package' || (nodeKind === 'source' && (label.startsWith('npm:') || label.includes('插件')))) {
    return <svg {...common}><path d="M8 1.8 13.5 4.8v6.4L8 14.2 2.5 11.2V4.8L8 1.8Z" /><path d="M2.5 4.8 8 7.8l5.5-3M8 7.8v6.4" /></svg>;
  }
  // Tag/category icon for MCP business categories
  if (nodeKind === 'category') {
    return <svg {...common}><path d="M2.5 4.2A1.7 1.7 0 0 1 4.2 2.5h3.1c.45 0 .88.18 1.2.5l4.8 4.8a1.7 1.7 0 0 1 0 2.4l-3.1 3.1a1.7 1.7 0 0 1-2.4 0L3 8.5a1.7 1.7 0 0 1-.5-1.2V4.2Z" /><circle cx="5.5" cy="5.5" r=".7" fill="currentColor" stroke="none" /></svg>;
  }
  // Open/closed folder icon for local skill roots and subdirectories
  return collapsed
    ? <svg {...common}><path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h2.9l1.3 1.5h5.4A1.2 1.2 0 0 1 14 5.7v6.1A1.2 1.2 0 0 1 12.8 13H3.2A1.2 1.2 0 0 1 2 11.8V4.2Z" /></svg>
    : <svg {...common}><path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h2.9l1.3 1.5h5.4A1.2 1.2 0 0 1 14 5.7v1H2V4.2Z" /><path d="M2 6.7h12l-.9 5.3a1.2 1.2 0 0 1-1.2 1H4.1a1.2 1.2 0 0 1-1.2-1L2 6.7Z" /></svg>;
}

export function CapabilityTreeList<TRow extends CapabilityTreeRowData>(props: CapabilityTreeListProps<TRow>) {
  const treeRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLElement | null>(null);
  const pendingRevealRef = useRef<{ nodeId: string; topSlot: number; rowH: number } | null>(null);
  const [viewportHeight, setViewportHeight] = useState(540);
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  const previousSelection = useRef(props.selectedId);

  useEffect(() => {
    const pending = pendingRevealRef.current;
    if (!pending || props.naturalGroups) return;
    pendingRevealRef.current = null;
    const tree = treeRef.current;
    const scroller = scrollerRef.current;
    if (!tree || !scroller) return;
    const heading = Array.from(tree.children).find(
      (child): child is HTMLElement => child instanceof HTMLElement && child.dataset.groupId === pending.nodeId,
    );
    if (!heading) return;
    const prevPos = heading.style.position;
    heading.style.position = 'static';
    const naturalTop = heading.offsetTop;
    heading.style.position = prevPos;
    const targetTop = Math.max(0, naturalTop - pending.topSlot * pending.rowH);
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({ top: targetTop, behavior: reduced ? 'auto' : 'smooth' });
  }, [collapsedMap, props.naturalGroups]);

  useEffect(() => {
    const el = treeRef.current;
    if (!el || props.naturalGroups) return;
    let scroller: HTMLElement | null = el.parentElement;
    while (scroller && scroller !== document.body) {
      const overflowY = getComputedStyle(scroller).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') break;
      scroller = scroller.parentElement;
    }
    const target = scroller ?? el.parentElement;
    scrollerRef.current = target;
    if (!target || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      if (target.clientHeight > 0) setViewportHeight(target.clientHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, [props.naturalGroups]);

  useEffect(() => {
    if (previousSelection.current === props.selectedId) return;
    previousSelection.current = props.selectedId;
    if (!props.selectedId) return;
    const toExpand: string[] = [];
    const visit = (list: readonly CapabilityGroupNode<TRow>[]) => {
      for (const node of list) {
        if (!props.directSkillsOnly && node.allRows.some(row => row.id === props.selectedId)) {
          toExpand.push(node.id);
          visit(node.children);
        }
      }
    };
    visit(props.nodes);
    if (toExpand.length) {
      setCollapsedMap(prev => {
        const next = { ...prev };
        for (const id of toExpand) next[id] = false;
        return next;
      });
    }
  }, [props.selectedId, props.nodes, props.directSkillsOnly]);

  if (!props.nodes.length) return <div className={styles.empty}>{props.emptyText ?? '没有匹配的能力'}</div>;

  const isCollapsed = (node: CapabilityGroupNode<TRow>) => {
    if (props.revealMatchingSkills) return false;
    if (node.id in collapsedMap) return collapsedMap[node.id];
    if (props.directSkillsOnly) return node.nodeKind !== 'scope' || !node.children.length;
    return (!!node.defaultCollapsed && !node.allRows.some(row => row.id === props.selectedId));
  };

  type FlatEntry =
    | { entryKind: 'heading'; node: CapabilityGroupNode<TRow>; collapsed: boolean; headingIndex: number }
    | { entryKind: 'row'; row: TRow; node: CapabilityGroupNode<TRow>; depth: number };

  const entries: FlatEntry[] = [];
  let headingCount = 0;
  const flatten = (list: readonly CapabilityGroupNode<TRow>[]) => {
    for (const node of list) {
      const collapsed = isCollapsed(node);
      entries.push({ entryKind: 'heading', node, collapsed, headingIndex: headingCount++ });
      if (!collapsed) {
        for (const row of node.leaves) {
          entries.push({ entryKind: 'row', row, node, depth: node.depth + 1 });
        }
      }
      if (!collapsed) flatten(node.children);
    }
  };
  if (!props.naturalGroups) flatten(props.nodes);

  // Bidirectional accordion sticky offsets with guaranteed middle scroll breathing room.
  const isCoarse = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 640px), (pointer: coarse)').matches;
  const rowH = isCoarse ? 44 : 30;
  const maxStackedTotal = Math.max(2, Math.floor((viewportHeight - 120) / rowH));
  const needsCap = headingCount > maxStackedTotal;
  const topCap = Math.max(1, Math.floor(maxStackedTotal / 2));
  const bottomCap = Math.max(1, maxStackedTotal - topCap);

  const scrollHeadingIntoView = (nodeId: string, topSlot: number) => {
    const tree = treeRef.current;
    const scroller = scrollerRef.current;
    if (!tree || !scroller) return;
    const heading = Array.from(tree.children).find(
      (child): child is HTMLElement => child instanceof HTMLElement && child.dataset.groupId === nodeId,
    );
    if (!heading) return;
    // Measure natural flow position synchronously by momentarily bypassing sticky clamping (no paint occurs).
    const prevPos = heading.style.position;
    heading.style.position = 'static';
    const naturalTop = heading.offsetTop;
    heading.style.position = prevPos;
    const targetTop = Math.max(0, naturalTop - topSlot * rowH);
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({ top: targetTop, behavior: reduced ? 'auto' : 'smooth' });
  };

  const isGroupContentOutOfView = (nodeId: string, topSlot: number, bottomSlot: number) => {
    const tree = treeRef.current;
    const scroller = scrollerRef.current;
    if (!tree || !scroller) return false;
    const children = Array.from(tree.children).filter((child): child is HTMLElement => child instanceof HTMLElement);
    const index = children.findIndex(child => child.dataset.groupId === nodeId);
    if (index < 0 || index + 1 >= children.length) return false;
    const firstChild = children[index + 1];
    // Only consider scrolling if the next sibling belongs to this group (a row or deeper child heading).
    const scrollerRect = scroller.getBoundingClientRect();
    const childRect = firstChild.getBoundingClientRect();
    const safeTop = scrollerRect.top + (topSlot + 1) * rowH - 2;
    const safeBottom = scrollerRect.bottom - bottomSlot * rowH + 2;
    return childRect.bottom <= safeTop || childRect.top >= safeBottom;
  };

  const renderEntry = (entry: FlatEntry): ReactNode => {
      if (entry.entryKind === 'heading') {
        const { node, collapsed, headingIndex } = entry;
        const stats = node.stats;
        const toggleRows = node.allRows.filter(row => !row.inactive && row.canToggle);
        const allEnabled = toggleRows.length > 0 && toggleRows.every(row => row.enabled);
        const groupAside = props.renderGroupAside?.(node);
        const pathLabel = props.directSkillsOnly && node.nodeKind === 'source' && !node.sourceTitle && /^(?:[./~]|[A-Za-z]:[\\/]|\\\\)/.test(node.label)
          ? node.label.split(/[\\/]/).filter(Boolean).at(-1) : undefined;
        const canExpand = !props.directSkillsOnly || node.leaves.length > 0 || node.children.length > 0;
        const unavailable = node.allRows.length - toggleRows.length;
        const batchHint = !props.editable ? '项目未受信任，不能启停' : !toggleRows.length ? '当前范围没有可切换技能' : props.busy ? '正在更新，请稍候' : `当前筛选范围 ${node.allRows.length} 项技能（包括未展开项${unavailable ? `；${unavailable} 项不可操作，整组将被拒绝` : ''}）`;
        const fromBottom = headingCount - 1 - headingIndex;
        const topSlot = needsCap ? Math.min(headingIndex, topCap - 1) : headingIndex;
        const bottomSlot = needsCap ? Math.min(fromBottom, bottomCap - 1) : fromBottom;
        return <div
          key={`heading:${node.id}`}
          className={props.naturalGroups ? `${styles.groupHeading} ${styles.naturalHeading}` : styles.groupHeading}
          data-group-id={node.id}
          data-depth={Math.min(Math.max(node.depth, 0), 3)}
          data-node-kind={node.nodeKind}
          title={node.sourceTitle}
          data-sticky-top={props.naturalGroups ? undefined : topSlot}
          data-sticky-bottom={props.naturalGroups ? undefined : bottomSlot}
          style={{
            '--cap-indent': `${Math.min(Math.max(node.depth, 0), 4) * 12}px`,
            ...(!props.naturalGroups ? {
              '--cap-sticky-top': topSlot,
              '--cap-sticky-bottom': bottomSlot,
              '--cap-sticky-z': 10 + headingIndex,
            } : {}),
          } as CSSProperties}
        >
          <button
            type="button"
            className={styles.groupTitle}
            aria-expanded={canExpand ? !collapsed : undefined}
            disabled={!canExpand || props.revealMatchingSkills}
            title={props.revealMatchingSkills && canExpand ? '搜索时显示匹配技能；清空搜索后恢复原折叠状态' : undefined}
            onClick={event => {
              const clickedChevron = (event.target as HTMLElement).closest?.('[data-chevron="true"]');
              if (collapsed) {
                if (!props.directSkillsOnly && !props.naturalGroups) pendingRevealRef.current = { nodeId: node.id, topSlot, rowH };
                setCollapsedMap(prev => ({ ...prev, [node.id]: false }));
              } else if (!props.naturalGroups && !props.directSkillsOnly && !clickedChevron && isGroupContentOutOfView(node.id, topSlot, bottomSlot)) {
                scrollHeadingIntoView(node.id, topSlot);
              } else {
                setCollapsedMap(prev => ({ ...prev, [node.id]: true }));
              }
            }}
          >
            <span className={styles.chevron} data-chevron="true" aria-hidden="true">{canExpand ? collapsed ? '▸' : '▾' : ''}</span>
            {!props.directSkillsOnly && !props.naturalGroups && <GroupIcon nodeKind={node.nodeKind} label={node.label} collapsed={collapsed} />}
            <span className={styles.name} title={pathLabel ? node.label : undefined}>{props.directSkillsOnly && node.nodeKind === 'package' ? `npm:${node.label}` : pathLabel || node.label}{props.directSkillsOnly && node.nodeKind === 'source' && node.sourceTitle && <small className={styles.sourcePath}>{node.sourceTitle}</small>}</span>
            {node.skillDirectories && !props.directSkillsOnly ? <span className={styles.skillCounts}>
              {node.skillDirectories.total > 0 && <span title={node.skillDirectories.partial ? `${node.skillDirectories.partial} 个目录部分启用` : undefined}
                aria-label={`已全部启用目录 ${node.skillDirectories.active} / ${node.skillDirectories.total}${node.skillDirectories.partial ? `，${node.skillDirectories.partial} 个部分启用` : ''}`}>
                目录 {node.skillDirectories.active}/{node.skillDirectories.total}{node.skillDirectories.partial > 0 && <span aria-hidden="true"> ◐</span>}
              </span>}
              <span aria-label={`已启用技能 ${stats.active} / ${stats.total}`}>技能 {stats.active}/{stats.total}</span>
            </span> : groupAside == null && <span className={styles.count} aria-label={`已启用 ${stats.active} / ${stats.total}`}>{stats.active}/{stats.total}</span>}
          </button>
          {pathLabel && <details className={styles.packagePath}>
            <summary aria-label={`查看 ${pathLabel} 的完整路径`}>路径</summary>
            <code>{node.label}</code>
          </details>}
          {groupAside}
          {props.onGroupBatch && (props.directSkillsOnly || (props.editable && toggleRows.length > 0)) && (
            <CapabilitySwitch label={`${node.label} 组内能力启用`} checked={props.directSkillsOnly ? stats.total > 0 && stats.active === stats.total : allEnabled} disabled={props.busy || !props.editable || !toggleRows.length}
              hint={props.directSkillsOnly ? batchHint : undefined}
              partial={props.directSkillsOnly ? stats.active > 0 && stats.active < stats.total : !!node.skillDirectories && !allEnabled && toggleRows.some(row => row.enabled)}
              onChange={() => {
                const enabled = props.directSkillsOnly ? !(stats.total > 0 && stats.active === stats.total) : !allEnabled;
                props.onGroupBatch?.(node.label, props.directSkillsOnly ? node.allRows : toggleRows.filter(row => row.enabled !== enabled), enabled);
              }} />
          )}
        </div>;
      }
      const { row, depth } = entry;
      const enabled = row.enabled && !row.inactive;
      return <div key={row.id} className={`${styles.row} ${row.id === props.selectedId ? styles.selected : ''}`} style={{ '--cap-indent': `${Math.min(Math.max(depth, 0), 4) * 12}px` } as CSSProperties}>
        {props.renderLeaf ? props.renderLeaf(row) : <button type="button" className={styles.rowSelect} aria-current={row.id === props.selectedId ? 'page' : undefined} title={[row.name, row.statusText, row.sourceText].filter(Boolean).join(' · ')} onClick={() => props.onSelect(row)}>
          <span aria-hidden="true" className={`${styles.statusDot} ${enabled ? styles.activeDot : ''}`} />
          <span className={`${styles.name} ${row.inactive ? styles.mutedName : ''}`}>{row.name}</span>
          <span className={styles.srOnly}>{row.statusText}；{row.sourceText}</span>
        </button>}
        {props.editable && props.onQuickAction && row.canToggle && !row.inactive && <CapabilitySwitch label={`${row.name} 启用`} checked={enabled}
          disabled={props.busy} onChange={next => props.onQuickAction?.(row, next)} />}
      </div>;
  };

  const renderGroup = (node: CapabilityGroupNode<TRow>): ReactNode => {
    const collapsed = isCollapsed(node);
    return <div key={node.id} className={styles.naturalGroup} data-group-container={node.id}>
      {renderEntry({ entryKind: 'heading', node, collapsed, headingIndex: 0 })}
      {!collapsed && <div className={styles.groupBody}>
        {node.children.map(renderGroup)}
        {node.leaves.map(row => renderEntry({ entryKind: 'row', row, node, depth: node.depth + 1 }))}
      </div>}
    </div>;
  };
  return <div ref={treeRef} className={styles.tree} data-natural-groups={props.naturalGroups || undefined} data-skill-sidebar={props.directSkillsOnly || undefined} aria-busy={props.busy || undefined}>
    {props.naturalGroups ? props.nodes.map(renderGroup) : entries.map(renderEntry)}
  </div>;
}

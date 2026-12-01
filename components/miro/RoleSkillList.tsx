import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { CapabilityGroupNode, FilterMode } from '@/lib/miro-capabilities-contract';
import type { CapabilityRow } from '@/lib/miro-project-capabilities';
import { CapabilitySwitch, CapabilityTreeList, DiffFilterBar } from './CapabilityPrimitives';
import tree from './CapabilityPrimitives.module.css';
import styles from './RoleResourceList.module.css';

export function RoleSkillList({ groups, value, onChange, onReset, enabled }: {
  groups: readonly CapabilityGroupNode<CapabilityRow>[];
  value?: readonly string[];
  enabled: boolean;
  onChange: (names: string[]) => void;
  onReset?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const scroller = useRef<HTMLDivElement>(null);
  const listId = useId();
  useLayoutEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [query, filter]);

  const rows = groups.flatMap(group => group.allRows);
  const eligible = (row: CapabilityRow) => !row.inactive && (row.enabled || (row.originalManual && !row.skillBlocked));
  const keysFor = (items: readonly CapabilityRow[]) => [...new Set(items.filter(eligible).map(row => row.key))];
  const available = new Set(keysFor(rows));
  const selected = new Set(value ?? keysFor(rows.filter(row => row.enabled)));
  const checked = (row: CapabilityRow) => !!eligible(row) && selected.has(row.key);
  const change = (keys: readonly string[], next: boolean) => {
    const result = new Set(selected);
    for (const key of keys) { if (next) result.add(key); else result.delete(key); }
    onChange([...result]);
  };
  const missing = [...selected].filter(key => !available.has(key));
  const queryText = query.trim().toLowerCase();
  const searched = new Set(rows.filter(row => [row.name, row.key, row.source, row.skill?.sourceLabel, row.skill?.plugin,
    ...(row.rawSkill?.grouping?.directorySegments ?? [])].some(text => text?.toLowerCase().includes(queryText))).map(row => row.id));
  const groupChoices = new Map<string, string[]>();
  const adapt = (row: CapabilityRow) => ({ ...row, enabled: checked(row), canToggle: !!eligible(row), statusText: row.status, sourceText: row.source });
  type DisplayGroup = CapabilityGroupNode<ReturnType<typeof adapt>>;
  const matches = (row: CapabilityRow) => searched.has(row.id) && (filter === 'all' || checked(row));
  const project = (group: CapabilityGroupNode<CapabilityRow>): DisplayGroup[] => {
    const allRows = group.allRows.filter(matches).map(adapt);
    if (!allRows.length) return [];
    groupChoices.set(group.id, keysFor(group.allRows));
    return [{ ...group, allRows, leaves: group.leaves.filter(matches).map(adapt), children: group.children.flatMap(project) }];
  };
  const nodes = groups.flatMap(project);
  const selectedCount = [...available].filter(key => selected.has(key)).length;
  return <div className={`${styles.wrap} ${styles.skillPicker}`}>
    <div className={styles.meta}>
      <p className={styles.hint}>{value === undefined ? '默认发现' : '指定列表'} <span className={styles.summary}>已选 {selectedCount}/{available.size} 可选</span></p>
      <div className={styles.actions}>
        <button type="button" disabled={selectedCount === available.size} onClick={() => change([...available], true)}>全选</button>
        <button type="button" disabled={!selected.size} onClick={() => onChange([])}>清空</button>
        {onReset && <button type="button" onClick={onReset}>恢复默认列表</button>}
      </div>
    </div>
    {!enabled && <p className={styles.notice}>加载技能已关闭，仍可编辑列表。</p>}
    <DiffFilterBar query={query} onQueryChange={setQuery} filter={filter} onFilterChange={setFilter}
      searchLabel="筛选技能" searchPlaceholder="搜索技能或来源…" activeLabel="已选"
      counts={{ all: searched.size, active: rows.filter(row => searched.has(row.id) && checked(row)).length }} />
    <div ref={scroller} className={styles.box}>
      <CapabilityTreeList nodes={nodes} selectedId={null} editable={false} directSkillsOnly revealMatchingSkills={!!queryText || filter !== 'all'}
        onSelect={() => {}} emptyText={rows.length ? '没有匹配的技能' : '目录暂无条目'}
        renderGroupAside={group => {
          // Use the complete set of eligible descendants, not just visible results.
          const keys = groupChoices.get(group.id) ?? [];
          const count = keys.filter(key => selected.has(key)).length;
          const all = keys.length > 0 && count === keys.length;
          return <>
            <span className={tree.count} aria-label={`组内已选 ${count} / ${keys.length} 项可选`}>{count}/{keys.length}</span>
            <CapabilitySwitch selection label={`${group.label} 组内技能选择`} disabled={!keys.length} checked={all} partial={count > 0 && !all}
              hint={keys.length ? `调整整组 ${keys.length} 项可选技能（含折叠及筛选隐藏项）` : '组内没有可选技能'} onChange={next => change(keys, next)} />
          </>;
        }}
        renderLeaf={row => {
          const tag = !row.canToggle ? (row.excluded ? '配置排除' : '不可用') : row.originalManual ? '仅手动' : undefined;
          const descriptionId = `${listId}-${encodeURIComponent(row.id)}`;
          return <label className={`${tree.rowSelect} ${styles.skillLeaf}`} title={row.canToggle ? row.name : `${row.name} · ${row.status}`}>
            <input type="checkbox" checked={row.enabled} disabled={!row.canToggle} aria-label={row.name} aria-describedby={tag ? descriptionId : undefined} onChange={event => change([row.key], event.target.checked)} />
            <span className={tree.name}>{row.name}</span>
            {tag && <span id={descriptionId} className={styles.tag}>{tag}</span>}
          </label>;
        }} />
    </div>
    {missing.length > 0 && <div className={styles.unavailable}>
      <div>已选但当前不可用（{missing.length}）</div>
      {missing.map(name => <div className={styles.meta} key={name}>
        <span className={tree.name} title={name}>{name}</span>
        <button type="button" onClick={() => change([name], false)} aria-label={`移除 ${name}`}>移除</button>
      </div>)}
    </div>}
  </div>;
}

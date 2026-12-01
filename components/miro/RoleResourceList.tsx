import { useEffect, useLayoutEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { CapabilityGroupNode } from '@/lib/miro-capabilities-contract';
import type { CapabilityRow } from '@/lib/miro-project-capabilities';
import { GroupIcon } from './CapabilityPrimitives';
import { RoleSkillList } from './RoleSkillList';
import tree from './CapabilityPrimitives.module.css';
import styles from './RoleResourceList.module.css';

type ResourceGroup = CapabilityGroupNode<CapabilityRow>;
type StatusFilter = 'all' | 'active' | 'inactive';
export interface RoleResourceCatalog {
  skills: readonly ResourceGroup[];
  mcp: readonly ResourceGroup[];
}

function ResourceGroupMenu({ label, canEnable, canDisable, onAction }: {
  label: string; canEnable: boolean; canDisable: boolean; onAction: (enable: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const id = useId();
  const portalTarget = root.current?.closest('dialog') ?? (typeof document === 'undefined' ? null : document.body);
  const show = () => setOpen(true);
  useLayoutEffect(() => {
    if (!open || !menu.current || !trigger.current) return;
    const anchor = trigger.current.getBoundingClientRect();
    const dialog = root.current?.closest('dialog');
    const bounds = dialog?.getBoundingClientRect();
    const left = Math.max(0, bounds ? bounds.left + dialog!.clientLeft : 0) + 8;
    const right = Math.min(window.innerWidth, bounds ? bounds.left + dialog!.clientLeft + dialog!.clientWidth : window.innerWidth) - 8;
    const top = Math.max(0, bounds ? bounds.top + dialog!.clientTop : 0) + 8;
    const bottom = Math.min(window.innerHeight, bounds ? bounds.top + dialog!.clientTop + dialog!.clientHeight : window.innerHeight) - 8;
    // Measure the real menu (including coarse-pointer targets), not a guessed height.
    menu.current.style.maxWidth = `${Math.max(0, right - left)}px`;
    menu.current.style.maxHeight = `${Math.max(0, bottom - top)}px`;
    const size = menu.current.getBoundingClientRect();
    setPosition({
      left: Math.max(left, Math.min(anchor.right - size.width, right - size.width)),
      top: Math.max(top, Math.min(anchor.bottom + 2 + size.height <= bottom ? anchor.bottom + 2 : anchor.top - size.height - 2, bottom - size.height)),
    });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node) && !menu.current?.contains(event.target as Node)) setOpen(false); };
    const close = () => setOpen(false);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  return <div ref={root} className={tree.menuRoot} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null) && !menu.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
  }} onKeyDown={event => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();
    } else if (open && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
      items[next]?.focus();
    }
  }}>
    <button ref={trigger} type="button" className={`${tree.menuTrigger} ${styles.menuTrigger}`} aria-label={`${label} 操作`} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => { if (open) setOpen(false); else show(); }} onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); show(); } }}>⋯</button>
    {open && portalTarget && createPortal(<div ref={menu} id={id} role="menu" aria-label={`${label} 批量操作`} className={`${tree.menuRoot} ${tree.menu} ${styles.menu}`} style={{ position: 'fixed', ...position }}>
      {([true, false] as const).map(enable => <button key={String(enable)} type="button" role="menuitem" disabled={enable ? !canEnable : !canDisable}
        onClick={() => { setOpen(false); trigger.current?.focus(); onAction(enable); }}>{enable ? '开启整组' : '关闭整组'}</button>)}
    </div>, portalTarget)}
  </div>;
}

interface RoleResourceListProps {
  kind: keyof RoleResourceCatalog;
  groups: readonly ResourceGroup[];
  value?: readonly string[];
  enabled: boolean;
  onChange: (names: string[]) => void;
  onReset?: () => void;
}

export function RoleResourceList(props: RoleResourceListProps) {
  return props.kind === 'skills' ? <RoleSkillList {...props} /> : <RoleMcpList {...props} />;
}

function RoleMcpList({ groups, value, onChange, onReset, enabled }: RoleResourceListProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const scroller = useRef<HTMLDivElement>(null);
  const pendingReveal = useRef<string | null>(null);
  // allRows includes descendants: only flatten the roots, never count children twice.
  const rows = groups.flatMap(group => group.allRows);
  const available = (row: CapabilityRow) => !row.inactive && row.enabled;
  const usableRows = rows.filter(available);
  const availableNames = new Set(usableRows.map(row => row.key));
  const selected = new Set(value ?? rows.filter(row => available(row) && row.enabled).map(row => row.key));
  const active = (row: CapabilityRow) => !!available(row) && selected.has(row.key);
  const selectedUsableCount = rows.filter(active).length;
  const normalizedQuery = query.trim().toLowerCase();
  const matchesQuery = (row: CapabilityRow) => !normalizedQuery || [row.name, row.key].some(text => text.toLowerCase().includes(normalizedQuery));
  const searched = rows.filter(matchesQuery);
  const unselected = (row: CapabilityRow) => !active(row);
  const counts = { all: searched.length, active: searched.filter(active).length, inactive: searched.filter(unselected).length };
  const matches = (row: CapabilityRow) => matchesQuery(row) && (filter === 'all' || (filter === 'active' ? active(row) : unselected(row)));
  const unavailable = [...selected].filter(name => !availableNames.has(name));
  const toggle = (name: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(name); else next.delete(name);
    onChange([...next]);
  };
  const batch = (group: ResourceGroup, enable: boolean) => {
    const next = new Set(selected);
    for (const row of group.allRows) {
      if (!enable) next.delete(row.key);
      else if (available(row)) next.add(row.key);
    }
    onChange([...next]);
  };

  const reveal = (group: HTMLElement, depth: number) => {
    const box = scroller.current;
    if (!box) return;
    const rowHeight = parseFloat(getComputedStyle(box).getPropertyValue('--cap-sticky-row-h')) || 30;
    const top = box.scrollTop + group.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientTop - depth * rowHeight;
    box.scrollTo({ top: Math.max(0, top), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  useEffect(() => {
    if (!pendingReveal.current) return;
    const group = Array.from(scroller.current?.querySelectorAll<HTMLElement>('[data-group-id]') ?? []).find(node => node.dataset.groupId === pendingReveal.current);
    pendingReveal.current = null;
    if (group) reveal(group, Number(group.dataset.depth));
  }, [collapsed]);

  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [query, filter]);

  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    // A nested group's containing block prevents native bottom-sticky from moving
    // above its start. Translate only the nearest upcoming header at each depth;
    // native sticky still handles the top edge and group-end constraints.
    const headings = Array.from(box.querySelectorAll<HTMLElement>('[data-resource-heading]'));
    const update = () => {
      const viewport = box.getBoundingClientRect();
      const top = viewport.top + box.clientTop;
      const bottom = top + box.clientHeight;
      // Reset together, then measure together: collision checks use natural sticky
      // positions, never a previous frame's translated coordinates.
      for (const heading of headings) {
        heading.style.transform = '';
        heading.style.visibility = '';
      }
      const entries = headings.map(heading => ({ heading, depth: Number(heading.dataset.depth), rect: heading.getBoundingClientRect() }));
      const visible: typeof entries = [];
      const retiring = new Set<HTMLElement>();
      for (const entry of entries) {
        if (entry.rect.bottom <= top || entry.rect.top >= bottom) continue;
        // At a short group's end native sticky can push its heading underneath an
        // ancestor. Retire that outgoing heading whole, rather than show a slice.
        if (visible.some(other => other.rect.bottom > entry.rect.top && other.rect.top < entry.rect.bottom)) {
          entry.heading.style.visibility = 'hidden';
          retiring.add(entry.heading);
        } else visible.push(entry);
      }
      const occupied = new Set<number>();
      const pinned: { top: number; bottom: number }[] = [];
      for (const entry of entries) {
        const { heading, depth, rect } = entry;
        const limit = bottom - (depth + 1) * rect.height;
        // A natural header straddling the slot owns it too, even before its top
        // reaches the slot. Also reserve visible headers at OTHER depths.
        if (rect.top <= limit && rect.bottom > limit) occupied.add(depth);
        if (rect.top <= limit || occupied.has(depth) || retiring.has(heading)) continue;
        occupied.add(depth);
        const target = { top: limit, bottom: limit + rect.height };
        const overlaps = (other: { top: number; bottom: number }) => other.bottom > target.top && other.top < target.bottom;
        if (limit < top || visible.some(other => other !== entry && overlaps(other.rect)) || pinned.some(overlaps)) continue;
        heading.style.transform = `translateY(${limit - rect.top}px)`;
        pinned.push(target);
      }
    };
    update();
    box.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(box);
    return () => { box.removeEventListener('scroll', update); observer?.disconnect(); };
  }, [groups, collapsed, query, filter, value]);

  function renderGroup(group: ResourceGroup, depth = 0) {
    if (!group.allRows.some(matches)) return null;
    const isCollapsed = collapsed.has(group.id);
    const groupSelected = group.allRows.filter(active).length;
    const groupUsable = group.allRows.filter(available);
    return <div key={group.id} role="group" aria-label={group.label} className={styles.group} data-group-id={group.id} data-depth={depth}>
      <div className={tree.groupHeading} data-resource-heading data-depth={depth} style={{
        '--cap-indent': `${depth * 12}px`, '--cap-sticky-top': depth, '--cap-sticky-bottom': depth, '--cap-sticky-z': 20 - depth,
      } as CSSProperties}>
        <button type="button" className={`${tree.groupTitle} ${styles.groupTitle}`} aria-expanded={!isCollapsed} onClick={event => {
          const groupElement = event.currentTarget.parentElement?.parentElement;
          const box = scroller.current;
          const firstContent = groupElement?.children[1];
          const rect = firstContent?.getBoundingClientRect();
          const header = event.currentTarget.parentElement?.getBoundingClientRect();
          const boxRect = box?.getBoundingClientRect();
          const chevron = (event.target as HTMLElement).closest('[data-chevron]');
          // Clicking a pinned title reveals its content first; the chevron always toggles.
          if (!isCollapsed && !chevron && groupElement && rect && header && boxRect && (rect.bottom <= header.bottom || rect.top >= boxRect.bottom)) {
            reveal(groupElement, depth); return;
          }
          if (isCollapsed) pendingReveal.current = group.id;
          setCollapsed(previous => {
            const next = new Set(previous);
            if (isCollapsed) next.delete(group.id); else next.add(group.id);
            return next;
          });
        }}>
          <span className={tree.chevron} data-chevron aria-hidden="true">{isCollapsed ? '▸' : '▾'}</span>
          <GroupIcon nodeKind={group.nodeKind} label={group.label} collapsed={isCollapsed} />
          <span className={tree.name} title={group.label}>{group.label}</span>
          <span className={tree.count} aria-label={`已选 ${groupSelected}，共 ${group.allRows.length}`}>{groupSelected}/{group.allRows.length}</span>
        </button>
        <ResourceGroupMenu label={group.label} canEnable={groupUsable.some(row => !selected.has(row.key))} canDisable={group.allRows.some(row => selected.has(row.key))} onAction={enable => batch(group, enable)} />
      </div>
      {!isCollapsed && <>
        {group.leaves.filter(matches).map(row => {
          const usable = available(row);
          const checked = active(row);
          const tag = !usable ? `不可用 · ${row.status}` : null;
          return <div key={row.id} className={`${tree.row} ${styles.item}`} data-checked={checked} data-unavailable={!usable} style={{ '--cap-indent': `${(depth + 1) * 12}px` } as CSSProperties}>
            <label className={`${tree.rowSelect} ${styles.label}`}>
              <input type="checkbox" checked={checked} disabled={!usable} onChange={event => toggle(row.key, event.target.checked)} />
              <span aria-hidden="true" className={`${tree.statusDot} ${checked ? tree.activeDot : ''}`} />
              <span className={tree.name} title={row.name}>{row.name}</span>
            </label>
            {tag && <span className={styles.tag} title={tag}>{tag}</span>}
          </div>;
        })}
        {group.children.map(child => renderGroup(child, depth + 1))}
      </>}
    </div>;
  }

  return <div className={styles.wrap}>
    <div className={styles.meta}>
      <p className={styles.hint}>{value === undefined
        ? '默认连接项目已启用的服务器'
        : '仅连接勾选的服务器'}
        <span className={styles.summary}>已选 {selectedUsableCount}/{usableRows.length}{usableRows.length < rows.length ? ' 可用' : ''}</span>
      </p>
      <div className={styles.actions}>
        <button type="button" disabled={selectedUsableCount === usableRows.length} onClick={() => onChange([...new Set(usableRows.map(row => row.key))])}>全选</button>
        <button type="button" disabled={selected.size === 0} onClick={() => onChange([])}>清空</button>
        {onReset && <button type="button" onClick={onReset}>恢复默认列表</button>}
      </div>
    </div>
    {!enabled && <p className={styles.notice}>「连接 MCP」总开关当前关闭，勾选将在开启后生效。</p>}
    <div className={`${tree.filterBar} ${styles.toolbar}`}>
      <input type="search" aria-label="筛选 MCP 服务器" placeholder="搜索服务器名称或 key…" value={query} onChange={event => { setQuery(event.target.value); setCollapsed(new Set()); }} />
      <div className={tree.filters} role="group" aria-label="资源状态筛选">
        {(['all', 'active', 'inactive'] as const).map(mode => <button key={mode} type="button" aria-pressed={filter === mode} onClick={() => { setFilter(mode); setCollapsed(new Set()); }}>
          {{ all: '全部', active: '已生效', inactive: '未生效' }[mode]} <span className={tree.filterCount}>{counts[mode]}</span>
        </button>)}
      </div>
    </div>
    <div ref={scroller} className={`${tree.tree} ${styles.box}`} data-enabled={enabled}>
      {!rows.length ? <p className={tree.empty}>目录暂无条目</p>
        : !rows.some(matches) ? <p className={tree.empty}>没有匹配的服务器</p>
        : groups.map(group => renderGroup(group))}
    </div>
    {unavailable.length > 0 && <div className={styles.unavailable}>
      <div>已选但当前不可用（{unavailable.length}）</div>
      {unavailable.map(name => <div className={styles.meta} key={name}>
        <span className={tree.name} title={name}>{name}</span>
        <button type="button" onClick={() => toggle(name, false)} aria-label={`移除 ${name}`}>移除</button>
      </div>)}
    </div>}
  </div>;
}

"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { SubagentProfile } from "@/lib/subagents";
import { agentDirectoryLabel, buildAgentProfileTree, type AgentProfileGroup } from "@/lib/agent-profile-tree";
import { ConfigSidebarGroupSwitch } from "./SettingsUi";
import { useI18n } from "@/hooks/useI18n";

export function AgentProfileTree({ profiles, selected, busy, renderProfile, onToggle }: {
  profiles: SubagentProfile[]; selected: SubagentProfile | null; busy: boolean;
  renderProfile: (profile: SubagentProfile) => ReactNode;
  onToggle: (profiles: SubagentProfile[], enabled: boolean) => void;
}) {
  const { t } = useI18n();
  const nodes = useMemo(() => buildAgentProfileTree(profiles), [profiles]);
  const [folded, setFolded] = useState(new Set<string>());
  const last = useRef<SubagentProfile | null>(null);
  useEffect(() => {
    if (!selected || (last.current?.scope === selected.scope && last.current?.name === selected.name)) return;
    last.current = selected;
    setFolded((previous) => {
      const next = new Set(previous);
      for (const root of nodes) for (const node of [root, ...root.children]) {
        if (node.profiles.includes(selected)) next.delete(node.id);
      }
      return next;
    });
  }, [selected, nodes]);
  function render(node: AgentProfileGroup, depth: number): ReactNode {
    const open = !folded.has(node.id);
    const label = depth ? agentDirectoryLabel(node.label, t) : t(`agents.scope.${node.scope}`);
    const writable = node.profiles.filter((p) => p.scope !== "workspace");
    const enabled = writable.filter((p) => p.enabled).length;
    return <div key={node.id} className="skill-group-tree-node" style={{ "--skill-tree-indent": `${depth * 10}px`, "--skill-tree-leaf-indent": `${(depth + 1) * 10}px` } as CSSProperties}>
      <div className="skill-group-tree-heading">
        <button type="button" className="skill-group-tree-title" aria-expanded={open} onClick={() => setFolded((previous) => { const next = new Set(previous); if (open) next.add(node.id); else next.delete(node.id); return next; })}>
          <span className="skill-group-tree-chevron" aria-hidden="true">{open ? "▾" : "▸"}</span>
          <span className="skill-group-tree-label" title={node.directory ?? label}><span>{label}</span></span>
        </button>
        {writable.length > 0 && <ConfigSidebarGroupSwitch enabled={enabled} total={writable.length} disabled={busy} label={t(enabled === writable.length ? "skills.groupSwitchOn" : "skills.groupSwitchOff", { group: label })} onChange={(value) => onToggle(node.profiles, value)} />}
      </div>
      {open && <>{node.children.map((child) => render(child, depth + 1))}<div className="skill-group-tree-leaves">{node.leaves.map(renderProfile)}</div></>}
    </div>;
  }
  return <div className="skill-group-tree">{nodes.map((node) => render(node, 0))}</div>;
}

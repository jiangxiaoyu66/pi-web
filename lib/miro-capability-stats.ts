import type { CapabilityRow } from './miro-project-capabilities';
import type { CapabilityTreeStats } from './miro-capabilities-contract';

// A project can list both the global source and its project replacement.
export function projectSummaryCounts(rows: readonly CapabilityRow[]) {
  const servers = new Map<string, boolean>();
  let total = 0, active = 0;
  for (const row of rows) {
    const on = !row.inactive && row.enabled;
    if (row.kind === 'MCP') servers.set(row.key, !!servers.get(row.key) || on);
    else { total++; if (on) active++; }
  }
  for (const on of servers.values()) if (on) active++;
  return { total: total + servers.size, active };
}

export function computeStats(rows: readonly CapabilityRow[]): CapabilityTreeStats {
  const stats = { total: rows.length, active: 0, customized: 0, blocked: 0, forcedOn: 0, projectOnly: 0, tuned: 0 };
  for (const row of rows) {
    if (row.inactive) continue;
    if (row.enabled) stats.active++;
    if (row.isProjectCustomized) stats.customized++;
    switch (row.customization) {
      case 'blocked': stats.blocked++; break;
      case 'forced-on': stats.forcedOn++; break;
      case 'project-only': stats.projectOnly++; break;
    }
    if (row.customization === 'role-tuned' || row.customization === 'role-forked' || row.hasRoleFieldOverrides) stats.tuned++;
  }
  return stats;
}

import { realpathSync } from 'node:fs';
import type { PluginPackageInfo, PluginStandaloneExtensionInfo } from './api-types';

// Version spelling alone is not installation identity. Always require a matching
// physical path too; ordinary project declarations remain separate even there.
export function pluginSourceName(source: string): string {
  return source.startsWith('npm:') ? source.replace(/(@[^/@]+)$/, '') : source;
}
function physical(path: string | undefined): string | undefined {
  if (!path) return undefined;
  try { return realpathSync(path); } catch { return path; }
}
export function pluginInstanceList(packages: PluginPackageInfo[], extensions: PluginStandaloneExtensionInfo[], projectEntries: readonly unknown[]) {
  const deltas = new Set(projectEntries.flatMap(entry => {
    if (!entry || typeof entry !== 'object') return [];
    const value = entry as { source?: string; autoload?: boolean };
    return value.autoload === false && typeof value.source === 'string' ? [value.source] : [];
  }));
  const visible = packages.filter(pkg => !(pkg.scope === 'project' && deltas.has(pkg.source) && pkg.installedPath && packages.some(global =>
    global.scope === 'global' && pluginSourceName(global.source) === pluginSourceName(pkg.source) && physical(global.installedPath) === physical(pkg.installedPath))));
  const resources = new Set(visible.flatMap(pkg => pkg.resources.filter(r => r.kind === 'extension').map(r => physical(r.path))));
  return { packages: visible, standaloneExtensions: extensions.filter(extension => !resources.has(physical(extension.path))) };
}

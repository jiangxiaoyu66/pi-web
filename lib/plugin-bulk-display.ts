import type { PluginPackageInfo } from './api-types';
import type { PluginDisplayState } from './plugin-display-file';
import { pluginGroupKey } from './plugin-group-model';
/** Global configured packages only; disabled SDK entries are themselves marked filtered. */
export function displayBulkPackages(packages: readonly PluginPackageInfo[], metadata: PluginDisplayState, enable: boolean) {
 return packages.filter(pkg => {
  const entry = metadata.entries[pluginGroupKey(pkg.scope,'package',pkg.source)];
  return pkg.scope === 'global' && Boolean(pkg.installedPath) && !entry?.deprecated && !entry?.archived
   && (enable ? pkg.disabled : !pkg.disabled && !pkg.filtered);
 }).map(({source,scope}) => ({source,scope}));
}

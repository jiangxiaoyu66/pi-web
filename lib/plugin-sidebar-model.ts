import type { PluginPackageInfo, PluginScope, PluginStandaloneExtensionInfo } from './api-types';

// Both Settings and the project read-only view use the same order and switch semantics.
export const PLUGIN_PACKAGE_SCOPES = ['project', 'global'] as const satisfies readonly PluginScope[];
export const pluginPackageEnabled = (pkg: Pick<PluginPackageInfo, 'disabled'>) => !pkg.disabled;
export const pluginExtensionEnabled = (extension: Pick<PluginStandaloneExtensionInfo, 'enabled'>) => extension.enabled === true;

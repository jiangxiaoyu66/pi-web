import { getMcpCategoryBucketKey, type McpCategoryBucket, type McpCategoryPreferences } from './mcp-categories';

export type PluginGroupScope = 'global' | 'project';
export type PluginGroupForm = 'package' | 'extension';
export const pluginGroupKey = (scope: PluginGroupScope, form: PluginGroupForm, source: string) => JSON.stringify([scope, form, source]);

/** Metadata inheritance never changes instance keys or the target of a save. */
export function pluginDisplayEntry<T>(entries: Record<string, T>, key: string): T | undefined {
  if (entries[key]) return entries[key];
  const [scope, form, source] = JSON.parse(key) as string[];
  if (form !== 'package') return undefined;
  const normalize = (s: string) => s.startsWith('npm:') ? s.replace(/(@[^/@]+)$/, '') : s;
  const candidates = Object.entries(entries).filter(([candidate]) => {
    const [s, f, name] = JSON.parse(candidate) as string[];
    return s === scope && f === form && normalize(name) === normalize(source);
  });
  if (candidates.length === 1) return candidates[0][1];
  if (scope === 'project') return pluginDisplayEntry(entries, pluginGroupKey('global', 'package', source));
  return undefined;
}

/** Read-only category projection: never persist inherited memberships. */
export function inheritPluginCategories(bucket: McpCategoryBucket, keys: readonly string[], metadata: Record<string, { category?: string }> = {}): McpCategoryBucket {
  const assignments = { ...bucket.assignments };
  for (const key of keys) {
    if (Object.hasOwn(bucket.assignments, key)) continue;
    const [scope, form] = JSON.parse(key) as string[];
    if (form !== 'package') continue;
    // Search the original assignments, not this projection: one project's
    // override must never become another instance's inheritance source.
    const inherited = pluginDisplayEntry(bucket.assignments, key);
    const category = inherited && bucket.categories.find(c => c.id === inherited)
      || (scope === 'project' && bucket.categories.find(c => c.name.toLowerCase() === pluginDisplayEntry(metadata, key)?.category?.toLowerCase()));
    if (category) assignments[key] = category.id;
  }
  return { ...bucket, assignments };
}

/** A workspace view, not a mutation of the two legacy scope catalogs. */
export function seedPluginGroupBucket(legacy: McpCategoryPreferences, bucketKey: string): McpCategoryBucket {
  const bucket: McpCategoryBucket = { categories: [], assignments: {}, collapsed: [] };
  const scopes: PluginGroupScope[] = bucketKey === getMcpCategoryBucketKey('global') ? ['global'] : ['global', 'project'];
  for (const scope of scopes) {
    const old = legacy.buckets[scope === 'global' ? getMcpCategoryBucketKey('global') : bucketKey];
    if (!old) continue;
    if (old.collapsed?.includes('') && !bucket.collapsed!.includes('')) bucket.collapsed!.push('');
    const ids = new Map<string, string>();
    for (const category of old.categories) {
      const existing = bucket.categories.find(c => c.name.toLowerCase() === category.name.toLowerCase());
      const id = existing?.id ?? `legacy:${category.name.toLowerCase()}`;
      if (!existing) {
        bucket.categories.push({ id, name: category.name });
        if (old.collapsed?.includes(category.id)) bucket.collapsed!.push(id);
      }
      ids.set(category.id, id);
    }
    for (const [source, id] of Object.entries(old.assignments)) {
      const target = ids.get(id);
      if (target) bucket.assignments[pluginGroupKey(scope, 'package', source)] = target;
    }
  }
  return bucket;
}

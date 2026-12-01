// Explicit, display-only migration. Run from this checkout; no settings/source writes.
import { createJiti } from 'jiti';
const { importPluginArchive, seedCurrentPluginDisplay } = await createJiti(import.meta.url).import('../lib/plugin-display-file.ts');
await importPluginArchive();
const state = await seedCurrentPluginDisplay();
const { readMcpCategories, updateMcpCategoriesFile } = await createJiti(import.meta.url).import('../lib/mcp-categories-file.ts');
const bucketKey = Object.keys(readMcpCategories('plugin-groups').preferences.buckets)[0];
if (bucketKey) await updateMcpCategoriesFile({ version: 1, operation: { type: 'collapse', bucketKey, id: '', collapsed: false } }, 'plugin-groups', true);
console.log(`Plugin display migration: ${Object.keys(state.entries).length} records; imported=${state.imported}`);

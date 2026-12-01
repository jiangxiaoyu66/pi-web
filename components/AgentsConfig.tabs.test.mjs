import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { createJiti } from 'jiti';
registerHooks({ load(url, context, next) {
  return url.endsWith('.module.css') ? { format: 'module', shortCircuit: true, source: 'export default {}' } : next(url, context);
} });
const jiti = createJiti(import.meta.url, { jsx: { runtime: 'automatic' }, tsconfigPaths: true });
const { globalRoleSkill } = await jiti.import('./miro/AgentRoleResources.tsx');
test('global role catalogs fail closed for project and ambiguous skill origins', () => {
  assert.equal(globalRoleSkill({ grouping: { scope: 'global' } }), true);
  assert.equal(globalRoleSkill({ sourceInfo: { scope: 'user' } }), true);
  for (const skill of [{}, { grouping: { scope: 'project' }, sourceInfo: { scope: 'user' } }, { sourceInfo: { scope: 'project' } }, { grouping: { scope: 'path' } }]) assert.equal(globalRoleSkill(skill), false);
});
test('Agents keeps five shared panels, save endpoint and MCP chat-only restriction', () => {
  const source = readFileSync(new URL('./AgentsConfig.tsx', import.meta.url), 'utf8');
  for (const key of ['prompt', 'model', 'skills', 'extensions', 'mcp']) assert.match(source, new RegExp(`${key}: <>`));
  assert.match(source, /RoleSettingsTabs disabled=\{disabled\}/);
  assert.match(source, /chatOnlyDraft && draft.mcp !== "on"/);
  assert.match(source, /profile: \{ \.\.\.draft, skills: draft.skills \?\? null, extensions: draft.extensions \?\? null \}/);
});
test('resource editor preserves omitted and empty list distinctions without resource writes', () => {
  const source = readFileSync(new URL('./miro/AgentRoleResources.tsx', import.meta.url), 'utf8');
  assert.match(source, /onChange\(e.target.value === 'all' \? undefined : value \?\? \[\]\)/);
  assert.match(source, /onClick=\{\(\) => onChange\(\[\]\)\}/);
  assert.doesNotMatch(source, /method: ['"](?:POST|PUT|PATCH|DELETE)/);
});

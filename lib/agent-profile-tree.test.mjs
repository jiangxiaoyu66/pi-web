import test from 'node:test';
import assert from 'node:assert/strict';
import { createJiti } from 'jiti';
const jiti = createJiti(import.meta.url);
const { buildAgentProfileTree } = await jiti.import('./agent-profile-tree.ts');

test('scope and discovered directory groups retain independent sources and all descendants', () => {
  const profiles = [
    { scope: 'builtin', name: 'plan', enabled: true },
    { scope: 'project', name: 'plan', filePath: '/p/.pi/agents/plan.md', enabled: false },
    { scope: 'workspace', name: 'read-only', filePath: '/p/.agents/agents/read-only.md' },
    { scope: 'global', name: 'plan', filePath: '/home/agents/plan.md', enabled: true },
  ];
  const tree = buildAgentProfileTree(profiles);
  assert.deepEqual(tree.map(n => n.scope), ['builtin', 'global', 'project', 'workspace']);
  assert.equal(new Set(tree.flatMap(n => [n.id, ...n.children.map(c => c.id)])).size, 7);
  const project = tree.find(n => n.scope === 'project');
  assert.deepEqual(project.profiles, [profiles[1]]);
  assert.deepEqual(project.children[0].profiles, project.profiles);
  assert.equal(project.children[0].label, 'agents');
  assert.equal(project.children[0].directory, '/p/.pi/agents');
  assert.deepEqual(buildAgentProfileTree([]), []);
});

test('directory labels are basenames while full paths retain distinct, stable identities', () => {
  const profiles = [
    { scope: 'global', name: 'root', filePath: '/home/user/.pi/agent/agents/root.md' },
    { scope: 'global', name: 'ui', filePath: '/home/user/.pi/agent/agents/frontend/ui.md' },
    { scope: 'global', name: 'api', filePath: '/home/user/.pi/agent/agents/backend/api.md' },
    { scope: 'global', name: 'nested', filePath: '/home/user/.pi/agent/agents/team/frontend/nested.md' },
    { scope: 'project', name: 'windows', filePath: 'C:\\project\\.pi\\agents\\frontend\\windows.md' },
  ];
  const tree = buildAgentProfileTree(profiles);
  assert.deepEqual(tree[0].children.map(n => n.label), ['agents', 'frontend', 'backend', 'frontend']);
  assert.equal(tree[1].children[0].label, 'frontend');
  const children = tree.flatMap(n => n.children);
  assert.equal(new Set(children.map(n => n.id)).size, 5);
  for (const child of children) {
    assert.equal(child.id, JSON.stringify([child.scope, child.directory]));
    assert.equal(child.profiles.length, 1);
    assert.equal(child.leaves[0], child.profiles[0]);
  }
  const reversed = buildAgentProfileTree([...profiles].reverse()).flatMap(n => n.children);
  assert.deepEqual(children.map(n => n.id).sort(), reversed.map(n => n.id).sort());
});

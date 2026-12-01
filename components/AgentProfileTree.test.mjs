import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { createJiti } = require('jiti');
const jiti = createJiti(import.meta.url, { jsx: { runtime: 'automatic' }, tsconfigPaths: true, alias: { react: require.resolve('react'), 'react/jsx-runtime': require.resolve('react/jsx-runtime') } });
const { AgentProfileTree } = await jiti.import('./AgentProfileTree.tsx');
const { I18nProvider } = await jiti.import('@/hooks/useI18n');
const { agentDirectoryLabel } = await jiti.import('../lib/agent-profile-tree.ts');
const { zhCNLocale } = await jiti.import('../lib/i18n/messages/zh-CN.ts');
const { zhTWLocale } = await jiti.import('../lib/i18n/messages/zh-TW.ts');
const { enLocale } = await jiti.import('../lib/i18n/messages/en.ts');

test('role directories use localized labels while unknown names remain unchanged', () => {
  const expected = {
    agents: '子代理', frontend: '前端', backend: '后端', architect: '架构',
    product: '产品', runtime: '运行', tester: '测试', coordinator: '协调',
    computer: '电脑操作', development: '开发', editing: '表达编辑',
    knowledge: '知识', research: '研究', tasks: '任务管理',
  };
  const translate = key => zhCNLocale.messages[key];
  for (const [directory, label] of Object.entries(expected)) {
    assert.equal(agentDirectoryLabel(directory, translate), label);
    assert.equal(agentDirectoryLabel(directory, key => enLocale.messages[key]), directory);
    assert.ok(zhTWLocale.messages[`agents.directory.${directory}`]);
  }
  assert.equal(agentDirectoryLabel('custom-team', translate), 'custom-team');
});
test('directory hierarchy shares group controls, locks busy writes and leaves workspace read-only', () => {
  const profiles = [
    { scope: 'global', name: 'on', enabled: true, filePath: '/home/user/.pi/agent/agents/frontend/on.md' },
    { scope: 'global', name: 'off', enabled: false, filePath: '/home/user/.pi/agent/agents/frontend/off.md' },
    { scope: 'workspace', name: 'readonly', enabled: true, filePath: '/workspace/readonly.md' },
  ];
  const html = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(AgentProfileTree, {
    profiles, selected: null, busy: true, onToggle() {}, renderProfile: p => React.createElement('span', { key: p.name }, p.name),
  })));
  assert.equal((html.match(/role="checkbox"/g) || []).length, 2);
  assert.equal((html.match(/disabled=""/g) || []).length, 2);
  assert.match(html, /1\/2/);
  assert.match(html, /readonly/);
  assert.match(html, /--skill-tree-leaf-indent:20px/);
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, /title="\/home\/user\/\.pi\/agent\/agents\/frontend"><span>frontend<\/span>/);
  assert.match(html, /title="\/workspace"><span>workspace<\/span>/);
  assert.doesNotMatch(html, /<span>\/home\//);
});

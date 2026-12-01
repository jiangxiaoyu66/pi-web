import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [box, port] = process.argv.slice(2);
assert.ok(box && realpathSync(box) === box && /^\d+$/.test(port) && port !== '30142');
const cwd = join(box, 'a/demo');
const base = `http://127.0.0.1:${port}`;
const immutableFiles = [
  'agent/agents/qa-inherited.md', 'agent/mcp.json', 'a/demo/.pi/mcp.json',
  'agent/skills/qa-global-skill/SKILL.md', 'a/demo/.pi/skills/qa-project-skill/SKILL.md',
].map(path => [join(box, path), readFileSync(join(box, path), 'utf8')]);
for (const [kind, key] of [['skills', 'skills'], ['mcp', 'servers']]) {
  const response = await fetch(`${base}/api/${kind}?${new URLSearchParams({ cwd })}`);
  assert.ok(response.ok, `${kind} catalog HTTP ${response.status}`);
  const entries = (await response.json())[key];
  for (const scope of ['global', 'project']) {
    const name = `qa-${scope}-${kind === 'skills' ? 'skill' : 'mcp'}`;
    assert.ok(entries.some(entry => entry.name === name), `fixture catalog missing ${name}`);
  }
}
console.log('PASS both real fixture catalogs contain global and project entries');

const browser = await chromium.launch({ channel: 'chrome' });
const failures = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(6000);
  await page.route('**/*', route => route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort());
  const dialog = page.getByRole('dialog', { name: '项目能力', exact: true });

  async function openRole(role, kind) {
    // Full reload: no React draft or cached dialog state can satisfy a persistence check.
    await page.goto(`${base}/?session=fixture-a`, { timeout: 120000, waitUntil: 'domcontentloaded' });
    const group = page.locator('[data-row-key^="group:"]').first();
    await group.hover({ timeout: 60000 });
    await group.getByRole('button').and(group.locator('[aria-haspopup="menu"]')).click();
    await page.getByText('管理项目能力', { exact: true }).click();
    await dialog.getByLabel('查看项目').selectOption(cwd, { timeout: 30000 });
    await dialog.getByRole('tab', { name: /^子代理/ }).click();
    await dialog.getByRole('complementary', { name: /子代理\s*列表/ }).getByTitle(new RegExp(`^${role} ·`)).click({ timeout: 30000 });
    const detail = dialog.getByRole('region', { name: /子代理\s*详情/ });
    await detail.getByRole('tab', { name: kind }).click();
    const panel = detail.getByRole('tabpanel', { name: kind });
    await panel.waitFor();
    return { detail, panel };
  }

  async function inspect(panel, kind, suffix) {
    const names = [`qa-global-${suffix}`, `qa-project-${suffix}`];
    const choices = [];
    if (suffix === 'skill') await panel.getByRole('searchbox').fill('qa-');
    const visibleText = await panel.innerText();
    assert.ok(names.every(name => visibleText.includes(name)), `${kind}: expected real entries ${names.join(', ')}; panel: ${visibleText.trim()}`);
    for (const name of names) {
      const choice = panel.getByRole('checkbox', { name, exact: true });
      await choice.waitFor({ timeout: 3000 }).catch(async error => {
        throw new Error(`${kind}: missing per-item selector ${name}; panel: ${(await panel.innerText()).trim()}`, { cause: error });
      });
      choices.push(choice);
    }
    const globalGroup = suffix === 'mcp' ? '未分类' : '全局来源';
    for (const [index, name] of [globalGroup, '本项目专属'].entries()) {
      if (suffix === 'skill') {
        const heading = await choices[index].evaluate(input => {
          let node = input.closest('label').parentElement.previousElementSibling;
          while (node && node.dataset.nodeKind !== 'scope') node = node.previousElementSibling;
          return node?.querySelector('button')?.textContent;
        });
        assert.ok(heading?.includes(name), `${kind}: ${names[index]} belongs to ${name}`);
      } else {
        const group = panel.getByRole('group', { name, exact: true });
        assert.equal(await group.getByRole('checkbox', { name: names[index], exact: true }).count(), 1, `${kind}: ${names[index]} belongs to ${name}`);
        assert.equal(await group.getByRole('checkbox', { name: names[1 - index], exact: true }).count(), 0, `${kind}: sources must not be mixed`);
      }
    }
    return choices;
  }

  async function verify(role, saveLabel, endpoint, kind, suffix) {
    const inherited = role === 'qa-inherited';
    const baseline = [true, !inherited];
    const field = suffix === 'skill' ? 'skills' : 'mcpServers';
    const open = async () => {
      const { detail, panel } = await openRole(role, kind);
      if (inherited) await detail.getByText('与已保存内容一致', { exact: true }).waitFor();
      return { save: detail.getByRole('button', { name: saveLabel, exact: true }), panel, choices: await inspect(panel, kind, suffix) };
    };
    async function persist(save) {
      const [result] = await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === endpoint && response.request().method() === 'PUT'),
        save.click(),
      ]);
      assert.ok(result.ok(), `${endpoint}: ${result.status()} ${await result.text()}`);
    }
    async function readSaved() {
      const params = new URLSearchParams(inherited ? { cwd, name: role } : { cwd });
      const response = await fetch(`${base}${endpoint}?${params}`);
      assert.ok(response.ok);
      const data = await response.json();
      const state = inherited ? data.fields : data.profiles.find(profile => profile.name === role && profile.scope === 'project');
      assert.ok(state, `${role}: saved state`);
      return state;
    }
    const checked = choices => Promise.all(choices.map(choice => choice.isChecked()));
    let { save, panel, choices } = await open();
    assert.deepEqual(await checked(choices), baseline);
    await choices[0].uncheck();
    assert.equal(await choices[1].isChecked(), baseline[1], 'global toggle must not touch project item');
    if (inherited) await choices[1].check();
    await persist(save);
    assert.deepEqual((await readSaved())[field], [`qa-project-${suffix}`]);
    ({ save, choices } = await open());
    assert.deepEqual(await checked(choices), [false, true]);
    await choices[1].uncheck();
    await persist(save);
    assert.deepEqual((await readSaved())[field], [], 'explicit empty list must not become inheritance');
    ({ save, panel, choices } = await open());
    assert.deepEqual(await checked(choices), [false, false]);
    const reset = inherited
      ? (suffix === 'skill' ? '指定技能：恢复继承' : 'MCP 服务器：恢复继承')
      : /恢复默认列表/;
    await panel.getByRole('button', { name: reset }).click();
    assert.deepEqual(await checked(choices), baseline);
    await persist(save);
    const restored = await readSaved();
    assert.equal(Object.hasOwn(restored, field), false, `reset must remove ${field}, got ${JSON.stringify(restored[field])}`);
    ({ choices } = await open());
    assert.deepEqual(await checked(choices), baseline);
  }

  for (const [role, save, endpoint] of [
    ['qa-inherited', '保存微调', '/api/miro/project-role-fields'],
    ['qa-project-role', '保存项目角色', '/api/subagents/profiles'],
  ]) {
    for (const [kind, suffix] of [[/^技能/, 'skill'], [/^MCP/, 'mcp']]) {
      try {
        await verify(role, save, endpoint, kind, suffix);
        console.log(`PASS ${role} / ${suffix}: source groups, per-item on/off, inherit, save/reopen`);
      } catch (error) {
        failures.push(error);
        console.error(`FAIL ${role} / ${suffix}: ${error.message}`);
      }
    }
  }
  for (const [path, original] of immutableFiles) assert.equal(readFileSync(path, 'utf8'), original, `must not rewrite source: ${path}`);
  console.log('PASS source fixtures unchanged');
  if (failures.length) throw new AggregateError(failures, `${failures.length} role resource scenarios failed`);
} finally {
  await browser.close();
}

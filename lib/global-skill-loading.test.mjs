import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJiti } from 'jiti';

function isolate(t) {
  const home = mkdtempSync(join(tmpdir(), 'pi-global-skill-'));
  const agentDir = join(home, 'agent'), cwd = join(home, 'project');
  const keys = { HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: '1' };
  const previous = Object.fromEntries(Object.keys(keys).map(k => [k, process.env[k]]));
  Object.assign(process.env, keys);
  t.after(() => { for (const [k,v] of Object.entries(previous)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } rmSync(home,{ recursive:true, force:true }); });
  mkdirSync(agentDir);
  mkdirSync(cwd);
  return { home, agentDir, cwd };
}

function make(root, name) {
  const dir = join(root, 'skills', name);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'SKILL.md');
  writeFileSync(file, `---\nname: ${name}\ndescription: fixture ${name}\n---\nbody-${name}`);
  return file;
}

test('Pi loads global local and package exclusions only after session creation or reload', async t => {
  const { home, agentDir, cwd } = isolate(t);
  const { createAgentSession, SessionManager } = await import('@earendil-works/pi-coding-agent');
  const { managementSkills, setGlobalSkillLoading } = await createJiti(import.meta.url).import('./global-skill-loading.ts');
  const pkg = join(home,'pkg');
  const local = make(agentDir,'global-fixture'), packaged = make(pkg,'package-fixture');
  const aliases = join(home, '.agents', 'skills'); mkdirSync(aliases, { recursive: true });
  symlinkSync(join(agentDir, 'skills', 'global-fixture'), join(aliases, 'alias'));
  make(pkg, 'sibling-fixture');
  const settings = join(agentDir,'settings.json'); writeFileSync(settings,JSON.stringify({ packages:[pkg], skills:['!unrelated'] }));
  const start = async () => { const { session } = await createAgentSession({cwd, agentDir,sessionManager:SessionManager.inMemory(cwd)}); t.after(()=>session.dispose()); return session; };
  const first = await start();
  for (const [file,name] of [[local,'global-fixture'],[packaged,'package-fixture']]) {
    const cmd = '/skill:' + name;
    const original = readFileSync(file,'utf8');
    await setGlobalSkillLoading(file,false,agentDir);
    assert.ok(first.systemPrompt.includes(file)); assert.match(first._expandSkillCommand(cmd), /<skill name=/);
    const fresh = await start(); assert.match(fresh._expandSkillCommand('/skill:sibling-fixture'), /body-sibling-fixture/); assert.ok(!fresh.systemPrompt.includes(file)); assert.equal(fresh._expandSkillCommand(cmd), cmd);
    await first.reload(); assert.equal(first._expandSkillCommand(cmd), cmd); assert.ok(!first.systemPrompt.includes(file));
    const catalog = await managementSkills(first.resourceLoader.getSkills().skills,agentDir);
    assert.equal(catalog.find(s=>s.filePath===file)?.globallyLoaded,false);
    await setGlobalSkillLoading(file,true,agentDir); await first.reload(); assert.match(first._expandSkillCommand(cmd),/<skill name=/); assert.ok(first.systemPrompt.includes(file));
    assert.equal(readFileSync(file,'utf8'),original);
  }
  writeFileSync(local, readFileSync(local, 'utf8').replace('description:', 'disable-model-invocation: true\ndescription:'));
  await first.reload();
  assert.ok(!first.systemPrompt.includes(local)); assert.match(first._expandSkillCommand('/skill:global-fixture'), /body-global-fixture/);
  await setGlobalSkillLoading(local, false, agentDir); await first.reload();
  assert.equal(first._expandSkillCommand('/skill:global-fixture'), '/skill:global-fixture');
  await setGlobalSkillLoading(local, true, agentDir); await first.reload();
  assert.ok(!first.systemPrompt.includes(local)); assert.match(first._expandSkillCommand('/skill:global-fixture'), /body-global-fixture/);
  const before = readFileSync(settings,'utf8'); await assert.rejects(setGlobalSkillLoading(make(cwd,'project-only'),false,agentDir)); assert.equal(readFileSync(settings,'utf8'),before);
  assert.deepEqual(JSON.parse(before),{ packages:[pkg], skills:['!unrelated'] });
  writeFileSync(settings, JSON.stringify({skills:['-skills/global-fixture']}));
  assert.equal((await managementSkills([], agentDir)).find(s=>s.filePath===local)?.globallyLoaded, false);
  await setGlobalSkillLoading(local,true,agentDir);
  assert.deepEqual(JSON.parse(readFileSync(settings,'utf8')).skills, []);
});

for (const winnerSource of ['package', 'local']) {
  test(`refuses to disable the winning ${winnerSource} skill when a package would take over its name`, async t => {
    const { home, agentDir, cwd } = isolate(t);
    const { DefaultResourceLoader, SettingsManager } = await import('@earendil-works/pi-coding-agent');
    const { setGlobalSkillLoading } = await createJiti(import.meta.url).import('./global-skill-loading.ts');
    const alpha = join(home, 'alpha'), bravo = join(home, 'bravo');
    const winner = make(winnerSource === 'package' ? alpha : agentDir, 'shared-skill');
    const shadowed = make(bravo, 'shared-skill');
    const settingsPath = join(agentDir, 'settings.json');
    const original = JSON.stringify({ packages: winnerSource === 'package' ? [alpha, bravo] : [bravo] }) + '\n';
    writeFileSync(settingsPath, original);
    const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: false });
    const loader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true });
    const loadedPaths = () => loader.getSkills().skills.map(s => s.filePath);
    await loader.reload();
    assert.deepEqual(loadedPaths(), [winner]);
    assert.ok(loader.getSkills().diagnostics.some(({ collision }) =>
      collision?.winnerPath === winner && collision.loserPath === shadowed));

    await assert.rejects(setGlobalSkillLoading(winner, false, agentDir), /same name would load instead/);

    assert.equal(readFileSync(settingsPath, 'utf8'), original);
    await loader.reload();
    assert.deepEqual(loadedPaths(), [winner]);
  });
}

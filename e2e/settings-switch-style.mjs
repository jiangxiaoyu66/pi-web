import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { createJiti } from 'jiti';
import { chromium } from 'playwright';

// Isolated visual fixture: uses production SettingsUi markup/styles; never calls a live API.
const jiti = createJiti(import.meta.url, { jsx: { runtime: 'automatic' }, tsconfigPaths: true });
const React = await jiti.import('react');
const { renderToStaticMarkup } = await jiti.import('react-dom/server');
const { ConfigSidebarGroupSwitch } = await jiti.import('../components/SettingsUi.tsx');
const css = readFileSync(new URL('../app/settings.css', import.meta.url), 'utf8');
const capability = readFileSync(new URL('../components/miro/CapabilityPrimitives.tsx', import.meta.url), 'utf8');
assert.ok(capability.includes('className={`config-switch ${styles.enableSwitch}`}'));
assert.ok(capability.includes('<span className="config-switch-knob" aria-hidden="true" />'));
const rows = [0, 2, 3].map(enabled => renderToStaticMarkup(React.createElement(ConfigSidebarGroupSwitch, {
  enabled, total: 3, label: `Group ${enabled}`, onChange() {},
}))).join('');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const output = '/tmp/pi-web-settings-switch-style';
mkdirSync(output, { recursive: true });
try {
  const page = await browser.newPage();
  for (const width of [1440, 390]) {
    for (const dark of [false, true]) {
      await page.setViewportSize({ width, height: 500 });
      await page.setContent(`<style>:root { --bg:${dark ? '#151515' : '#fff'}; --bg-panel:${dark ? '#202020' : '#f5f5f5'}; --border:${dark ? '#454545' : '#ddd'}; --accent:#2563eb; --accent-hover:#1d4ed8; --text-muted:#64748b; } body { background:var(--bg); color:${dark ? 'white' : 'black'}; font:13px system-ui; padding:24px; } main { display:grid; gap:16px; width:180px; } ${css}</style><main>${rows}</main>`);
      const metrics = await page.locator('.config-switch').evaluateAll(elements => elements.map(el => {
        const r = el.getBoundingClientRect();
        return { width: r.width, height: r.height, track: getComputedStyle(el, '::before').backgroundColor, knob: getComputedStyle(el.querySelector('.config-switch-knob')).transform };
      }));
      assert.deepEqual(metrics.map(m => [m.width, m.height]), [[36, 20], [36, 20], [36, 20]]);
      assert.deepEqual(metrics.map(m => m.track), ['rgb(156, 163, 175)', 'rgb(245, 158, 11)', 'rgb(37, 99, 235)']);
      assert.match(metrics[1].knob, /5, 0\)$/);
      assert.match(metrics[2].knob, /10, 0\)$/);
      await page.keyboard.press('Tab');
      assert.equal(await page.locator(':focus').getAttribute('aria-label'), 'Group 0');
      assert.equal(await page.locator(':focus').evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
      await page.screenshot({ path: `${output}/${width}-${dark ? 'dark' : 'light'}.png` });
    }
  }
  console.log(`PASS compact switch geometry, three states, dark/light, desktop/mobile, keyboard focus; screenshots: ${output}`);
} finally { await browser.close(); }

// Offline rendering regression: no server, sessions, or user preferences changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
});
try {
  const page = await browser.newPage();
  await page.setContent(`<style>${css}</style><style>
    /* Next's generated fallback when Google font fetching fails. */
    @font-face { font-family: 'Noto Sans Mono Fallback'; src: local(Arial); }
    :root { --font-noto-mono: 'Unavailable Noto Mono', 'Noto Sans Mono Fallback'; }
  </style>
  <div id="header" style="font-family:var(--font-mono)">Subagent notification</div>
  <div class="markdown-body markdown-custom-message"><p>Completed: iii WWW</p></div>
  <div id="ordinary" class="markdown-body">Ordinary reply</div>
  <pre><code>iii WWW</code></pre>`);
  const measure = () => page.evaluate(async () => {
    await document.fonts.ready;
    const widths = (element) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const style = getComputedStyle(element);
      ctx.font = `${style.fontSize} ${style.fontFamily}`;
      return [ctx.measureText('iiiiii').width, ctx.measureText('WWWWWW').width];
    };
    return {
      mono: ['#header', '.markdown-custom-message p', 'code'].map(s => widths(document.querySelector(s))),
      ordinary: getComputedStyle(document.querySelector('#ordinary')).fontFamily,
    };
  });
  const broken = await measure();
  assert.ok(broken.mono.every(([i, w]) => Math.abs(i - w) > 5), 'reproduces Arial fallback');
  // adjustFontFallback:false + fallback:["monospace"] gives this variable
  // without inserting Arial before the genuine monospace fallback.
  await page.evaluate(() => document.documentElement.style.setProperty('--font-noto-mono', '"Unavailable Noto Mono", monospace'));
  const fixed = await measure();
  assert.ok(fixed.mono.every(([i, w]) => Math.abs(i - w) < 0.1), JSON.stringify(fixed));
  assert.equal(fixed.ordinary, broken.ordinary);
  console.log('PASS: notification header/body and code remain mono without Noto; ordinary text unchanged');
} finally {
  await browser.close();
}

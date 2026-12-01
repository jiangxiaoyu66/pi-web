import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const layout = readFileSync(new URL("./layout.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");

test("Noto Mono never inserts Next's proportional Arial fallback before system mono", () => {
  const options = layout.match(/Noto_Sans_Mono\(\{([\s\S]*?)\}\)/)?.[1];
  assert.ok(options);
  assert.match(options, /adjustFontFallback:\s*false/);
  assert.match(options, /fallback:\s*\["monospace"\]/);
  assert.match(options, /variable:\s*"--font-noto-mono"/);
  assert.match(options, /display:\s*"swap"/);
  assert.match(css, /--font-mono-default:[^;]*var\(--font-noto-mono\)[^;]*ui-monospace[^;]*monospace;/);
});

test("custom notification body and header retain upstream mono styling", () => {
  const view = readFileSync(new URL("../components/MessageView.tsx", import.meta.url), "utf8");
  assert.match(css, /\.markdown-custom-message\s*\{[^}]*font-family:[^;]*var\(--font-mono\)/);
  assert.match(view, /fontFamily: "var\(--font-mono\)"[^\n]*\n\s*\{title\}/);
  assert.match(view, /<MarkdownBody className="markdown-custom-message" keepTextLayout/);
});

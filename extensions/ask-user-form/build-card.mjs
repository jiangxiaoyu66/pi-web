import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
// Reuse the installed compiler; this builds only the extension module, never .next.
const { webpack } = require("next/dist/compiled/webpack/webpack");
const dir = fileURLToPath(new URL(".", import.meta.url));
await new Promise((resolve, reject) => webpack({
  mode: "production", target: ["web", "es2018"], devtool: false,
  entry: `${dir}web/entry.tsx`,
  output: { path: `${dir}web`, filename: "card.mjs", library: { type: "module" } },
  experiments: { outputModule: true },
  resolve: { extensions: [".tsx", ".ts", ".js", ".mjs"] },
  module: { rules: [
    { test: /\.tsx?$/, use: `${dir}web/loader.cjs` },
    { test: /mdast-util-gfm-autolink-literal[\\/]lib[\\/]index\.js$/, use: fileURLToPath(new URL("../../lib/gfm-autolink-email-loader.cjs", import.meta.url)) },
  ] },
  optimization: { minimize: false, splitChunks: false, runtimeChunk: false },
  performance: false,
}, (error, stats) => {
  if (error || stats.hasErrors()) reject(error ?? new Error(stats.toString({ all: false, errors: true })));
  else { console.log(stats.toString({ all: false, assets: true })); resolve(); }
}));
// Webpack's bootstrap contains trailing spaces; keep the committed bundle diff-clean.
const cardPath = `${dir}web/card.mjs`;
await writeFile(cardPath, (await readFile(cardPath, "utf8")).replace(/[\t ]+$/gm, ""));

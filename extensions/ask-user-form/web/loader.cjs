// Webpack loads this synchronous loader as CommonJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ts = require("typescript");
module.exports = function (source) {
  if (this.resourcePath.endsWith("MiroQuestionForm.tsx")) {
    source = source.replace('from "./MarkdownBody"', 'from "../extensions/ask-user-form/web/markdown"')
      .replace('<style jsx>', '<style>').replace(/:global\(([^)]+)\)/g, '$1');
  }
  return ts.transpileModule(source, { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2018,
  } }).outputText;
};

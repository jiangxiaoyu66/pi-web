import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const { orderSkillsByDormancy, SkillDetail } = await jiti.import("./SkillsConfig.tsx");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");

for (const [currentProjectLoaded, disableModelInvocation, label] of [
  [false, false, "Currently not loaded"],
  [false, true, "Currently not loaded"],
  [undefined, false, "Visible in model prompt — click to disable"],
  [undefined, true, "Hidden from model prompt — click to enable"],
]) {
  test(`prompt switch: ${label} (manual only: ${disableModelInvocation})`, () => {
    const skill = { name: "example", filePath: "/skills/example/SKILL.md", globallyLoaded: false, currentProjectLoaded, disableModelInvocation };
    const html = renderToStaticMarkup(createElement(I18nProvider, null, createElement(SkillDetail, { skill, cwd: "/project" })));
    const button = html.match(/<button[^>]*role="switch"[^>]*>/g).find(tag => tag.includes(`title="${label}"`));
    assert.ok(button?.includes(`aria-label="${label}"`));
    assert.ok(button.includes(`aria-checked="${currentProjectLoaded !== false && !disableModelInvocation}"`));
    assert.equal(button.includes(" disabled="), currentProjectLoaded === false);
  });
}

test("lists active skills before dormant skills while preserving their order", () => {
  const skills = [
    { name: "dormant-a", disableModelInvocation: true },
    { name: "active-a", disableModelInvocation: false },
    { name: "dormant-b", disableModelInvocation: true },
    { name: "active-b", disableModelInvocation: false },
  ];

  assert.deepEqual(
    orderSkillsByDormancy(skills).map((skill) => skill.name),
    ["active-a", "active-b", "dormant-a", "dormant-b"],
  );
});

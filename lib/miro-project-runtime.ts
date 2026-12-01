import type { DefaultResourceLoader } from "@earendil-works/pi-coding-agent";

type SkillHook = NonNullable<ConstructorParameters<typeof DefaultResourceLoader>[0]["skillsOverride"]>;

/**
 * Skills follow the Pi SDK alone: settings filters, package skills, project
 * trust and `disable-model-invocation` are applied by `DefaultResourceLoader`,
 * exactly as the pi CLI applies them. The web host keeps no second enable
 * policy of its own, so the `.pi/miro-project-overrides.json` `skills` map is
 * retained on disk but never read here (the `agents` map still applies).
 *
 * `next` is the child's own projection (a role's named `skills:` list, which
 * the SDK's discovered winners feed); it composes inside and is kept as is.
 */
export function projectSkillsHook(_cwd: string, next?: SkillHook): SkillHook {
  return (base) => (next ? next(base) : base);
}

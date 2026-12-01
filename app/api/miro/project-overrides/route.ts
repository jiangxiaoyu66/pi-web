import { realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { getAllowedFileRoots } from "@/lib/file-access";
import { hasParentDirectorySegment, isPathWithinRoots } from "@/lib/path-security";
import { patchProjectOverridesLocked, readProjectOverrides } from "@/lib/miro-project-overrides";

export const dynamic = "force-dynamic";

/**
 * Skills follow the Pi SDK alone (settings filters, packages, trust and
 * `disable-model-invocation`); the web host keeps no skill switches of its
 * own. A stored `skills` map is still returned by GET so an old file stays
 * readable, but writing one is refused instead of pretending to work. The
 * `agents` map is unaffected.
 */
const skillWritesRetired = () => Response.json(
  { error: "技能启用状态由 Pi 配置决定（settings.json 的 skills/packages 过滤与 SKILL.md 的 disable-model-invocation），不再支持项目级技能开关；请在全局设置的技能面板或 .pi/settings.json 中修改。" },
  { status: 410 },
);

async function project(value: unknown) {
  if (typeof value !== "string" || !isAbsolute(value) || hasParentDirectorySegment(value)) throw new Error();
  const cwd = realpathSync(value);
  if (!statSync(cwd).isDirectory()) throw new Error();
  for (const root of await getAllowedFileRoots()) {
    if (!isPathWithinRoots(value, new Set([root]))) continue;
    // Do not let a link below a browsable root redirect a project write, even
    // if its destination is also browsable.
    try { if (join(realpathSync(root), relative(root, value)) === cwd) return cwd; } catch { /* stale root */ }
  }
  throw new Error();
}

const refused = () => Response.json({ error: "Invalid project or override" }, { status: 400 });

export async function GET(req: Request) {
  try { return Response.json(readProjectOverrides(await project(new URL(req.url).searchParams.get("cwd")))); }
  catch { return refused(); }
}

export async function PATCH(req: Request) {
  try {
    const { cwd, kind, name, enabled } = await req.json();
    if (kind === "skills") return skillWritesRetired();
    return Response.json(await patchProjectOverridesLocked(await project(cwd), kind, name, enabled));
  } catch { return refused(); }
}

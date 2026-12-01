import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { getAllowedFileRoots } from '@/lib/file-access';
import { hasParentDirectorySegment, isPathWithinRoots } from '@/lib/path-security';
import { patchProjectSkillControl, patchProjectSkillControls, readProjectSkillControl, type SkillChoice } from '@/lib/miro-project-skills-settings';
export const dynamic = 'force-dynamic';
async function project(value: unknown) {
  if (typeof value !== 'string' || !isAbsolute(value) || hasParentDirectorySegment(value)) throw new Error('无效项目路径');
  const cwd = realpathSync(value);
  if (!statSync(cwd).isDirectory()) throw new Error('无效项目目录');
  for (const root of await getAllowedFileRoots()) {
    if (!isPathWithinRoots(value, new Set([root]))) continue;
    try { if (join(realpathSync(root), relative(root, value)) === cwd) return cwd; } catch { /* stale root */ }
  }
  throw new Error('项目不在允许访问的目录中');
}
function path(value: unknown): string {
  if (typeof value !== 'string' || !isAbsolute(value) || hasParentDirectorySegment(value) || value.includes('\0')) throw new Error('无效技能路径');
  return value;
}
const refused = (error: unknown) => Response.json({ error: error instanceof Error ? error.message : '项目加载配置操作失败' }, { status: 409 });
export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    return Response.json(await readProjectSkillControl(await project(params.get('cwd')), path(params.get('filePath'))));
  } catch (error) { return refused(error); }
}
export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    if (Array.isArray(body.items)) {
      const items = body.items.map((item: { filePath: unknown; choice: SkillChoice; expected: string }) => ({ path: path(item.filePath), choice: item.choice, expected: item.expected }));
      return Response.json(await patchProjectSkillControls(await project(body.cwd), items));
    }
    if (!['inherit', 'load', 'unload'].includes(body.choice) || !['inherit', 'load', 'unload'].includes(body.expected)) throw new Error('无效操作');
    return Response.json(await patchProjectSkillControl(await project(body.cwd), path(body.filePath), body.choice, body.expected));
  } catch (error) { return refused(error); }
}

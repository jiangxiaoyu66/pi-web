import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { getAllowedFileRoots } from '@/lib/file-access';
import { hasParentDirectorySegment, isPathWithinRoots } from '@/lib/path-security';
import { mayReadProjectConfigNow } from '@/lib/project-trust';
import { projectPromptPreview, readLiveProjectPrompt } from '@/lib/miro-project-prompt';
import { getRpcSession, getRpcSessionInfos } from '@/lib/rpc-manager';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const value = params.get('cwd');
  if (!value || !isAbsolute(value) || hasParentDirectorySegment(value)) return Response.json({ error: 'Invalid cwd' }, { status: 400, headers });
  try {
    const roots = await getAllowedFileRoots();
    if (!isPathWithinRoots(value, roots)) throw new Error();
    const cwd = realpathSync(value);
    const allowed = [...roots].some(root => {
      if (!isPathWithinRoots(value, new Set([root]))) return false;
      try { return join(realpathSync(root), relative(root, value)) === cwd; }
      catch { return false; }
    });
    if (!allowed || !statSync(cwd).isDirectory()) throw new Error();
    const runtime = await readLiveProjectPrompt(cwd, params.get('sessionId'), getRpcSessionInfos({ includeTransient: true }), getRpcSession);
    if (!runtime) return Response.json({ error: 'Session unavailable in this project' }, { status: 404, headers });
    return Response.json({ ...projectPromptPreview(cwd, mayReadProjectConfigNow(cwd, getAgentDir())), ...runtime }, { headers });
  } catch { return Response.json({ error: 'Project or prompt source unavailable' }, { status: 403, headers }); }
}

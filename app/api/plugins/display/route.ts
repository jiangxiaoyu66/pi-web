import { isApiRequestAllowed, hasJsonContentType } from '@/lib/request-security';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { cwdAccessRefusal } from '@/lib/file-access';
import { mayReadProjectConfigNow } from '@/lib/project-trust';
import { isAbsolute } from 'node:path';
import { readPluginDisplay, updatePluginDisplay, type PluginDisplayState } from '@/lib/plugin-display-file';
export const dynamic = 'force-dynamic';
async function workspace(req: Request) {
  const cwd = new URL(req.url).searchParams.get('cwd');
  if (!cwd || cwd.length > 4096 || !isAbsolute(cwd) || await cwdAccessRefusal(cwd) || !mayReadProjectConfigNow(cwd, getAgentDir())) return null;
  return cwd;
}
function visible(state: PluginDisplayState, cwd: string | null) {
  const entries: PluginDisplayState['entries'] = {};
  for (const [key, entry] of Object.entries(state.entries)) {
    const tuple = JSON.parse(key);
    if (tuple[0] === 'global') entries[key] = entry;
    else if (cwd && tuple[0] === 'project' && tuple[3] === cwd) entries[JSON.stringify(tuple.slice(0,3))] = entry;
  }
  return { ...state, entries };
}
export async function GET(req: Request) {
  try { return Response.json(visible(readPluginDisplay(), await workspace(req)), { headers: { 'Cache-Control': 'no-store' } }); }
  catch { return Response.json({ error: 'Cannot read plugin display metadata' }, { status: 500 }); }
}
export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) return new Response(null, { status: 403 });
  if (!hasJsonContentType(req)) return new Response(null, { status: 415 });
  const reader = req.body?.getReader();
  if (!reader) return new Response(null, { status: 400 });
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 16384) { await reader.cancel(); return new Response(null, { status: 413 }); } chunks.push(value); }
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    const key = JSON.parse(body.key);
    if (!Array.isArray(key) || key.length !== 3 || !['global','project'].includes(key[0]) || !['package','extension'].includes(key[1]) || typeof key[2] !== 'string' || key[2].length > 4096 || typeof body.purpose !== 'string' || body.purpose.length > 4000 || !body.purpose.isWellFormed() || typeof body.deprecated !== 'boolean') return new Response(null, { status: 400 });
    const cwd = await workspace(req);
    if (key[0] === 'project' && !cwd) return new Response(null, { status: 403 });
    const storedKey = key[0] === 'project' ? JSON.stringify([...key, cwd]) : body.key;
    return Response.json(visible(await updatePluginDisplay(state => {
      const old = state.entries[storedKey];
      if (old?.archived) throw Error('Archive is read only');
      state.entries[storedKey] = { ...old, purpose: body.purpose, deprecated: body.deprecated };
    }), cwd));
  } catch { return Response.json({ error: 'Cannot save plugin display metadata' }, { status: 400 }); }
  finally { reader.releaseLock(); }
}

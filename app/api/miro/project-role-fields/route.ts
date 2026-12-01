import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { getAllowedFileRoots } from '@/lib/file-access';
import { hasParentDirectorySegment,isPathWithinRoots } from '@/lib/path-security';
import { getProjectTrustStatus } from '@/lib/project-trust';
import { listSubagentProfiles } from '@/lib/subagents';
import { readRoleFields,replaceRoleFields,listProjectRoleFields } from '@/lib/project-role-fields';

export const dynamic = 'force-dynamic';
async function handle(req:Request,write:boolean) {
  try {
    const {cwd:value,name,fields} = write ? await req.json() : Object.fromEntries(new URL(req.url).searchParams);
    if (typeof value !== 'string' || !isAbsolute(value) || hasParentDirectorySegment(value) || ((write || name !== undefined) && typeof name !== 'string')) throw new Error();
    const roots = await getAllowedFileRoots();
    const cwd = realpathSync(value);
    const allowed = [...roots].some(root => {
      if (!isPathWithinRoots(value,new Set([root]))) return false;
      try { return join(realpathSync(root),relative(root,value)) === cwd; } catch { return false; }
    });
    if (!allowed || !statSync(cwd).isDirectory() || getProjectTrustStatus(cwd,getAgentDir()).decision !== true) return Response.json({error:'Project access denied'},{status:403});
    if (!write && name === undefined) return Response.json({roles:listProjectRoleFields(cwd)});
    const profile = listSubagentProfiles(cwd).find(p=>p.name.toLowerCase()===name.toLowerCase());
    if (!profile) return Response.json({error:'Unknown role'},{status:404});
    if (profile.scope==='project') return Response.json({error:'Project owns a complete profile'},{status:409});
    return Response.json({scope:profile.scope,fields:write ? replaceRoleFields(cwd,name,fields) : readRoleFields(cwd,name)});
  } catch { return Response.json({error:'Invalid project or role fields'},{status:400}); }
}
export const GET = (req:Request) => handle(req,false);
export const PUT = (req:Request) => handle(req,true);

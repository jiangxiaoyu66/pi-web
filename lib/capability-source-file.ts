import type { CapabilityRow } from './miro-project-capabilities';

/** Select file metadata, never parse a display label or treat a package directory as a file. */
export function capabilitySourceFile(row: CapabilityRow): string | null {
  switch (row.kind) {
    case 'Skill':
    case 'MCP': return row.source;
    case '子代理': return row.profile?.filePath ?? null;
    case '插件': return row.plugin?.form === 'extension' ? row.source : null;
    default: return null;
  }
}

import { OpenInEditorButton } from '../OpenInEditor';
import { capabilitySourceFile } from '../../lib/capability-source-file';
import { copyText } from '../../lib/clipboard';
import { resolveEditorPath } from '../../lib/editor-links';
import type { CapabilityRow } from '../../lib/miro-project-capabilities';
import styles from './ProjectCapabilitiesDialog.module.css';

export function CapabilitySourceRow({ row, onNotice }: { row: CapabilityRow; onNotice: (message: string) => void }) {
  const file = capabilitySourceFile(row);
  return <div className={styles.source}>
    <span className={row.kind === 'Skill' ? `${styles.sourcePath} ${styles.fullSkillSourcePath}` : styles.sourcePath} title={row.source}>{row.source}</span>
    <span className={styles.sourceActions}>
      {file && <button type="button" onClick={() => void copyText(file).then(() => onNotice('已复制来源路径'), () => onNotice('复制失败，请手动选择来源路径'))}>复制路径</button>}
      {resolveEditorPath({ path: file }) && <span title="在本机编辑器打开（远程访问需本机存在相同路径）"><OpenInEditorButton target={{ path: file }} /></span>}
    </span>
  </div>;
}

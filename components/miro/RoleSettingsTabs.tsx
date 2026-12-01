import { useId, useState, type ReactNode } from 'react';
import styles from './ProjectRoleFieldsEditor.module.css';

const labels = { prompt: '系统提示词', model: '模型', skills: '技能', mcp: 'MCP', extensions: '扩展' };
export type RoleSettingsTab = keyof typeof labels;

export function RoleSettingsTabs({ panels, disabled, tunedTabs }: {
  panels: Record<Exclude<RoleSettingsTab, 'prompt'>, ReactNode> & { prompt?: ReactNode };
  disabled?: boolean;
  tunedTabs?: Partial<Record<RoleSettingsTab, boolean>>;
}) {
  const tabs = (Object.keys(labels) as RoleSettingsTab[]).filter(tab => tab !== 'prompt' || panels.prompt !== undefined);
  const [active, setActive] = useState<RoleSettingsTab>(panels.prompt !== undefined ? 'prompt' : 'model');
  const id = useId();
  return <div className={styles.tabsSection}>
    <div role="tablist" aria-label="角色设置" className={styles.tabList}>
      {tabs.map((tab, index) => <button key={tab} type="button" role="tab" id={`${id}-${tab}`} aria-controls={`${id}-${tab}-panel`}
        aria-selected={active === tab} tabIndex={active === tab ? 0 : -1}
        className={styles.tab} data-tuned={tunedTabs?.[tab] ? 'true' : undefined}
        onClick={() => setActive(tab)} onKeyDown={event => {
          const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
          if (next === undefined) return;
          event.preventDefault(); setActive(tabs[next]); document.getElementById(`${id}-${tabs[next]}`)?.focus();
        }}>{labels[tab]}</button>)}
    </div>
    {tabs.map(tab => <div key={tab} hidden={tab !== active} role="tabpanel" id={`${id}-${tab}-panel`} aria-labelledby={`${id}-${tab}`} className={styles.tabPanel}>
      <fieldset className={styles.fieldset} disabled={disabled}>{panels[tab]}</fieldset>
    </div>)}
  </div>;
}

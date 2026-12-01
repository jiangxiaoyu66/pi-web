'use client';
import { useEffect, useRef, useState } from 'react';
import { CapabilitySwitch } from './CapabilityPrimitives';
import styles from './ProjectCapabilitiesDialog.module.css';

type Control = { choice: 'inherit' | 'load' | 'unload'; loaded: boolean; manualOnly: boolean };
export function ProjectSkillLoadingControl({ cwd, filePath, disabled, onSaved, beginWrite, endWrite, revision }: { cwd: string; filePath: string; disabled: boolean; onSaved: () => Promise<unknown>; beginWrite: () => boolean; endWrite: () => void; revision?: unknown }) {
  const [control, setControl] = useState<Control | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const url = `/api/miro/project-skills?${new URLSearchParams({ cwd, filePath })}`;
  useEffect(() => {
    const controller = new AbortController();
    setControl(null); setError('');
    fetch(url, { signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '读取失败');
      if (!controller.signal.aborted) setControl(data);
    }).catch(error => { if (!controller.signal.aborted) setError(String(error.message || error)); });
    return () => controller.abort();
  }, [url, revision]);
  async function save(choice: Control['choice']) {
    if (!control || disabled || writing.current || !beginWrite()) return;
    writing.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/miro/project-skills', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd, filePath, choice, expected: control.choice }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '保存失败');
      setControl(data);
      setNotice('已保存。已有会话需等待响应结束后显式 /reload，或新建会话；不会自动重载其他会话。历史消息中的技能内容不会撤销。');
      await onSaved();
    } catch (error) {
      setError(`${error instanceof Error ? error.message : String(error)}；请重新读取确认状态。`);
      setControl(null);
    }
    finally { writing.current = false; setBusy(false); endWrite(); }
  }
  return <section aria-label="本项目技能加载">
    <p className={styles.hint}>本项目加载（不改变模型调用权限） · 只写 <code>.pi/settings.json</code></p>
    {control && <>
      <CapabilitySwitch checked={control.loaded} disabled={disabled || busy} label="在本项目加载技能" onChange={enabled => { void save(enabled ? 'load' : 'unload'); }} />
      <span>{control.choice === 'inherit' ? ' 继承 Pi 配置' : control.choice === 'load' ? ' 项目显式加载' : ' 项目不加载'}</span>
      <button type="button" disabled={disabled || busy || control.choice === 'inherit'} onClick={() => { void save('inherit'); }}>恢复继承</button>
      <p className={styles.hint}>{control.loaded ? control.manualOnly ? '已加载 · 仅手动调用；加载开关不会使模型自动可见。' : '已加载 · 模型可见' : '不加载 · 模型不可见'}。恢复继承会移除精确项目覆盖，不会更改全局配置。</p>
    </>}
    {!control && !error && <p role="status">读取项目加载配置…</p>}
    {disabled && <p className={styles.hint}>项目未受信任、正在写入或技能被遮蔽时不可操作。</p>}
    {error && <p role="alert">{error} <button type="button" disabled={disabled || busy} onClick={() => {
      void fetch(url).then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || '读取失败'); setControl(data); setError(''); await onSaved(); }).catch(error => setError(String(error.message || error)));
    }}>重新读取</button></p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}

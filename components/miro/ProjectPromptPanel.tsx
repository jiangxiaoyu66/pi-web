"use client";

import { useEffect, useState } from 'react';
import { SystemPromptPanel } from '../SystemPromptPanel';
import { ConfigButton } from '../SettingsUi';
import type { ProjectPromptPreview, PromptPart } from '@/lib/miro-project-prompt';
import { ProjectPathActions, projectCapabilityPath } from './ProjectAddCapabilityPanel';
import styles from './ProjectAddCapabilityPanel.module.css';

export interface ProjectPromptPanelProps {
  cwd: string;
  onFilesLoaded?: (info: { fileCount: number; hasLive: boolean }) => void;
}

function groupSections(parts: PromptPart[]) {
  const sections: PromptPart[][] = [];
  let section: PromptPart[] = [];
  for (const part of parts) {
    // Only the assembler's standalone inter-section separator; never split source values.
    if (!('id' in part) && part.text === '\n\n') {
      if (section.length) sections.push(section);
      section = [];
    } else section.push(part);
  }
  if (section.length) sections.push(section);
  return sections;
}

function Preview({ cwd, onFilesLoaded }: ProjectPromptPanelProps) {
  const [data, setData] = useState<ProjectPromptPreview | null>(null);
  const [error, setError] = useState(false);
  const [request, setRequest] = useState<{ id?: string }>({});
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ cwd });
    if (request.id !== undefined) params.set('sessionId', request.id);
    fetch(`/api/miro/project-prompt?${params}`, { signal: controller.signal, cache: 'no-store' })
      .then(async r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(value => { if (!controller.signal.aborted) setData(value); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [cwd, request]);
  function load(id?: string) {
    setData(null);
    setError(false);
    setRequest({ id });
  }
  if (!data) return error
    ? <div><p role="status">无法读取项目提示词，或所选会话已离开此项目。</p><button type="button" onClick={() => load()}>重新读取</button></div>
    : <p role="status">读取项目提示词…</p>;

  return <ProjectPromptContent data={data} cwd={cwd} onFilesLoaded={onFilesLoaded} selectSession={load} onRefresh={() => load(data.live?.id)} />;
}

interface ProjectPromptContentProps {
  data: ProjectPromptPreview;
  selectSession: (id: string) => void;
  cwd?: string;
  onFilesLoaded?: ProjectPromptPanelProps['onFilesLoaded'];
  onRefresh?: () => void;
}

export function ProjectPromptContent({ data, selectSession, cwd, onFilesLoaded, onRefresh }: ProjectPromptContentProps) {
  const { live, files, parts, defaultOpening, sessions, skipped, trusted } = data;
  const [showPreview, setShowPreview] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = parts.find(part => 'id' in part && part.id === selectedId);
  const showLive = Boolean(live && !showPreview);
  const fileCount = files.length;
  const hasLive = Boolean(live);
  useEffect(() => { onFilesLoaded?.({ fileCount, hasLive }); }, [fileCount, hasLive, onFilesLoaded]);
  return <section className={styles.prompt} aria-label="项目系统提示词">
    <section className={styles.files} aria-label="命中的项目指令源文件">
      <div className={styles.header}><strong>项目指令源文件 · {fileCount}</strong>
        {onRefresh && <ConfigButton size="small" onClick={onRefresh}>重新读取</ConfigButton>}
      </div>
      {files.length ? files.map(file => {
        const path = cwd ? projectCapabilityPath(cwd, file.name) : file.name;
        return <div className={styles.file} key={file.name}><code>{path}</code>
          {cwd && <ProjectPathActions path={path} />}
        </div>;
      }) : <p>当前项目未命中指令源文件。</p>}
      <p className={styles.muted}>编辑器在本机打开；修改文件不改变既有会话快照，重新读取后查看项目预演。</p>
    </section>
    {sessions.length > 1 && <label>会话{' '}
      <select value={live?.id ?? ''} onChange={event => selectSession(event.target.value)}>
        {sessions.map(session => <option key={session.id} value={session.id}>
          {session.name || '未命名会话'} · {session.id.slice(0, 8)}{session.running ? '（运行中）' : ''}
        </option>)}
      </select>
    </label>}
    {live && <div className="project-prompt-controls">
      <button type="button" aria-pressed={showLive} onClick={() => setShowPreview(false)}>会话原文</button>
      <button type="button" aria-pressed={!showLive} onClick={() => setShowPreview(true)}>项目预演</button>
    </div>}
    {showLive && live ? <>
      <p>真实会话快照 · 填充来源未追踪，原文保持不变。</p>
      {live.text?.trim() ? <SystemPromptPanel loading={false} prompt={live.text} translate={() => '会话系统提示词'} />
        : <p role="status">{live.text === null ? '该会话未提供系统提示词。' : '该会话的系统提示词为空。'}</p>}
    </> : <>
      <p>{defaultOpening ? 'SDK 默认开场 · 无项目源文' : '项目预演 · 仅已知片段'}</p>
      {parts.length ? <div className="project-prompt-comparison" role="region" aria-label="填充前后对照" tabIndex={0}>
        <div className="project-prompt-pair project-prompt-headings" aria-hidden="true"><strong>填充前</strong><strong>填充后</strong></div>
        {groupSections(parts).map((section, row) => <div className="project-prompt-pair" key={row}>
          {(['填充前', '填充后'] as const).map((side, column) => <div className="project-prompt-cell" key={side}>
            <strong className="project-prompt-mobile-heading" aria-hidden="true">{side}</strong>
            <div className="project-prompt-text">{section.map((part, index) => 'id' in part
              ? <button type="button" className="project-prompt-point" key={part.id} aria-label={`${side}：${part.label}`}
                aria-pressed={selectedId === part.id} onClick={() => setSelectedId(part.id)}>
                {column === 0 ? `〔${part.label}〕` : part.text.length > 160 ? `${part.text.slice(0, 120)}…` : part.text || '〔空正文〕'}
              </button> : <span key={index}>{part.text}</span>)}</div>
          </div>)}
        </div>)}
      </div> : <p role="status">没有可安全展示的项目正文。</p>}
      <div aria-live="polite">
        {selected && 'id' in selected && <section className="project-prompt-detail" aria-label="填充点详情">
          <strong>{selected.label}</strong> <span>来源：{selected.source}</span>
          <pre>{selected.text || '（来源正文为空）'}</pre>
        </section>}
      </div>
    </>}
    <details>
      <summary>来源与范围</summary>
      {live && <p>来源：会话 {live.id} 的原生 get_state 快照，未重新组装。若会话尚未发出请求，此快照可能是 SDK 当前准备的提示词。</p>}
      {files.length > 0 && <p>项目注入：{files.map(file => file.name).join('、')}</p>}
      {!trusted && <p>未读取需项目信任的 .pi 提示词。</p>}
      {skipped.length > 0 && <p>已跳过不安全或无法读取的来源：{skipped.join('、')}</p>}
      {defaultOpening && !live && <p>静态来源：SDK 默认开场；实际会话可覆盖。</p>}
      <p>标记来自 SDK 已知节的组装位置，不是花括号变量。项目预演仅取当前目录，不包含全局或祖先指令，也不推测工具、技能、扩展或会话覆写。“填充前”不代表会话历史。</p>
    </details>
  </section>;
}

export default function ProjectPromptPanel({ cwd, onFilesLoaded }: ProjectPromptPanelProps) {
  return <Preview key={cwd} cwd={cwd} onFilesLoaded={onFilesLoaded} />;
}

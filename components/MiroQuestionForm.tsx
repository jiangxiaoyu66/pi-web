"use client";

import { useEffect, useId, useRef, useState } from "react";
import { validateQuestionResult, type QuestionForm, type QuestionResult } from "../extensions/ask-user-form/protocol";
import { MarkdownBody } from "./MarkdownBody";

type Draft = {
  selected?: number[];
  other?: boolean;
  otherText?: string;
  text?: string;
  confirmed?: boolean;
  none?: boolean;
};

export function MiroQuestionForm({ form, waitingCount, onSubmit, onCancel, inline = false, showTitle = true, fill = false }: {
  form: QuestionForm;
  inline?: boolean;
  showTitle?: boolean;
  fill?: boolean;
  waitingCount: number;
  onSubmit: (result: QuestionResult) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [mode, setMode] = useState(form.mode);
  const [step, setStep] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const sentRef = useRef(false);

  useEffect(() => {
    if (!collapsed) panelRef.current?.focus();
  }, [collapsed]);

  function update(questionId: string, patch: Partial<Draft>) {
    setDrafts((previous) => ({ ...previous, [questionId]: { ...previous[questionId], ...patch } }));
    setErrors((previous) => ({ ...previous, [questionId]: "" }));
    setError("");
  }

  function answer(index: number): string | boolean | string[] | undefined {
    const question = form.questions[index];
    const draft = drafts[question.id] ?? {};
    if (question.type === "confirm") return draft.confirmed;
    if (question.type === "input" || question.type === "editor") return draft.text?.trim() ? draft.text : undefined;
    const selected = (draft.selected ?? []).map((option) => question.options![option]);
    if (draft.other && draft.otherText?.trim() && !selected.includes(draft.otherText.trim())) selected.push(draft.otherText.trim());
    if (question.type === "select") return selected[0];
    return selected.length || draft.none ? selected : undefined;
  }

  const answered = form.questions.filter((_, index) => answer(index) !== undefined).length;

  function submit() {
    if (sentRef.current) return;
    const result: QuestionResult = { answers: Object.create(null), notes: Object.create(null), skipped: [] };
    const nextErrors: Record<string, string> = {};
    form.questions.forEach((question, index) => {
      const draft = drafts[question.id] ?? {};
      const value = answer(index);
      if (draft.other && !draft.otherText?.trim()) nextErrors[question.id] = "请填写自定义答案。";
      else if (question.required && value === undefined) nextErrors[question.id] = "请回答这道必答题。";
      if (value === undefined) result.skipped.push(question.id);
      else result.answers[question.id] = value;
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      setStep(form.questions.findIndex((question) => nextErrors[question.id]));
      setError("请先完成标记的问题。");
      requestAnimationFrame(() => errorRef.current?.focus());
      return;
    }
    try {
      const validated = validateQuestionResult(form, result);
      sentRef.current = true;
      setSubmitted(true);
      onSubmit(validated);
    } catch (cause) {
      sentRef.current = false;
      setSubmitted(false);
      setError(cause instanceof Error ? cause.message : "无法提交答案。");
      requestAnimationFrame(() => errorRef.current?.focus());
    }
  }

  return (
    <div className={`question-overlay${inline ? " inline" : ""}${fill ? " fill" : ""}`} onKeyDown={(event) => {
      if (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!sentRef.current) onCancel();
      }
    }} onCompositionStart={() => { composingRef.current = true; }} onCompositionEnd={() => { composingRef.current = false; }}>
      {collapsed ? <button className="collapsed" type="button" aria-label={`展开问题表单，已答 ${answered}/${form.questions.length} 题`} title="展开问题表单" aria-expanded={false} onClick={() => setCollapsed(false)}>
        <span className="collapsed-label">待回答</span>
        <span className="collapsed-title">{form.title || "回答问题"}</span>
        <span className="collapsed-progress">已答 {answered}/{form.questions.length}</span>
        {waitingCount > 0 && <span className="collapsed-progress">另有 {waitingCount} 项等待</span>}
        <span className="collapsed-expand">展开</span>
      </button> : <div className={`question-panel${expanded ? " expanded" : ""}`} role={inline ? "region" : "dialog"} aria-labelledby={showTitle ? `${id}-title` : undefined} aria-label={showTitle ? undefined : form.title || "回答问题"} ref={panelRef} tabIndex={-1}>
        {showTitle && <header>
          <div id={`${id}-title`} className="question-markdown title"><MarkdownBody>{form.title || "回答问题"}</MarkdownBody></div>
          {!inline && <div className="header-actions">
            <button className="icon-button" type="button" title={expanded ? "还原" : "放大"} aria-label={expanded ? "还原" : "放大"} onClick={() => setExpanded(!expanded)}>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={expanded ? "M3.5 1v2.5H1M6.5 1v2.5H9M6.5 9v-2.5H9M3.5 9v-2.5H1" : "M1 3.5V1h2.5M6.5 1H9v2.5M9 6.5V9H6.5M3.5 9H1V6.5"} />
              </svg>
            </button>
            <button className="icon-button" type="button" title="收起" aria-label="收起" aria-expanded={true} onClick={() => setCollapsed(true)}>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="2 3.5 5 6.5 8 3.5" /></svg>
            </button>
          </div>}
        </header>}
        <div className="toolbar">
          <span aria-live="polite">共 {form.questions.length} 题 · 已答 {answered} 题</span>
          {waitingCount > 0 && <span>另有 {waitingCount} 项等待</span>}
          <div className="actions" aria-label="展示模式">
            <button type="button" aria-pressed={mode === "form"} onClick={() => setMode("form")}>整组表单</button>
            <button type="button" aria-pressed={mode === "wizard"} onClick={() => setMode("wizard")}>逐题向导</button>
          </div>
        </div>
        {mode === "wizard" && <nav aria-label="问题进度">
          {form.questions.map((question, index) => <button type="button" key={question.id} aria-label={`第 ${index + 1} 题${answer(index) !== undefined ? "，已回答" : ""}`} aria-current={step === index ? "step" : undefined} onClick={() => setStep(index)}>
            {index + 1}{answer(index) !== undefined ? " ✓" : ""}
          </button>)}
        </nav>}
        <div className="body">
          {error && <div className="error" role="alert" ref={errorRef} tabIndex={-1}>{error}</div>}
          {!form.questions.length && <p>暂无问题。</p>}
          {form.questions.map((question, index) => {
            if (mode === "wizard" && step !== index) return null;
            const draft = drafts[question.id] ?? {};
            const base = `${id}-${index}`;
            const choice = question.type === "select" || question.type === "multiselect";
            return <fieldset key={question.id} disabled={submitted} aria-labelledby={`${base}-title`} aria-describedby={[question.description ? `${base}-description` : "", errors[question.id] ? `${base}-error` : ""].filter(Boolean).join(" ") || undefined} aria-invalid={!!errors[question.id]}>
              <legend><span>{index + 1}. {question.required ? "必答" : "选答"}</span></legend>
              <div id={`${base}-title`} className="question-markdown question-title"><MarkdownBody>{question.title}</MarkdownBody></div>
              {question.description && <div id={`${base}-description`} className="question-markdown description"><MarkdownBody>{question.description}</MarkdownBody></div>}
              <div role="group" aria-labelledby={`${base}-title`}>
                {choice && <>
                  {(question.options ?? []).map((option, optionIndex) => <label className="choice" key={optionIndex}>
                    <input type={question.type === "select" ? "radio" : "checkbox"} name={base} checked={(draft.selected ?? []).includes(optionIndex)} onChange={(event) => update(question.id, question.type === "select" ? { selected: [optionIndex], other: false, none: false } : { selected: event.target.checked ? [...(draft.selected ?? []), optionIndex] : (draft.selected ?? []).filter((value) => value !== optionIndex), none: false })} />
                    <span className="question-markdown"><MarkdownBody>{option}</MarkdownBody></span>
                  </label>)}
                  {question.allowOther !== false && <div className="other">
                    <label className="choice"><input type={question.type === "select" ? "radio" : "checkbox"} name={base} checked={!!draft.other} onChange={(event) => update(question.id, { other: event.target.checked, none: false, ...(question.type === "select" ? { selected: [] } : {}) })} />其他（自填）</label>
                    <input aria-label="自定义答案" placeholder="填写其他答案" value={draft.otherText ?? ""} disabled={submitted} onFocus={() => update(question.id, { other: true, none: false, ...(question.type === "select" ? { selected: [] } : {}) })} onChange={(event) => update(question.id, { otherText: event.target.value, other: true, none: false, ...(question.type === "select" ? { selected: [] } : {}) })} aria-invalid={!!errors[question.id] && !!draft.other} />
                  </div>}
                  {question.type === "multiselect" && <label className="choice"><input type="checkbox" checked={!!draft.none} onChange={(event) => update(question.id, { none: event.target.checked, ...(event.target.checked ? { selected: [], other: false } : {}) })} />均不选择</label>}
                </>}
                {question.type === "confirm" && <div className="actions">{[true, false].map((value) => <label className="choice" key={String(value)}><input type="radio" name={base} checked={draft.confirmed === value} onChange={() => update(question.id, { confirmed: value })} />{value ? "是" : "否"}</label>)}</div>}
                {question.type === "input" && <input aria-labelledby={`${base}-title`} placeholder={question.placeholder} value={draft.text ?? ""} onChange={(event) => update(question.id, { text: event.target.value })} />}
                {question.type === "editor" && <textarea rows={5} aria-labelledby={`${base}-title`} placeholder={question.placeholder} value={draft.text ?? ""} onChange={(event) => update(question.id, { text: event.target.value })} />}
              </div>
              {errors[question.id] && <p className="error" id={`${base}-error`}>{errors[question.id]}</p>}
            </fieldset>;
          })}
        </div>
        <footer>
          <button type="button" disabled={submitted} onClick={onCancel}>取消</button>
          {mode === "wizard" && form.questions.length > 0 && <div className="actions">
            <button type="button" disabled={step === 0} onClick={() => setStep(step - 1)}>上一题</button>
            <span>{step + 1} / {form.questions.length}</span>
            <button type="button" disabled={step === form.questions.length - 1} onClick={() => setStep(step + 1)}>下一题</button>
          </div>}
          <button className="submit" type="button" disabled={submitted} onClick={submit}>{submitted ? "提交中…" : "提交答案"}</button>
        </footer>
      </div>}
      <style jsx>{`
        .question-overlay { position: absolute; inset: 0; z-index: 95; padding: 16px; display: flex; align-items: center; justify-content: center; pointer-events: none; }
        .question-overlay.inline { position: static; padding: 0; }
        .inline .question-panel { width: 100%; max-height: none; height: auto; border: 0; border-radius: 0; box-shadow: none; overflow: visible; }
        .inline .question-panel:focus { outline: none; }
        .inline .body { overflow: visible; }
        .inline nav { max-height: none; overflow: visible; }
        .question-overlay.inline.fill { height: 100%; min-height: 0; }
        .inline.fill .question-panel { height: 100%; min-height: 0; overflow: hidden; }
        .inline.fill .body { flex: 1; min-height: 0; overflow: auto; }
        .inline.fill nav { flex-wrap: nowrap; overflow-x: auto; }
        .question-panel, .collapsed { pointer-events: auto; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 8px; }
        .question-panel { box-shadow: 0 20px 60px rgba(0,0,0,.28); }
        .question-panel { width: min(820px, 100%); max-height: 100%; min-width: 0; display: flex; flex-direction: column; overflow: hidden; }
        .question-panel.expanded { width: 100%; height: 100%; }
        .collapsed { align-self: flex-start; display: flex; align-items: center; gap: 10px; width: min(560px, 100%); min-width: 0; padding: 10px 12px; box-shadow: 0 12px 32px rgba(0,0,0,.18); text-align: left; }
        .collapsed-label { font-size: 11px; font-weight: 650; color: var(--accent); flex-shrink: 0; }
        .collapsed-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 600; }
        .collapsed-progress { font-size: 12px; color: var(--text-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 34%; flex-shrink: 1; }
        .collapsed-expand { font-size: 12px; color: var(--text-muted); flex-shrink: 0; }
        header, .toolbar, footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; flex-shrink: 0; }
        header, .toolbar { border-bottom: 1px solid var(--border); }
        .title { flex: 1; min-width: 120px; font-weight: 650; }
        .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
        .header-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
        .header-actions .icon-button { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border-radius: 6px; color: var(--text-muted); }
        .toolbar, legend, .description { font-size: 12px; color: var(--text-muted); }
        nav { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 16px; max-height: 100px; overflow: auto; flex-shrink: 0; }
        .body { padding: 16px; overflow: auto; min-height: 0; }
        fieldset { min-width: 0; margin: 0 0 16px; padding: 12px; border: 1px solid var(--border); border-radius: 6px; }
        .question-title { margin-bottom: 10px; font-weight: 600; }
        .description { margin-bottom: 12px; }
        .question-markdown { min-width: 0; overflow-wrap: anywhere; }
        .question-markdown :global(.markdown-body) { font-size: inherit; }
        .question-markdown :global(p) { white-space: pre-line; }
        .question-markdown :global(.markdown-body > :first-child) { margin-top: 0; }
        .question-markdown :global(.markdown-body > :last-child) { margin-bottom: 0; }
        .question-markdown :global(h1), .question-markdown :global(h2), .question-markdown :global(h3) { font-size: 1.1em; }
        .choice { display: flex; align-items: flex-start; gap: 8px; padding: 8px 0; cursor: pointer; min-width: 0; }
        input[type=radio], input[type=checkbox] { flex-shrink: 0; margin-top: 4px; accent-color: var(--accent); }
        input:not([type=radio]):not([type=checkbox]), textarea { display: block; width: 100%; box-sizing: border-box; border: 1px solid var(--border); border-radius: 5px; padding: 10px; background: var(--bg-panel); color: var(--text); font: inherit; }
        textarea { resize: vertical; }
        .other { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
        .other > input { flex: 1; min-width: 140px; }
        button { border: 1px solid var(--border); border-radius: 5px; background: var(--bg-panel); color: var(--text); padding: 8px 10px; cursor: pointer; font: inherit; font-size: 12px; }
        button:hover:not(:disabled) { background: var(--bg-hover); }
        button[aria-pressed=true], button[aria-current=step] { border-color: var(--accent); background: var(--bg-selected); color: var(--accent); }
        button[aria-pressed=true]:hover, button[aria-current=step]:hover { background: var(--bg-selected); }
        button:disabled { background: var(--bg-panel); border-color: var(--border); color: var(--text-muted); cursor: default; }
        button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        footer { border-top: 1px solid var(--border); }
        button.submit { margin-left: auto; border-color: var(--accent); background: var(--accent); color: var(--accent-contrast); }
        button.submit:hover:not(:disabled) { border-color: var(--accent-hover); background: var(--accent-hover); }
        button.submit:disabled { border-color: var(--border); background: var(--bg-panel); color: var(--text-muted); }
        .error { color: var(--text); border-left: 3px solid var(--accent); padding: 8px; background: var(--bg-selected); }
        @media (max-width: 480px) { .question-overlay { padding: 6px; } header, .toolbar, footer, .body { padding: 10px; } }
      `}</style>
    </div>
  );
}

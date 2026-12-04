"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { readJsonOrThrow } from "@/lib/fetch-json";
import { ModelSelector, type ModelSelectorOption } from "./ModelSelector";
import { ConfigButton } from "./SettingsUi";
import "@/app/prompt-optimize.css";

interface OptimizeSettings {
  instruction: string;
  model: { provider: string; modelId: string } | null;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    return await readJsonOrThrow<T>(await fetch(url, { ...init, cache: "no-store", signal: controller.signal }));
  } finally {
    clearTimeout(timeout);
  }
}

function parseSettings(data: OptimizeSettings): OptimizeSettings {
  if (!data || typeof data.instruction !== "string" || !(data.model === null || (
    data.model && typeof data.model.provider === "string" && data.model.provider.length > 0
    && typeof data.model.modelId === "string" && data.model.modelId.length > 0
  ))) throw new Error("Invalid prompt optimization settings response");
  return { instruction: data.instruction, model: data.model };
}

export function PromptOptimizeSettings() {
  const { t } = useI18n();
  const [draft, setDraft] = useState<OptimizeSettings | null>(null);
  const [saved, setSaved] = useState<OptimizeSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [options, setOptions] = useState<ModelSelectorOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelsError, setModelsError] = useState(false);
  const [modelsAttempt, setModelsAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"saved" | "error" | null>(null);
  const writeInProgress = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    void request<OptimizeSettings>("/api/prompt-optimize/settings")
      .then(parseSettings)
      .then((data) => {
        if (cancelled) return;
        setSaved(data);
        setDraft(data);
      })
      .catch(() => { if (!cancelled) setLoadError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [loadAttempt]);

  useEffect(() => {
    let cancelled = false;
    setModelsLoading(true);
    setModelsError(false);
    void request<{ modelList: ModelSelectorOption[]; modelError?: string }>("/api/models")
      .then((data) => {
        if (!Array.isArray(data.modelList) || data.modelError) throw new Error("Models unavailable");
        if (!cancelled) setOptions(data.modelList);
      })
      .catch(() => { if (!cancelled) setModelsError(true); })
      .finally(() => { if (!cancelled) setModelsLoading(false); });
    return () => { cancelled = true; };
  }, [modelsAttempt]);

  const update = (value: OptimizeSettings) => {
    setDraft(value);
    setSaveStatus(null);
  };
  const dirty = draft !== null && (draft.instruction !== saved?.instruction
    || draft.model?.provider !== saved?.model?.provider || draft.model?.modelId !== saved?.model?.modelId);
  const save = async () => {
    if (!draft || !dirty || writeInProgress.current) return;
    writeInProgress.current = true;
    setSaving(true);
    setSaveStatus(null);
    try {
      const data = parseSettings(await request<OptimizeSettings>("/api/prompt-optimize/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      }));
      setSaved(data);
      setDraft(data);
      setSaveStatus("saved");
    } catch {
      setSaveStatus("error");
    } finally {
      writeInProgress.current = false;
      setSaving(false);
    }
  };

  return (
    <section className="settings-general-section prompt-optimize-settings" aria-labelledby="prompt-optimize-heading" aria-busy={loading || saving}>
      <h3 id="prompt-optimize-heading" className="settings-general-heading">{t("promptOptimize.settings.title")}</h3>
      {loading && <p role="status" className="settings-general-description">{t("promptOptimize.settings.loading")}</p>}
      {loadError && <div className="prompt-optimize-settings-status">
        <p role="alert" className="settings-general-error">{t("promptOptimize.settings.loadFailed")}</p>
        <ConfigButton variant="secondary" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>{t("promptOptimize.settings.retry")}</ConfigButton>
      </div>}
      {draft && <>
        <label className="prompt-optimize-settings-field" htmlFor="prompt-optimize-instruction">
          <span>{t("promptOptimize.settings.instruction")}</span>
          <textarea id="prompt-optimize-instruction" rows={7} value={draft.instruction} readOnly={saving}
            onChange={(event) => update({ ...draft, instruction: event.target.value })} />
        </label>
        <div className="prompt-optimize-settings-field">
          <span id="prompt-optimize-model-label">{t("promptOptimize.settings.model")}</span>
          <ModelSelector options={options} value={draft.model} variant="field" placement="auto"
            emptyLabel={t("promptOptimize.settings.followSession")}
            ariaLabel={t("promptOptimize.settings.model")} disabled={saving || modelsLoading || modelsError}
            onChange={(provider, modelId) => update({ ...draft, model: { provider, modelId } })}
            onClear={() => update({ ...draft, model: null })} />
          {draft.model && <ConfigButton variant="secondary" disabled={saving} onClick={() => update({ ...draft, model: null })}>
            {t("promptOptimize.settings.followSession")}
          </ConfigButton>}
          {modelsLoading && <p role="status" className="settings-general-description">{t("promptOptimize.settings.modelsLoading")}</p>}
          {modelsError && <div className="prompt-optimize-settings-status">
            <p role="alert" className="settings-general-error">{t("promptOptimize.settings.modelsFailed")}</p>
            <ConfigButton variant="secondary" disabled={saving} onClick={() => setModelsAttempt((attempt) => attempt + 1)}>{t("promptOptimize.settings.retry")}</ConfigButton>
          </div>}
          {!modelsLoading && !modelsError && options.length === 0 && <p className="settings-general-description">{t("promptOptimize.settings.noModels")}</p>}
          {draft.model && !modelsLoading && !modelsError && !options.some((option) => option.provider === draft.model?.provider && option.modelId === draft.model?.modelId)
            && <p role="status" className="settings-general-description">{t("promptOptimize.settings.modelUnavailable", { model: `${draft.model.provider}/${draft.model.modelId}` })}</p>}
        </div>
        <div className="prompt-optimize-settings-status">
          <ConfigButton disabled={saving || !dirty} onClick={() => void save()}>
            {t(saving ? "promptOptimize.settings.saving" : "promptOptimize.settings.save")}
          </ConfigButton>
          {saveStatus === "error" && <p role="alert" className="settings-general-error">{t("promptOptimize.settings.saveFailed")}</p>}
          {saveStatus === "saved" && <p role="status" className="settings-general-description">{t("promptOptimize.settings.saved")}</p>}
        </div>
      </>}
    </section>
  );
}

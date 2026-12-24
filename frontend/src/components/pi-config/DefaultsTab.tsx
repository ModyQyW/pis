import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { FormSection } from "@/components/ui/form-section";
import { InfoTip } from "@/components/ui/info-tip";
import { Select } from "@/components/ui/select";
import { Loader2 } from "lucide-react";
import { useMemo, useState } from "react";

import { cn } from "../../lib/cn";
import { t } from "../../lib/i18n";
import type { AvailableModel, Snapshot as PiConfigSnapshot } from "../../mygo";
import { THINKING_LEVELS } from "./shared";

// Renders the default provider, model, and thinking level settings.
export function DefaultsTab({
  snapshot,
  models,
  modelsLoading,
  busy,
  provider,
  model,
  thinking,
  onProviderChange,
  onModelChange,
  onThinkingChange,
  onSave,
}: {
  snapshot: PiConfigSnapshot;
  models: AvailableModel[];
  modelsLoading: boolean;
  busy: boolean;
  provider: string;
  model: string;
  thinking: string;
  onProviderChange: (value: string) => void;
  onModelChange: (value: string) => void;
  onThinkingChange: (value: string) => void;
  onSave: () => void;
}) {
  const [modelProvider, setModelProvider] = useState("");

  const providerIDs = useMemo(() => {
    const ids = new Set<string>();
    for (const p of snapshot.providers) ids.add(p.id);
    for (const m of models) ids.add(m.provider);
    if (provider) ids.add(provider);
    return [...ids].sort();
  }, [snapshot.providers, models, provider]);

  const providerOptions = useMemo<ComboboxOption[]>(
    () => [
      { value: "", label: t("Automatic") },
      ...providerIDs.map((id) => ({ value: id, label: id })),
    ],
    [providerIDs],
  );

  const modelProviders = useMemo(
    () => [...new Set(models.map((m) => m.provider))].sort(),
    [models],
  );

  const scopedProvider =
    provider ||
    (modelProviders.includes(modelProvider) ? modelProvider : "") ||
    models.find((m) => m.id === model)?.provider ||
    modelProviders[0] ||
    "";

  const modelOptions = useMemo<ComboboxOption[]>(() => {
    const list = scopedProvider ? models.filter((m) => m.provider === scopedProvider) : [];
    const seen = new Set<string>();
    const options: ComboboxOption[] = [{ value: "", label: t("Automatic") }];
    for (const m of list) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      options.push({
        value: m.id,
        label: m.id,
        detail: [m.context].filter(Boolean).join(" · "),
      });
    }
    return options;
  }, [models, scopedProvider]);

  const selectedModel = useMemo(
    () =>
      modelOptions.find((option) => option.value === model) ??
      (model ? { value: model, label: model } : null),
    [modelOptions, model],
  );

  return (
    <FormSection
      divided
      title={t("Defaults")}
      titleInfo={
        <InfoTip label={t("About defaults")}>
          {t("The model pi and new sessions start with.")}
        </InfoTip>
      }
      description={t(
        "The model pi and new sessions start with. Built-in models come from pi; custom models come from models.json.",
      )}
    >
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-micro text-subtle">
          {t("Default provider")}
          <Combobox
            value={providerOptions.find((option) => option.value === provider) ?? null}
            options={providerOptions}
            onValueChange={(option) => {
              const next = option.value;
              onProviderChange(next);
              if (!next) {
                onModelChange("");
                setModelProvider("");
                return;
              }
              const candidates = models.filter((m) => m.provider === next);
              const first = candidates[0];
              if (!candidates.some((m) => m.id === model)) onModelChange(first?.id ?? "");
            }}
            ariaLabel={t("Default provider")}
            placeholder={t("Automatic")}
            emptyLabel={t("Nothing found.")}
            disabled={busy}
          />
        </label>
        <label className="flex flex-col gap-1 text-micro text-subtle">
          {t("Default model")}
          {modelOptions.length > 1 ? (
            <Combobox
              value={selectedModel}
              options={modelOptions}
              onValueChange={(option) => {
                const id = option.value;
                onModelChange(id);
                if (!id) {
                  onProviderChange("");
                  return;
                }
                if (!provider) {
                  onProviderChange(scopedProvider);
                  setModelProvider(scopedProvider);
                }
              }}
              onOpenChange={(open) => {
                if (open && !provider) {
                  setModelProvider(
                    models.find((m) => m.id === model)?.provider ?? modelProviders[0] ?? "",
                  );
                }
              }}
              ariaLabel={t("Default model")}
              placeholder={t("Automatic")}
              emptyLabel={t("Nothing found.")}
              disabled={busy}
              popupClassName={
                !provider && modelProviders.length > 1
                  ? "w-[min(480px,var(--available-width))]"
                  : undefined
              }
              popupStart={
                !provider && modelProviders.length > 1 ? (
                  <div
                    role="group"
                    aria-label={t("Providers")}
                    className="max-h-[min(22rem,var(--available-height))] w-36 shrink-0 overflow-y-auto scroll-thin border-r border-border py-1 pr-1"
                  >
                    <div className="px-2 pb-1 pt-1 text-micro font-medium uppercase tracking-label text-faint">
                      {t("Providers")}
                    </div>
                    {modelProviders.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setModelProvider(id)}
                        aria-pressed={scopedProvider === id}
                        className={cn(
                          "flex w-full items-center rounded-md px-2.5 py-2 text-left text-micro leading-5 transition-colors",
                          scopedProvider === id
                            ? "bg-surface-2 font-medium text-fg"
                            : "text-subtle hover:bg-surface-2 hover:text-fg",
                        )}
                      >
                        <span className="truncate">{id}</span>
                      </button>
                    ))}
                  </div>
                ) : null
              }
            />
          ) : (
            <input
              value={model}
              onChange={(e) => onModelChange(e.target.value)}
              placeholder={t("Model id")}
              className="h-8 rounded-md border border-control bg-canvas px-2 font-mono text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
              spellCheck={false}
            />
          )}
        </label>
        <label className="flex flex-col gap-1 text-micro text-subtle">
          {t("Thinking level")}
          <Select
            value={thinking}
            options={THINKING_LEVELS.map((level) => ({
              value: level,
              label: level ? t(level) : t("Automatic"),
            }))}
            onValueChange={onThinkingChange}
            ariaLabel={t("Thinking level")}
            disabled={busy}
          />
        </label>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Button variant="primary" size="sm" disabled={busy} onClick={onSave}>
          {t("Save defaults")}
        </Button>
        {modelsLoading ? (
          <span className="flex items-center gap-1 text-micro text-faint">
            <Loader2 size={11} className="animate-spin" />
            {t("Loading models…")}
          </span>
        ) : null}
      </div>
      {snapshot.projectDefaults ? (
        <p className="mt-2 rounded-lg border border-warning/25 bg-warning/5 px-3 py-2.5 text-micro leading-5 text-warning">
          {t(
            "This project sets its own startup default ({model}). It overrides the user default for new sessions in this project.",
            {
              model:
                [snapshot.projectDefaults.provider, snapshot.projectDefaults.model]
                  .filter(Boolean)
                  .join("/") || t("Automatic"),
            },
          )}
        </p>
      ) : null}
    </FormSection>
  );
}

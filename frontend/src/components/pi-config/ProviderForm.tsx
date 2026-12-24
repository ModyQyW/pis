import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import { SectionLabel } from "@/components/ui/section-label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Plus, Trash2 } from "lucide-react";

import { t } from "../../lib/i18n";
import type { ProviderInput, ProviderModel } from "../../mygo";
import { API_OPTIONS } from "./shared";

// Renders the create and edit form for a custom provider.
export function ProviderForm({
  input,
  isNew,
  storedKey,
  originalBaseUrl,
  busy,
  onChange,
  onCancel,
  onSave,
}: {
  input: ProviderInput;
  isNew: boolean;
  storedKey: boolean;
  originalBaseUrl: string;
  busy: boolean;
  onChange: (next: ProviderInput) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const patch = (next: Partial<ProviderInput>) => onChange({ ...input, ...next });
  const patchModel = (index: number, next: Partial<ProviderModel>) => {
    const models = input.models.map((m, i) => (i === index ? { ...m, ...next } : m));
    patch({ models });
  };
  return (
    <div className="rounded-lg border border-border bg-canvas/60 p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-micro text-subtle">
          {t("Provider id")}
          <input
            value={input.id}
            readOnly={!isNew}
            onChange={(e) => patch({ id: e.target.value })}
            placeholder="my-provider"
            className="h-8 rounded-md border border-control bg-canvas px-2 font-mono text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand read-only:opacity-70"
            spellCheck={false}
          />
        </label>
        <label className="flex flex-col gap-1 text-micro text-subtle">
          {t("Display name")}
          <input
            value={input.name}
            onChange={(e) => patch({ name: e.target.value })}
            placeholder={t("Optional")}
            className="h-8 rounded-md border border-control bg-canvas px-2 text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
          />
        </label>
        <label className="flex flex-col gap-1 text-micro text-subtle">
          {t("API")}
          <input
            value={input.api}
            onChange={(e) => patch({ api: e.target.value })}
            list="pis-pi-api-options"
            className="h-8 rounded-md border border-control bg-canvas px-2 font-mono text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] focus:border-brand"
            spellCheck={false}
          />
        </label>
        <label className="flex flex-col gap-1 text-micro text-subtle">
          {t("Base URL")}
          <input
            value={input.baseUrl}
            onChange={(e) => patch({ baseUrl: e.target.value })}
            placeholder="https://api.example.com/v1"
            className="h-8 rounded-md border border-control bg-canvas px-2 font-mono text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
            spellCheck={false}
          />
        </label>
      </div>
      <datalist id="pis-pi-api-options">
        {API_OPTIONS.map((api) => (
          <option key={api} value={api} />
        ))}
      </datalist>
      <label className="mt-2 flex flex-col gap-1 text-micro text-subtle">
        {t("API key (optional)")}
        <input
          type="password"
          value={input.apiKey}
          onChange={(e) =>
            patch({ apiKey: e.target.value, ...(e.target.value ? { clearKey: false } : {}) })
          }
          placeholder={storedKey ? t("Leave empty to keep the stored key") : t("API key")}
          className="h-8 rounded-md border border-control bg-canvas px-2 font-mono text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
          spellCheck={false}
        />
      </label>
      <div className="mt-1.5 flex flex-wrap items-center gap-3">
        {storedKey ? (
          <CheckboxField
            checked={input.clearKey}
            onCheckedChange={(checked) =>
              patch({ clearKey: checked, ...(checked ? { apiKey: "" } : {}) })
            }
            disabled={busy}
            className="flex items-center gap-1.5 text-micro text-subtle"
            ariaLabel={t("Remove stored key")}
          >
            {t("Remove stored key")}
          </CheckboxField>
        ) : null}
        <span className="text-micro text-faint">
          {t("Use $NAME for an environment variable. The key is written to pi's models.json.")}
        </span>
      </div>
      {storedKey && !input.apiKey && input.baseUrl.trim() !== originalBaseUrl.trim() ? (
        <p className="mt-2 rounded-lg border border-warning/25 bg-warning/5 px-3 py-2.5 text-micro leading-5 text-warning">
          {t(
            "The stored API key will be sent to the new base URL. Re-enter the key if the host changed.",
          )}
        </p>
      ) : null}

      <div className="mt-3 border-t border-border pt-2.5">
        <SectionLabel>{t("Models")}</SectionLabel>
        <div className="mt-1.5 space-y-1.5">
          {input.models.map((model, index) => (
            <div
              key={index}
              className="space-y-1.5 border-b border-border/50 pb-2 last:border-0 last:pb-0"
            >
              <div className="flex gap-1.5">
                <input
                  value={model.id}
                  onChange={(e) => patchModel(index, { id: e.target.value })}
                  placeholder={t("Model id")}
                  className="h-7 min-w-0 flex-1 rounded-md border border-control bg-canvas px-2 font-mono text-micro focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
                  spellCheck={false}
                />
                <input
                  value={model.name ?? ""}
                  onChange={(e) => patchModel(index, { name: e.target.value })}
                  placeholder={t("Model name")}
                  className="h-7 min-w-0 flex-1 rounded-md border border-control bg-canvas px-2 text-micro focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
                />
                <Tooltip>
                  <TooltipTrigger
                    onClick={() => patch({ models: input.models.filter((_, i) => i !== index) })}
                    className="flex size-7 shrink-0 items-center justify-center rounded-md text-faint hover:bg-danger/10 hover:text-danger"
                    aria-label={t("Remove model")}
                  >
                    <Trash2 size={11} />
                  </TooltipTrigger>
                  <TooltipContent>{t("Remove model")}</TooltipContent>
                </Tooltip>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-micro text-subtle">
                <label className="flex items-center gap-1">
                  {t("Context")}
                  <input
                    type="number"
                    min={0}
                    value={model.contextWindow ?? ""}
                    onChange={(e) =>
                      patchModel(index, {
                        contextWindow: e.target.value ? Number(e.target.value) : 0,
                      })
                    }
                    placeholder="128000"
                    className="h-7 w-24 rounded-md border border-control bg-canvas px-1.5 text-micro focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] focus:border-brand"
                  />
                </label>
                <label className="flex items-center gap-1">
                  {t("Max output")}
                  <input
                    type="number"
                    min={0}
                    value={model.maxTokens ?? ""}
                    onChange={(e) =>
                      patchModel(index, {
                        maxTokens: e.target.value ? Number(e.target.value) : 0,
                      })
                    }
                    placeholder="16384"
                    className="h-7 w-24 rounded-md border border-control bg-canvas px-1.5 text-micro focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] focus:border-brand"
                  />
                </label>
                <CheckboxField
                  checked={model.reasoning}
                  onCheckedChange={(checked) => patchModel(index, { reasoning: checked })}
                  disabled={busy}
                  className="flex items-center gap-1"
                  ariaLabel={t("Reasoning")}
                >
                  {t("Reasoning")}
                </CheckboxField>
              </div>
            </div>
          ))}
        </div>
        <Button
          size="xs"
          variant="ghost"
          className="mt-1.5"
          onClick={() =>
            patch({ models: [...input.models, { id: "", name: "", reasoning: false }] })
          }
        >
          <Plus size={11} />
          {t("Add model")}
        </Button>
      </div>

      <div className="mt-3 flex justify-end gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
          {t("Cancel")}
        </Button>
        <Button size="sm" variant="primary" disabled={busy || !input.id.trim()} onClick={onSave}>
          {t("Save provider")}
        </Button>
      </div>
    </div>
  );
}

import { Button } from "@/components/ui/button";
import { FormSection } from "@/components/ui/form-section";
import { InfoTip } from "@/components/ui/info-tip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { LogIn, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { api } from "../../lib/api";
import { t } from "../../lib/i18n";
import { toast } from "../../lib/toast";
import type { ProviderInput, Snapshot as PiConfigSnapshot } from "../../mygo";
import { ConfirmDialog } from "../ConfirmDialog";
import { ProviderForm } from "./ProviderForm";
import { editProvider, emptyProvider } from "./shared";

// Renders the providers and models management section.
export function ModelsTab({
  snapshot,
  divided,
  busy,
  onLogin,
  onBusyChange,
  onReloadAndConfirm,
}: {
  snapshot: PiConfigSnapshot;
  divided: boolean;
  busy: boolean;
  onLogin?: () => void;
  onBusyChange: (busy: boolean) => void;
  onReloadAndConfirm: () => Promise<PiConfigSnapshot>;
}) {
  const [editing, setEditing] = useState<ProviderInput | null>(null);
  const [editingMeta, setEditingMeta] = useState({ baseUrl: "", keySet: false });
  const [newProvider, setNewProvider] = useState(false);
  const [removingProvider, setRemovingProvider] = useState<string | null>(null);

  const saveProvider = async () => {
    if (!editing) return;
    onBusyChange(true);
    try {
      await api.piConfigSaveProvider(editing);
      setEditing(null);
      setNewProvider(false);
      await onReloadAndConfirm();
      toast.success(t("Provider saved"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      onBusyChange(false);
    }
  };

  const removeProvider = async () => {
    if (!removingProvider) return;
    onBusyChange(true);
    try {
      await api.piConfigRemoveProvider(removingProvider);
      setRemovingProvider(null);
      await onReloadAndConfirm();
      toast.success(t("Provider removed"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      onBusyChange(false);
    }
  };

  return (
    <>
      <FormSection
        divided={divided}
        title={t("Models and providers")}
        titleInfo={
          <InfoTip label={t("About models and providers")}>
            {t("Providers come from models.json or pi sign-in. Changes apply to pi.")}
          </InfoTip>
        }
        description={t("Providers configured in models.json. Built-in providers use pi sign-in.")}
        actions={
          <div className="flex gap-1.5">
            {onLogin && !editing ? (
              <Button size="xs" variant="outline" disabled={busy} onClick={onLogin}>
                <LogIn size={11} />
                {t("Sign in")}
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setEditing(emptyProvider());
                setEditingMeta({ baseUrl: "", keySet: false });
                setNewProvider(true);
              }}
            >
              <Plus size={11} />
              {t("Add provider")}
            </Button>
          </div>
        }
      >
        {editing ? (
          <ProviderForm
            input={editing}
            isNew={newProvider}
            storedKey={editingMeta.keySet}
            originalBaseUrl={editingMeta.baseUrl}
            busy={busy}
            onChange={setEditing}
            onCancel={() => {
              setEditing(null);
              setNewProvider(false);
            }}
            onSave={() => void saveProvider()}
          />
        ) : snapshot.providers.length === 0 ? (
          <p className="text-label text-faint">{t("No custom providers configured.")}</p>
        ) : (
          <ul className="space-y-1.5">
            {snapshot.providers.map((p) => (
              <li
                key={p.id}
                className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-2/40 px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-label font-medium">{p.name || p.id}</span>
                    <span className="rounded bg-surface-3 px-1 py-0.5 font-mono text-micro text-subtle">
                      {p.id}
                    </span>
                    {p.apiKeySet ? (
                      <span className="rounded bg-success/10 px-1 py-0.5 text-micro text-success">
                        {p.apiKeyEnv ? t("Environment key") : t("API key is stored")}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-micro text-faint">
                    {[p.api, p.baseUrl].filter(Boolean).join(" · ") || "—"}
                  </p>
                  <p className="mt-0.5 text-micro text-faint">
                    {p.models.length} {p.models.length === 1 ? t("model") : t("models")}
                    {p.models.length
                      ? `: ${p.models
                          .slice(0, 4)
                          .map((m) => m.id)
                          .join(", ")}${p.models.length > 4 ? "…" : ""}`
                      : ""}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setEditing(editProvider(p));
                      setEditingMeta({ baseUrl: p.baseUrl ?? "", keySet: p.apiKeySet });
                      setNewProvider(false);
                    }}
                  >
                    {t("Edit")}
                  </Button>
                  <Tooltip>
                    <TooltipTrigger
                      onClick={() => setRemovingProvider(p.id)}
                      className="flex size-6 items-center justify-center rounded-md text-faint hover:bg-danger/10 hover:text-danger"
                      aria-label={t("Remove {name}", { name: p.id })}
                    >
                      <Trash2 size={11} />
                    </TooltipTrigger>
                    <TooltipContent>{t("Remove provider")}</TooltipContent>
                  </Tooltip>
                </div>
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <ConfirmDialog
        open={removingProvider !== null}
        onOpenChange={(next) => !next && setRemovingProvider(null)}
        title={t("Remove provider")}
        message={t(
          "Remove {id} from models.json? Models that use it stop working until you add it back.",
          { id: removingProvider ?? "" },
        )}
        confirmLabel={t("Remove")}
        danger
        onConfirm={() => void removeProvider()}
      />
    </>
  );
}

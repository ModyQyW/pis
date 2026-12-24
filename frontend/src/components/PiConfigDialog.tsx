import * as Dialog from "@/components/ui/dialog-compat";
import { Button } from "@/components/ui/button";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { FormSection } from "@/components/ui/form-section";
import { InfoTip } from "@/components/ui/info-tip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Boxes, Check, FolderOpen, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { AvailableModel, Snapshot as PiConfigSnapshot } from "../mygo";
import { DefaultsTab } from "./pi-config/DefaultsTab";
import { ModelsTab } from "./pi-config/ModelsTab";
import { ResourcesTab } from "./pi-config/ResourcesTab";
import { InactiveBadge, MODELS_TTL, SourceBadge } from "./pi-config/shared";

export type PiConfigSection = "defaults" | "models" | "skills" | "extensions" | "mcp";

let modelsCache: { at: number; models: AvailableModel[] } | null = null;

// Renders the pi configuration panel, either standalone or embedded in settings.
export function PiConfigPanel({
  workspace,
  confirmedHash,
  onConfirmed,
  onOpenMCP,
  onLogin,
  embedded = false,
  onClose,
  onReload,
  section,
}: {
  workspace?: string;
  confirmedHash: string;
  onConfirmed: (hash: string) => void;
  onOpenMCP?: () => void;
  onLogin?: () => void;
  embedded?: boolean;
  onClose?: () => void;
  onReload?: () => void;
  section?: PiConfigSection;
}) {
  const [snapshot, setSnapshot] = useState<PiConfigSnapshot | null>(null);
  const [models, setModels] = useState<AvailableModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [thinking, setThinking] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await api.piConfigInspect(workspace ?? "");
      setSnapshot(next);
      setProvider(next.defaults.provider ?? "");
      setModel(next.defaults.model ?? "");
      setThinking(next.defaults.thinking ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [workspace]);

  const loadModels = useCallback(async (force = false) => {
    if (!force && modelsCache && Date.now() - modelsCache.at < MODELS_TTL) {
      setModels(modelsCache.models);
      return;
    }
    setModelsLoading(true);
    try {
      const list = await api.piConfigModels();
      modelsCache = { at: Date.now(), models: list };
      setModels(list);
    } catch {
      setModels([]);
    } finally {
      setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadModels();
  }, [load, loadModels]);

  // A save records the new fingerprint, so editing does not prompt again.
  const reloadAndConfirm = useCallback(async () => {
    const next = await api.piConfigInspect(workspace ?? "");
    setSnapshot(next);
    modelsCache = null;
    void loadModels(true);
    await api.setPreferences({ piConfigHash: next.fingerprint });
    onConfirmed(next.fingerprint);
    return next;
  }, [workspace, onConfirmed, loadModels]);

  const confirm = async () => {
    if (!snapshot) return;
    setBusy(true);
    try {
      await api.setPreferences({ piConfigHash: snapshot.fingerprint });
      onConfirmed(snapshot.fingerprint);
      toast.success(t("Pi configuration confirmed"));
      onClose?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const saveDefaults = async () => {
    setBusy(true);
    try {
      await api.piConfigSetDefaults(provider, model, thinking);
      await reloadAndConfirm();
      toast.success(t("Default model saved"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const needsConfirm = Boolean(snapshot && snapshot.fingerprint !== confirmedHash);
  const show = (id: PiConfigSection) => !section || section === id;

  return (
    <fieldset
      disabled={busy}
      className={
        embedded
          ? "m-0 min-w-0 border-0 p-0"
          : "m-0 min-h-0 min-w-0 flex-1 overflow-y-auto scroll-thin border-0 px-6 py-5"
      }
    >
      {needsConfirm && snapshot ? (
        <div className="mb-5 rounded-lg border border-brand/30 bg-brand-soft/40 px-3 py-2.5">
          <p className="text-label leading-5 text-fg">
            {t("PiS loaded these resources from pi. Confirm the list, or change it below.")}
          </p>
          <p className="mt-0.5 text-micro text-subtle">
            {t("Skills")} {snapshot.skills.filter((s) => s.active).length} · {t("Extensions")}{" "}
            {snapshot.extensions.filter((s) => s.active).length} · {t("Providers")}{" "}
            {snapshot.providers.length} · {t("Packages")}{" "}
            {snapshot.packages.filter((p) => p.active).length}
            {snapshot.mcp.length
              ? ` · ${t("MCP servers")} ${
                  snapshot.mcp.filter(
                    (s) => s.enabled && (s.source !== "project" || snapshot.trusted),
                  ).length
                }`
              : ""}
          </p>
          <p className="mt-0.5 text-micro leading-5 text-subtle">
            {snapshot.defaults.provider || snapshot.defaults.model
              ? t("Default model: {model}", {
                  model: [snapshot.defaults.provider, snapshot.defaults.model]
                    .filter(Boolean)
                    .join("/"),
                })
              : t("pi chooses the startup model automatically.")}
          </p>
          <Button
            size="sm"
            variant="primary"
            className="mt-2"
            disabled={busy}
            onClick={() => void confirm()}
          >
            <Check size={12} />
            {t("Use this configuration")}
          </Button>
        </div>
      ) : null}

      {error ? (
        <p className="py-6 text-label leading-5 text-danger">{error}</p>
      ) : !snapshot ? (
        <div className="flex items-center gap-2 py-10 text-label text-faint">
          <Loader2 size={13} className="animate-spin" />
          {t("Reading pi configuration…")}
        </div>
      ) : (
        <>
          <div className="mb-5 rounded-lg border border-border bg-canvas px-3.5 py-3">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 break-all font-mono text-micro text-subtle">
                {snapshot.agentDir}
              </span>
              <button
                type="button"
                onClick={() => {
                  modelsCache = null;
                  void load();
                  void loadModels(true);
                  onReload?.();
                }}
                disabled={loading || modelsLoading}
                aria-label={t("Reload pi configuration")}
                className="flex shrink-0 items-center gap-1 text-micro text-subtle hover:text-fg disabled:opacity-40"
              >
                <RefreshCw size={11} className={loading || modelsLoading ? "animate-spin" : ""} />
                {t("Refresh")}
              </button>
              <Tooltip>
                <TooltipTrigger
                  onClick={() => void api.reveal(snapshot.agentDir).catch(() => {})}
                  aria-label={t("Reveal pi config folder")}
                  className="flex size-6 shrink-0 items-center justify-center rounded-md text-faint hover:bg-surface-2 hover:text-fg"
                >
                  <FolderOpen size={11} />
                </TooltipTrigger>
                <TooltipContent>{t("Reveal pi config folder")}</TooltipContent>
              </Tooltip>
            </div>
            <p className="mt-1 text-micro leading-5 text-faint">
              {t("PiS writes these files directly and does not copy them.")}
            </p>
            <div className="mt-1 space-y-0.5 font-mono text-micro text-faint">
              <div className="truncate">{snapshot.agentDir}/settings.json</div>
              <div className="truncate">{snapshot.agentDir}/models.json</div>
              <div className="truncate">{snapshot.agentDir}/mcp.json</div>
              {workspace ? <div className="truncate">{workspace}/.pi/settings.json</div> : null}
              {workspace ? <div className="truncate">{workspace}/.pi/mcp.json</div> : null}
            </div>
          </div>

          {snapshot.warnings?.length ? (
            <ul className="mb-5 space-y-1.5 rounded-lg border border-warning/25 bg-warning/5 px-3.5 py-2.5 text-micro leading-5 text-warning">
              {snapshot.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}

          {show("defaults") ? (
            <DefaultsTab
              snapshot={snapshot}
              models={models}
              modelsLoading={modelsLoading}
              busy={busy}
              provider={provider}
              model={model}
              thinking={thinking}
              onProviderChange={setProvider}
              onModelChange={setModel}
              onThinkingChange={setThinking}
              onSave={() => void saveDefaults()}
            />
          ) : null}

          {show("models") ? (
            <ModelsTab
              snapshot={snapshot}
              divided={!section}
              busy={busy}
              onLogin={onLogin}
              onBusyChange={setBusy}
              onReloadAndConfirm={reloadAndConfirm}
            />
          ) : null}

          {show("skills") || show("extensions") ? (
            <ResourcesTab
              snapshot={snapshot}
              workspace={workspace}
              divided={!section}
              showSkills={show("skills")}
              showExtensions={show("extensions")}
              busy={busy}
              onBusyChange={setBusy}
              onReloadAndConfirm={reloadAndConfirm}
            />
          ) : null}

          {show("mcp") ? (
            <FormSection
              divided={!section}
              title={t("MCP servers")}
              titleInfo={
                <InfoTip label={t("About MCP servers")}>
                  {t("MCP servers connect tools from mcp.json when a session starts.")}
                </InfoTip>
              }
              description={t(
                "Servers from pi's mcp.json. pi connects enabled servers at session start.",
              )}
              actions={
                onOpenMCP ? (
                  <Button size="xs" variant="outline" onClick={onOpenMCP}>
                    {t("Open MCP servers")}
                  </Button>
                ) : null
              }
            >
              <p className="mb-3 text-micro leading-5 text-faint">
                {t("Servers use pi's mcp.json format.")}{" "}
                <a
                  href="https://pi.dev/docs/latest/mcp"
                  target="_blank"
                  rel="noreferrer"
                  onClick={(event) => {
                    event.preventDefault();
                    void api.openExternal("https://pi.dev/docs/latest/mcp");
                  }}
                  className="text-subtle underline underline-offset-2 hover:text-fg"
                >
                  {t("MCP documentation")}
                </a>
              </p>
              {snapshot.mcp.length ? (
                <ul className="mt-2.5 space-y-2">
                  {snapshot.mcp.map((server) => (
                    <li
                      key={`${server.source}:${server.name}`}
                      className="flex items-center gap-2.5 rounded-lg bg-surface-2/40 px-3 py-2"
                    >
                      <span className="text-label">{server.name}</span>
                      <SourceBadge source={server.source} />
                      <span className="text-micro uppercase tracking-label text-faint">
                        {server.kind}
                      </span>
                      {!server.enabled ? (
                        <span className="text-micro text-faint">{t("disabled")}</span>
                      ) : null}
                      {server.source === "project" && !snapshot.trusted ? <InactiveBadge /> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-label text-faint">{t("No MCP servers configured.")}</p>
              )}
            </FormSection>
          ) : null}

          <p className="mt-2 text-micro leading-5 text-faint">
            {t("Settings are written to pi's own files. PiS does not copy or cache them.")}
          </p>
        </>
      )}
    </fieldset>
  );
}

// Renders the pi configuration modal dialog.
export function PiConfigDialog({
  open,
  onOpenChange,
  workspace,
  confirmedHash,
  onConfirmed,
  onOpenMCP,
  onLogin,
  onReload,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace?: string;
  confirmedHash: string;
  onConfirmed: (hash: string) => void;
  onOpenMCP?: () => void;
  onLogin?: () => void;
  onReload?: () => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface width="xl">
          <DialogHeader
            icon={<Boxes size={15} />}
            title={t("Pi configuration")}
            description={t(
              "PiS reads this from pi's own files. Changes are written only when you save.",
            )}
            closeLabel={t("Close pi configuration")}
          />
          <PiConfigPanel
            workspace={workspace}
            confirmedHash={confirmedHash}
            onConfirmed={onConfirmed}
            onOpenMCP={onOpenMCP}
            onLogin={onLogin}
            onReload={onReload}
            onClose={() => onOpenChange(false)}
          />
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

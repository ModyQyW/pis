import { Clipboard, Download, ExternalLink, FolderOpen, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../../lib/api";
import { cn } from "../../lib/cn";
import { platformName } from "../../lib/format";
import { t as tr } from "../../lib/i18n";
import { toast } from "../../lib/toast";
import type { Bootstrap, Diagnostics } from "../../lib/types";
import type { UpdateStatus } from "../../mygo";
import { Button } from "../ui/button";
import { FormSection } from "../ui/form-section";
import { InfoTip } from "../ui/info-tip";
import { Select } from "../ui/select";
import { SettingCard, settingCardSurface } from "../ui/setting-card";
import { SwitchField } from "../ui/switch";
import { useSettingsSave } from "./useSettingsSave";

/** Automatic update intervals in minutes, with their labels. */
const CHECK_INTERVALS: [number, string][] = [
  [30, "30 min"],
  [60, "1 h"],
  [120, "2 h"],
  [240, "4 h"],
  [480, "8 h"],
  [720, "12 h"],
  [1440, "24 h"],
];

export function UpdatesSection({ boot, onReload }: { boot: Bootstrap; onReload: () => void }) {
  const { busy, setBusy, savePref } = useSettingsSave(onReload);
  const [updating, setUpdating] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .updateStatus()
      .then((status) => {
        if (alive) setUpdate(status);
      })
      .catch(() => {});
    const off = api.onUpdateStatus((status) => {
      if (alive) setUpdate(status);
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  const automaticChecks = update?.automaticChecks ?? true;
  const ready = update?.ready ?? false;
  const available = update?.available ?? "";
  const statusText = ready
    ? available
      ? tr("Version {version} is ready. Restart to apply it.", { version: available })
      : tr("An update is ready. Restart to apply it.")
    : available
      ? tr("Version {version} is available.", { version: available })
      : tr("PiS {version} is installed.", {
          version: update?.current ?? boot.appVersion,
        });

  const restart = async () => {
    setRestarting(true);
    try {
      await api.restartToUpdate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setRestarting(false);
    }
  };

  return (
    <FormSection
      title={tr("Updates")}
      titleInfo={
        <InfoTip label={tr("About updates")}>
          {tr("Check for releases, download an update, and choose restart behavior.")}
        </InfoTip>
      }
      description={tr(
        "Updates come from GitHub Releases. A downloaded update waits for a restart.",
      )}
    >
      <div className={settingCardSurface}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <div className="flex items-start gap-2">
              <span
                className={cn(
                  "mt-1.5 size-1.5 shrink-0 rounded-full",
                  ready ? "bg-brand" : available ? "bg-warning" : "bg-success",
                )}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-label font-medium text-fg">{statusText}</p>
                {update?.blocked ? (
                  <p className="mt-1 text-micro leading-5 text-warning">
                    {tr("A chat is running. Stop it before you update.")}
                  </p>
                ) : null}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {ready ? (
              <Button
                variant="primary"
                size="sm"
                disabled={busy || restarting || update?.blocked}
                onClick={() => void restart()}
              >
                <RefreshCw size={12} className={restarting ? "animate-spin" : ""} />
                {tr("Restart to update")}
              </Button>
            ) : null}
            <Button
              variant={available || ready ? "outline" : "primary"}
              size="sm"
              disabled={busy || updating || update?.blocked}
              onClick={async () => {
                setBusy(true);
                setUpdating(true);
                try {
                  await api.checkUpdates();
                  const status = await api.updateStatus();
                  if (status) setUpdate(status);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : String(err));
                } finally {
                  setUpdating(false);
                  setBusy(false);
                }
              }}
            >
              <RefreshCw size={12} className={updating ? "animate-spin" : ""} />
              {tr("Check for updates…")}
            </Button>
            {!ready && available ? (
              <Button
                variant="primary"
                size="sm"
                disabled={busy || downloading || update?.blocked}
                onClick={async () => {
                  setDownloading(true);
                  try {
                    const status = await api.downloadUpdate();
                    if (status) setUpdate(status);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : String(err));
                  } finally {
                    setDownloading(false);
                  }
                }}
              >
                <Download size={12} className={downloading ? "animate-pulse" : ""} />
                {tr("Download update")}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void api.openExternal("https://github.com/ModyQyW/pis/releases/latest")
              }
            >
              <ExternalLink size={12} />
              {tr("Release page")}
            </Button>
          </div>
        </div>
      </div>
      <p className="mt-2 text-micro leading-5 text-faint">
        {tr(
          "macOS builds are ad-hoc signed and not notarized unless repository signing secrets are set. Windows installers are not code-signed.",
        )}
      </p>

      <div className="mt-4 flex flex-col gap-2.5">
        <SwitchField
          checked={automaticChecks}
          disabled={busy}
          onCheckedChange={async (checked) => {
            setBusy(true);
            try {
              const status = await api.setUpdatePreferences({ automaticChecks: checked });
              if (status) setUpdate(status);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : String(err));
            } finally {
              setBusy(false);
            }
          }}
          label={tr("Check for updates automatically")}
          description={tr("PiS checks in the background and shows the update window.")}
          ariaLabel={tr("Check for updates automatically")}
        />
        <SettingCard
          label={tr("Check every")}
          description={tr("Applies after a restart.")}
          disabled={busy || !automaticChecks}
        >
          <Select
            value={String(boot.settings.checkInterval)}
            options={CHECK_INTERVALS.map(([minutes, label]) => ({
              value: String(minutes),
              label: tr(label),
            }))}
            onValueChange={(value) => void savePref({ checkInterval: Number(value) })}
            ariaLabel={tr("Check every")}
            disabled={busy || !automaticChecks}
            className="w-40"
          />
        </SettingCard>
        <SwitchField
          checked={update?.automaticDownloads ?? false}
          disabled={busy}
          onCheckedChange={async (checked) => {
            setBusy(true);
            try {
              const status = await api.setUpdatePreferences({ automaticDownloads: checked });
              if (status) setUpdate(status);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : String(err));
            } finally {
              setBusy(false);
            }
          }}
          label={tr("Download updates automatically")}
          description={tr("The new version starts at the next launch.")}
          ariaLabel={tr("Download updates automatically")}
        />
        <SwitchField
          checked={boot.settings.showUpdateButton}
          disabled={busy}
          onCheckedChange={(checked) => void savePref({ showUpdateButton: checked })}
          label={tr("Show a restart button in the top bar")}
          description={tr("The button appears when an update is ready.")}
          ariaLabel={tr("Show a restart button in the top bar")}
        />
        <SwitchField
          checked={boot.settings.resumeAfterUpdate}
          disabled={busy}
          onCheckedChange={(checked) => void savePref({ resumeAfterUpdate: checked })}
          label={tr("Continue the chat after a restart")}
          description={tr("PiS reopens the chat that was active before the restart.")}
          ariaLabel={tr("Continue the chat after a restart")}
        />
        <SwitchField
          checked={boot.settings.blockUpdateWhileRunning}
          disabled={busy}
          onCheckedChange={(checked) => void savePref({ blockWhileRunning: checked })}
          label={tr("Do not update while a chat is running")}
          description={tr("PiS refuses to check, download, or restart until the run stops.")}
          ariaLabel={tr("Do not update while a chat is running")}
        />
      </div>
    </FormSection>
  );
}

export function DiagnosticsSection({ boot }: { boot: Bootstrap }) {
  const [diag, setDiag] = useState<Diagnostics | null>(null);
  const [bundleBusy, setBundleBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .diagnostics()
      .then((result) => {
        if (alive) setDiag(result);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const copyReport = async () => {
    if (!diag) return;
    const report = [
      `PiS ${diag.appVersion}`,
      `${platformName(diag.platform)} ${diag.arch}`,
      `data: ${diag.dataDir}`,
      `settings: ${diag.settings}`,
      `pi: ${diag.pi.path ?? "not found"} ${diag.pi.version ?? ""}`,
      diag.settingsError ? `settings error: ${diag.settingsError}` : "",
      ...diag.notes,
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(report);
      toast.success(tr("Support report copied"));
    } catch {
      toast.error(tr("Could not access the clipboard"));
    }
  };

  return (
    <FormSection
      title={tr("Diagnostics")}
      titleInfo={
        <InfoTip label={tr("About diagnostics")}>
          {tr("Copy versions, paths, and logs for a support report.")}
        </InfoTip>
      }
      description={tr("Paths and versions only. Prompts and credentials are never included.")}
    >
      <div className="rounded-lg border border-border bg-canvas p-3.5 font-mono text-micro leading-5 text-subtle">
        <div className="truncate">data {diag?.dataDir ?? boot.dataDir}</div>
        <div className="truncate">settings {diag?.settings ?? "settings.json"}</div>
        {diag?.logDir ? <div className="truncate">logs {diag.logDir}</div> : null}
        {diag?.settingsError ? <div className="text-danger">{diag.settingsError}</div> : null}
        {diag?.notes.map((note) => (
          <div key={note} className="text-faint">
            {note}
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={copyReport}>
          <Clipboard size={12} />
          {tr("Copy report")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={bundleBusy}
          onClick={() => {
            setBundleBusy(true);
            void api
              .collectDiagnostics()
              .then((dest) => {
                if (dest) {
                  toast.success(tr("Diagnostics bundle saved to {path}", { path: dest }));
                }
              })
              .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
              .finally(() => setBundleBusy(false));
          }}
        >
          <Download size={12} />
          {tr("Save diagnostics bundle…")}
        </Button>
        <Button variant="outline" size="sm" onClick={() => api.reveal(boot.dataDir)}>
          <FolderOpen size={12} />
          {tr("Reveal data folder")}
        </Button>
      </div>
    </FormSection>
  );
}

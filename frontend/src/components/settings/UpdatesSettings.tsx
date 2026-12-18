import { Clipboard, Download, ExternalLink, FolderOpen, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../../lib/api";
import { platformName } from "../../lib/format";
import { t as tr } from "../../lib/i18n";
import { toast } from "../../lib/toast";
import type { Bootstrap, Diagnostics } from "../../lib/types";
import type { UpdateStatus } from "../../mygo";
import { Button } from "../ui/button";
import { CheckboxField } from "../ui/checkbox";
import { FormSection } from "../ui/form-section";
import { Select } from "../ui/select";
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

  return (
    <FormSection
      title={tr("Updates")}
      description={tr(
        "Updates come from GitHub Releases. A downloaded update waits for a restart.",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={busy || updating || update?.blocked}
          onClick={async () => {
            setBusy(true);
            setUpdating(true);
            try {
              await api.checkUpdates();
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
        <Button
          variant="primary"
          size="sm"
          disabled={busy || downloading || update?.ready || update?.blocked}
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
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void api.openExternal("https://github.com/ModyQyW/pis/releases/latest")}
        >
          <ExternalLink size={12} />
          {tr("Release page")}
        </Button>
      </div>
      <p className="mt-1.5 text-micro leading-4 text-faint">
        {update?.ready
          ? tr("Version {version} is ready. Restart to apply it.", {
              version: update.available || "",
            })
          : update?.available
            ? tr("Version {version} is available.", { version: update.available })
            : tr("PiS {version} is installed.", {
                version: update?.current ?? boot.appVersion,
              })}
      </p>
      {update?.blocked ? (
        <p className="mt-1 text-micro leading-4 text-warning">
          {tr("A chat is running. Stop it before you update.")}
        </p>
      ) : null}

      <div className="mt-3 flex flex-col gap-2">
        <CheckboxField
          checked={update?.automaticChecks ?? true}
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
          ariaLabel={tr("Check for updates automatically")}
          className="items-start gap-2 text-label leading-4 text-subtle"
          checkboxClassName="mt-0.5"
        >
          <span>
            {tr("Check for updates automatically")}
            <span className="block text-micro text-faint">
              {tr("PiS checks in the background and shows the update window.")}
            </span>
          </span>
        </CheckboxField>
        <label className="flex items-center gap-2 text-label text-subtle">
          <span>{tr("Check every")}</span>
          <Select
            value={String(boot.settings.checkInterval)}
            options={CHECK_INTERVALS.map(([minutes, label]) => ({
              value: String(minutes),
              label: tr(label),
            }))}
            onValueChange={(value) => void savePref({ checkInterval: Number(value) })}
            ariaLabel={tr("Check every")}
            disabled={busy || !(update?.automaticChecks ?? true)}
            className="w-28"
          />
          <span className="text-micro text-faint">{tr("Applies after a restart.")}</span>
        </label>
        <CheckboxField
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
          ariaLabel={tr("Download updates automatically")}
          className="items-start gap-2 text-label leading-4 text-subtle"
          checkboxClassName="mt-0.5"
        >
          <span>
            {tr("Download updates automatically")}
            <span className="block text-micro text-faint">
              {tr("The new version starts at the next launch.")}
            </span>
          </span>
        </CheckboxField>
        <CheckboxField
          checked={boot.settings.showUpdateButton}
          disabled={busy}
          onCheckedChange={(checked) => void savePref({ showUpdateButton: checked })}
          ariaLabel={tr("Show a restart button in the top bar")}
          className="items-start gap-2 text-label leading-4 text-subtle"
          checkboxClassName="mt-0.5"
        >
          <span>
            {tr("Show a restart button in the top bar")}
            <span className="block text-micro text-faint">
              {tr("The button appears when an update is ready.")}
            </span>
          </span>
        </CheckboxField>
        <CheckboxField
          checked={boot.settings.resumeAfterUpdate}
          disabled={busy}
          onCheckedChange={(checked) => void savePref({ resumeAfterUpdate: checked })}
          ariaLabel={tr("Continue the chat after a restart")}
          className="items-start gap-2 text-label leading-4 text-subtle"
          checkboxClassName="mt-0.5"
        >
          <span>
            {tr("Continue the chat after a restart")}
            <span className="block text-micro text-faint">
              {tr("PiS reopens the chat that was active before the restart.")}
            </span>
          </span>
        </CheckboxField>
        <CheckboxField
          checked={boot.settings.blockUpdateWhileRunning}
          disabled={busy}
          onCheckedChange={(checked) => void savePref({ blockWhileRunning: checked })}
          ariaLabel={tr("Do not update while a chat is running")}
          className="items-start gap-2 text-label leading-4 text-subtle"
          checkboxClassName="mt-0.5"
        >
          <span>
            {tr("Do not update while a chat is running")}
            <span className="block text-micro text-faint">
              {tr("PiS refuses to check, download, or restart until the run stops.")}
            </span>
          </span>
        </CheckboxField>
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
      description={tr("Paths and versions only. Prompts and credentials are never included.")}
    >
      <div className="rounded-lg border border-border bg-canvas p-3 font-mono text-micro leading-5 text-subtle">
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
      <div className="mt-2 flex gap-2">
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

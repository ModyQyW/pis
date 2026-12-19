import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { api } from "../../lib/api";
import { cn } from "../../lib/cn";
import { formatCombo } from "../../lib/keybindings";
import { t as tr } from "../../lib/i18n";
import { toast } from "../../lib/toast";
import type { Bootstrap } from "../../lib/types";
import { Button } from "../ui/button";
import { TextInput } from "../ui/field";
import { FormSection } from "../ui/form-section";
import { InfoTip } from "../ui/info-tip";
import { Select } from "../ui/select";
import { SwitchField } from "../ui/switch";
import { useSettingsSave } from "./useSettingsSave";

const CODE_FONT_SIZES = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const UI_SIZES = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

export function NotificationsSection({
  boot,
  onReload,
}: {
  boot: Bootstrap;
  onReload: () => void;
}) {
  const { busy, savePref } = useSettingsSave(onReload);
  return (
    <FormSection
      title={tr("Notifications")}
      titleInfo={
        <InfoTip label={tr("About notifications")}>
          {tr("Set desktop alerts for background runs and test them.")}
        </InfoTip>
      }
      description={tr(
        "Notifications appear when background work finishes. PiS never sends prompts or credentials.",
      )}
    >
      <SwitchField
        checked={boot.settings.notifications}
        disabled={busy}
        onCheckedChange={(checked) => void savePref({ notifications: checked })}
        label={tr("Desktop notifications")}
        description={tr(
          "Notify when a background run finishes. The setting is off if the system does not allow notifications.",
        )}
        ariaLabel={tr("Desktop notifications")}
      />
      <Button
        variant="outline"
        size="sm"
        className="mt-3"
        disabled={busy || !boot.settings.notifications}
        onClick={async () => {
          try {
            await api.notify("test", "PiS", "Notifications are working.");
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
          }
        }}
      >
        {tr("Test notification")}
      </Button>
    </FormSection>
  );
}

export function TextSection({ boot, onReload }: { boot: Bootstrap; onReload: () => void }) {
  const { busy, savePref } = useSettingsSave(onReload);
  return (
    <FormSection
      title={tr("Text and input")}
      titleInfo={
        <InfoTip label={tr("About text and input")}>
          {tr("Set font sizes and the key that sends a prompt.")}
        </InfoTip>
      }
      description={tr(
        "Code size covers Markdown code blocks, diffs, tool output, and previews. Interface size scales the whole window.",
      )}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 text-label text-subtle">
          <label className="flex items-center gap-2">
            <span>{tr("Code font size")}</span>
            <Select
              value={String(boot.settings.codeFontSize)}
              options={CODE_FONT_SIZES.map((size) => ({
                value: String(size),
                label: `${size}px`,
              }))}
              onValueChange={(value) => void savePref({ codeFontSize: Number(value) })}
              ariaLabel={tr("Code font size")}
              disabled={busy}
              className="w-24"
            />
          </label>
          <label className="flex items-center gap-2">
            <span>{tr("Interface size")}</span>
            <Select
              value={String(boot.settings.uiFontSize)}
              options={UI_SIZES.map((size) => ({
                value: String(size),
                label: `${Math.round((size / 14) * 100)}%`,
              }))}
              onValueChange={(value) => void savePref({ uiFontSize: Number(value) })}
              ariaLabel={tr("Interface size")}
              disabled={busy}
              className="w-24"
            />
          </label>
        </div>
        <SwitchField
          checked={boot.settings.sendOnEnter}
          disabled={busy}
          onCheckedChange={(checked) => void savePref({ sendOnEnter: checked })}
          label={tr("Send on Enter")}
          description={tr(
            "On: Enter sends and Shift+Enter adds a line. Off: {combo} sends and Enter adds a line.",
            { combo: formatCombo("Mod+Enter") },
          )}
          ariaLabel={tr("Send on Enter")}
        />
      </div>
    </FormSection>
  );
}

export function ExecutableSection({
  boot,
  onReload,
  pathDraft,
  onPathDraftChange,
}: {
  boot: Bootstrap;
  onReload: () => void;
  pathDraft: string;
  onPathDraftChange: (value: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);

  const piSource = (status: { source?: string; path?: string }) =>
    status.source === "bundled" ? tr("Bundled with PiS") : (status.path ?? "");

  const savePath = async (next = pathDraft) => {
    setBusy(true);
    try {
      const status = await api.setPiPath(next);
      onPathDraftChange(next);
      onReload();
      toast(
        status.compatible
          ? tr("Using pi {version}", { version: status.version ?? "" })
          : status.error || tr("pi was not found"),
        { description: piSource(status) },
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const useBuiltin = async () => {
    setBusy(true);
    try {
      const status = await api.setPiBundled();
      onPathDraftChange("");
      onReload();
      toast(
        status.compatible
          ? tr("Using pi {version}", { version: status.version ?? "" })
          : status.error || tr("pi was not found"),
        { description: piSource(status) },
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    setBusy(true);
    setChecking(true);
    try {
      const status = await api.checkPi();
      onReload();
      toast(
        status.compatible
          ? tr("pi {version} is ready", { version: status.version ?? "" })
          : status.error || tr("pi was not found"),
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
      setBusy(false);
    }
  };

  return (
    <FormSection
      title={tr("pi executable")}
      titleInfo={
        <InfoTip label={tr("About the pi executable")}>
          {tr("Choose which pi binary PiS launches and check its version.")}
        </InfoTip>
      }
      description={tr("PiS uses a compatible installed pi. Without one, it uses the bundled copy.")}
    >
      <div className="flex items-center gap-2">
        <TextInput
          value={pathDraft}
          onChange={(e) => onPathDraftChange(e.target.value)}
          placeholder={tr("Auto-detect pi")}
          aria-label={tr("pi executable")}
          className="min-w-0 flex-1"
          spellCheck={false}
        />
        <Button variant="primary" size="md" disabled={busy} onClick={() => void savePath()}>
          {tr("Use path")}
        </Button>
        <Button variant="outline" size="md" disabled={busy} onClick={() => void useBuiltin()}>
          {tr("Use built-in")}
        </Button>
        <Button variant="outline" size="md" disabled={busy || checking} onClick={check}>
          <RefreshCw size={12} className={checking ? "animate-spin" : ""} />
          {tr("Check")}
        </Button>
      </div>
      <div className="mt-3 flex items-center gap-2 text-label leading-5 text-faint">
        <span
          className={cn(
            "size-1.5 rounded-full",
            boot.pi.compatible ? "bg-success" : boot.pi.found ? "bg-danger" : "bg-faint",
          )}
        />
        {boot.pi.checking
          ? tr("Looking for pi…")
          : boot.pi.found
            ? `pi ${boot.pi.version} · ${piSource(boot.pi)}`
            : tr("pi was not found")}
      </div>
      {boot.pi.error ? (
        <p className="mt-2 text-label leading-5 text-danger">{boot.pi.error}</p>
      ) : null}
    </FormSection>
  );
}

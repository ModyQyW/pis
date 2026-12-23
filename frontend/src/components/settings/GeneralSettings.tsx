import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { api } from "../../lib/api";
import { cn } from "../../lib/cn";
import { CODE_FONT_FAMILIES, TEXT_FONT_FAMILIES, TEXT_FONT_SIZES } from "../../lib/fonts";
import { formatCombo } from "../../lib/keybindings";
import { t as tr } from "../../lib/i18n";
import { toast } from "../../lib/toast";
import type { Bootstrap } from "../../lib/types";
import { Button } from "../ui/button";
import { TextInput } from "../ui/field";
import { FormSection } from "../ui/form-section";
import { InfoTip } from "../ui/info-tip";
import { SectionLabel } from "../ui/section-label";
import { Select } from "../ui/select";
import { SettingCard, settingCardSurface } from "../ui/setting-card";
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
          {tr("Set font families, font sizes, and the key that sends a prompt.")}
        </InfoTip>
      }
      description={tr(
        "Set font families and sizes for body text and code. Interface size scales the whole window.",
      )}
    >
      <div className="rounded-lg border border-border bg-canvas px-3.5 py-3">
        <SectionLabel>{tr("Preview")}</SectionLabel>
        <p className="mt-2 text-body text-fg">
          {tr("The quick brown fox jumps over the lazy dog.")}
        </p>
        <code className="mt-1 block font-mono code-text text-subtle">const answer = 42;</code>
      </div>
      <div className="mt-3 flex flex-col gap-3">
        <SettingCard
          label={tr("Text font family")}
          description={tr(
            "Applies to the interface, messages, and Markdown text. Code keeps its own font.",
          )}
        >
          <Select
            value={boot.settings.textFontFamily || "system"}
            options={TEXT_FONT_FAMILIES.map((entry) => ({
              value: entry.id,
              label: tr(entry.label),
            }))}
            onValueChange={(value) => void savePref({ textFontFamily: value })}
            ariaLabel={tr("Text font family")}
            disabled={busy}
            className="w-40"
          />
        </SettingCard>
        <SettingCard
          label={tr("Text size")}
          description={tr("Sets the size of messages, the prompt editor, and body text.")}
        >
          <Select
            value={String(boot.settings.textFontSize ?? 13.5)}
            options={TEXT_FONT_SIZES.map((size) => ({
              value: String(size),
              label: `${size} px`,
            }))}
            onValueChange={(value) => void savePref({ textFontSize: Number(value) })}
            ariaLabel={tr("Text size")}
            disabled={busy}
            className="w-40"
          />
        </SettingCard>
        <SettingCard
          label={tr("Code font family")}
          description={tr("Applies to code blocks, diffs, tool output, and previews.")}
        >
          <Select
            value={boot.settings.codeFontFamily || "system"}
            options={CODE_FONT_FAMILIES.map((entry) => ({
              value: entry.id,
              label: tr(entry.label),
            }))}
            onValueChange={(value) => void savePref({ codeFontFamily: value })}
            ariaLabel={tr("Code font family")}
            disabled={busy}
            className="w-40"
          />
        </SettingCard>
        <SettingCard
          label={tr("Code font size")}
          description={tr("Sets the size of code blocks, diffs, tool output, and previews.")}
        >
          <Select
            value={String(boot.settings.codeFontSize)}
            options={CODE_FONT_SIZES.map((size) => ({
              value: String(size),
              label: `${size} px`,
            }))}
            onValueChange={(value) => void savePref({ codeFontSize: Number(value) })}
            ariaLabel={tr("Code font size")}
            disabled={busy}
            className="w-40"
          />
        </SettingCard>
        <SettingCard
          label={tr("Interface size")}
          description={tr("Scales the whole window, including dialogs and controls.")}
        >
          <Select
            value={String(boot.settings.uiFontSize)}
            options={UI_SIZES.map((size) => ({
              value: String(size),
              label: `${Math.round((size / 14) * 100)}%`,
            }))}
            onValueChange={(value) => void savePref({ uiFontSize: Number(value) })}
            ariaLabel={tr("Interface size")}
            disabled={busy}
            className="w-40"
          />
        </SettingCard>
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
  pathDirty,
  onPathSaved,
}: {
  boot: Bootstrap;
  onReload: () => void | Promise<void>;
  pathDraft: string;
  onPathDraftChange: (value: string) => void;
  pathDirty: boolean;
  onPathSaved: (value: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);

  const piSource = (status: { source?: string; path?: string }) =>
    status.source === "bundled" ? tr("Bundled with PiS") : (status.path ?? "");

  const savePath = async (next = pathDraft) => {
    setBusy(true);
    try {
      const status = await api.setPiPath(next);
      onPathSaved(next);
      await onReload();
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
      onPathSaved("");
      await onReload();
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
      await onReload();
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
      <div className={settingCardSurface}>
        <label htmlFor="pi-executable-path" className="block text-label font-medium text-fg">
          {tr("pi executable path")}
        </label>
        <p className="mt-1 text-micro leading-5 text-faint">
          {tr("Leave the field empty to detect an installed pi automatically.")}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <TextInput
            id="pi-executable-path"
            value={pathDraft}
            onChange={(e) => onPathDraftChange(e.target.value)}
            placeholder={tr("Auto-detect pi")}
            aria-label={tr("pi executable")}
            className="min-w-48 flex-1 basis-56"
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
        {pathDirty ? (
          <p role="status" className="mt-2 text-micro leading-5 text-warning">
            {tr("This path is not saved yet. Click Use path to apply it.")}
          </p>
        ) : null}
      </div>
      <div className="mt-3 flex items-start gap-2.5 rounded-lg border border-border bg-canvas px-3.5 py-2.5">
        <span
          className={cn(
            "mt-1.5 size-1.5 shrink-0 rounded-full",
            boot.pi.checking
              ? "animate-pulse bg-faint"
              : boot.pi.compatible
                ? "bg-success"
                : boot.pi.found
                  ? "bg-danger"
                  : "bg-faint",
          )}
          aria-hidden="true"
        />
        <div className="min-w-0 text-label leading-5 text-subtle">
          <div className="font-medium text-fg">
            {boot.pi.checking
              ? tr("Looking for pi…")
              : boot.pi.found
                ? `pi ${boot.pi.version}`
                : tr("pi was not found")}
          </div>
          {boot.pi.found ? (
            <div className="mt-0.5 break-all font-mono text-micro text-faint">
              {piSource(boot.pi)}
            </div>
          ) : null}
        </div>
      </div>
      {boot.pi.error ? (
        <p className="mt-2 text-label leading-5 text-danger">{boot.pi.error}</p>
      ) : null}
    </FormSection>
  );
}

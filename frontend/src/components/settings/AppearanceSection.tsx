import { Check } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/cn";
import { t as tr } from "../../lib/i18n";
import type { Bootstrap, Palette, Theme } from "../../lib/types";
import { ConfirmDialog } from "../ConfirmDialog";
import { FormSection } from "../ui/form-section";
import { InfoTip } from "../ui/info-tip";
import { SectionLabel } from "../ui/section-label";
import { Select } from "../ui/select";
import { SwitchField } from "../ui/switch";
import { useSettingsSave } from "./useSettingsSave";

const PALETTES: { id: Palette; name: string; note: string }[] = [
  { id: "amber", name: "Amber", note: "Warm neutrals with an amber accent." },
  { id: "graphite", name: "Graphite", note: "Cool neutrals with a steel blue accent." },
  { id: "teal", name: "Teal", note: "Cool neutrals with a deep teal accent." },
  { id: "ink", name: "Ink", note: "Neutral grays with a quiet ink accent." },
];

export function AppearanceSection({
  boot,
  theme,
  palette,
  onTheme,
  onPalette,
  onReload,
}: {
  boot: Bootstrap;
  theme: Theme;
  palette: Palette;
  onTheme: (theme: Theme) => void;
  onPalette: (palette: Palette) => void;
  onReload: () => void;
}) {
  const { busy, savePref } = useSettingsSave(onReload);
  const [widgetConfirm, setWidgetConfirm] = useState(false);

  return (
    <>
      <FormSection
        title={tr("Appearance")}
        titleInfo={
          <InfoTip label={tr("About appearance")}>
            {tr("Choose the theme, color palette, interface language, and raw widget display.")}
          </InfoTip>
        }
      >
        <div className="flex flex-wrap gap-2">
          {(["system", "light", "dark"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => onTheme(option)}
              aria-pressed={theme === option}
              className={cn(
                "flex h-8 items-center gap-1.5 rounded-md border px-3.5 text-label capitalize transition-colors",
                theme === option
                  ? "border-brand bg-brand-soft text-brand-ink"
                  : "border-border text-subtle hover:bg-surface-2 hover:text-fg",
              )}
            >
              {theme === option ? <Check size={12} /> : null}
              {tr(option.charAt(0).toUpperCase() + option.slice(1))}
            </button>
          ))}
        </div>
        <div className="mt-4 border-t border-border pt-4">
          <SectionLabel>{tr("Palette")}</SectionLabel>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {PALETTES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                data-palette={entry.id}
                onClick={() => onPalette(entry.id)}
                aria-pressed={palette === entry.id}
                className={cn(
                  "overflow-hidden rounded-lg border text-left transition-colors",
                  palette === entry.id
                    ? "border-brand ring-1 ring-brand/30"
                    : "border-border hover:border-border-strong",
                )}
              >
                <span className="flex h-8 items-stretch" aria-hidden="true">
                  <span className="flex-1 bg-canvas" />
                  <span className="flex-1 bg-surface-2" />
                  <span className="w-5 bg-brand" />
                </span>
                <span className="flex items-center justify-between gap-2 bg-surface px-2.5 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-micro font-medium text-fg">
                      {tr(entry.name)}
                    </span>
                    <span className="block truncate text-micro text-faint">{tr(entry.note)}</span>
                  </span>
                  {palette === entry.id ? (
                    <Check size={11} className="shrink-0 text-brand-ink" />
                  ) : null}
                </span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-micro leading-5 text-faint">
            {tr("The palette applies in both light and dark mode.")}
          </p>
        </div>
        <label className="mt-3 flex items-center gap-2 text-label text-subtle">
          <span>{tr("Language")}</span>
          <Select
            value={
              boot.settings.language === "zh" || boot.settings.language === "en"
                ? boot.settings.language
                : "auto"
            }
            options={[
              { value: "auto", label: tr("Automatic") },
              { value: "en", label: "English" },
              { value: "zh", label: "中文" },
            ]}
            onValueChange={(value) => void savePref({ language: value })}
            ariaLabel={tr("Language")}
            disabled={busy}
            className="w-28"
          />
        </label>
        <p className="mt-2 text-micro leading-5 text-faint">
          {tr("Automatic follows the system language and falls back to English.")}
        </p>
        <SwitchField
          checked={boot.settings.showWidgets}
          disabled={busy}
          onCheckedChange={(checked) => {
            // A raw TUI widget can draw over the app or cause an error.
            // Enabling it is a deliberate second step.
            if (checked) {
              setWidgetConfirm(true);
              return;
            }
            void savePref({ showWidgets: false });
          }}
          label={tr("Show raw extension widgets")}
          description={tr(
            "Terminal widgets may not render here. They can overlap the app or break it.",
          )}
          ariaLabel={tr("Show raw extension widgets")}
          className="mt-4"
        />
      </FormSection>
      <ConfirmDialog
        open={widgetConfirm}
        onOpenChange={setWidgetConfirm}
        title={tr("Show raw extension widgets?")}
        message={tr(
          "These widgets are drawn for a terminal. In this window they may not render, may overlap the interface, or may break the app. You can turn them off again here.",
        )}
        confirmLabel={tr("Show widgets")}
        danger
        busy={busy}
        onConfirm={async () => {
          setWidgetConfirm(false);
          await savePref({ showWidgets: true });
        }}
      />
    </>
  );
}

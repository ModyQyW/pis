import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";

import { api } from "../../lib/api";
import { cn } from "../../lib/cn";
import { t as tr } from "../../lib/i18n";
import type { Bootstrap, Palette, Theme } from "../../lib/types";
import { ConfirmDialog } from "../ConfirmDialog";
import { FormSection } from "../ui/form-section";
import { InfoTip } from "../ui/info-tip";
import { SectionLabel } from "../ui/section-label";
import { Select } from "../ui/select";
import { SettingCard } from "../ui/setting-card";
import { SwitchField } from "../ui/switch";
import { useSettingsSave } from "./useSettingsSave";

const CHOICE_CARD =
  "overflow-hidden rounded-lg border text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]";

const PALETTES: { id: Palette; name: string; note: string }[] = [
  { id: "amber", name: "Amber", note: "Warm neutrals with an amber accent." },
  { id: "graphite", name: "Graphite", note: "Cool neutrals with a steel blue accent." },
  { id: "teal", name: "Teal", note: "Cool neutrals with a deep teal accent." },
  { id: "ink", name: "Ink", note: "Neutral grays with a quiet ink accent." },
  { id: "rose", name: "Rose", note: "Warm neutrals with a rose accent." },
  { id: "olive", name: "Olive", note: "Soft neutrals with an olive accent." },
  { id: "plum", name: "Plum", note: "Cool neutrals with a plum accent." },
  { id: "forest", name: "Forest", note: "Green-tinted neutrals with a forest accent." },
];

type ThemeOption = "system" | "light" | "dark";

const THEMES: {
  id: ThemeOption;
  icon: ComponentType<{ size?: number; className?: string }>;
}[] = [
  { id: "system", icon: Monitor },
  { id: "light", icon: Sun },
  { id: "dark", icon: Moon },
];

function ThemePreview({ mode, palette }: { mode: "light" | "dark"; palette: Palette }) {
  return (
    <span
      aria-hidden="true"
      data-palette={palette}
      className={cn(
        "flex min-w-0 flex-1 items-stretch gap-1.5 bg-canvas p-2",
        mode === "light" ? "preview-light" : "preview-dark",
      )}
    >
      <span className="flex w-1/3 flex-col gap-1 rounded-sm border border-border bg-surface p-1.5">
        <span className="h-1 w-2/3 rounded-full bg-brand" />
        <span className="h-1 w-full rounded-full bg-border-strong" />
        <span className="h-1 w-4/5 rounded-full bg-border" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-1 rounded-sm border border-border bg-surface p-1.5">
        <span className="h-1 w-1/2 rounded-full bg-fg/70" />
        <span className="h-1 w-5/6 rounded-full bg-faint/60" />
        <span className="mt-0.5 h-2 w-1/3 rounded-sm bg-brand" />
      </span>
    </span>
  );
}

export function AppearanceSection({
  boot,
  theme,
  palette,
  onTheme,
  onPalette,
  onReload,
  workspace,
}: {
  boot: Bootstrap;
  theme: Theme;
  palette: Palette;
  onTheme: (theme: Theme) => void;
  onPalette: (palette: Palette) => void;
  onReload: () => void;
  workspace?: string;
}) {
  const { busy, savePref } = useSettingsSave(onReload);
  const [widgetConfirm, setWidgetConfirm] = useState(false);
  const [repoTheme, setRepoTheme] = useState(false);
  const [repoPalette, setRepoPalette] = useState(false);
  useEffect(() => {
    if (!workspace) {
      setRepoTheme(false);
      setRepoPalette(false);
      return;
    }
    let alive = true;
    void api
      .effectiveSettings(workspace)
      .then((resolved) => {
        if (!alive) return;
        setRepoTheme(resolved.sources.theme === "repository");
        setRepoPalette(resolved.sources.palette === "repository");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [workspace]);
  const themeLabels: Record<ThemeOption, string> = {
    system: tr("System"),
    light: tr("Light"),
    dark: tr("Dark"),
  };

  return (
    <>
      <FormSection
        title={tr("Appearance")}
        titleInfo={
          <InfoTip label={tr("About appearance")}>
            {tr("Choose the theme, color palette, interface language, and raw widget display.")}
          </InfoTip>
        }
        description={tr("Choose the theme, palette, and language. Changes apply immediately.")}
      >
        <SectionLabel>{tr("Theme")}</SectionLabel>
        <div className="mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-2">
          {THEMES.map((option) => {
            const Icon = option.icon;
            const selected = theme === option.id;
            return (
              <button
                key={option.id}
                type="button"
                disabled={repoTheme}
                onClick={() => onTheme(option.id)}
                aria-pressed={selected}
                className={cn(
                  CHOICE_CARD,
                  repoTheme
                    ? "cursor-not-allowed opacity-50"
                    : selected
                      ? "border-brand ring-1 ring-brand/30"
                      : "border-border hover:border-border-strong",
                )}
              >
                <span className="flex h-14 overflow-hidden bg-surface-2" aria-hidden="true">
                  {option.id === "system" ? (
                    <>
                      <ThemePreview mode="light" palette={palette} />
                      <span className="w-px bg-border" />
                      <ThemePreview mode="dark" palette={palette} />
                    </>
                  ) : (
                    <ThemePreview mode={option.id} palette={palette} />
                  )}
                </span>
                <span className="flex items-center justify-between gap-2 border-t border-border bg-surface px-2.5 py-2">
                  <span className="flex min-w-0 items-center gap-2 text-label font-medium text-fg">
                    <Icon size={13} className="shrink-0 text-subtle" aria-hidden="true" />
                    <span className="truncate">{themeLabels[option.id]}</span>
                  </span>
                  {selected ? (
                    <Check size={12} className="shrink-0 text-brand-ink" aria-hidden="true" />
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
        {repoTheme ? (
          <p className="mt-2 text-micro leading-5 text-faint">
            {tr("A repository setting overrides this choice.")}
          </p>
        ) : null}

        <div className="mt-5">
          <SectionLabel>{tr("Palette")}</SectionLabel>
          <div className="mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-2">
            {PALETTES.map((entry) => {
              const selected = palette === entry.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  data-palette={entry.id}
                  disabled={repoPalette}
                  onClick={() => onPalette(entry.id)}
                  aria-pressed={selected}
                  className={cn(
                    CHOICE_CARD,
                    repoPalette
                      ? "cursor-not-allowed opacity-50"
                      : selected
                        ? "border-brand ring-1 ring-brand/30"
                        : "border-border hover:border-border-strong",
                  )}
                >
                  <span className="flex h-9 items-stretch" aria-hidden="true">
                    <span className="flex-1 bg-canvas" />
                    <span className="flex-1 bg-surface-2" />
                    <span className="w-6 bg-brand" />
                  </span>
                  <span className="flex items-center justify-between gap-2 border-t border-border bg-surface px-2.5 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-label font-medium text-fg">
                        {tr(entry.name)}
                      </span>
                      <span className="block truncate text-micro text-faint">{tr(entry.note)}</span>
                    </span>
                    {selected ? (
                      <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg">
                        <Check size={10} aria-hidden="true" />
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-micro leading-5 text-faint">
            {repoPalette
              ? tr("A repository setting overrides this choice.")
              : tr("The palette applies in both light and dark mode.")}
          </p>
        </div>

        <div className="mt-5 flex flex-col gap-3">
          <SettingCard
            label={tr("Language")}
            description={tr("Automatic follows the system language and falls back to English.")}
          >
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
              className="w-40"
            />
          </SettingCard>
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
          />
        </div>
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

import * as Dialog from "@/components/ui/dialog-compat";
import { useEffect, useMemo, useRef, useState } from "react";

import { t as tr } from "../lib/i18n";
import { platformName } from "../lib/format";
import type { Bootstrap, Palette, Theme } from "../lib/types";
import { ConfirmDialog } from "./ConfirmDialog";
import { PiConfigPanel, type PiConfigSection } from "./PiConfigDialog";
import { SettingsNav } from "./settings/SettingsNav";
import { SettingsSectionContent } from "./settings/SettingsContent";
import { SETTINGS_SECTIONS, categoryLabel } from "./settings/sections";
import { DialogHeader, DialogOverlay, DialogSurface } from "./ui/dialog-shell";

export function SettingsDialog({
  open,
  onOpenChange,
  boot,
  theme,
  onTheme,
  palette,
  onPalette,
  onReload,
  onLogin,
  onMCP,
  workspace,
  confirmedHash,
  onConfirmed,
  onManageRoots,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  boot: Bootstrap;
  theme: Theme;
  onTheme: (theme: Theme) => void;
  palette: Palette;
  onPalette: (palette: Palette) => void;
  onReload: () => void | Promise<void>;
  onLogin?: () => void;
  onMCP?: () => void;
  workspace?: string;
  confirmedHash: string;
  onConfirmed: (hash: string) => void;
  onManageRoots?: () => void;
}) {
  const [section, setSection] = useState("appearance");
  const [query, setQuery] = useState("");
  const [piMounted, setPiMounted] = useState(false);
  const [rulesDraft, setRulesDraft] = useState(boot.settings.permissions.rules ?? "");
  const bootPiPath = boot.settings.piPath ?? (boot.settings.piBundled ? "" : (boot.pi.path ?? ""));
  const [confirmedPiPath, setConfirmedPiPath] = useState(bootPiPath);
  const confirmedPiPathRef = useRef(bootPiPath);
  const [piPathDraft, setPiPathDraft] = useState(bootPiPath);
  const [pendingLeave, setPendingLeave] = useState<
    { kind: "close" } | { kind: "section"; section: string } | null
  >(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const piPathDirty = piPathDraft.trim() !== confirmedPiPath.trim();

  useEffect(() => {
    setRulesDraft(boot.settings.permissions.rules ?? "");
  }, [boot.settings.permissions.rules]);

  useEffect(() => {
    const previous = confirmedPiPathRef.current;
    confirmedPiPathRef.current = bootPiPath;
    setConfirmedPiPath(bootPiPath);
    setPiPathDraft((draft) => (draft.trim() === previous.trim() ? bootPiPath : draft));
  }, [bootPiPath]);

  const confirmPiPath = (value: string) => {
    const next = value.trim();
    confirmedPiPathRef.current = next;
    setConfirmedPiPath(next);
    setPiPathDraft(next);
  };

  const requestSection = (next: string) => {
    if (next === section) return;
    if (piPathDirty) {
      setPendingLeave({ kind: "section", section: next });
      return;
    }
    setSection(next);
  };

  const handleOpenChange = (next: boolean) => {
    if (!next && piPathDirty) {
      setPendingLeave({ kind: "close" });
      return;
    }
    onOpenChange(next);
  };

  const discardPiPathChange = () => {
    const pending = pendingLeave;
    setPendingLeave(null);
    setPiPathDraft(confirmedPiPath);
    if (!pending) return;
    if (pending.kind === "close") {
      onOpenChange(false);
    } else {
      setSection(pending.section);
    }
  };

  const active = SETTINGS_SECTIONS.find((entry) => entry.id === section) ?? SETTINGS_SECTIONS[0]!;
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return SETTINGS_SECTIONS;
    return SETTINGS_SECTIONS.filter((entry) =>
      [entry.label, categoryLabel(entry.category), ...entry.keywords].some((text) =>
        `${text} ${tr(text)}`.toLowerCase().includes(term),
      ),
    );
    // The translation lookup reads the active locale through tr.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, boot.settings.language]);

  useEffect(() => {
    if (open) {
      setSection("appearance");
      setQuery("");
      setPiMounted(false);
      setPendingLeave(null);
      setPiPathDraft(confirmedPiPathRef.current);
    }
  }, [open]);

  useEffect(() => {
    if (active.source === "pi") setPiMounted(true);
  }, [active.source]);

  useEffect(() => {
    const [first] = filtered;
    if (piPathDirty) return;
    if (query.trim() && first && !filtered.some((entry) => entry.id === section)) {
      setSection(first.id);
    }
  }, [query, filtered, section, piPathDirty]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [section]);

  const docsBase = boot.locale === "zh" ? "https://pis.modyqyw.top/zh" : "https://pis.modyqyw.top";

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface width="xl" className="h-[min(760px,calc(100dvh_-_64px))]">
          <DialogHeader
            title={tr("Settings")}
            description={`PiS ${boot.appVersion} · ${platformName(boot.platform)}`}
            closeLabel={tr("Close settings")}
          />
          <div className="flex min-h-0 flex-1">
            <SettingsNav
              query={query}
              onQueryChange={setQuery}
              sections={filtered}
              section={section}
              onSelect={requestSection}
            />
            <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto scroll-thin px-6 py-5">
              {filtered.length === 0 ? (
                <div className="py-12 text-center text-label text-faint">
                  {tr("No settings match")}
                </div>
              ) : (
                <SettingsSectionContent
                  section={section}
                  boot={boot}
                  theme={theme}
                  onTheme={onTheme}
                  palette={palette}
                  onPalette={onPalette}
                  onReload={onReload}
                  workspace={workspace}
                  onManageRoots={onManageRoots}
                  docsBase={docsBase}
                  rulesDraft={rulesDraft}
                  onRulesDraftChange={setRulesDraft}
                  piPathDraft={piPathDraft}
                  onPiPathDraftChange={setPiPathDraft}
                  piPathDirty={piPathDirty}
                  onPiPathSaved={confirmPiPath}
                />
              )}
              {piMounted ? (
                <div className={active.source === "pi" && filtered.length > 0 ? "" : "hidden"}>
                  <p className="mb-4 text-label leading-5 text-faint">
                    {tr(
                      "These controls read and write pi's own settings. The file paths are shown below.",
                    )}
                  </p>
                  <PiConfigPanel
                    workspace={workspace}
                    confirmedHash={confirmedHash}
                    onConfirmed={onConfirmed}
                    onOpenMCP={onMCP}
                    onLogin={onLogin}
                    embedded
                    onReload={onReload}
                    section={active.source === "pi" ? (active.id as PiConfigSection) : "defaults"}
                  />
                </div>
              ) : null}
            </div>
          </div>
          <ConfirmDialog
            open={pendingLeave !== null}
            onOpenChange={(next) => {
              if (!next) setPendingLeave(null);
            }}
            title={tr("Discard pi path change?")}
            message={tr(
              "You changed the pi executable path but did not click Use path. The new path is not saved.",
            )}
            confirmLabel={tr("Discard")}
            cancelLabel={tr("Keep editing")}
            danger
            onConfirm={discardPiPathChange}
          />
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

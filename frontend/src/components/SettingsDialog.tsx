import * as Dialog from "@/components/ui/dialog-compat";
import {
  Check,
  Clipboard,
  Download,
  ExternalLink,
  FolderOpen,
  Info,
  RefreshCw,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "../lib/toast";

import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { platformName } from "../lib/format";
import { formatCombo } from "../lib/keybindings";
import { t as tr } from "../lib/i18n";
import type { Bootstrap, Diagnostics, Palette, Theme } from "../lib/types";
import type { SurfacePackage, UpdateStatus } from "../mygo";
import { ConfirmDialog } from "./ConfirmDialog";
import { DialogHeader, DialogOverlay, DialogSurface } from "./ui/dialog-shell";
import { CheckboxField } from "./ui/checkbox";
import { FormSection } from "./ui/form-section";
import { Textarea } from "./ui/field";
import { MemorySettings } from "./MemorySettings";
import { PiConfigPanel, type PiConfigSection } from "./PiConfigDialog";
import { RepositorySettings } from "./RepositorySettings";
import { RolesSettings } from "./RolesSettings";
import { UsageSettings } from "./UsageSettings";
import { WorkflowSettings, type WorkflowSection } from "./WorkflowSettings";
import { SectionLabel } from "./ui/section-label";
import { Select } from "./ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const CODE_FONT_SIZES = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const UI_SIZES = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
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

type SettingsSection = {
  id: string;
  group: "general" | "pi";
  label: string;
  keywords: string[];
};

const SECTIONS: SettingsSection[] = [
  {
    id: "appearance",
    group: "general",
    label: "Appearance",
    keywords: [
      "Theme",
      "System",
      "Light",
      "Dark",
      "Palette",
      "Amber",
      "Graphite",
      "Teal",
      "Ink",
      "Language",
      "Show raw extension widgets",
    ],
  },
  {
    id: "repository",
    group: "general",
    label: "Repository settings",
    keywords: [
      "repository",
      "project settings",
      ".pis/settings.json",
      "effective",
      "override",
      "workspace roots",
    ],
  },
  {
    id: "notifications",
    group: "general",
    label: "Notifications",
    keywords: ["Desktop notifications", "Test notification", "background run"],
  },
  {
    id: "text",
    group: "general",
    label: "Text and input",
    keywords: ["Code font size", "Interface size", "Send on Enter"],
  },
  {
    id: "executable",
    group: "general",
    label: "pi executable",
    keywords: ["pi path", "Use path", "Check", "Auto-detect pi", "version"],
  },
  {
    id: "approvals",
    group: "general",
    label: "Approvals",
    keywords: [
      "Smart",
      "Ask all",
      "Allow all",
      "Approval source",
      "cc-safety-net",
      "permissions",
      "Rules",
      "Saved grants",
      "Always allow",
    ],
  },
  {
    id: "plan",
    group: "general",
    label: "Plan mode",
    keywords: ["Plan", "plannotator", "pi-plan-mode", "planning extension"],
  },
  {
    id: "goal",
    group: "general",
    label: "Goal",
    keywords: ["Goal", "pi-goal-x", "pi-codex-goal", "objective"],
  },
  {
    id: "prewalk",
    group: "general",
    label: "Prewalk",
    keywords: [
      "Prewalk",
      "planning model",
      "first edit",
      "model switch",
      "Switch model after the first edit",
      "Target model or role",
      "Save prewalk",
    ],
  },
  {
    id: "advisor",
    group: "general",
    label: "Advisor",
    keywords: [
      "Advisor",
      "reviewer model",
      "watch",
      "turn",
      "Run an advisor model",
      "Advisor role",
      "When to review",
      "Review every N turns",
      "What to watch",
      "Save advisor",
    ],
  },
  {
    id: "voice",
    group: "general",
    label: "Voice",
    keywords: [
      "Voice",
      "dictation",
      "speech",
      "microphone",
      "shortcut",
      "Enable dictation and spoken replies",
      "Dictation shortcut",
      "Speech voice",
      "Speak assistant replies",
      "Save voice",
    ],
  },
  {
    id: "compaction",
    group: "general",
    label: "Compaction",
    keywords: [
      "Compaction",
      "threshold",
      "context",
      "mid-turn",
      "handoff",
      "Compact at token threshold",
      "Check the threshold after each tool call",
      "Save compaction",
    ],
  },
  {
    id: "streamRules",
    group: "general",
    label: "Stream rules",
    keywords: [
      "Stream rules",
      "ttsr",
      "pattern",
      "block",
      "remind",
      "drift",
      "Add rule",
      "Save stream rules",
      "Rule name",
      "Rule scope",
      "Rule action",
      "Rule pattern",
      "Rule message",
      "Correction for the model",
    ],
  },
  {
    id: "keybindings",
    group: "general",
    label: "Keybindings",
    keywords: [
      "Keybindings",
      "shortcuts",
      "keyboard",
      "vim",
      "normal mode",
      "Vim keys in the prompt (Esc for normal mode)",
      "Reset defaults",
      "Save keybindings",
    ],
  },
  {
    id: "profiles",
    group: "general",
    label: "Profiles",
    keywords: [
      "Profiles",
      "agent folder",
      "sessions",
      "credentials",
      "switch",
      "New profile name",
      "Create and switch",
      "Switch",
    ],
  },
  {
    id: "roles",
    group: "general",
    label: "Models and roles",
    keywords: [
      "default",
      "smol",
      "slow",
      "vision",
      "plan",
      "review",
      "fallback",
      "preset",
      "model role",
    ],
  },
  {
    id: "usage",
    group: "general",
    label: "Usage and spend",
    keywords: ["cost", "spend cap", "usage", "tokens", "today", "budget"],
  },
  {
    id: "memory",
    group: "general",
    label: "Memory",
    keywords: ["memory", "remember", "notes", "pinned", "forget", "backend"],
  },
  {
    id: "web",
    group: "general",
    label: "Web access",
    keywords: ["Web", "fetch", "search", "DuckDuckGo", "document", "PDF", "Office", "URL"],
  },
  {
    id: "sandbox",
    group: "general",
    label: "Sandbox",
    keywords: ["Sandbox", "sandbox-exec", "bubblewrap", "bwrap", "write boundary", "isolation"],
  },
  {
    id: "computer",
    group: "general",
    label: "Computer control",
    keywords: [
      "Desktop",
      "pi-computer-use",
      "@amaster.ai/pi-computer-use",
      "@nredd/pi-computer-use",
      "screen",
    ],
  },
  {
    id: "browser",
    group: "general",
    label: "Browser control",
    keywords: ["Browser", "pi-browser-use", "pi-browser-use-lite", "chrome", "CDP"],
  },
  {
    id: "updates",
    group: "general",
    label: "Updates",
    keywords: [
      "GitHub Releases",
      "Check for updates…",
      "Download update",
      "Automatic checks",
      "Check interval",
    ],
  },
  {
    id: "diagnostics",
    group: "general",
    label: "Diagnostics",
    keywords: ["Copy report", "Reveal data folder", "paths"],
  },
  {
    id: "defaults",
    group: "pi",
    label: "Defaults",
    keywords: ["Default provider", "Default model", "Thinking level", "Automatic", "Save defaults"],
  },
  {
    id: "models",
    group: "pi",
    label: "Models and providers",
    keywords: [
      "API key",
      "Base URL",
      "Add provider",
      "Sign in",
      "login",
      "credentials",
      "models.json",
    ],
  },
  {
    id: "skills",
    group: "pi",
    label: "Skills",
    keywords: ["Add skill path", "settings.json"],
  },
  {
    id: "extensions",
    group: "pi",
    label: "Extensions",
    keywords: ["Add package", "Add extension path", "Pi packages"],
  },
  { id: "mcp", group: "pi", label: "MCP servers", keywords: ["mcp.json"] },
];

const PALETTES: { id: Palette; name: string; note: string }[] = [
  { id: "amber", name: "Amber", note: "Warm neutrals with an amber accent." },
  { id: "graphite", name: "Graphite", note: "Cool neutrals with a steel blue accent." },
  { id: "teal", name: "Teal", note: "Cool neutrals with a deep teal accent." },
  { id: "ink", name: "Ink", note: "Neutral grays with a quiet ink accent." },
];

/** Package documentation for a detected guard. */
const GUARD_LINKS: Record<string, string> = {
  "cc-safety-net": "https://github.com/kenryu42/cc-safety-net",
  "pi-permission-system":
    "https://github.com/gotgenes/pi-packages/tree/main/packages/pi-permission-system",
  "@juicesharp/rpiv-permissions": "https://github.com/juicesharp/rpiv-mono",
  "pi-sandbox": "https://github.com/carderne/pi-sandbox",
  "pi-agent-sandbox": "https://github.com/anonx3247/pi-agent-sandbox",
  "pi-deltabox": "https://github.com/delta-box/deltabox-lite",
};

/** Package documentation for a detected computer or browser package. */
const SURFACE_LINKS: Record<string, string> = {
  "computer-amaster": "https://github.com/TGYD-helige/pi/tree/master/packages/pi-computer-use",
  "computer-nredd": "https://github.com/nredd/pi-harness/tree/main/packages/computer-use",
  "browser-amaster": "https://github.com/TGYD-helige/pi/tree/master/packages/pi-browser-use",
  "browser-pi": "https://github.com/AndrewM-F/pi-browser-use",
  "browser-lite":
    "https://github.com/setwhite/pi-extensions/tree/main/packages/pi-browser-use-lite",
};

/** The known packages of one control surface, in display order. */
const COMPUTER_PACKAGES = [
  ["computer-amaster", "@amaster.ai/pi-computer-use"],
  ["computer-nredd", "@nredd/pi-computer-use"],
] as const;

const BROWSER_PACKAGES = [
  ["browser-amaster", "@amaster.ai/pi-browser-use"],
  ["browser-pi", "pi-browser-use"],
  ["browser-lite", "pi-browser-use-lite"],
] as const;

/** Package documentation for a detected goal extension. */
const GOAL_LINKS: Record<string, string> = {
  "pi-goal-x": "https://github.com/tmonk/pi-goal-x",
  "pi-codex-goal": "https://github.com/fitchmultz/pi-codex-goal",
};

/** One selectable guard implementation with its state and documentation. */
function SourceOption({
  title,
  badge,
  note,
  selected,
  disabled,
  checkable = true,
  href,
  onSelect,
}: {
  title: string;
  badge: string;
  note: string;
  selected: boolean;
  disabled?: boolean;
  checkable?: boolean;
  href?: string;
  onSelect?: () => void;
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-2.5 rounded-lg border px-3 py-2.5",
        selected ? "border-brand/40 bg-brand-soft" : "border-border",
        disabled && "opacity-60",
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        disabled={disabled || !checkable}
        aria-pressed={checkable ? selected : undefined}
        className="flex min-w-0 flex-1 items-start gap-2.5 text-left disabled:cursor-default"
      >
        <span
          aria-hidden="true"
          className={cn(
            "mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border",
            selected
              ? "border-brand bg-brand text-brand-fg"
              : checkable
                ? "border-control"
                : "border-dashed border-control",
          )}
        >
          {selected && checkable ? <Check size={9} strokeWidth={3} /> : null}
        </span>
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className={cn("text-label font-medium", selected ? "text-brand-ink" : "text-fg")}>
              {title}
            </span>
            <span className="rounded-full border border-border px-1.5 text-micro leading-4 text-faint">
              {badge}
            </span>
          </span>
          <span className="mt-0.5 block text-micro leading-4 text-faint">{note}</span>
        </span>
      </button>
      {href ? (
        <Tooltip>
          <TooltipTrigger
            onClick={() => void api.openExternal(href)}
            aria-label={tr("Open documentation")}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-faint hover:bg-surface-3 hover:text-fg"
          >
            <ExternalLink size={12} />
          </TooltipTrigger>
          <TooltipContent>{tr("Open documentation")}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}

/** One control surface: PiS's guard plus the known packages for it. */
function SurfaceSection({
  title,
  description,
  items,
  installed,
  guardActive,
  guardNote,
  warning,
  docsHref,
}: {
  title: string;
  description: string;
  items: readonly (readonly [string, string])[];
  installed: SurfacePackage[];
  guardActive: boolean;
  guardNote: string;
  warning?: string;
  docsHref: string;
}) {
  return (
    <FormSection title={title} description={description}>
      {warning ? (
        <p className="mb-2 flex items-start gap-2 rounded-md border border-warning/25 bg-warning/5 px-2 py-1.5 text-micro leading-4 text-warning">
          <TriangleAlert size={12} className="mt-px shrink-0" aria-hidden="true" />
          <span>{warning}</span>
        </p>
      ) : null}
      <SectionLabel>{tr("Active source")}</SectionLabel>
      <div className="mt-1.5 flex flex-col gap-1.5">
        <SourceOption
          title={tr("PiS guard")}
          badge={guardActive ? tr("Active") : tr("Off")}
          selected={guardActive}
          checkable={false}
          note={guardNote}
          href={docsHref}
        />
        {items.map(([mode, name]) => {
          const pkg = installed.find((item) => item.mode === mode);
          return (
            <SourceOption
              key={mode}
              title={name}
              badge={pkg ? tr("Installed") : tr("Not installed")}
              selected={false}
              checkable={false}
              note={
                pkg
                  ? tr("Installed · {source}", { source: pkg.source })
                  : tr(
                      "Not installed. Install the package with pi, then reload the pi configuration.",
                    )
              }
              href={SURFACE_LINKS[mode]}
            />
          );
        })}
      </div>
      <p className="mt-2 flex items-start gap-2 text-micro leading-4 text-faint">
        <Info size={12} className="mt-px shrink-0" aria-hidden="true" />
        <span>
          {tr("PiS cannot switch an installed package off. Removing a package needs pi remove.")}
        </span>
      </p>
    </FormSection>
  );
}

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
  onReload: () => void;
  onLogin?: () => void;
  onMCP?: () => void;
  workspace?: string;
  confirmedHash: string;
  onConfirmed: (hash: string) => void;
  onManageRoots?: () => void;
}) {
  const [path, setPath] = useState(
    boot.settings.piPath ?? (boot.settings.piBundled ? "" : (boot.pi.path ?? "")),
  );
  const [rules, setRules] = useState(boot.settings.permissions.rules ?? "");
  const [diag, setDiag] = useState<Diagnostics | null>(null);
  const [busy, setBusy] = useState(false);
  const [bundleBusy, setBundleBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [section, setSection] = useState("appearance");
  const [query, setQuery] = useState("");
  const [piMounted, setPiMounted] = useState(false);
  const [widgetConfirm, setWidgetConfirm] = useState(false);
  const [sandboxConfirm, setSandboxConfirm] = useState(false);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [downloading, setDownloading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const active = SECTIONS.find((entry) => entry.id === section) ?? SECTIONS[0]!;
  // Only an approval package replaces PiS's own prompts; a sandbox can sit
  // next to them.
  const detected = boot.guard.detected ?? [];
  const approvals = detected.filter((pkg) => pkg.kind === "approval").map((pkg) => pkg.name);
  const sandboxes = detected.filter((pkg) => pkg.kind === "sandbox").map((pkg) => pkg.name);
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return SECTIONS;
    return SECTIONS.filter((entry) =>
      [entry.label, ...entry.keywords].some((text) =>
        `${text} ${tr(text)}`.toLowerCase().includes(term),
      ),
    );
  }, [query, boot.settings.language]);

  useEffect(() => {
    if (open) {
      setSection("appearance");
      setQuery("");
      setPiMounted(false);
    }
  }, [open]);

  useEffect(() => {
    if (active.group === "pi") setPiMounted(true);
  }, [active.group]);

  useEffect(() => {
    const [first] = filtered;
    if (query.trim() && first && !filtered.some((entry) => entry.id === section)) {
      setSection(first.id);
    }
  }, [query, filtered, section]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [section]);

  useEffect(() => {
    setPath(boot.settings.piPath ?? (boot.settings.piBundled ? "" : (boot.pi.path ?? "")));
  }, [boot.settings.piPath, boot.settings.piBundled, boot.pi.path]);

  useEffect(() => {
    setRules(boot.settings.permissions.rules ?? "");
  }, [boot.settings.permissions.rules]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    api
      .diagnostics()
      .then((d) => {
        if (alive) setDiag(d);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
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
  }, [open, section]);

  const piSource = (status: { source?: string; path?: string }) =>
    status.source === "bundled" ? tr("Bundled with PiS") : (status.path ?? "");

  const savePath = async (next = path) => {
    setBusy(true);
    try {
      const status = await api.setPiPath(next);
      setPath(next);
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
      setPath("");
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

  const toggleWidgets = async (checked: boolean) => {
    setBusy(true);
    try {
      await api.setPreferences({ showWidgets: checked });
      onReload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleSandbox = async (checked: boolean) => {
    setBusy(true);
    try {
      await api.setPreferences({ sandbox: checked });
      onReload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const docsBase = boot.locale === "zh" ? "https://pis.modyqyw.top/zh" : "https://pis.modyqyw.top";

  const savePref = async (p: Parameters<typeof api.setPreferences>[0]): Promise<boolean> => {
    setBusy(true);
    try {
      await api.setPreferences(p);
      onReload();
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveRules = async () => {
    setBusy(true);
    try {
      await api.setPreferences({ rules });
      onReload();
      toast.success(tr("Rules saved"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const clearGrants = async () => {
    setBusy(true);
    try {
      await api.clearPermissionGrants();
      onReload();
      toast.success(tr("Saved grants cleared"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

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
    <>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <DialogOverlay />
          <DialogSurface width="xl" className="h-[min(760px,calc(100dvh-64px))]">
            <DialogHeader
              title={tr("Settings")}
              description={`PiS ${boot.appVersion} · ${platformName(boot.platform)}`}
              closeLabel={tr("Close settings")}
            />

            <div className="flex min-h-0 flex-1">
              <nav className="flex w-52 shrink-0 flex-col border-r border-border">
                <div className="p-3">
                  <div className="relative h-8">
                    <Search
                      size={13}
                      className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint"
                    />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={tr("Search settings…")}
                      aria-label={tr("Search settings…")}
                      className="h-8 w-full rounded-md border border-control bg-canvas pl-7 pr-7 text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
                    />
                    {query ? (
                      <button
                        type="button"
                        onClick={() => setQuery("")}
                        aria-label={tr("Clear search")}
                        className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-faint hover:bg-surface-2 hover:text-fg"
                      >
                        <X size={11} />
                      </button>
                    ) : null}
                  </div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-2 pb-3">
                  {(["general", "pi"] as const).map((group) => {
                    const entries = filtered.filter((entry) => entry.group === group);
                    if (entries.length === 0) return null;
                    return (
                      <div key={group} className="mb-3">
                        <SectionLabel className="px-2 pb-1">
                          {tr(group === "general" ? "General" : "Pi configuration")}
                        </SectionLabel>
                        <ul className="space-y-0.5">
                          {entries.map((entry) => (
                            <li key={entry.id}>
                              <button
                                type="button"
                                onClick={() => setSection(entry.id)}
                                aria-pressed={entry.id === section}
                                className={cn(
                                  "flex w-full items-center rounded-md px-2 py-1.5 text-left text-label transition-colors",
                                  entry.id === section
                                    ? "bg-surface-2 font-medium text-fg"
                                    : "text-subtle hover:bg-surface-2 hover:text-fg",
                                )}
                              >
                                <span className="truncate">{tr(entry.label)}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                  {filtered.length === 0 ? (
                    <p className="px-2 py-3 text-label leading-4 text-faint">
                      {tr("No settings match")}
                    </p>
                  ) : null}
                </div>
              </nav>

              <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 py-4">
                {filtered.length === 0 ? (
                  <div className="py-12 text-center text-label text-faint">
                    {tr("No settings match")}
                  </div>
                ) : (
                  <>
                    {section === "appearance" ? (
                      <FormSection title={tr("Appearance")}>
                        <div className="flex gap-1.5">
                          {(["system", "light", "dark"] as const).map((option) => (
                            <button
                              key={option}
                              type="button"
                              onClick={() => onTheme(option)}
                              aria-pressed={theme === option}
                              className={cn(
                                "flex h-8 items-center gap-1.5 rounded-md border px-3 text-label capitalize transition-colors",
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
                        <div className="mt-3 border-t border-border pt-3">
                          <SectionLabel>{tr("Palette")}</SectionLabel>
                          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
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
                                <span className="flex items-center justify-between gap-2 bg-surface px-2 py-1.5">
                                  <span className="min-w-0">
                                    <span className="block truncate text-micro font-medium text-fg">
                                      {tr(entry.name)}
                                    </span>
                                    <span className="block truncate text-micro text-faint">
                                      {tr(entry.note)}
                                    </span>
                                  </span>
                                  {palette === entry.id ? (
                                    <Check size={11} className="shrink-0 text-brand-ink" />
                                  ) : null}
                                </span>
                              </button>
                            ))}
                          </div>
                          <p className="mt-1.5 text-micro leading-4 text-faint">
                            {tr("The palette applies in both light and dark mode.")}
                          </p>
                        </div>
                        <label className="mt-2.5 flex items-center gap-2 text-label text-subtle">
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
                            onValueChange={async (value) => {
                              setBusy(true);
                              try {
                                await api.setPreferences({ language: value });
                                onReload();
                              } finally {
                                setBusy(false);
                              }
                            }}
                            ariaLabel={tr("Language")}
                            className="w-28"
                          />
                        </label>
                        <p className="mt-1.5 text-micro leading-4 text-faint">
                          {tr("Automatic follows the system language and falls back to English.")}
                        </p>
                        <CheckboxField
                          checked={boot.settings.showWidgets}
                          onCheckedChange={(checked) => {
                            // A raw TUI widget can draw over the app or throw.
                            // Enabling it is a deliberate second step.
                            if (checked) {
                              setWidgetConfirm(true);
                              return;
                            }
                            void toggleWidgets(false);
                          }}
                          className="mt-2.5 flex items-start gap-2 text-label leading-4 text-subtle"
                          checkboxClassName="mt-0.5"
                          ariaLabel={tr("Show raw extension widgets")}
                        >
                          <span>
                            {tr("Show raw extension widgets")}
                            <span className="block text-micro text-faint">
                              {tr(
                                "Terminal widgets may not render here. They can overlap the app or break it.",
                              )}
                            </span>
                          </span>
                        </CheckboxField>
                      </FormSection>
                    ) : null}

                    {section === "notifications" ? (
                      <FormSection
                        title={tr("Notifications")}
                        description={tr(
                          "Notifications appear when background work finishes. PiS never sends prompts or credentials.",
                        )}
                      >
                        <CheckboxField
                          checked={boot.settings.notifications}
                          onCheckedChange={async (checked) => {
                            setBusy(true);
                            try {
                              await api.setPreferences({ notifications: checked });
                              onReload();
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="flex items-start gap-2 text-label leading-4 text-subtle"
                          checkboxClassName="mt-0.5"
                          ariaLabel={tr("Desktop notifications")}
                        >
                          <span>
                            {tr("Desktop notifications")}
                            <span className="block text-micro text-faint">
                              {tr(
                                "Notify when a background run finishes. The setting is off if the system does not allow notifications.",
                              )}
                            </span>
                          </span>
                        </CheckboxField>
                        <button
                          type="button"
                          disabled={busy || !boot.settings.notifications}
                          onClick={async () => {
                            try {
                              await api.notify("test", "PiS", "Notifications are working.");
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : String(err));
                            }
                          }}
                          className="mt-2 h-7 rounded-md border border-control px-2.5 text-micro text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-40"
                        >
                          {tr("Test notification")}
                        </button>
                      </FormSection>
                    ) : null}

                    {section === "text" ? (
                      <FormSection
                        title={tr("Text and input")}
                        description={tr(
                          "Code size covers Markdown code blocks, diffs, tool output, and previews. Interface size scales the whole window.",
                        )}
                      >
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-label text-subtle">
                          <label className="flex items-center gap-2">
                            <span>{tr("Code font size")}</span>
                            <Select
                              value={String(boot.settings.codeFontSize)}
                              options={CODE_FONT_SIZES.map((size) => ({
                                value: String(size),
                                label: `${size}px`,
                              }))}
                              onValueChange={(value) =>
                                void savePref({ codeFontSize: Number(value) })
                              }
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
                              onValueChange={(value) =>
                                void savePref({ uiFontSize: Number(value) })
                              }
                              ariaLabel={tr("Interface size")}
                              disabled={busy}
                              className="w-24"
                            />
                          </label>
                          <CheckboxField
                            checked={boot.settings.sendOnEnter}
                            disabled={busy}
                            onCheckedChange={(checked) => void savePref({ sendOnEnter: checked })}
                            className="flex items-start gap-2 leading-4"
                            checkboxClassName="mt-0.5"
                            ariaLabel={tr("Send on Enter")}
                          >
                            <span>
                              {tr("Send on Enter")}
                              <span className="block text-micro text-faint">
                                {tr("{combo} sends and Enter adds a line.", {
                                  combo: formatCombo("Mod+Enter"),
                                })}
                              </span>
                            </span>
                          </CheckboxField>
                        </div>
                      </FormSection>
                    ) : null}

                    {section === "executable" ? (
                      <FormSection
                        title={tr("pi executable")}
                        description={tr(
                          "PiS uses a compatible installed pi. Without one, it uses the bundled copy.",
                        )}
                      >
                        <div className="flex gap-2">
                          <input
                            value={path}
                            onChange={(e) => setPath(e.target.value)}
                            placeholder={tr("Auto-detect pi")}
                            className="h-8 min-w-0 flex-1 rounded-md border border-control bg-canvas px-2.5 text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
                            spellCheck={false}
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void savePath()}
                            className="h-8 rounded-md border border-control px-3 text-label text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-50"
                          >
                            {tr("Use path")}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void useBuiltin()}
                            className="h-8 rounded-md border border-control px-3 text-label text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-50"
                          >
                            {tr("Use built-in")}
                          </button>
                          <button
                            type="button"
                            disabled={busy || checking}
                            onClick={check}
                            className="flex h-8 items-center gap-1.5 rounded-md border border-control px-3 text-label text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-50"
                          >
                            <RefreshCw size={12} className={checking ? "animate-spin" : ""} />
                            {tr("Check")}
                          </button>
                        </div>
                        <div className="mt-2 flex items-center gap-2 text-label text-faint">
                          <span
                            className={cn(
                              "size-1.5 rounded-full",
                              boot.pi.compatible
                                ? "bg-success"
                                : boot.pi.found
                                  ? "bg-danger"
                                  : "bg-faint",
                            )}
                          />
                          {boot.pi.checking
                            ? tr("Looking for pi…")
                            : boot.pi.found
                              ? `pi ${boot.pi.version} · ${piSource(boot.pi)}`
                              : tr("pi was not found")}
                        </div>
                        {boot.pi.error ? (
                          <p className="mt-1.5 text-label leading-4 text-danger">{boot.pi.error}</p>
                        ) : null}
                      </FormSection>
                    ) : null}

                    {section === "approvals" ? (
                      <FormSection
                        title={tr("Approvals")}
                        description={tr(
                          "PiS can ask before a destructive command, a sensitive or protected read, or a change outside the project.",
                        )}
                      >
                        <SectionLabel>{tr("Approval source")}</SectionLabel>
                        <div className="mt-1.5 flex flex-col gap-1.5">
                          <SourceOption
                            title={tr("PiS built-in")}
                            badge={boot.guard.active ? tr("Active") : tr("Off")}
                            selected={boot.guard.active}
                            disabled={busy}
                            note={tr(
                              boot.settings.permissions.policy === "ask"
                                ? "Every tool call asks."
                                : "Smart flags destructive commands, sensitive and protected reads, and changes outside the project. A rule check, not a sandbox.",
                            )}
                            href={`${docsBase}/guide/approvals`}
                            onSelect={() =>
                              void savePref({
                                policy:
                                  boot.settings.permissions.policy === "allow"
                                    ? "smart"
                                    : boot.settings.permissions.policy,
                                guardDisabled: false,
                                guardForce: true,
                              })
                            }
                          />
                          {approvals.map((name) => {
                            const asking =
                              !boot.guard.active && boot.settings.permissions.policy !== "allow";
                            return (
                              <SourceOption
                                key={name}
                                title={name}
                                badge={tr("Installed")}
                                selected={asking}
                                disabled={busy}
                                note={
                                  asking
                                    ? tr("Decides each tool call while PiS approvals are off.")
                                    : tr("Installed. Inactive while PiS approvals are on.")
                                }
                                href={GUARD_LINKS[name]}
                                onSelect={() =>
                                  void savePref({ guardDisabled: true, guardForce: false })
                                }
                              />
                            );
                          })}
                          <SourceOption
                            title={tr("Allow all")}
                            badge={
                              boot.settings.permissions.policy === "allow"
                                ? tr("Active")
                                : tr("Off")
                            }
                            selected={boot.settings.permissions.policy === "allow"}
                            disabled={busy}
                            note={tr("No prompts. Built-in approvals stay off.")}
                            onSelect={() =>
                              void savePref({
                                policy: "allow",
                                guardDisabled: true,
                                guardForce: false,
                              })
                            }
                          />
                        </div>

                        {boot.conflicts && boot.conflicts.length > 0 ? (
                          <div className="mt-3 rounded-lg border border-warning/30 bg-warning/5 p-2.5">
                            <p className="text-label leading-5 text-warning">
                              {tr(
                                "Two active packages declare the same tools. pi cannot load both.",
                              )}
                            </p>
                            <div className="mt-2 space-y-2">
                              {boot.conflicts.map((conflict) => (
                                <div key={conflict.sources.join("|")}>
                                  <p className="font-mono text-micro leading-4 text-subtle">
                                    {conflict.tools.join(", ")}
                                  </p>
                                  <div className="mt-1 flex flex-wrap gap-1.5">
                                    {conflict.sources.map((source) => (
                                      <button
                                        key={source}
                                        type="button"
                                        disabled={busy}
                                        onClick={() => {
                                          setBusy(true);
                                          void api
                                            .disableGuardPackage(workspace ?? "", source)
                                            .then(() => {
                                              toast.success(tr("Disabled {source}", { source }));
                                              onReload();
                                            })
                                            .catch((err) =>
                                              toast.error(
                                                err instanceof Error ? err.message : String(err),
                                              ),
                                            )
                                            .finally(() => setBusy(false));
                                        }}
                                        className="h-7 rounded-md border border-control bg-surface px-2 text-micro text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-50"
                                      >
                                        {tr("Disable {source}", { source })}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {boot.guard.active ? (
                          <>
                            <SectionLabel className="mt-3">{tr("PiS policy")}</SectionLabel>
                            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                              {(
                                [
                                  ["smart", "Smart", "Risky calls ask first."],
                                  ["ask", "Ask all", "Every tool call asks."],
                                ] as const
                              ).map(([value, label, note]) => {
                                const selected = boot.settings.permissions.policy === value;
                                return (
                                  <button
                                    key={value}
                                    type="button"
                                    disabled={busy}
                                    aria-pressed={selected}
                                    onClick={() =>
                                      void savePref({
                                        policy: value,
                                        guardDisabled: false,
                                        guardForce: true,
                                      })
                                    }
                                    className={cn(
                                      "rounded-lg border px-2.5 py-2 text-left transition-colors disabled:opacity-50",
                                      selected
                                        ? "border-brand/40 bg-brand-soft"
                                        : "border-border hover:bg-surface-2",
                                    )}
                                  >
                                    <span
                                      className={cn(
                                        "flex items-center gap-1 text-label font-medium",
                                        selected ? "text-brand-ink" : "text-fg",
                                      )}
                                    >
                                      {selected ? <Check size={11} /> : null}
                                      {tr(label)}
                                    </span>
                                    <span className="mt-0.5 block text-micro leading-4 text-faint">
                                      {tr(note)}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>

                            <SectionLabel className="mt-3">{tr("Rules")}</SectionLabel>
                            <p className="mt-1 text-micro leading-4 text-faint">
                              {tr(
                                "One rule per line: allow, ask, or deny, then a tool and an optional match.",
                              )}
                            </p>
                            <Textarea
                              value={rules}
                              onChange={(event) => setRules(event.target.value)}
                              rows={5}
                              spellCheck={false}
                              aria-label={tr("Rules")}
                              placeholder={"allow bash(git status*)\nask read(src/**)"}
                              className="mt-1.5 font-mono text-label"
                            />
                            <div className="mt-1.5 flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busy || rules === (boot.settings.permissions.rules ?? "")}
                                onClick={() => void saveRules()}
                                className="h-8 rounded-md border border-control px-3 text-label text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-50"
                              >
                                {tr("Save rules")}
                              </button>
                              <span className="text-micro leading-4 text-faint">
                                {tr("Rules apply to new sessions.")}
                              </span>
                            </div>
                            {boot.guard.rulesError ? (
                              <p className="mt-1 text-micro leading-4 text-danger">
                                {boot.guard.rulesError}
                              </p>
                            ) : null}

                            {boot.guard.grants.length > 0 ? (
                              <>
                                <SectionLabel className="mt-3">{tr("Saved grants")}</SectionLabel>
                                <div className="mt-1.5 max-h-32 overflow-y-auto rounded-md border border-border bg-canvas">
                                  {boot.guard.grants.map((grant) => (
                                    <div
                                      key={grant}
                                      className="break-all border-b border-border/60 px-2.5 py-1.5 font-mono text-micro leading-4 last:border-b-0"
                                    >
                                      {grant}
                                    </div>
                                  ))}
                                </div>
                                <div className="mt-1.5 flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void clearGrants()}
                                    className="h-8 rounded-md border border-control px-3 text-label text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-50"
                                  >
                                    {tr("Clear saved grants")}
                                  </button>
                                  <span className="text-micro leading-4 text-faint">
                                    {tr("Saved grants apply to new sessions.")}
                                  </span>
                                </div>
                              </>
                            ) : null}
                            {boot.guard.grantsError ? (
                              <p className="mt-1 text-micro leading-4 text-danger">
                                {boot.guard.grantsError}
                              </p>
                            ) : null}
                          </>
                        ) : null}

                        <p className="mt-2 flex items-start gap-2 text-micro leading-4 text-faint">
                          <Info size={12} className="mt-px shrink-0" aria-hidden="true" />
                          <span>
                            {tr(
                              "Selecting PiS forces its approvals on even when another guard is installed; both may ask. PiS cannot switch off an installed approval extension.",
                            )}
                          </span>
                        </p>
                      </FormSection>
                    ) : null}

                    {section === "plan" ? (
                      <FormSection
                        title={tr("Plan mode")}
                        description={tr(
                          "Planning stays read-only: one plan file, then an approval step. Choose what the Plan button runs.",
                        )}
                      >
                        <SectionLabel>{tr("Plan source")}</SectionLabel>
                        <div className="mt-1.5 flex flex-col gap-1.5">
                          <SourceOption
                            title={tr("PiS built-in")}
                            badge={boot.plan.mode === "pis" ? tr("Active") : tr("Available")}
                            selected={boot.plan.mode === "pis"}
                            disabled={busy}
                            note={tr(
                              "Read-only tools, one plan file, and an approval step. Works with every pi install.",
                            )}
                            href={`${docsBase}/guide/approvals`}
                            onSelect={() => void savePref({ planMode: "pis" })}
                          />
                          {(
                            [
                              [
                                "pi-plan-mode",
                                "pi-plan-mode",
                                "https://github.com/narumitw/pi-plan-mode",
                              ],
                              [
                                "plannotator",
                                "Plannotator",
                                "https://github.com/backnotprop/plannotator",
                              ],
                            ] as const
                          ).map(([mode, label, href]) => {
                            const installed = (boot.plan.installed ?? []).find(
                              (pkg) => pkg.mode === mode,
                            );
                            return (
                              <SourceOption
                                key={mode}
                                title={label}
                                badge={installed ? tr("Installed") : tr("Not installed")}
                                selected={boot.plan.mode === mode}
                                disabled={busy || !installed}
                                note={
                                  installed
                                    ? tr("Installed · {source}", { source: installed.source })
                                    : tr(
                                        "Not installed. Install the package, then reopen Settings.",
                                      )
                                }
                                href={href}
                                onSelect={() => void savePref({ planMode: mode })}
                              />
                            );
                          })}
                          {(boot.plan.installed ?? [])
                            .filter((pkg) => pkg.mode.startsWith("declared:"))
                            .map((pkg) => (
                              <SourceOption
                                key={pkg.mode}
                                title={pkg.source}
                                badge={tr("Installed")}
                                selected={boot.plan.mode === pkg.mode}
                                disabled={busy}
                                note={tr("Installed · {source}", { source: pkg.source })}
                                href={`${docsBase}/guide/approvals`}
                                onSelect={() => void savePref({ planMode: pkg.mode })}
                              />
                            ))}
                        </div>
                        <p className="mt-2 flex items-start gap-2 text-micro leading-4 text-faint">
                          <Info size={12} className="mt-px shrink-0" aria-hidden="true" />
                          <span>
                            {tr(
                              "Other planning extensions stay installed and keep their own commands; the Plan button runs only the selected source.",
                            )}
                          </span>
                        </p>
                      </FormSection>
                    ) : null}

                    {section === "goal" ? (
                      <FormSection
                        title={tr("Goal")}
                        description={tr(
                          "Keep one objective in the session. The Goal button sets or clears it and shows it above the composer.",
                        )}
                      >
                        {(boot.goal.installed ?? []).length > 1 ? (
                          <div className="mb-2 rounded-md border border-warning/25 bg-warning/5 px-2 py-1.5 text-micro leading-4 text-warning">
                            <p className="flex items-start gap-2">
                              <TriangleAlert
                                size={12}
                                className="mt-px shrink-0"
                                aria-hidden="true"
                              />
                              <span>
                                {tr(
                                  "Both packages declare the same tools. pi exits when both are enabled. Disable one below or remove one with pi remove.",
                                )}
                              </span>
                            </p>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {(boot.conflicts ?? [])
                                .flatMap((conflict) => conflict.sources)
                                .filter((source, index, list) => list.indexOf(source) === index)
                                .map((source) => (
                                  <button
                                    key={source}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setBusy(true);
                                      void api
                                        .disableGuardPackage(workspace ?? "", source)
                                        .then(() => {
                                          toast.success(tr("Disabled {source}", { source }));
                                          onReload();
                                        })
                                        .catch((err) =>
                                          toast.error(
                                            err instanceof Error ? err.message : String(err),
                                          ),
                                        )
                                        .finally(() => setBusy(false));
                                    }}
                                    className="h-7 rounded-md border border-control bg-surface px-2 text-micro text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-50"
                                  >
                                    {tr("Disable {source}", { source })}
                                  </button>
                                ))}
                            </div>
                          </div>
                        ) : null}
                        <SectionLabel>{tr("Goal source")}</SectionLabel>
                        <div className="mt-1.5 flex flex-col gap-1.5">
                          <SourceOption
                            title={tr("PiS built-in")}
                            badge={boot.goal.mode === "pis" ? tr("Active") : tr("Available")}
                            selected={boot.goal.mode === "pis"}
                            disabled={busy}
                            note={tr(
                              "Keeps one objective in the session's system context across turns. You still drive each turn.",
                            )}
                            href={`${docsBase}/guide/settings`}
                            onSelect={() => void savePref({ goalMode: "pis" })}
                          />
                          {(
                            [
                              ["pi-goal-x", "pi-goal-x", GOAL_LINKS["pi-goal-x"]],
                              ["pi-codex-goal", "pi-codex-goal", GOAL_LINKS["pi-codex-goal"]],
                            ] as const
                          ).map(([mode, label, href]) => {
                            const installed = (boot.goal.installed ?? []).find(
                              (pkg) => pkg.mode === mode,
                            );
                            return (
                              <SourceOption
                                key={mode}
                                title={label}
                                badge={installed ? tr("Installed") : tr("Not installed")}
                                selected={boot.goal.mode === mode}
                                disabled={busy || !installed}
                                note={
                                  installed
                                    ? tr("Installed · {source}. Adds autonomous goal runs.", {
                                        source: installed.source,
                                      })
                                    : tr(
                                        "Not installed. Install the package, then reopen Settings.",
                                      )
                                }
                                href={href}
                                onSelect={() => void savePref({ goalMode: mode })}
                              />
                            );
                          })}
                          {(boot.goal.installed ?? [])
                            .filter((pkg) => pkg.mode.startsWith("declared:"))
                            .map((pkg) => (
                              <SourceOption
                                key={pkg.mode}
                                title={pkg.source}
                                badge={tr("Installed")}
                                selected={boot.goal.mode === pkg.mode}
                                disabled={busy}
                                note={tr("Installed · {source}. Adds autonomous goal runs.", {
                                  source: pkg.source,
                                })}
                                href={`${docsBase}/guide/settings`}
                                onSelect={() => void savePref({ goalMode: pkg.mode })}
                              />
                            ))}
                          <SourceOption
                            title={tr("Off")}
                            badge={boot.goal.mode === "off" ? tr("Active") : tr("Available")}
                            selected={boot.goal.mode === "off"}
                            disabled={busy}
                            note={tr("Hide the Goal button and add no goal to the session.")}
                            onSelect={() => void savePref({ goalMode: "off" })}
                          />
                        </div>
                        <p className="mt-2 flex items-start gap-2 text-micro leading-4 text-faint">
                          <Info size={12} className="mt-px shrink-0" aria-hidden="true" />
                          <span>
                            {tr(
                              "PiS never disables or edits an installed goal package. Selecting one only changes what the Goal button runs.",
                            )}
                          </span>
                        </p>
                      </FormSection>
                    ) : null}

                    {section === "web" ? (
                      <FormSection
                        title={tr("Web access")}
                        description={tr(
                          "Give pi read access to public web pages and project documents. Local and private network addresses are refused.",
                        )}
                      >
                        <CheckboxField
                          checked={boot.settings.webSearch ?? false}
                          disabled={busy}
                          onCheckedChange={(checked) => void savePref({ webSearch: checked })}
                          ariaLabel={tr("Enable web search")}
                        >
                          <span>
                            {tr("Enable web search")}
                            <span className="block text-micro text-faint">
                              {tr(
                                "pi can search the web through DuckDuckGo. Queries leave this computer.",
                              )}
                            </span>
                          </span>
                        </CheckboxField>
                        <p className="mt-2 text-micro leading-4 text-faint">
                          {tr(
                            "Web fetch and document read tools are always available in new chats. They return readable text from PDF, Word, PowerPoint, Excel, and EPUB files inside the project.",
                          )}
                        </p>
                      </FormSection>
                    ) : null}

                    {section === "sandbox" ? (
                      <FormSection
                        title={tr("Sandbox")}
                        description={tr(
                          "Confine every pi process to the project folder. A write outside it fails. Reads, credentials, and the network stay open.",
                        )}
                      >
                        <SectionLabel>{tr("Sandbox source")}</SectionLabel>
                        <div className="mt-1.5 flex flex-col gap-1.5">
                          <SourceOption
                            title={tr("PiS sandbox")}
                            badge={boot.settings.sandbox ? tr("Active") : tr("Off")}
                            selected={boot.settings.sandbox}
                            disabled={busy || !boot.guard.sandboxSupported}
                            note={tr(
                              "Applies to new chats: a command can write only inside the project, pi's folders, the plan file, and temporary storage.",
                            )}
                            href={`${docsBase}/guide/settings`}
                            onSelect={() => {
                              if (!boot.settings.sandbox) setSandboxConfirm(true);
                            }}
                          />
                          {sandboxes.map((name) => (
                            <SourceOption
                              key={name}
                              title={name}
                              badge={tr("Installed")}
                              selected={false}
                              checkable={false}
                              note={tr(
                                "Runs inside pi. PiS cannot switch it on or off; both boundaries can stay on.",
                              )}
                              href={GUARD_LINKS[name]}
                            />
                          ))}
                          <SourceOption
                            title={tr("No sandbox")}
                            badge={boot.settings.sandbox ? tr("Off") : tr("Active")}
                            selected={!boot.settings.sandbox}
                            disabled={busy}
                            note={tr("No write boundary. A command can write anywhere pi can.")}
                            onSelect={() => {
                              if (boot.settings.sandbox) void toggleSandbox(false);
                            }}
                          />
                        </div>
                        {!boot.guard.sandboxSupported ? (
                          <p className="mt-1.5 text-micro leading-4 text-faint">
                            {tr(
                              "The sandbox needs macOS with sandbox-exec or Linux with bubblewrap (bwrap).",
                            )}
                          </p>
                        ) : null}
                        <p className="mt-2 flex items-start gap-2 text-micro leading-4 text-faint">
                          <Info size={12} className="mt-px shrink-0" aria-hidden="true" />
                          <span>
                            {tr(
                              "The PiS sandbox and a sandbox extension are independent; enabling one does not disable the other.",
                            )}
                          </span>
                        </p>
                        <div className="mt-3">
                          <SectionLabel>{tr("A command can write in")}</SectionLabel>
                          <ul className="mt-1.5 divide-y divide-border overflow-hidden rounded-lg border border-border text-micro">
                            {[
                              [
                                tr("The project folder"),
                                workspace ?? boot.settings.lastWorkspace ?? "—",
                              ],
                              [tr("pi's own configuration and sessions"), "~/.pi/agent"],
                              [tr("The plan file and temporary storage"), "TMPDIR"],
                            ].map(([label, path]) => (
                              <li
                                key={label}
                                className="flex items-center justify-between gap-3 bg-surface px-2.5 py-2"
                              >
                                <span className="text-subtle">{label}</span>
                                <span className="truncate font-mono text-faint">{path}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                        <p className="mt-2 flex items-start gap-2 text-micro leading-4 text-faint">
                          <Info size={12} className="mt-px shrink-0" aria-hidden="true" />
                          {tr(
                            "A build that writes a cache outside these folders fails. Turn the sandbox off for that project.",
                          )}
                        </p>
                      </FormSection>
                    ) : null}

                    {section === "computer" ? (
                      <SurfaceSection
                        title={tr("Computer control")}
                        description={tr(
                          "Desktop control comes from an installed pi package. PiS adds no desktop tools of its own.",
                        )}
                        items={COMPUTER_PACKAGES}
                        installed={boot.computer}
                        guardActive={boot.guard.active}
                        guardNote={tr(
                          "Asks before a call that changes the desktop, and blocks one in Plan mode.",
                        )}
                        docsHref={`${docsBase}/guide/approvals`}
                      />
                    ) : null}

                    {section === "browser" ? (
                      <SurfaceSection
                        title={tr("Browser control")}
                        description={tr(
                          "Browser control comes from an installed pi package. PiS adds no browser tools of its own.",
                        )}
                        items={BROWSER_PACKAGES}
                        installed={boot.browser}
                        guardActive={boot.guard.active}
                        guardNote={tr(
                          "Asks before a call that changes a browser, and blocks one in Plan mode.",
                        )}
                        warning={
                          boot.browser.filter(
                            (pkg) => pkg.mode === "browser-amaster" || pkg.mode === "browser-pi",
                          ).length > 1
                            ? tr(
                                "These packages share the browser_ tool prefix. Use one at a time and remove the other with pi remove.",
                              )
                            : undefined
                        }
                        docsHref={`${docsBase}/guide/approvals`}
                      />
                    ) : null}

                    {section === "updates" ? (
                      <FormSection
                        title={tr("Updates")}
                        description={tr(
                          "Updates come from GitHub Releases. A downloaded update waits for a restart.",
                        )}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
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
                            className="flex h-8 items-center gap-1.5 rounded-md border border-control px-3 text-label text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-50"
                          >
                            <RefreshCw size={12} className={updating ? "animate-spin" : ""} />
                            {tr("Check for updates…")}
                          </button>
                          <button
                            type="button"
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
                            className="flex h-8 items-center gap-1.5 rounded-md border border-control px-3 text-label text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-50"
                          >
                            <Download size={12} className={downloading ? "animate-pulse" : ""} />
                            {tr("Download update")}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void api.openExternal(
                                "https://github.com/ModyQyW/pis/releases/latest",
                              )
                            }
                            className="flex h-8 items-center gap-1.5 rounded-md border border-control px-3 text-label text-subtle hover:bg-surface-2 hover:text-fg"
                          >
                            <ExternalLink size={12} />
                            {tr("Release page")}
                          </button>
                        </div>
                        <p className="mt-1.5 text-micro leading-4 text-faint">
                          {update?.ready
                            ? tr("Version {version} is ready. Restart to apply it.", {
                                version: update.available || "",
                              })
                            : update?.available
                              ? tr("Version {version} is available.", {
                                  version: update.available,
                                })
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
                                const status = await api.setUpdatePreferences({
                                  automaticChecks: checked,
                                });
                                if (status) setUpdate(status);
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : String(err));
                              } finally {
                                setBusy(false);
                              }
                            }}
                            ariaLabel={tr("Check for updates automatically")}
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
                              onValueChange={(value) =>
                                void savePref({ checkInterval: Number(value) })
                              }
                              ariaLabel={tr("Check every")}
                              disabled={busy || !(update?.automaticChecks ?? true)}
                              className="w-28"
                            />
                            <span className="text-micro text-faint">
                              {tr("Applies after a restart.")}
                            </span>
                          </label>
                          <CheckboxField
                            checked={update?.automaticDownloads ?? false}
                            disabled={busy}
                            onCheckedChange={async (checked) => {
                              setBusy(true);
                              try {
                                const status = await api.setUpdatePreferences({
                                  automaticDownloads: checked,
                                });
                                if (status) setUpdate(status);
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : String(err));
                              } finally {
                                setBusy(false);
                              }
                            }}
                            ariaLabel={tr("Download updates automatically")}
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
                            onCheckedChange={(checked) =>
                              void savePref({ showUpdateButton: checked })
                            }
                            ariaLabel={tr("Show a restart button in the top bar")}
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
                            onCheckedChange={(checked) =>
                              void savePref({ resumeAfterUpdate: checked })
                            }
                            ariaLabel={tr("Continue the chat after a restart")}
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
                            onCheckedChange={(checked) =>
                              void savePref({ blockWhileRunning: checked })
                            }
                            ariaLabel={tr("Do not update while a chat is running")}
                          >
                            <span>
                              {tr("Do not update while a chat is running")}
                              <span className="block text-micro text-faint">
                                {tr("PiS refuses to download or restart until the run stops.")}
                              </span>
                            </span>
                          </CheckboxField>
                        </div>
                      </FormSection>
                    ) : null}

                    {(
                      [
                        "prewalk",
                        "advisor",
                        "voice",
                        "compaction",
                        "streamRules",
                        "keybindings",
                        "profiles",
                      ] as WorkflowSection[]
                    ).includes(section as WorkflowSection) ? (
                      <FormSection
                        title={tr(
                          {
                            prewalk: "Prewalk",
                            advisor: "Advisor",
                            voice: "Voice",
                            compaction: "Compaction",
                            streamRules: "Stream rules",
                            keybindings: "Keybindings",
                            profiles: "Profiles",
                          }[section as WorkflowSection],
                        )}
                        description={tr(
                          {
                            prewalk:
                              "Plan with a strong model, then switch to a cheaper model after the first edit.",
                            advisor:
                              "Attach a reviewer model that reads the run and sends short notes.",
                            voice:
                              "Dictate prompts and speak replies with the browser speech engine.",
                            compaction:
                              "Set a token threshold and mid-turn checks, and control how bulk content leaves the context.",
                            streamRules:
                              "Watch streamed text or tool calls for a pattern, then remind or block.",
                            keybindings:
                              "Change page shortcuts and turn on Vim keys in the prompt editor.",
                            profiles:
                              "Keep separate pi agent folders for sessions, credentials, and settings.",
                          }[section as WorkflowSection],
                        )}
                      >
                        <WorkflowSettings
                          section={section as WorkflowSection}
                          boot={boot}
                          onReload={onReload}
                          savePref={savePref}
                        />
                      </FormSection>
                    ) : null}

                    {section === "roles" ? (
                      <FormSection
                        title={tr("Models and roles")}
                        description={tr(
                          "Assign a model to a job. A role uses its fallbacks when the first model fails.",
                        )}
                      >
                        <RolesSettings settings={boot.settings} onReload={onReload} />
                      </FormSection>
                    ) : null}

                    {section === "usage" ? (
                      <FormSection
                        title={tr("Usage and spend")}
                        description={tr("Costs come from pi's own usage reports.")}
                      >
                        <UsageSettings settings={boot.settings} onReload={onReload} />
                      </FormSection>
                    ) : null}

                    {section === "memory" ? (
                      <FormSection
                        title={tr("Memory")}
                        description={tr(
                          "Notes live in this app's data folder. They are never written to the project.",
                        )}
                      >
                        <MemorySettings settings={boot.settings} onReload={onReload} />
                      </FormSection>
                    ) : null}

                    {section === "repository" ? (
                      <FormSection
                        title={tr("Repository settings")}
                        description={tr(
                          "A repository config overrides user settings for this workspace. The table shows which value wins.",
                        )}
                      >
                        <RepositorySettings
                          workspace={workspace}
                          onManageRoots={onManageRoots}
                          onReload={onReload}
                        />
                      </FormSection>
                    ) : null}
                    {section === "diagnostics" ? (
                      <FormSection
                        title={tr("Diagnostics")}
                        description={tr(
                          "Paths and versions only. Prompts and credentials are never included.",
                        )}
                      >
                        <div className="rounded-lg border border-border bg-canvas p-3 font-mono text-micro leading-5 text-subtle">
                          <div className="truncate">data {diag?.dataDir ?? boot.dataDir}</div>
                          <div className="truncate">
                            settings {diag?.settings ?? "settings.json"}
                          </div>
                          {diag?.logDir ? <div className="truncate">logs {diag.logDir}</div> : null}
                          {diag?.settingsError ? (
                            <div className="text-danger">{diag.settingsError}</div>
                          ) : null}
                          {diag?.notes.map((note) => (
                            <div key={note} className="text-faint">
                              {note}
                            </div>
                          ))}
                        </div>
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button"
                            onClick={copyReport}
                            className="flex h-8 items-center gap-1.5 rounded-md border border-control px-3 text-label text-subtle hover:bg-surface-2 hover:text-fg"
                          >
                            <Clipboard size={12} />
                            {tr("Copy report")}
                          </button>
                          <button
                            type="button"
                            disabled={bundleBusy}
                            onClick={() => {
                              setBundleBusy(true);
                              void api
                                .collectDiagnostics()
                                .then((dest) => {
                                  if (dest) {
                                    toast.success(
                                      tr("Diagnostics bundle saved to {path}", { path: dest }),
                                    );
                                  }
                                })
                                .catch((err) =>
                                  toast.error(err instanceof Error ? err.message : String(err)),
                                )
                                .finally(() => setBundleBusy(false));
                            }}
                            className="flex h-8 items-center gap-1.5 rounded-md border border-control px-3 text-label text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-50"
                          >
                            <Download size={12} />
                            {tr("Save diagnostics bundle…")}
                          </button>
                          <button
                            type="button"
                            onClick={() => api.reveal(boot.dataDir)}
                            className="flex h-8 items-center gap-1.5 rounded-md border border-control px-3 text-label text-subtle hover:bg-surface-2 hover:text-fg"
                          >
                            <FolderOpen size={12} />
                            {tr("Reveal data folder")}
                          </button>
                        </div>
                      </FormSection>
                    ) : null}
                  </>
                )}

                {piMounted ? (
                  <div className={active.group === "pi" && filtered.length > 0 ? "" : "hidden"}>
                    <p className="mb-3 text-label leading-4 text-faint">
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
                      section={active.group === "pi" ? (active.id as PiConfigSection) : "defaults"}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </DialogSurface>
        </Dialog.Portal>
      </Dialog.Root>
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
          await toggleWidgets(true);
        }}
      />
      <ConfirmDialog
        open={sandboxConfirm}
        onOpenChange={setSandboxConfirm}
        title={tr("Sandbox new chats?")}
        message={tr(
          "Every new pi process can write only inside the project, pi's own folders, the plan file, and temporary storage. A command that writes anywhere else fails until you turn the sandbox off.",
        )}
        confirmLabel={tr("Turn on sandbox")}
        busy={busy}
        onConfirm={async () => {
          setSandboxConfirm(false);
          await toggleSandbox(true);
        }}
      />
    </>
  );
}

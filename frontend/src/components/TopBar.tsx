import { ChevronRight, PanelLeft, PanelRight, RefreshCw, Search } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../lib/cn";
import { t } from "../lib/i18n";
import type { RunState, Workspace } from "../lib/types";
import { Kbd } from "./ui/kbd";
import { StatusPill, type PillTone } from "./ui/status-pill";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const stateLabel: Record<RunState, string> = {
  idle: "Ready",
  working: "Working",
  "needs-input": "Needs input",
  error: "Error",
  sleeping: "Sleeping",
};

const stateTone: Record<RunState, PillTone> = {
  idle: "ready",
  working: "brand",
  "needs-input": "warning",
  error: "danger",
  sleeping: "faint",
};

export function TopBar({
  workspace,
  title,
  state,
  rightOpen,
  sidebarOpen,
  preview,
  updateReady,
  updateBlocked,
  paletteShortcut,
  onRestartUpdate,
  sessionActions,
  onPalette,
  onToggleRight,
  onToggleSidebar,
}: {
  workspace: Workspace | null;
  title: string;
  state: RunState;
  rightOpen: boolean;
  sidebarOpen: boolean;
  preview?: boolean;
  updateReady?: boolean;
  updateBlocked?: boolean;
  paletteShortcut?: string;
  onRestartUpdate?: () => void;
  sessionActions?: ReactNode;
  onPalette: () => void;
  onToggleRight: () => void;
  onToggleSidebar: () => void;
}) {
  return (
    <header
      className={cn(
        "drag flex h-[52px] shrink-0 items-center gap-3 border-b border-border/70 px-4",
        !sidebarOpen && "pl-[calc(var(--mygo-titlebar-inset-left,0px)+16px)]",
      )}
    >
      <Tooltip>
        <TooltipTrigger
          onClick={onToggleSidebar}
          aria-label={t("Toggle sidebar")}
          aria-expanded={sidebarOpen}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-subtle transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <PanelLeft size={15} />
        </TooltipTrigger>
        <TooltipContent>{t("Toggle sidebar")}</TooltipContent>
      </Tooltip>
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-label">
        <span className="max-w-[60%] shrink-0 truncate text-subtle">
          {workspace?.name ?? t("No project")}
        </span>
        <ChevronRight size={12} className="shrink-0 text-faint" />
        <span className="min-w-0 truncate font-medium text-fg">{title}</span>
      </div>

      <div className="no-drag ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap">
        {preview ? (
          <StatusPill tone="neutral" dot={false} className="mr-1 hidden sm:inline-flex">
            {t("Preview")}
          </StatusPill>
        ) : null}
        <StatusPill tone={stateTone[state]} className="mr-1">
          {t(stateLabel[state])}
        </StatusPill>

        {updateReady ? (
          <Tooltip>
            <TooltipTrigger
              onClick={updateBlocked ? undefined : onRestartUpdate}
              disabled={updateBlocked}
              aria-label={t("Restart to update")}
              className={cn(
                "flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-label transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]",
                updateBlocked
                  ? "cursor-not-allowed border-border bg-surface-2 text-faint"
                  : "border-brand/40 bg-brand-soft text-brand-ink hover:border-brand",
              )}
            >
              <RefreshCw size={12} className={updateBlocked ? "" : ""} />
              <span className="hidden whitespace-nowrap sm:inline">{t("Restart to update")}</span>
            </TooltipTrigger>
            <TooltipContent>
              {updateBlocked
                ? t("A chat is running. Stop it before you update.")
                : t("Restart and apply the downloaded update")}
            </TooltipContent>
          </Tooltip>
        ) : null}

        {sessionActions}
        <button
          type="button"
          onClick={onPalette}
          className="flex h-7 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border border-border bg-surface px-2 text-label text-subtle transition-colors hover:border-border-strong hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <Search size={12} />
          <span className="hidden whitespace-nowrap sm:inline">{t("Commands")}</span>
          <Kbd className="ml-0.5">{paletteShortcut ?? "Ctrl+K"}</Kbd>
        </button>

        <Tooltip>
          <TooltipTrigger
            onClick={onToggleRight}
            className={cn(
              "flex size-7 items-center justify-center rounded-md border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]",
              rightOpen
                ? "border-border-strong bg-surface-3 text-fg"
                : "border-transparent text-subtle hover:bg-surface-2 hover:text-fg",
            )}
            aria-label={t("Toggle changes panel")}
          >
            <PanelRight size={14} />
          </TooltipTrigger>
          <TooltipContent>{t("Toggle changes panel")}</TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}

import { Check, ExternalLink } from "lucide-react";

import { api } from "../../lib/api";
import { cn } from "../../lib/cn";
import { t as tr } from "../../lib/i18n";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

/** Package documentation for a detected guard. */
export const GUARD_LINKS: Record<string, string> = {
  "cc-safety-net": "https://github.com/kenryu42/cc-safety-net",
  "@gotgenes/pi-permission-system": "https://pi.dev/packages/@gotgenes/pi-permission-system",
  "pi-permission-system": "https://pi.dev/packages/@gotgenes/pi-permission-system",
  "@juicesharp/rpiv-permissions": "https://github.com/juicesharp/rpiv-mono",
  "pi-sandbox": "https://pi.dev/packages/pi-sandbox",
  "pi-agent-sandbox": "https://github.com/anonx3247/pi-agent-sandbox",
  "pi-deltabox": "https://pi.dev/packages/pi-deltabox",
};

/** Package documentation for the supported workflow packages. */
export const PREWALK_LINKS: Record<string, string> = {
  "pi-prewalk": "https://pi.dev/packages/@oisin-ee/pi-prewalk",
};

export const ADVISOR_LINKS: Record<string, string> = {
  "pi-advisor-flow": "https://pi.dev/packages/pi-advisor-flow",
  "rpiv-advisor": "https://pi.dev/packages/@juicesharp/rpiv-advisor",
};

export const MEMORY_LINKS: Record<string, string> = {
  "pi-hermes-memory": "https://pi.dev/packages/pi-hermes-memory",
  "pi-memory": "https://pi.dev/packages/pi-memory",
};

export const WEB_LINKS: Record<string, string> = {
  "pi-web-access": "https://pi.dev/packages/pi-web-access",
};

/** Package documentation for a detected computer or browser package. */
export const SURFACE_LINKS: Record<string, string> = {
  "computer-amaster": "https://github.com/TGYD-helige/pi/tree/master/packages/pi-computer-use",
  "computer-nredd": "https://github.com/nredd/pi-harness/tree/main/packages/computer-use",
  "browser-amaster": "https://github.com/TGYD-helige/pi/tree/master/packages/pi-browser-use",
  "browser-pi": "https://github.com/AndrewM-F/pi-browser-use",
  "browser-lite":
    "https://github.com/setwhite/pi-extensions/tree/main/packages/pi-browser-use-lite",
};

/** The known packages of one control surface, in display order. */
export const COMPUTER_PACKAGES = [
  ["computer-amaster", "@amaster.ai/pi-computer-use"],
  ["computer-nredd", "@nredd/pi-computer-use"],
] as const;

export const BROWSER_PACKAGES = [
  ["browser-amaster", "@amaster.ai/pi-browser-use"],
  ["browser-pi", "pi-browser-use"],
  ["browser-lite", "pi-browser-use-lite"],
] as const;

/** Package documentation for a detected goal extension. */
export const GOAL_LINKS: Record<string, string> = {
  "pi-goal-x": "https://github.com/tmonk/pi-goal-x",
  "pi-codex-goal": "https://github.com/fitchmultz/pi-codex-goal",
};

/** Package documentation for a detected checkpoint extension. */
export const CHECKPOINT_LINKS: Record<string, string> = {
  "pi-rewind": "https://pi.dev/packages/pi-rewind",
};

/** Build the status note for one known external package. */
export function integrationNote(
  pkg: { installed: boolean; active: boolean } | undefined,
  activeNote: string,
  notes: { missing?: string; inactive?: string } = {},
): string {
  if (!pkg?.installed) {
    return notes.missing ?? tr("Not installed. Install it with pi, then reopen Settings.");
  }
  if (!pkg.active) {
    return (
      notes.inactive ?? tr("Installed, but pi does not load it. Enable the package in pi first.")
    );
  }
  return activeNote;
}

/** One selectable guard implementation with its state and documentation. */
export function SourceOption({
  title,
  badge,
  note,
  selected,
  disabled,
  checkable = true,
  warning = false,
  href,
  onSelect,
}: {
  title: string;
  badge: string;
  note: string;
  selected: boolean;
  disabled?: boolean;
  checkable?: boolean;
  /** Mark a source that works but is not recommended. */
  warning?: boolean;
  href?: string;
  onSelect?: () => void;
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-lg border px-3.5 py-3",
        selected
          ? "border-brand/40 bg-brand-soft"
          : warning
            ? "border-warning/40 bg-warning/5"
            : "border-border",
        disabled && "opacity-60",
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        disabled={disabled || !checkable}
        aria-pressed={checkable ? selected : undefined}
        className="flex min-w-0 flex-1 items-start gap-3 text-left disabled:cursor-default"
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
          <span className="flex flex-wrap items-center gap-2">
            <span className={cn("text-label font-medium", selected ? "text-brand-ink" : "text-fg")}>
              {title}
            </span>
            <span className="rounded-full border border-border px-2 py-0.5 text-micro leading-4 text-faint">
              {badge}
            </span>
          </span>
          <span
            className={cn(
              "mt-1 block text-micro leading-5",
              warning ? "text-warning" : "text-faint",
            )}
          >
            {note}
          </span>
        </span>
      </button>
      {href ? (
        <Tooltip>
          <TooltipTrigger
            onClick={() => void api.openExternal(href)}
            aria-label={tr("Open documentation")}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-faint hover:bg-surface-3 hover:text-fg"
          >
            <ExternalLink size={12} />
          </TooltipTrigger>
          <TooltipContent>{tr("Open documentation")}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}

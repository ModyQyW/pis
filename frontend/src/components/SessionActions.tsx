import * as DropdownMenu from "@/components/ui/menu-compat";
import {
  CircleEllipsis,
  Clock,
  Download,
  Eraser,
  FileUp,
  FolderGit2,
  FolderOpen,
  GitBranch,
  ListTree,
  Minimize2,
  Pencil,
  RotateCcw,
  Scissors,
  Share2,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";

import { t } from "../lib/i18n";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export function SessionActions({
  onRename,
  onClone,
  onTree,
  onCompact,
  onCompactFocus,
  onClearContext,
  onMoveWorktree,
  onCheckpoints,
  externalCheckpointCommand,
  onHandoff,
  onShake,
  onSchedule,
  onVibe,
  onCollab,
  onSecurity,
  onPack,
  onRedact,
  onExport,
  onReveal,
  onClose,
  onDelete,
}: {
  onRename: () => void;
  onClone: () => void;
  onTree: () => void;
  onCompact: () => void;
  onCompactFocus: () => void;
  onClearContext: () => void;
  onMoveWorktree: () => void;
  onCheckpoints?: () => void;
  externalCheckpointCommand?: string;
  onHandoff: () => void;
  onShake: () => void;
  onSchedule: () => void;
  onVibe: () => void;
  onCollab: () => void;
  onSecurity: () => void;
  onPack: () => void;
  onRedact: () => void;
  onExport: () => void;
  onReveal: () => void;
  onClose: () => void;
  onDelete: () => void;
}) {
  return (
    <DropdownMenu.Root>
      <Tooltip>
        <TooltipTrigger
          render={<DropdownMenu.Trigger />}
          className="flex size-7 items-center justify-center rounded-md text-subtle transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          aria-label={t("Session actions")}
        >
          <CircleEllipsis size={15} />
        </TooltipTrigger>
        <TooltipContent>{t("Session actions")}</TooltipContent>
      </Tooltip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-[220px] rounded-lg border border-border-strong bg-surface p-1.5 shadow-popover"
        >
          <Item icon={Pencil} onSelect={onRename}>
            {t("Rename session…")}
          </Item>
          <Item icon={GitBranch} onSelect={onClone}>
            {t("Clone branch")}
          </Item>
          <Item icon={ListTree} onSelect={onTree}>
            {t("Session tree…")}
          </Item>
          <Item icon={Minimize2} onSelect={onCompact}>
            {t("Compact context")}
          </Item>
          <Item icon={Scissors} onSelect={onCompactFocus}>
            {t("Compact with focus…")}
          </Item>
          <Item icon={RotateCcw} onSelect={onClearContext}>
            {t("Clear context")}
          </Item>
          <Item icon={FolderGit2} onSelect={onMoveWorktree}>
            {t("Move to worktree…")}
          </Item>
          {onCheckpoints ? (
            <Item icon={RotateCcw} onSelect={onCheckpoints}>
              {externalCheckpointCommand
                ? t("Rewind (/{command})", { command: externalCheckpointCommand })
                : t("Checkpoints…")}
            </Item>
          ) : null}
          <Item icon={Eraser} onSelect={onHandoff}>
            {t("Handoff checkpoint…")}
          </Item>
          <Item icon={FileUp} onSelect={onShake}>
            {t("Drop bulk output…")}
          </Item>
          <DropdownMenu.Separator className="my-1.5 h-px bg-border" />
          <Item icon={Clock} onSelect={onSchedule}>
            {t("Schedule prompt…")}
          </Item>
          <Item icon={Users} onSelect={onVibe}>
            {t("Vibe team…")}
          </Item>
          <Item icon={Share2} onSelect={onCollab}>
            {t("Live collaboration…")}
          </Item>
          <Item icon={ShieldCheck} onSelect={onSecurity}>
            {t("Security scan…")}
          </Item>
          <DropdownMenu.Separator className="my-1.5 h-px bg-border" />
          <Item icon={Download} onSelect={onPack}>
            {t("Pack session…")}
          </Item>
          <Item icon={Download} onSelect={onRedact}>
            {t("Redact session copy")}
          </Item>
          <Item icon={Download} onSelect={onExport}>
            {t("Export as HTML…")}
          </Item>
          <Item icon={FolderOpen} onSelect={onReveal}>
            {t("Reveal session file")}
          </Item>
          <DropdownMenu.Separator className="my-1.5 h-px bg-border" />
          <Item icon={Trash2} onSelect={onClose} danger>
            {t("Close session")}
          </Item>
          <Item icon={Trash2} onSelect={onDelete} danger>
            {t("Delete session…")}
          </Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function Item({
  icon: Icon,
  onSelect,
  children,
  danger,
}: {
  icon: typeof Pencil;
  onSelect: () => void;
  children: React.ReactNode;
  danger?: boolean;
}) {
  return (
    <DropdownMenu.Item
      onSelect={onSelect}
      className={`flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-2 text-label outline-none data-[highlighted]:bg-surface-2 ${
        danger
          ? "text-danger data-[highlighted]:text-danger"
          : "text-subtle data-[highlighted]:text-fg"
      }`}
    >
      <Icon size={12} />
      {children}
    </DropdownMenu.Item>
  );
}

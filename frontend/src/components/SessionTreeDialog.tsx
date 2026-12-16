import * as Dialog from "@/components/ui/dialog-compat";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import {
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogSurface,
} from "@/components/ui/dialog-shell";
import { useVirtualizer } from "@tanstack/react-virtual";
import { GitBranch, Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { cn } from "../lib/cn";
import type { Entry } from "../mygo";

type Node = {
  entry: Entry;
  children: Node[];
  label?: string;
};

type TreeData = { tree: Node[]; leafId: string | null };
type TreeRow = { node: Node; depth: number };
const MAX_TREE_INDENT = 12;

export function SessionTreeDialog({
  open,
  onOpenChange,
  sessionId,
  onNavigate,
  onClone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId?: string;
  onNavigate: (entryId: string, summarize: boolean) => Promise<void>;
  onClone: () => Promise<void>;
}) {
  const [data, setData] = useState<TreeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summarize, setSummarize] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => flattenTree(data?.tree ?? []), [data?.tree]);
  const leafId = data?.leafId ?? null;
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length,
    enabled: rows.length > 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 44,
    getItemKey: (index) => rows[index]?.node.entry.id ?? index,
    overscan: 10,
  });

  useEffect(() => {
    if (!open || !sessionId) return;
    let alive = true;
    setData(null);
    setError(null);
    api
      .getTree(sessionId)
      .then((raw) => {
        if (alive) setData(raw as TreeData);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [open, sessionId]);

  const navigate = async (id: string) => {
    setBusy(id);
    try {
      await onNavigate(id, summarize);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface width="md">
          <DialogHeader
            title={t("Session tree")}
            description={t("Pick a point to continue from. The abandoned branch is kept.")}
            closeLabel={t("Close session tree")}
          />

          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto scroll-thin px-3 py-2">
            {!sessionId ? (
              <div className="px-2 py-10 text-center text-label text-faint">
                {t("Open a session first.")}
              </div>
            ) : !data && !error ? (
              <div className="flex items-center justify-center gap-2 py-16 text-label text-faint">
                <Loader2 size={14} className="animate-spin" />
                {t("Reading the tree…")}
              </div>
            ) : error ? (
              <div className="px-2 py-10 text-center text-label text-danger">{error}</div>
            ) : data && data.tree.length === 0 ? (
              <div className="px-2 py-10 text-center text-label text-faint">
                {t("This session has no entries yet.")}
              </div>
            ) : (
              <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
                {virtualizer.getVirtualItems().map((virtualRow) => {
                  const row = rows[virtualRow.index];
                  if (!row) return null;
                  return (
                    <div
                      key={virtualRow.key}
                      data-index={virtualRow.index}
                      ref={virtualizer.measureElement}
                      className="absolute left-0 top-0 w-full"
                      style={{ transform: `translateY(${virtualRow.start}px)` }}
                    >
                      <TreeRowView
                        node={row.node}
                        depth={row.depth}
                        leafId={leafId}
                        busy={busy}
                        onPick={navigate}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <DialogFooter className="justify-between">
            <CheckboxField
              checked={summarize}
              onCheckedChange={setSummarize}
              className="flex items-center gap-2 text-label text-subtle"
              ariaLabel={t("Summarize the branch I leave")}
            >
              {t("Summarize the branch I leave")}
            </CheckboxField>
            <Button
              variant="outline"
              size="md"
              disabled={busy !== null}
              onClick={async () => {
                setBusy("clone");
                try {
                  await onClone();
                  onOpenChange(false);
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                } finally {
                  setBusy(null);
                }
              }}
            >
              <GitBranch size={12} />
              {t("Clone branch")}
            </Button>
          </DialogFooter>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function TreeRowView({
  node,
  depth,
  leafId,
  busy,
  onPick,
}: {
  node: Node;
  depth: number;
  leafId: string | null;
  busy: string | null;
  onPick: (id: string) => void;
}) {
  const entry = node.entry;
  const active = leafId === entry.id;
  const title = entryTitle(entry);
  // Long sessions are linear chains. Limit the indent so deep rows keep a readable title.
  return (
    <button
      type="button"
      onClick={() => onPick(entry.id)}
      disabled={busy !== null}
      className={cn(
        "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors disabled:opacity-60",
        active ? "bg-brand-soft/60 text-fg" : "text-subtle hover:bg-surface-2 hover:text-fg",
      )}
      style={{ paddingLeft: 8 + Math.min(depth, MAX_TREE_INDENT) * 16 }}
    >
      <span
        className={cn(
          "mt-1 size-1.5 shrink-0 rounded-full",
          active ? "bg-brand" : "bg-border-strong",
        )}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="text-micro font-medium uppercase tracking-label text-faint">
            {t(
              entry.type === "message"
                ? (entry.role ?? "message")
                : entry.type.replaceAll("_", " "),
            )}
          </span>
          {active ? <span className="text-micro text-brand-ink">{t("current")}</span> : null}
          {busy === entry.id ? <Loader2 size={10} className="animate-spin" /> : null}
        </span>
        <span className="mt-0.5 line-clamp-2 block text-label leading-4">{title}</span>
      </span>
    </button>
  );
}

function flattenTree(nodes: Node[]): TreeRow[] {
  const rows: TreeRow[] = [];
  const stack = nodes.map((node) => ({ node, depth: 0 })).reverse();
  while (stack.length > 0) {
    const row = stack.pop();
    if (!row) break;
    rows.push(row);
    const children = row.node.children ?? [];
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ node: children[i]!, depth: row.depth + 1 });
    }
  }
  return rows;
}

function entryTitle(entry: Entry): string {
  if (entry.summary) return entry.summary;
  const msg = entry.message as { role?: string; content?: unknown } | undefined;
  if (!msg) return entry.type;
  if (typeof msg.content === "string") return msg.content.slice(0, 160);
  if (Array.isArray(msg.content)) {
    const parts: string[] = [];
    for (const block of msg.content as Array<{ type?: string; text?: string; thinking?: string }>) {
      if (block.type === "text" && block.text) parts.push(block.text);
      if (block.type === "thinking" && block.thinking) parts.push(`[thinking] ${block.thinking}`);
      if (block.type === "toolCall") parts.push("[tool call]");
    }
    return parts.join(" ").slice(0, 160) || entry.type;
  }
  return entry.type;
}

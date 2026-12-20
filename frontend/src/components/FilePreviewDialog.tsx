import * as Dialog from "@/components/ui/dialog-compat";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Button } from "@/components/ui/button";
import { Clipboard, FolderOpen, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";

import { api } from "../lib/api";
import type { ArchiveEntry, FileView } from "../mygo";

export function FilePreviewDialog({
  open,
  onOpenChange,
  workspace,
  path,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: string;
  path: string;
}) {
  const [view, setView] = useState<FileView | null>(null);
  const [member, setMember] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [memberPath, setMemberPath] = useState(path);
  const activeMember = memberPath === path ? member : "";
  useEffect(() => {
    setMember("");
    setMemberPath(path);
  }, [open, path]);

  useEffect(() => {
    if (!open || (!path && !activeMember)) return;
    let alive = true;
    setLoading(true);
    setError(null);
    const isUrl = /^https?:\/\//i.test(path);
    const target = activeMember ? `${path}!${activeMember}` : path;
    (isUrl && !activeMember ? api.fetchURL(target) : api.previewFile(workspace, target))
      .then((next) => {
        if (!alive) return;
        setView(next);
      })
      .catch((err) => {
        if (!alive) return;
        setView(null);
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, workspace, path, activeMember]);

  const isUrl = /^https?:\/\//i.test(path);
  const fullPath = isUrl ? path : `${workspace.replace(/\/$/, "")}/${path}`;
  const text = view?.text ?? "";
  const kind = view?.kind ?? "text";
  const entries = view?.entries ?? [];
  let notice = "";
  if (view?.notice === "media-too-large") {
    notice = t("Media is too large to preview ({kb} KB). Open it in the system viewer.", {
      kb: Math.round((view.size ?? 0) / 1024),
    });
  } else if (view?.notice === "no-text") {
    notice = t("No text found in this document.");
  } else if (view?.notice === "pdf-scanned") {
    notice = t("No text layer found. The PDF may be scanned.");
  } else if (view?.notice === "no-tables") {
    notice = t("No tables.");
  } else if (view?.notice === "tables-omitted") {
    notice = t("More than 20 tables; later tables are omitted.");
  }
  const displayText = text && notice ? `${text}\n\n${notice}` : notice || text;

  const openMember = (entry: ArchiveEntry) => {
    if (entry.name.endsWith("/")) return;
    setMember(entry.name);
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface width="xl">
          <DialogHeader
            title={
              <span className="truncate font-mono">{member ? `${path}!${member}` : path}</span>
            }
            description={`${t("Read-only preview")}${
              kind && kind !== "text" ? ` · ${t(kind)}` : ""
            }${view?.truncated ? ` · ${t("truncated")}` : ""}`}
            closeLabel={t("Close preview")}
            actions={
              <>
                {member ? (
                  <Button variant="outline" size="xs" onClick={() => setMember("")}>
                    {t("Back to archive")}
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  size="xs"
                  disabled={!text}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(text);
                      toast.success(t("File contents copied"));
                    } catch {
                      toast.error(t("Could not copy"));
                    }
                  }}
                >
                  <Clipboard size={11} />
                  {t("Copy")}
                </Button>
                {!isUrl ? (
                  <Button variant="outline" size="xs" onClick={() => void api.reveal(fullPath)}>
                    <FolderOpen size={11} />
                    {t("Open")}
                  </Button>
                ) : null}
              </>
            }
          />
          <div className="min-h-0 flex-1 overflow-auto scroll-thin p-3">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-label text-faint">
                <Loader2 size={14} className="animate-spin" />
                {t("Reading file…")}
              </div>
            ) : error ? (
              <div className="px-3 py-12 text-center text-label text-danger">{error}</div>
            ) : !view ? null : kind === "image" && view.dataUrl ? (
              <img
                src={view.dataUrl}
                alt={path}
                width={960}
                height={720}
                className="mx-auto h-auto max-h-[65vh] w-auto max-w-full rounded-md object-contain"
              />
            ) : kind === "video" && view.dataUrl ? (
              <video
                src={view.dataUrl}
                controls
                aria-label={path}
                className="mx-auto max-h-[65vh] max-w-full"
              />
            ) : kind === "audio" && view.dataUrl ? (
              <audio
                src={view.dataUrl}
                controls
                aria-label={path}
                className="mx-auto w-full max-w-xl"
              />
            ) : kind === "archive" ? (
              <div>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {entries.map((entry) => (
                    <li key={entry.name}>
                      <button
                        type="button"
                        disabled={entry.name.endsWith("/")}
                        onClick={() => openMember(entry)}
                        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-label text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-60"
                      >
                        <span className="min-w-0 flex-1 truncate font-mono text-micro">
                          {entry.name}
                        </span>
                        <span className="shrink-0 text-micro tabular-nums text-faint">
                          {entry.size} B
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : view.binary ? (
              <div className="px-3 py-12 text-center text-label text-faint">
                {t("Binary file")} · {Math.round((view.size ?? 0) / 1024)} KB
              </div>
            ) : (
              <pre className="whitespace-pre-wrap break-words font-mono code-text-dense leading-[1.6] text-subtle">
                {displayText}
              </pre>
            )}
          </div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

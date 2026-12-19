import * as Dialog from "@/components/ui/dialog-compat";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import {
  Clipboard,
  FolderOpen,
  Loader2,
  MessageSquarePlus,
  Minus,
  Plus,
  Undo2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";

import { api } from "../lib/api";
import { formatDiffComments, hunkLabel, hunkStats, selectHunks, splitDiff } from "../lib/diff";
import { useChat } from "../store/chat";
import { commentsNotInDraft, sessionComments, useDiffComments } from "../store/diff-comments";
import { ConfirmDialog } from "./ConfirmDialog";
import { DiffView } from "./DiffView";

export function DiffDialog({
  open,
  onOpenChange,
  workspace,
  path,
  sessionKey,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: string;
  path: string;
  sessionKey?: string;
  onChanged?: () => void;
}) {
  const [diff, setDiff] = useState("");
  const [unstaged, setUnstaged] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const load = async (alive = () => true) => {
    setLoading(true);
    setError(null);
    try {
      const [full, worktree] = await Promise.all([
        api.gitDiff(workspace, path),
        api.gitUnstagedDiff(workspace, path),
      ]);
      if (!alive()) return;
      setDiff(full);
      setUnstaged(worktree);
      setSelected(new Set());
    } catch (err) {
      if (alive()) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (alive()) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !path) return;
    let live = true;
    void load(() => live);
    return () => {
      live = false;
    };
    // The dialog reloads only when it opens or the path changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, workspace, path]);

  const parts = useMemo(() => splitDiff(unstaged), [unstaged]);
  const stats = useMemo(() => hunkStats(parts.hunks), [parts.hunks]);
  const patch = useMemo(() => selectHunks(unstaged, selected), [unstaged, selected]);
  const fullPath = `${workspace.replace(/\/$/, "")}/${path}`;
  const comments = useDiffComments((state) => state.comments);
  const pendingComments = useMemo(
    () => sessionComments(comments, sessionKey),
    [comments, sessionKey],
  );
  const draft = useChat((state) => (sessionKey ? (state.sessions[sessionKey]?.draft ?? "") : ""));
  const commentsToSend = useMemo(
    () => commentsNotInDraft(pendingComments, draft),
    [pendingComments, draft],
  );

  const sendComments = () => {
    if (!sessionKey || commentsToSend.length === 0) return;
    const session = useChat.getState().sessions[sessionKey];
    if (!session) {
      toast.error(t("Could not add comments to the prompt"));
      return;
    }
    const block = formatDiffComments(commentsToSend);
    const current = session.draft.replace(/\s+$/, "");
    useChat.getState().setDraft(sessionKey, current ? `${current}\n\n${block}` : block);
    useDiffComments.getState().queueComments(
      sessionKey,
      commentsToSend.map((comment) => comment.id),
    );
    toast.success(t("Comments added to the prompt"));
    onOpenChange(false);
  };

  const toggle = (index: number) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const apply = async (kind: "stage" | "discard") => {
    if (!patch) return;
    setBusy(true);
    try {
      if (kind === "stage") await api.gitStagePatch(workspace, patch);
      else await api.gitDiscardPatch(workspace, patch);
      toast.success(kind === "stage" ? t("Staged selected hunks") : t("Discarded selected hunks"));
      onChanged?.();
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setConfirmDiscard(false);
    }
  };

  return (
    <>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <DialogOverlay />
          <DialogSurface width="xl">
            <DialogHeader
              title={<span className="truncate font-mono">{path}</span>}
              description={t("Select hunks to stage or discard. The file itself stays in place.")}
              closeLabel={t("Close diff")}
              actions={
                <>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={!sessionKey || commentsToSend.length === 0}
                    onClick={sendComments}
                  >
                    <MessageSquarePlus size={11} />
                    {t("Send comments to prompt")}
                    {commentsToSend.length > 0 ? (
                      <span className="text-faint">· {commentsToSend.length}</span>
                    ) : null}
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={!diff}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(diff);
                        toast.success(t("Patch copied"));
                      } catch {
                        toast.error(t("Could not copy the patch"));
                      }
                    }}
                  >
                    <Clipboard size={11} />
                    {t("Copy patch")}
                  </Button>
                  <Button variant="outline" size="xs" onClick={() => void api.reveal(fullPath)}>
                    <FolderOpen size={11} />
                    {t("Reveal")}
                  </Button>
                </>
              }
            />
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/70 px-4 py-2 text-micro text-faint">
              <span>
                {t("{count} hunks", { count: parts.hunks.length })}
                {" · "}
                <span className="text-success">+{stats.additions}</span>{" "}
                <span className="text-danger">−{stats.deletions}</span>
              </span>
              <span className="ml-auto flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="xs"
                  disabled={busy || selected.size === 0}
                  onClick={() => void apply("stage")}
                >
                  <Plus size={11} />
                  {t("Stage selected")}
                </Button>
                <Button
                  variant="destructive"
                  size="xs"
                  disabled={busy || selected.size === 0}
                  onClick={() => setConfirmDiscard(true)}
                >
                  <Minus size={11} />
                  {t("Discard selected")}
                </Button>
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-auto scroll-thin p-3">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-label text-faint">
                  <Loader2 size={14} className="animate-spin" />
                  {t("Reading diff…")}
                </div>
              ) : error ? (
                <div className="px-3 py-12 text-center text-label text-danger">{error}</div>
              ) : parts.hunks.length > 0 ? (
                <div className="space-y-2">
                  {parts.hunks.map((hunk, index) => {
                    const summary = hunkStats([hunk]);
                    return (
                      <div
                        key={`${hunkLabel(hunk)}-${index}`}
                        className="overflow-hidden rounded-md border border-border"
                      >
                        <div className="flex items-center gap-2 border-b border-border/70 bg-surface-2/50 p-2">
                          <CheckboxField
                            checked={selected.has(index)}
                            onCheckedChange={() => toggle(index)}
                            ariaLabel={t("Select {hunk}", { hunk: hunkLabel(hunk) })}
                          >
                            <span className="font-mono text-micro text-subtle">
                              {hunkLabel(hunk)}
                            </span>
                          </CheckboxField>
                          <span className="ml-auto text-micro text-faint">
                            <span className="text-success">+{summary.additions}</span>{" "}
                            <span className="text-danger">−{summary.deletions}</span>
                          </span>
                        </div>
                        <DiffView
                          diff={hunk}
                          className="rounded-none border-0"
                          showHunkHeader={false}
                          sessionKey={sessionKey}
                          filePath={path}
                        />
                      </div>
                    );
                  })}
                </div>
              ) : diff.trim() ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-2/50 px-3 py-2 text-micro leading-5 text-faint">
                    <Undo2 size={11} />
                    {t("These changes are already staged. Unstage the file to edit its hunks.")}
                  </div>
                  <DiffView diff={diff} sessionKey={sessionKey} filePath={path} />
                </div>
              ) : (
                <div className="px-3 py-12 text-center text-label text-faint">
                  {t("No textual diff for this file.")}
                </div>
              )}
            </div>
          </DialogSurface>
        </Dialog.Portal>
      </Dialog.Root>
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title={t("Discard the selected hunks?")}
        message={t(
          "The selected lines leave the file and the index. This cannot be undone unless they are committed elsewhere.",
        )}
        confirmLabel={t("Discard")}
        danger
        busy={busy}
        onConfirm={() => apply("discard")}
      />
    </>
  );
}

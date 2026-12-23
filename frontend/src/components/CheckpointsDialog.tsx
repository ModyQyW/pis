import { GitBranch, History, Loader2, Plus, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import * as Dialog from "@/components/ui/dialog-compat";
import { Button } from "@/components/ui/button";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Field, TextInput } from "@/components/ui/field";
import { SectionLabel } from "@/components/ui/section-label";
import { api } from "../lib/api";
import { relativeTime } from "../lib/format";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { Checkpoint } from "../mygo";
import { ConfirmDialog } from "./ConfirmDialog";
import { DiffView } from "./DiffView";

type RestoreTarget = { checkpoint: Checkpoint; workspace: string };

export function CheckpointsDialog({
  open,
  onOpenChange,
  workspace,
  sessionId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace?: string;
  sessionId?: string;
}) {
  const [list, setList] = useState<Checkpoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [label, setLabel] = useState("");
  const [selectedCommit, setSelectedCommit] = useState<string | null>(null);
  const [diffText, setDiffText] = useState("");
  const [diffLoading, setDiffLoading] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<RestoreTarget | null>(null);
  const [restoring, setRestoring] = useState(false);
  const labelId = useId();
  const listSeq = useRef(0);
  const diffSeq = useRef(0);
  const contextRef = useRef("");
  contextRef.current = workspace && sessionId ? `${workspace}\u0000${sessionId}` : "";

  const load = useCallback(async (keyWorkspace: string, keySessionId: string) => {
    const expected = `${keyWorkspace}\u0000${keySessionId}`;
    const seq = ++listSeq.current;
    setLoading(true);
    try {
      const items = await api.listCheckpoints(keyWorkspace, keySessionId);
      if (seq !== listSeq.current || contextRef.current !== expected) return;
      setList(items);
    } catch (err) {
      if (seq !== listSeq.current || contextRef.current !== expected) return;
      setList([]);
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === listSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    listSeq.current += 1;
    diffSeq.current += 1;
    if (!open) {
      setLoading(false);
      return;
    }
    setList([]);
    setSelectedCommit(null);
    setDiffText("");
    setDiffLoading(false);
    setRestoreTarget(null);
    setLabel("");
    if (!workspace || !sessionId) {
      setLoading(false);
      return;
    }
    void load(workspace, sessionId);
    return () => {
      listSeq.current += 1;
      diffSeq.current += 1;
    };
  }, [open, workspace, sessionId, load]);

  const handleSave = async () => {
    if (!workspace || !sessionId || saving) return;
    const keyWorkspace = workspace;
    const keySessionId = sessionId;
    const expected = `${keyWorkspace}\u0000${keySessionId}`;
    setSaving(true);
    try {
      await api.createCheckpoint(
        keyWorkspace,
        keySessionId,
        label.trim() || t("Manual checkpoint"),
      );
      if (contextRef.current !== expected) return;
      setLabel("");
      await load(keyWorkspace, keySessionId);
      if (contextRef.current === expected) toast.success(t("Checkpoint saved"));
    } catch (err) {
      if (contextRef.current === expected) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDiff = async (commit: string) => {
    if (!workspace || !sessionId) return;
    if (selectedCommit === commit) {
      diffSeq.current += 1;
      setSelectedCommit(null);
      setDiffText("");
      setDiffLoading(false);
      return;
    }
    const expected = contextRef.current;
    const seq = ++diffSeq.current;
    setSelectedCommit(commit);
    setDiffText("");
    setDiffLoading(true);
    try {
      const out = await api.diffCheckpoint(workspace, commit);
      if (seq !== diffSeq.current || contextRef.current !== expected) return;
      setDiffText(out);
    } catch (err) {
      if (seq !== diffSeq.current || contextRef.current !== expected) return;
      toast.error(err instanceof Error ? err.message : String(err));
      setDiffText("");
    } finally {
      if (seq === diffSeq.current) setDiffLoading(false);
    }
  };

  const handleRestore = async () => {
    if (!restoreTarget || restoring) return;
    const target = restoreTarget;
    setRestoring(true);
    try {
      await api.restoreCheckpoint(target.workspace, target.checkpoint.commit);
      setRestoreTarget(null);
      diffSeq.current += 1;
      setSelectedCommit(null);
      setDiffText("");
      setDiffLoading(false);
      toast.success(t("Checkpoint restored"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setRestoring(false);
    }
  };

  return (
    <>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <DialogOverlay />
          <DialogSurface width="lg">
            <DialogHeader
              icon={<History size={15} />}
              title={t("Checkpoints")}
              description={t("Save Git snapshots of tracked files and restore them later.")}
              closeLabel={t("Close")}
            />

            <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 py-4">
              {!workspace ? (
                <p className="py-6 text-center text-label text-faint">
                  {t("Open a project to manage checkpoints.")}
                </p>
              ) : !sessionId ? (
                <p className="py-6 text-center text-label text-faint">
                  {t("Open a live session to manage checkpoints.")}
                </p>
              ) : (
                <>
                  <div className="mb-4 flex items-end gap-2">
                    <Field
                      label={t("Checkpoint label (optional)")}
                      htmlFor={labelId}
                      className="min-w-0 flex-1"
                    >
                      <TextInput
                        id={labelId}
                        value={label}
                        disabled={saving}
                        onChange={(e) => setLabel(e.target.value)}
                        placeholder={t("Manual checkpoint")}
                      />
                    </Field>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={saving}
                      onClick={() => void handleSave()}
                    >
                      {saving ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                      {t("Save checkpoint")}
                    </Button>
                  </div>

                  <SectionLabel>{t("Saved checkpoints")}</SectionLabel>

                  {loading && list.length === 0 ? (
                    <div className="flex items-center gap-2 py-8 text-label text-faint">
                      <Loader2 size={13} className="animate-spin" />
                      {t("Loading checkpoints…")}
                    </div>
                  ) : list.length === 0 ? (
                    <p className="py-6 text-center text-label text-faint">
                      {t("No checkpoints saved for this session yet.")}
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {list.map((cp) => {
                        const isDiffOpen = selectedCommit === cp.commit;
                        return (
                          <li
                            key={cp.id}
                            className="rounded-lg border border-border bg-surface-2/40 p-3"
                          >
                            <div className="flex items-center gap-2">
                              <GitBranch size={12} className="shrink-0 text-faint" />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="truncate text-label font-medium">
                                    {cp.label || cp.id}
                                  </span>
                                  <span className="font-mono text-micro text-faint">
                                    {cp.commit.slice(0, 8)}
                                  </span>
                                  {cp.createdAt ? (
                                    <span className="text-micro text-faint">
                                      {relativeTime(cp.createdAt)}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                              <Button
                                variant="outline"
                                size="xs"
                                disabled={loading || restoring}
                                onClick={() => void handleDiff(cp.commit)}
                              >
                                {t("Diff")}
                              </Button>
                              <Button
                                variant="outline"
                                size="xs"
                                disabled={loading || restoring}
                                onClick={() => setRestoreTarget({ checkpoint: cp, workspace })}
                              >
                                <RotateCcw size={11} />
                                {t("Restore")}
                              </Button>
                            </div>
                            {isDiffOpen ? (
                              <div className="mt-3 max-h-[320px] overflow-auto rounded-md border border-border bg-canvas p-2">
                                {diffLoading ? (
                                  <div className="flex items-center gap-2 py-6 text-label text-faint">
                                    <Loader2 size={12} className="animate-spin" />
                                    {t("Loading diff…")}
                                  </div>
                                ) : diffText ? (
                                  <DiffView diff={diffText} />
                                ) : (
                                  <p className="py-4 text-center text-micro text-faint">
                                    {t("No changes since this checkpoint.")}
                                  </p>
                                )}
                              </div>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}
            </div>
          </DialogSurface>
        </Dialog.Portal>
      </Dialog.Root>

      <ConfirmDialog
        open={Boolean(restoreTarget)}
        onOpenChange={(next) => {
          if (!next && !restoring) setRestoreTarget(null);
        }}
        title={t("Restore checkpoint?")}
        message={t(
          "This restores tracked files to commit {commit}. Uncommitted changes to tracked files will be overwritten.",
          { commit: restoreTarget?.checkpoint.commit.slice(0, 8) ?? "" },
        )}
        confirmLabel={t("Restore checkpoint")}
        danger
        busy={restoring}
        onConfirm={handleRestore}
      />
    </>
  );
}

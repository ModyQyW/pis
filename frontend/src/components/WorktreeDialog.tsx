import { FolderGit2, GitBranch, Loader2 } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import * as Dialog from "@/components/ui/dialog-compat";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Field, TextInput } from "@/components/ui/field";
import { SectionLabel } from "@/components/ui/section-label";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { MoveResult, Worktree } from "../mygo";
import { ConfirmDialog } from "./ConfirmDialog";

export function WorktreeDialog({
  open,
  onOpenChange,
  workspace,
  onOpen,
  sessionPath,
  sessionWorkspace,
  onMoved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace?: string;
  onOpen: (path: string) => void;
  sessionPath?: string;
  sessionWorkspace?: string;
  onMoved?: (result: MoveResult) => boolean | void | Promise<boolean | void>;
}) {
  const [list, setList] = useState<Worktree[]>([]);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [forcing, setForcing] = useState(false);
  const [path, setPath] = useState("");
  const [branch, setBranch] = useState("");
  const [createBranch, setCreateBranch] = useState(true);
  const [remove, setRemove] = useState<Worktree | null>(null);
  const [forceRemove, setForceRemove] = useState<{ worktree: Worktree; error: string } | null>(
    null,
  );
  const [moveBranch, setMoveBranch] = useState("");
  const [movePath, setMovePath] = useState("");
  const [moving, setMoving] = useState(false);
  const moveBranchId = useId();
  const movePathId = useId();
  const pathId = useId();
  const branchId = useId();
  const loadSeq = useRef(0);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const load = useCallback(
    async (keyWorkspace = workspace) => {
      if (!keyWorkspace) return;
      const seq = ++loadSeq.current;
      setLoading(true);
      try {
        const items = await api.worktrees(keyWorkspace);
        if (seq !== loadSeq.current || workspaceRef.current !== keyWorkspace) return;
        setList(items);
      } catch (err) {
        if (seq !== loadSeq.current || workspaceRef.current !== keyWorkspace) return;
        setList([]);
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        if (seq === loadSeq.current) setLoading(false);
      }
    },
    [workspace],
  );

  useEffect(() => {
    loadSeq.current += 1;
    if (!open) {
      setLoading(false);
      setRemove(null);
      setForceRemove(null);
      return;
    }
    setList([]);
    setPath("");
    setBranch("");
    setMoveBranch("");
    setMovePath("");
    if (!workspace) {
      setLoading(false);
      return;
    }
    void load(workspace);
    return () => {
      loadSeq.current += 1;
    };
  }, [open, workspace, load]);

  const moveSession = async () => {
    if (!sessionPath || !sessionWorkspace || !moveBranch.trim() || moving) return;
    setMoving(true);
    try {
      const result = await api.moveSessionToWorktree(
        sessionPath,
        sessionWorkspace,
        moveBranch.trim(),
        movePath.trim(),
      );
      setMoveBranch("");
      setMovePath("");
      const opened = await onMoved?.(result);
      if (opened === false) return;
      toast.success(t("Session moved to {branch}", { branch: result.branch }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setMoving(false);
    }
  };

  const add = async () => {
    if (!workspace || !path.trim() || adding) return;
    const keyWorkspace = workspace;
    setAdding(true);
    try {
      await api.addWorktree(keyWorkspace, path.trim(), branch.trim(), createBranch);
      if (workspaceRef.current !== keyWorkspace) return;
      setPath("");
      setBranch("");
      await load(keyWorkspace);
      if (workspaceRef.current === keyWorkspace) toast.success(t("Worktree created"));
    } catch (err) {
      if (workspaceRef.current === keyWorkspace) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setAdding(false);
    }
  };

  return (
    <>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <DialogOverlay />
          <DialogSurface width="md">
            <DialogHeader
              icon={<FolderGit2 size={15} />}
              title={t("Worktrees")}
              description={t("Parallel checkouts for the same repository. Open one as a project.")}
              closeLabel={t("Close worktrees")}
            />

            <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 py-4">
              {sessionPath && sessionWorkspace ? (
                <div className="mb-4 space-y-2 rounded-lg border border-border bg-surface-2/40 p-3">
                  <div className="text-label font-medium">
                    {t("Move current session to a worktree")}
                  </div>
                  <p className="text-micro leading-5 text-faint">
                    {t(
                      "Creates a branch and linked checkout, copies uncommitted and untracked changes, and continues in a copied session. The original stays unchanged.",
                    )}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label={t("Branch")} htmlFor={moveBranchId}>
                      <TextInput
                        id={moveBranchId}
                        value={moveBranch}
                        onChange={(event) => setMoveBranch(event.target.value)}
                        placeholder={t("new branch")}
                        spellCheck={false}
                        className="font-mono"
                      />
                    </Field>
                    <Field label={t("Worktree path (optional)")} htmlFor={movePathId}>
                      <TextInput
                        id={movePathId}
                        value={movePath}
                        onChange={(event) => setMovePath(event.target.value)}
                        placeholder={t("Absolute path")}
                        spellCheck={false}
                        className="font-mono"
                      />
                    </Field>
                  </div>
                  <div className="flex justify-end">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={moving || !moveBranch.trim()}
                      onClick={() => void moveSession()}
                    >
                      {moving ? <Loader2 size={11} className="animate-spin" /> : null}
                      {t("Move session")}
                    </Button>
                  </div>
                </div>
              ) : null}
              {!workspace ? (
                <p className="py-6 text-center text-label text-faint">
                  {t("Open a project first.")}
                </p>
              ) : loading && list.length === 0 ? (
                <div className="flex items-center gap-2 py-8 text-label text-faint">
                  <Loader2 size={13} className="animate-spin" />
                  {t("Reading worktrees…")}
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {list.map((wt) => (
                    <li
                      key={wt.path}
                      className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-2/40 px-3.5 py-2.5"
                    >
                      <GitBranch size={12} className="mt-0.5 shrink-0 text-faint" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-label font-medium">
                            {wt.branch || t(wt.detached ? "detached" : "worktree")}
                          </span>
                          {wt.locked ? (
                            <span className="text-micro text-warning">{t("locked")}</span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 truncate font-mono text-micro text-faint">{wt.path}</p>
                      </div>
                      <Button variant="outline" size="xs" onClick={() => onOpen(wt.path)}>
                        {t("Open")}
                      </Button>
                      {!wt.main && !wt.locked ? (
                        <Button
                          variant="quiet"
                          size="xs"
                          className="text-faint hover:bg-danger/10 hover:text-danger"
                          disabled={removing || forcing}
                          onClick={() => setRemove(wt)}
                        >
                          {t("Remove")}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}

              {workspace ? (
                <>
                  <SectionLabel className="mt-5">{t("New worktree")}</SectionLabel>
                  <div className="mt-2 flex items-end gap-2">
                    <Field label={t("Worktree path")} htmlFor={pathId} className="min-w-0 flex-1">
                      <TextInput
                        id={pathId}
                        value={path}
                        onChange={(e) => setPath(e.target.value)}
                        placeholder={t("Absolute path")}
                        className="font-mono"
                      />
                    </Field>
                    <Field label={t("Branch")} htmlFor={branchId} className="w-[180px]">
                      <TextInput
                        id={branchId}
                        value={branch}
                        onChange={(e) => setBranch(e.target.value)}
                        placeholder={createBranch ? t("new branch") : t("branch (optional)")}
                        className="font-mono"
                      />
                    </Field>
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <CheckboxField
                      checked={createBranch}
                      onCheckedChange={setCreateBranch}
                      className="flex items-center gap-1.5 text-micro text-subtle"
                      ariaLabel={t("Create branch")}
                    >
                      {t("Create branch")}
                    </CheckboxField>
                    <Button
                      variant="primary"
                      size="sm"
                      className="ml-auto"
                      disabled={adding || !path.trim() || (createBranch && !branch.trim())}
                      onClick={() => void add()}
                    >
                      {adding ? <Loader2 size={11} className="animate-spin" /> : null}
                      {t("Create worktree")}
                    </Button>
                  </div>
                </>
              ) : null}
            </div>
          </DialogSurface>
        </Dialog.Portal>
      </Dialog.Root>
      <ConfirmDialog
        open={Boolean(remove)}
        onOpenChange={(next) => {
          if (!next && !removing) setRemove(null);
        }}
        title={t("Remove {branch}?", { branch: remove?.branch ?? "worktree" })}
        message={t(
          "The worktree directory is removed. Its branch and commits remain in the repository. Git refuses if the worktree has uncommitted files.",
        )}
        confirmLabel={t("Remove")}
        danger
        busy={removing}
        onConfirm={async () => {
          if (!workspace || !remove || removing) return;
          const keyWorkspace = workspace;
          const target = remove;
          setRemoving(true);
          try {
            await api.removeWorktree(keyWorkspace, target.path, false);
            if (workspaceRef.current === keyWorkspace) setRemove(null);
            await load(keyWorkspace);
          } catch (err) {
            if (workspaceRef.current !== keyWorkspace) return;
            setRemove(null);
            const message = err instanceof Error ? err.message : String(err);
            if (/modified or untracked|contains modified|use --force|is dirty/i.test(message)) {
              setForceRemove({ worktree: target, error: message });
            } else {
              toast.error(message);
            }
          } finally {
            setRemoving(false);
          }
        }}
      />
      <ConfirmDialog
        open={Boolean(forceRemove)}
        onOpenChange={(next) => {
          if (!next && !forcing) setForceRemove(null);
        }}
        title={t("Discard uncommitted changes?")}
        message={t(
          "Git refused to remove this worktree: {error}\n\nForcing the removal deletes uncommitted files. The branch and committed work remain.",
          { error: forceRemove?.error ?? "" },
        )}
        confirmLabel={t("Force remove")}
        danger
        busy={forcing}
        onConfirm={async () => {
          if (!workspace || !forceRemove || forcing) return;
          const keyWorkspace = workspace;
          const target = forceRemove.worktree;
          setForcing(true);
          try {
            await api.removeWorktree(keyWorkspace, target.path, true);
            if (workspaceRef.current === keyWorkspace) setForceRemove(null);
            await load(keyWorkspace);
          } catch (err) {
            if (workspaceRef.current === keyWorkspace) {
              toast.error(err instanceof Error ? err.message : String(err));
            }
          } finally {
            setForcing(false);
          }
        }}
      />
    </>
  );
}

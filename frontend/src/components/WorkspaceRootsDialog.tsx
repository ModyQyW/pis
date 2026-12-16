import * as Dialog from "@/components/ui/dialog-compat";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/field";
import { FolderPlus, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";

export function WorkspaceRootsDialog({
  open,
  onOpenChange,
  workspace,
  sessionId,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace?: string;
  sessionId?: string;
  onChanged?: () => void;
}) {
  const [roots, setRoots] = useState<string[]>([]);
  const [repoPath, setRepoPath] = useState("");
  const [trusted, setTrusted] = useState(true);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const inputId = useId();

  const load = async () => {
    if (!workspace) {
      setRoots([]);
      return;
    }
    try {
      const resolved = await api.effectiveSettings(workspace);
      setRoots(resolved.extraRoots ?? []);
      setRepoPath(resolved.repoPath);
      setTrusted(resolved.trusted);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (!open) return;
    setInput("");
    void load();
  }, [open, workspace]);

  const save = async (next: string[]) => {
    if (!workspace) return;
    setBusy(true);
    try {
      const saved = await api.setWorkspaceRoots(workspace, next, sessionId ?? "");
      setRoots(saved);
      setInput("");
      onChanged?.();
      toast.success(t("Workspace roots saved"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const browse = async () => {
    try {
      const chosen = await api.chooseWorkspaceRoot();
      if (chosen) await save([...roots, chosen]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const remove = async (root: string) => {
    if (!workspace) return;
    setBusy(true);
    try {
      const saved = await api.removeWorkspaceRoot(workspace, root, sessionId ?? "");
      setRoots(saved);
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface width="lg">
          <DialogHeader
            title={t("Workspace roots")}
            description={t(
              "Additional folders this session and its agents can read and write. Roots are saved in the repository settings file. Relative paths resolve from the project folder. A sandboxed session keeps its start roots; open a new chat to apply changes.",
            )}
            closeLabel={t("Close workspace roots")}
          />
          <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 py-4">
            {!workspace ? (
              <p className="text-label text-faint">{t("Open a project first.")}</p>
            ) : (
              <>
                {!trusted ? (
                  <p className="mb-3 text-micro leading-4 text-warning">
                    {t("Trust this project to apply its sandbox, approvals, and extra roots.")}
                  </p>
                ) : null}
                <div className="space-y-1.5">
                  {roots.length === 0 ? (
                    <p className="text-micro text-faint">{t("No extra workspace roots.")}</p>
                  ) : (
                    roots.map((root) => (
                      <div
                        key={root}
                        className="flex items-center gap-2 rounded-md border border-border bg-canvas px-2.5 py-1.5"
                      >
                        <span className="min-w-0 flex-1 truncate font-mono text-label text-subtle">
                          {root}
                        </span>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          disabled={busy}
                          aria-label={t("Remove root")}
                          onClick={() => void remove(root)}
                        >
                          <X size={12} />
                        </Button>
                      </div>
                    ))
                  )}
                </div>
                <div className="mt-4 flex items-end gap-2 border-t border-border pt-3">
                  <div className="min-w-0 flex-1">
                    <Field label={t("Add root path")} htmlFor={inputId}>
                      <TextInput
                        id={inputId}
                        value={input}
                        onChange={(event) => setInput(event.target.value)}
                        placeholder="/path/to/shared"
                        spellCheck={false}
                      />
                    </Field>
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy || !input.trim()}
                    onClick={() => void save([...roots, input.trim()])}
                  >
                    {t("Add root")}
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => void browse()}>
                    <FolderPlus size={12} />
                    {t("Browse…")}
                  </Button>
                </div>
                {repoPath ? (
                  <p className="mt-3 truncate font-mono text-micro text-faint">{repoPath}</p>
                ) : null}
              </>
            )}
          </div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

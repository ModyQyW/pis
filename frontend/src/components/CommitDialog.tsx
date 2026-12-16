import * as Dialog from "@/components/ui/dialog-compat";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import {
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogSurface,
} from "@/components/ui/dialog-shell";
import { Field, Textarea } from "@/components/ui/field";
import { GitCommitHorizontal, Loader2, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { File, Status } from "../mygo";

export function CommitDialog({
  open,
  onOpenChange,
  workspace,
  status,
  onCommitted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: string;
  status: Status | null;
  onCommitted: () => void;
}) {
  const files = useMemo(() => status?.files ?? [], [status]);
  const staged = useMemo(() => files.filter((file) => file.staged), [files]);
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState<"staged" | "files">("staged");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMessage("");
    setMode(staged.length ? "staged" : "files");
    setSelected(new Set(files.map((file) => file.path)));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (file: File) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(file.path)) next.delete(file.path);
      else next.add(file.path);
      return next;
    });
  };

  const generate = async () => {
    setGenerating(true);
    try {
      const next = await api.generateCommitMessage(workspace);
      setMessage(next);
      toast.success(t("Commit message generated"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const submit = async () => {
    if (!message.trim()) {
      toast.error(t("Write a commit message."));
      return;
    }
    if (mode === "staged" && staged.length === 0) {
      toast.error(t("No staged changes to commit."));
      return;
    }
    if (mode === "files" && selected.size === 0) {
      toast.error(t("Select at least one file."));
      return;
    }
    setBusy(true);
    try {
      const result = await api.gitCommit(workspace, {
        message: message.trim(),
        paths: mode === "files" ? [...selected] : undefined,
      });
      toast.success(t("Committed {hash}", { hash: result.hash }), {
        description: result.summary,
      });
      onCommitted();
      onOpenChange(false);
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
        <DialogSurface width="md">
          <DialogHeader
            title={t("Commit changes")}
            description={t(
              "Commit only what you selected. Work in the index and the worktree that is not selected stays where it is.",
            )}
            icon={<GitCommitHorizontal size={14} />}
            closeLabel={t("Close commit")}
          />
          <div className="min-h-0 flex-1 overflow-y-auto scroll-thin space-y-4 px-5 py-4">
            <div className="flex justify-end">
              <Button
                variant="ghost"
                size="sm"
                disabled={generating}
                onClick={() => void generate()}
              >
                {generating ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : (
                  <Sparkles size={11} />
                )}
                {t("Generate from diff")}
              </Button>
            </div>
            <Field label={t("Message")}>
              <Textarea
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                rows={3}
                placeholder={t("Describe the change")}
                autoFocus
              />
            </Field>
            <div className="space-y-2">
              <CheckboxField
                checked={mode === "staged"}
                onCheckedChange={() => setMode("staged")}
                ariaLabel={t("Commit staged changes")}
                disabled={staged.length === 0}
                className="items-start text-label leading-4"
                checkboxClassName="mt-0.5"
              >
                <span>
                  {t("Commit staged changes")}
                  <span className="block text-micro text-faint">
                    {t("{count} staged files", { count: staged.length })}
                  </span>
                </span>
              </CheckboxField>
              <CheckboxField
                checked={mode === "files"}
                onCheckedChange={() => setMode("files")}
                ariaLabel={t("Commit selected files")}
                className="items-start text-label leading-4"
                checkboxClassName="mt-0.5"
              >
                <span>
                  {t("Commit selected files")}
                  <span className="block text-micro text-faint">
                    {t("Uses a temporary index. Staged work you do not select stays staged.")}
                  </span>
                </span>
              </CheckboxField>
            </div>
            {mode === "files" ? (
              <div className="max-h-56 overflow-y-auto scroll-thin rounded-md border border-border">
                {files.length === 0 ? (
                  <p className="px-3 py-4 text-center text-label text-faint">
                    {t("No changed files.")}
                  </p>
                ) : (
                  files.map((file) => (
                    <CheckboxField
                      key={file.path}
                      checked={selected.has(file.path)}
                      onCheckedChange={() => toggle(file)}
                      ariaLabel={t("Include {path}", { path: file.path })}
                      className="flex w-full items-center gap-2 border-b border-border/60 px-3 py-1.5 last:border-0"
                    >
                      <span className="min-w-0 flex-1 truncate font-mono text-micro">
                        {file.path}
                      </span>
                      <span className="shrink-0 text-micro text-faint">
                        {file.staged ? t("staged") : t("not staged")}
                      </span>
                    </CheckboxField>
                  ))
                )}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Dialog.Close asChild>
              <Button variant="outline" size="md" disabled={busy}>
                {t("Cancel")}
              </Button>
            </Dialog.Close>
            <Button variant="primary" size="md" disabled={busy} onClick={() => void submit()}>
              {busy ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <GitCommitHorizontal size={12} />
              )}
              {t("Commit")}
            </Button>
          </DialogFooter>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

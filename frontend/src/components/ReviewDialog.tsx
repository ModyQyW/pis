import * as Dialog from "@/components/ui/dialog-compat";
import { Button } from "@/components/ui/button";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Field, TextInput } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Loader2, ScanSearch } from "lucide-react";
import { useState } from "react";

import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { startReview } from "../lib/review-run";
import { toast } from "../lib/toast";

export function ReviewDialog({
  open,
  onOpenChange,
  workspace,
  sessionId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: string;
  sessionId: string | null;
}) {
  const [target, setTarget] = useState("working");
  const [commit, setCommit] = useState("HEAD");
  const [base, setBase] = useState("main");
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (!sessionId) {
      toast.error(t("Open a chat before starting a review."));
      return;
    }
    setBusy(true);
    try {
      const value = target === "commit" ? commit : target === "range" ? base : "";
      const result = await api.gitReviewDiff(workspace, target, value, "HEAD");
      if (!result.diff.trim()) {
        toast.error(t("There is no diff to review."));
        return;
      }
      await startReview(sessionId, result.label, result.diff, result.truncated);
      toast.success(t("Review started"), {
        description: t("{count} changed files", { count: result.files }),
      });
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
            title={t("Review a change")}
            description={t(
              "The session reads the diff and reports only bugs this change introduces. Files are not edited.",
            )}
            icon={<ScanSearch size={14} />}
            closeLabel={t("Close review")}
          />
          <div className="space-y-4 px-5 py-4">
            <Field label={t("What to review")}>
              <Select
                ariaLabel={t("What to review")}
                value={target}
                onValueChange={setTarget}
                options={[
                  { value: "working", label: t("Working tree") },
                  { value: "commit", label: t("One commit") },
                  { value: "range", label: t("Changes since a branch") },
                ]}
              />
            </Field>
            {target === "commit" ? (
              <Field
                label={t("Commit")}
                hint={t("A SHA, branch, or tag. HEAD reviews the latest commit.")}
              >
                <TextInput
                  value={commit}
                  onChange={(event) => setCommit(event.target.value)}
                  placeholder="HEAD"
                  spellCheck={false}
                />
              </Field>
            ) : null}
            {target === "range" ? (
              <Field
                label={t("Base branch")}
                hint={t("The review covers everything after this branch.")}
              >
                <TextInput
                  value={base}
                  onChange={(event) => setBase(event.target.value)}
                  placeholder="main"
                  spellCheck={false}
                />
              </Field>
            ) : null}
            {!sessionId ? (
              <p className="text-label text-warning">
                {t("Open a chat before starting a review.")}
              </p>
            ) : null}
          </div>
          <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
            <Dialog.Close asChild>
              <Button variant="outline" size="md" disabled={busy}>
                {t("Cancel")}
              </Button>
            </Dialog.Close>
            <Button
              variant="brand"
              size="md"
              disabled={busy || !sessionId}
              onClick={() => void run()}
            >
              {busy ? <Loader2 size={12} className="animate-spin" /> : <ScanSearch size={12} />}
              {t("Start review")}
            </Button>
          </div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

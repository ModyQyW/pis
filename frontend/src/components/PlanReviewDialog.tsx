import * as Dialog from "@/components/ui/dialog-compat";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { useEffect, useId, useState } from "react";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import type { Model } from "../mygo";

export function PlanReviewDialog({
  open,
  onOpenChange,
  plan,
  sessionId,
  onImplement,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: string;
  sessionId?: string;
  onImplement: (input: {
    plan: string;
    comments: string;
    model: { provider: string; id: string } | null;
  }) => Promise<void>;
}) {
  const id = useId();
  const [edited, setEdited] = useState(plan);
  const [comments, setComments] = useState("");
  const [models, setModels] = useState<Model[]>([]);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEdited(plan);
    setComments("");
    setChoice("");
    if (!sessionId) {
      setModels([]);
      return;
    }
    let alive = true;
    api
      .getModels(sessionId)
      .then((list) => {
        if (alive) setModels(list);
      })
      .catch(() => {
        if (alive) setModels([]);
      });
    return () => {
      alive = false;
    };
  }, [open, plan, sessionId]);

  const selected = models.find((model) => `${model.provider}/${model.id}` === choice) ?? null;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface width="xl">
          <DialogHeader
            title={t("Review the plan")}
            description={t(
              "Edit the plan and add comments before implementation. Cancel keeps planning read-only.",
            )}
            closeLabel={t("Close plan review")}
          />
          <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 py-4">
            <Field label={t("Plan")} htmlFor={`${id}-plan`}>
              <Textarea
                id={`${id}-plan`}
                value={edited}
                onChange={(event) => setEdited(event.target.value)}
                rows={16}
                className="font-mono leading-5"
              />
            </Field>
            <Field
              label={t("Comments for the implementation")}
              htmlFor={`${id}-comments`}
              className="mt-3"
            >
              <Textarea
                id={`${id}-comments`}
                value={comments}
                onChange={(event) => setComments(event.target.value)}
                rows={3}
                placeholder={t("What should change or stay the same?")}
                className="leading-5"
              />
            </Field>
            <div className="mt-3 flex flex-col gap-1 text-micro text-subtle">
              <span>{t("Implementation model")}</span>
              <Select
                value={choice}
                options={[
                  { value: "", label: t("Keep the current model") },
                  ...models.map((model) => ({
                    value: `${model.provider}/${model.id}`,
                    label: `${model.provider} / ${model.name || model.id}`,
                  })),
                ]}
                onValueChange={setChoice}
                ariaLabel={t("Implementation model")}
                disabled={busy}
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => onOpenChange(false)}
              >
                {t("Cancel")}
              </Button>
              <Button
                size="sm"
                disabled={busy || !edited.trim()}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onImplement({
                      plan: edited.trim(),
                      comments: comments.trim(),
                      model: selected ? { provider: selected.provider, id: selected.id } : null,
                    });
                    onOpenChange(false);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? t("Starting…") : t("Implement plan")}
              </Button>
            </div>
          </div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

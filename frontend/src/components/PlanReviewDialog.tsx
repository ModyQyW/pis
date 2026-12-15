import * as Dialog from "@/components/ui/dialog-compat";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { useEffect, useId, useState } from "react";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import type { Model } from "../mygo";

export type PlanExecutionMode = "keep" | "compact" | "fresh";

export function PlanReviewDialog({
  open,
  onOpenChange,
  plan,
  sessionId,
  onImplement,
  onRefine,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: string;
  sessionId?: string;
  onImplement: (input: {
    plan: string;
    comments: string;
    model: { provider: string; id: string } | null;
    mode: PlanExecutionMode;
  }) => Promise<void>;
  onRefine: (input: { plan: string; comments: string }) => Promise<void>;
}) {
  const id = useId();
  const [edited, setEdited] = useState(plan);
  const [comments, setComments] = useState("");
  const [models, setModels] = useState<Model[]>([]);
  const [choice, setChoice] = useState("");
  const [mode, setMode] = useState<PlanExecutionMode>("keep");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEdited(plan);
    setComments("");
    setChoice("");
    setMode("keep");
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
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1 text-micro text-subtle">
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
              <div className="flex flex-col gap-1 text-micro text-subtle">
                <span>{t("Context for implementation")}</span>
                <Select
                  value={mode}
                  options={[
                    { value: "keep", label: t("Keep context") },
                    { value: "compact", label: t("Compact context") },
                    { value: "fresh", label: t("Fresh session") },
                  ]}
                  onValueChange={(value) => setMode(value as PlanExecutionMode)}
                  ariaLabel={t("Context for implementation")}
                  disabled={busy}
                />
              </div>
            </div>
            <p className="mt-1.5 text-micro leading-4 text-faint">
              {t(
                "Keep context uses the full planning chat. Compact context summarizes it first. A fresh session starts with only the plan.",
              )}
            </p>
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
                variant="outline"
                size="sm"
                disabled={busy || !edited.trim() || !comments.trim()}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onRefine({
                      plan: edited.trim(),
                      comments: comments.trim(),
                    });
                    onOpenChange(false);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t("Refine plan")}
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
                      mode,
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

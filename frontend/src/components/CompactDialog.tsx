import * as Dialog from "@/components/ui/dialog-compat";
import {
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogSurface,
} from "@/components/ui/dialog-shell";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { useId, useState } from "react";
import { t } from "../lib/i18n";

export type CompactMode = "compact" | "handoff" | "shake";

export function CompactDialog({
  open,
  onOpenChange,
  mode,
  onCompact,
  onHandoff,
  onShake,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: CompactMode;
  onCompact: (focus: string) => Promise<void>;
  onHandoff: (focus: string) => Promise<void>;
  onShake: (mode: "elide" | "images" | "thinking") => Promise<void>;
}) {
  const id = useId();
  const [focus, setFocus] = useState("");
  const [shake, setShake] = useState<"elide" | "images" | "thinking">("elide");
  const [busy, setBusy] = useState(false);
  const title =
    mode === "compact"
      ? t("Compact with focus")
      : mode === "handoff"
        ? t("Handoff checkpoint")
        : t("Drop bulk output");
  const description =
    mode === "compact"
      ? t("Compaction summarizes the session. Focus text tells the summary what to keep.")
      : mode === "handoff"
        ? t("Create a structured checkpoint and save it in the plan folder.")
        : t("Drop large tool output, images, or thinking from older context without a model call.");
  const submit = async () => {
    setBusy(true);
    try {
      if (mode === "compact") await onCompact(focus.trim());
      else if (mode === "handoff") await onHandoff(focus.trim());
      else await onShake(shake);
      onOpenChange(false);
    } catch {
      // The action handler reports the error toast; keep the dialog open.
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface width="md">
          <DialogHeader title={title} description={description} closeLabel={t("Close dialog")} />
          <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 py-4">
            {mode === "shake" ? (
              <Select
                value={shake}
                options={[
                  { value: "elide", label: t("Elide old bulk tool output") },
                  { value: "images", label: t("Drop old images") },
                  { value: "thinking", label: t("Drop old thinking") },
                ]}
                onValueChange={(value) => setShake(value as "elide" | "images" | "thinking")}
                ariaLabel={t("Drop bulk output")}
                disabled={busy}
              />
            ) : (
              <Field
                label={mode === "compact" ? t("Focus") : t("Focus or notes")}
                htmlFor={`${id}-focus`}
              >
                <TextInput
                  id={`${id}-focus`}
                  value={focus}
                  onChange={(event) => setFocus(event.target.value)}
                  placeholder={
                    mode === "compact"
                      ? t("Keep recent changes and open failures")
                      : t("Next steps and key files")
                  }
                />
              </Field>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" size="md" disabled={busy} onClick={() => onOpenChange(false)}>
              {t("Cancel")}
            </Button>
            <Button variant="primary" size="md" disabled={busy} onClick={() => void submit()}>
              {busy ? t("Working…") : mode === "shake" ? t("Drop") : title}
            </Button>
          </DialogFooter>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

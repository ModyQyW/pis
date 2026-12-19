import * as Dialog from "@/components/ui/dialog-compat";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Button } from "@/components/ui/button";
import { Field, Textarea, TextInput } from "@/components/ui/field";
import { useEffect, useId, useState } from "react";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { Schedule } from "../mygo";
import { ConfirmDialog } from "./ConfirmDialog";
import { SectionLabel } from "./ui/section-label";

function localInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function ScheduleDialog({
  open,
  onOpenChange,
  sessionFile,
  workspace,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionFile?: string;
  workspace: string;
}) {
  const id = useId();
  const [message, setMessage] = useState("");
  const [due, setDue] = useState(() => localInput(new Date(Date.now() + 5 * 60_000)));
  const [list, setList] = useState<Schedule[]>([]);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState<Schedule | null>(null);

  const load = async () => {
    try {
      setList(await api.schedules());
    } catch {
      setList([]);
    }
  };

  useEffect(() => {
    if (!open) return;
    setMessage("");
    setDue(localInput(new Date(Date.now() + 5 * 60_000)));
    void load();
  }, [open]);

  const add = async () => {
    if (!sessionFile) {
      toast.error(t("Open a saved session before scheduling a prompt."));
      return;
    }
    const text = message.trim();
    if (!text) return;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(due.trim())) {
      toast.error(t("Use the time format YYYY-MM-DDTHH:MM."));
      return;
    }
    const when = new Date(due.trim());
    if (Number.isNaN(when.getTime())) {
      toast.error(t("Choose a valid due time."));
      return;
    }
    setBusy(true);
    try {
      await api.addSchedule(sessionFile, workspace, text, when.toISOString());
      setMessage("");
      await load();
      toast.success(t("Prompt scheduled"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id: string) => {
    setBusy(true);
    try {
      await api.cancelSchedule(id);
      await load();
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
            title={t("Schedule a prompt")}
            description={t(
              "PiS sends the prompt when the session is open after the due time. A closed session waits until you open it again.",
            )}
            closeLabel={t("Close schedule dialog")}
          />
          <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-6 py-5">
            <div className="space-y-3">
              <Field label={t("Prompt")} htmlFor={`${id}-prompt`}>
                <Textarea
                  id={`${id}-prompt`}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  rows={3}
                  placeholder={t("What should the session do?")}
                />
              </Field>
              <Field
                label={t("Due time")}
                htmlFor={`${id}-due`}
                hint={t("Use the time format YYYY-MM-DDTHH:MM.")}
              >
                <TextInput
                  id={`${id}-due`}
                  value={due}
                  onChange={(event) => setDue(event.target.value)}
                  placeholder={t("2026-12-15T09:30")}
                  spellCheck={false}
                />
              </Field>
              <div className="flex justify-end">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy || !message.trim()}
                  onClick={() => void add()}
                >
                  {t("Schedule")}
                </Button>
              </div>
            </div>
            <div className="mt-5 border-t border-border pt-4">
              <SectionLabel>{t("Saved schedules")}</SectionLabel>
              {list.length === 0 ? (
                <p className="mt-2 text-micro leading-5 text-faint">{t("No schedules saved.")}</p>
              ) : (
                <ul className="mt-2.5 space-y-2">
                  {list.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-start gap-3 rounded-lg border border-border bg-surface px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-label text-fg">{item.message}</p>
                        <p className="mt-1 text-micro leading-5 text-faint">
                          {new Date(item.dueAt).toLocaleString()} ·{" "}
                          {item.sessionFile.split("/").pop()}
                        </p>
                      </div>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setCancelling(item)}
                      >
                        {t("Cancel")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </DialogSurface>
      </Dialog.Portal>
      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(next) => !next && setCancelling(null)}
        title={t("Cancel this schedule?")}
        message={t("The saved schedule is removed and will not send its prompt.")}
        confirmLabel={t("Cancel schedule")}
        danger
        busy={busy}
        onConfirm={async () => {
          if (!cancelling) return;
          await cancel(cancelling.id);
          setCancelling(null);
        }}
      />
    </Dialog.Root>
  );
}

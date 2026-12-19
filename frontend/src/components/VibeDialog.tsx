import * as Dialog from "@/components/ui/dialog-compat";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { VibeRun } from "../mygo";

function statusLabel(status: string): string {
  switch (status) {
    case "starting":
      return t("Starting");
    case "running":
      return t("Running");
    case "review":
      return t("Reviewing");
    case "settled":
      return t("Completed");
    case "error":
      return t("Error");
    case "stopped":
      return t("Stopped");
    default:
      return status;
  }
}

export function VibeDialog({
  open,
  onOpenChange,
  workspace,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace?: string;
}) {
  const [prompt, setPrompt] = useState("");
  const [workers, setWorkers] = useState("3");
  const [runs, setRuns] = useState<VibeRun[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [followUps, setFollowUps] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const next = await api.vibeRuns();
      setRuns(next);
      setSelectedId((current) => current || next[0]?.id || "");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (!open) return;
    void load();
    const timer = setInterval(() => void load(), 1500);
    return () => clearInterval(timer);
  }, [open]);

  const selected = runs.find((run) => run.id === selectedId) ?? runs[0] ?? null;

  const start = async () => {
    if (!workspace) {
      toast.error(t("Open a project first."));
      return;
    }
    if (!prompt.trim()) return;
    setBusy(true);
    try {
      const run = await api.vibeStart(workspace, prompt.trim(), Number(workers));
      setPrompt("");
      setSelectedId(run.id);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const followUp = async (workerId: string) => {
    if (!selected) return;
    const message = followUps[workerId]?.trim();
    if (!message) return;
    setBusy(true);
    try {
      await api.vibeFollowUp(selected.id, workerId, message);
      setFollowUps((current) => ({ ...current, [workerId]: "" }));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await api.vibeStop(selected.id);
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
        <DialogSurface width="xl">
          <DialogHeader
            title={t("Vibe team")}
            description={t(
              "Send one prompt to parallel persistent workers, then read a review of their outputs. Follow up with any worker.",
            )}
            closeLabel={t("Close vibe dialog")}
          />
          <div className="grid min-h-0 flex-1 grid-cols-[260px_minmax(0,1fr)]">
            <aside className="flex min-h-0 flex-col border-r border-border p-3">
              <Field label={t("Prompt")}>
                <Textarea
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  rows={4}
                  placeholder={t("Describe the task for the team.")}
                />
              </Field>
              <div className="mt-2 flex items-end gap-2">
                <div className="w-24">
                  <Field label={t("Workers")}>
                    <Select
                      value={workers}
                      options={["2", "3", "4", "5", "6", "7", "8"].map((n) => ({
                        value: n,
                        label: n,
                      }))}
                      onValueChange={setWorkers}
                      ariaLabel={t("Workers")}
                    />
                  </Field>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy || !prompt.trim() || !workspace}
                  onClick={() => void start()}
                >
                  {t("Start team")}
                </Button>
              </div>
              <div className="mt-4 min-h-0 flex-1 overflow-y-auto scroll-thin border-t border-border pt-2">
                {runs.length === 0 ? (
                  <p className="text-micro text-faint">{t("No vibe runs yet.")}</p>
                ) : (
                  <ul className="space-y-1.5">
                    {runs.map((run) => (
                      <li key={run.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(run.id)}
                          className={`w-full rounded-lg px-2.5 py-2 text-left text-label ${
                            selected?.id === run.id
                              ? "bg-surface-2 font-medium text-fg"
                              : "text-subtle hover:bg-surface-2"
                          }`}
                        >
                          <span className="line-clamp-2 block">{run.prompt}</span>
                          <span className="mt-0.5 block text-micro leading-5 text-faint">
                            {statusLabel(run.status)} · {run.workers.length} {t("workers")}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </aside>
            <section className="min-h-0 overflow-y-auto scroll-thin p-4">
              {!selected ? (
                <p className="text-label text-faint">
                  {t("Start a team to see worker outputs and the review.")}
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-micro uppercase tracking-label text-faint">
                        {t("Team run")} · {statusLabel(selected.status)}
                      </div>
                      <p className="mt-0.5 text-label text-fg">{selected.prompt}</p>
                      {selected.error ? (
                        <p className="mt-1 text-micro text-danger">{selected.error}</p>
                      ) : null}
                    </div>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy}
                      onClick={() => void stop()}
                    >
                      {t("Stop team")}
                    </Button>
                  </div>
                  <div className="grid gap-2 md:grid-cols-2">
                    {selected.workers.map((worker) => (
                      <div
                        key={worker.id}
                        className="flex min-w-0 flex-col rounded-lg border border-border bg-canvas p-2.5"
                      >
                        <div className="flex items-center justify-between text-micro text-faint">
                          <span>{t("Worker {index}", { index: worker.index + 1 })}</span>
                          <span>{statusLabel(worker.status)}</span>
                        </div>
                        <pre className="mt-1.5 max-h-[220px] min-h-[72px] overflow-auto whitespace-pre-wrap font-sans text-label leading-5 text-subtle">
                          {worker.output || worker.error || t("Waiting for output…")}
                        </pre>
                        <div className="mt-2 flex gap-1.5">
                          <input
                            value={followUps[worker.id] ?? ""}
                            onChange={(event) =>
                              setFollowUps((current) => ({
                                ...current,
                                [worker.id]: event.target.value,
                              }))
                            }
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                                void followUp(worker.id);
                              }
                            }}
                            placeholder={t("Follow up with this worker…")}
                            className="h-7 min-w-0 flex-1 rounded-md border border-control bg-surface px-2 text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
                          />
                          <Button
                            size="xs"
                            disabled={busy || !(followUps[worker.id] ?? "").trim()}
                            onClick={() => void followUp(worker.id)}
                          >
                            {t("Send")}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-lg border border-brand/25 bg-brand-soft/30 p-3">
                    <div className="text-micro uppercase tracking-label text-faint">
                      {t("Review")}
                    </div>
                    <pre className="mt-1 whitespace-pre-wrap font-sans text-label leading-5 text-fg">
                      {selected.review || t("The review starts after every worker finishes.")}
                    </pre>
                  </div>
                </div>
              )}
            </section>
          </div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

import * as Dialog from "@/components/ui/dialog-compat";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import { DialogHeader, DialogOverlay, DialogSurface } from "@/components/ui/dialog-shell";
import { Field, TextInput, Textarea } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import {
  Bot,
  CircleAlert,
  CircleCheck,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Square,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useId, useState } from "react";

import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { Definition, Run } from "../mygo";
import { ConfirmDialog } from "./ConfirmDialog";

const BLANK: Definition = {
  id: "",
  name: "",
  instructions: "",
  tools: ["read", "grep", "find", "ls"],
  model: { provider: "", model: "", thinking: "" },
  enabled: true,
  maxCost: 0,
  worktree: false,
};

export function AgentsDialog({
  open,
  onOpenChange,
  workspace,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: string;
}) {
  const [tab, setTab] = useState<"definitions" | "runs">("runs");
  const [defs, setDefs] = useState<Definition[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [draft, setDraft] = useState<Definition>(BLANK);
  const [maxCostInput, setMaxCostInput] = useState("0");
  const costId = useId();
  const [tools, setTools] = useState("");
  const [task, setTask] = useState("");
  const [defId, setDefId] = useState("");
  const [activeRun, setActiveRun] = useState<string | null>(null);
  const [output, setOutput] = useState("");
  const [steer, setSteer] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Definition | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = async () => {
    const [definitions, nextRuns] = await Promise.all([api.agentDefinitions(), api.agentRuns()]);
    setDefs(definitions);
    setRuns(nextRuns);
    setDefId((current) => current || definitions.find((def) => def.enabled)?.id || "");
    return nextRuns;
  };

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void load().catch((err) => {
      if (alive) toast.error(err instanceof Error ? err.message : String(err));
    });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open || tab !== "runs") return;
    const timer = setInterval(() => {
      void api
        .agentRuns()
        .then(setRuns)
        .catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [open, tab]);

  const selected = useMemo(
    () => runs.find((run) => run.id === activeRun) ?? null,
    [runs, activeRun],
  );

  useEffect(() => {
    if (!selected) {
      setOutput("");
      return;
    }
    setOutput(selected.output ?? "");
    if (selected.status === "running" || selected.status === "starting") return;
    void api
      .agentOutput(selected.id)
      .then(setOutput)
      .catch(() => {});
  }, [selected?.id, selected?.status, selected?.output]);

  const edit = (def: Definition) => {
    setDraft(def);
    setMaxCostInput(String(def.maxCost ?? 0));
    setTools(def.tools.join(", "));
    setTab("definitions");
  };

  const save = async () => {
    setBusy("save");
    try {
      const parsedCost = Number(maxCostInput.trim() || "0");
      const saved = await api.agentSaveDefinition({
        ...draft,
        maxCost: Number.isFinite(parsedCost) ? parsedCost : 0,
        tools: tools
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean),
      });
      setDraft(saved);
      setMaxCostInput(String(saved.maxCost ?? 0));
      setTools(saved.tools.join(", "));
      await load();
      toast.success(t("Agent saved"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const start = async () => {
    if (!defId || !task.trim()) {
      toast.error(t("Choose an agent and a task."));
      return;
    }
    setBusy("start");
    try {
      const run = await api.agentStartRun(defId, task.trim(), workspace, "");
      setTask("");
      setActiveRun(run.id);
      setTab("runs");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const send = async () => {
    if (!selected || !steer.trim()) return;
    setBusy("steer");
    try {
      await api.agentSteer(selected.id, steer.trim());
      setSteer("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const stop = async (run: Run) => {
    setBusy(run.id);
    try {
      await api.agentStop(run.id);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const statusTone = (status: string) =>
    status === "running" || status === "starting"
      ? "text-warning"
      : status === "settled"
        ? "text-success"
        : status === "error"
          ? "text-danger"
          : "text-faint";

  return (
    <>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <DialogOverlay />
          <DialogSurface width="xl">
            <DialogHeader
              title={t("Agents")}
              description={t(
                "Named child agents run in their own pi session. They can work in parallel; you can steer or stop a run.",
              )}
              icon={<Bot size={14} />}
              closeLabel={t("Close agents")}
              actions={
                <Button
                  variant="outline"
                  size="xs"
                  disabled={refreshing}
                  onClick={() => {
                    setRefreshing(true);
                    void load()
                      .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
                      .finally(() => setRefreshing(false));
                  }}
                >
                  <RefreshCw size={11} className={refreshing ? "animate-spin" : ""} />
                  {t("Refresh")}
                </Button>
              }
            />
            <div className="flex shrink-0 gap-1 border-b border-border/70 px-4 py-2">
              {(["runs", "definitions"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setTab(item)}
                  className={cn(
                    "h-6 rounded-md px-2.5 text-label transition-colors",
                    tab === item ? "bg-surface-3 text-fg" : "text-subtle hover:bg-surface-2",
                  )}
                >
                  {item === "runs" ? t("Runs") : t("Definitions")}
                </button>
              ))}
            </div>

            {tab === "runs" ? (
              <div className="flex min-h-0 flex-1">
                <div className="w-72 shrink-0 overflow-y-auto scroll-thin border-r border-border/70">
                  <div className="space-y-2 border-b border-border/70 p-3">
                    <Select
                      ariaLabel={t("Agent")}
                      value={defId}
                      onValueChange={setDefId}
                      options={defs
                        .filter((def) => def.enabled)
                        .map((def) => ({ value: def.id, label: def.name }))}
                    />
                    <Textarea
                      value={task}
                      onChange={(event) => setTask(event.target.value)}
                      rows={3}
                      placeholder={t("What should the agent do?")}
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      className="w-full"
                      disabled={busy !== null}
                      onClick={() => void start()}
                    >
                      {busy === "start" ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : (
                        <Plus size={11} />
                      )}
                      {t("Start agent")}
                    </Button>
                  </div>
                  {runs.length === 0 ? (
                    <p className="px-3 py-8 text-center text-micro text-faint">
                      {t("No runs yet.")}
                    </p>
                  ) : (
                    runs.map((run) => (
                      <button
                        key={run.id}
                        type="button"
                        onClick={() => setActiveRun(run.id)}
                        className={cn(
                          "flex w-full items-start gap-2 border-b border-border/50 px-3 py-2 text-left transition-colors",
                          activeRun === run.id ? "bg-brand-soft/50" : "hover:bg-surface-2",
                        )}
                      >
                        <span className="mt-1">
                          {run.status === "running" || run.status === "starting" ? (
                            <Loader2 size={11} className="animate-spin text-warning" />
                          ) : run.status === "error" ? (
                            <CircleAlert size={11} className="text-danger" />
                          ) : (
                            <CircleCheck size={11} className="text-success" />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-label text-fg">{run.name}</span>
                          <span className="mt-0.5 line-clamp-2 block text-micro leading-5 text-faint">
                            {run.task}
                          </span>
                          <span className={cn("mt-0.5 block text-micro", statusTone(run.status))}>
                            {t(run.status)}
                            {run.cost > 0 ? ` · $${run.cost.toFixed(4)}` : ""}
                            {run.maxCost ? ` / $${run.maxCost.toFixed(2)}` : ""}
                            {run.branch ? ` · ${run.branch}` : ""}
                          </span>
                        </span>
                      </button>
                    ))
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col">
                  {selected ? (
                    <>
                      <div className="flex shrink-0 items-center gap-2 border-b border-border/70 px-4 py-2">
                        <span className="min-w-0 flex-1 truncate text-label font-medium">
                          {selected.name}
                        </span>
                        <span className={cn("text-micro", statusTone(selected.status))}>
                          {t(selected.status)}
                        </span>
                        {selected.status === "running" || selected.status === "starting" ? (
                          <Button
                            variant="destructive"
                            size="xs"
                            disabled={busy !== null}
                            onClick={() => void stop(selected)}
                          >
                            <Square size={10} />
                            {t("Stop")}
                          </Button>
                        ) : null}
                      </div>
                      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-4 py-3">
                        <div className="text-micro font-medium uppercase tracking-label text-faint">
                          {t("Task")}
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-label leading-5 text-subtle">
                          {selected.task}
                        </p>
                        {selected.error ? (
                          <p className="mt-2 rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-label leading-5 text-danger">
                            {selected.error}
                          </p>
                        ) : null}
                        <div className="mt-3 text-micro font-medium uppercase tracking-label text-faint">
                          {t("Output")}
                        </div>
                        <pre className="mt-1 max-h-[50vh] overflow-auto scroll-thin whitespace-pre-wrap rounded-lg border border-border bg-canvas px-3.5 py-2.5 font-mono code-text-dense leading-[1.55] text-subtle">
                          {output || t("No output yet.")}
                        </pre>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 border-t border-border/70 px-3 py-2">
                        <TextInput
                          value={steer}
                          onChange={(event) => setSteer(event.target.value)}
                          placeholder={t("Steer this run…")}
                          disabled={selected.status !== "running" && selected.status !== "starting"}
                          onKeyDown={(event) => {
                            if (event["key"] === "Enter") {
                              event.preventDefault();
                              void send();
                            }
                          }}
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={
                            busy !== null ||
                            !steer.trim() ||
                            (selected.status !== "running" && selected.status !== "starting")
                          }
                          onClick={() => void send()}
                        >
                          {busy === "steer" ? (
                            <Loader2 size={11} className="animate-spin" />
                          ) : (
                            <Send size={11} />
                          )}
                          {t("Send")}
                        </Button>
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-1 items-center justify-center px-6 text-center text-label text-faint">
                      {t("Start an agent or select a run to watch it.")}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1">
                <div className="w-64 shrink-0 overflow-y-auto scroll-thin border-r border-border/70">
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(BLANK);
                      setTools(BLANK.tools.join(", "));
                    }}
                    className="flex w-full items-center gap-1.5 border-b border-border/70 px-3 py-2 text-label text-brand-ink hover:bg-surface-2"
                  >
                    <Plus size={11} />
                    {t("New agent")}
                  </button>
                  {defs.map((def) => (
                    <button
                      key={def.id}
                      type="button"
                      onClick={() => edit(def)}
                      className={cn(
                        "block w-full border-b border-border/50 px-3 py-2 text-left transition-colors",
                        draft.id === def.id ? "bg-brand-soft/50" : "hover:bg-surface-2",
                      )}
                    >
                      <span className="block truncate text-label text-fg">{def.name}</span>
                      <span className="mt-0.5 block truncate text-micro text-faint">
                        {def.enabled ? t("Enabled") : t("Disabled")} · {def.tools.length}{" "}
                        {t("tools")}
                      </span>
                    </button>
                  ))}
                </div>
                <div className="min-w-0 flex-1 overflow-y-auto scroll-thin px-4 py-3">
                  <div className="space-y-3">
                    <div className="flex gap-2">
                      <Field label={t("Name")} className="flex-1">
                        <TextInput
                          value={draft.name}
                          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                        />
                      </Field>
                      <Field label={t("ID")} className="w-36">
                        <TextInput
                          value={draft.id}
                          onChange={(event) => setDraft({ ...draft, id: event.target.value })}
                          placeholder={t("generated")}
                          spellCheck={false}
                        />
                      </Field>
                    </div>
                    <Field
                      label={t("Instructions")}
                      hint={t("Appended to this agent's system prompt.")}
                    >
                      <Textarea
                        value={draft.instructions}
                        onChange={(event) =>
                          setDraft({ ...draft, instructions: event.target.value })
                        }
                        rows={5}
                      />
                    </Field>
                    <Field
                      label={t("Tools")}
                      hint={t("Comma-separated pi tool names. Empty inherits pi's defaults.")}
                    >
                      <TextInput
                        value={tools}
                        onChange={(event) => setTools(event.target.value)}
                        placeholder="read, grep, find, ls"
                        spellCheck={false}
                      />
                    </Field>
                    <div className="flex flex-wrap items-end gap-4">
                      <Field
                        label={t("Cost limit (USD)")}
                        htmlFor={costId}
                        hint={t(
                          "Stop the run when the reported cost reaches this amount. Example: 2.50 stops at $2.50. 0 turns the limit off.",
                        )}
                        className="w-48"
                      >
                        <TextInput
                          id={costId}
                          type="number"
                          min="0"
                          max="10000"
                          step="0.01"
                          value={maxCostInput}
                          onChange={(event) => setMaxCostInput(event.target.value)}
                        />
                      </Field>
                      <CheckboxField
                        checked={draft.worktree ?? false}
                        onCheckedChange={(worktree) => setDraft({ ...draft, worktree })}
                        className="items-start gap-2 pb-2 text-label leading-5"
                        checkboxClassName="mt-0.5"
                        ariaLabel={t("Run in a new worktree")}
                      >
                        <span>
                          {t("Run in a new worktree")}
                          <span className="block text-micro text-faint">
                            {t("Creates a linked checkout and branch for this run.")}
                          </span>
                        </span>
                      </CheckboxField>
                    </div>
                    <div className="flex gap-2">
                      <Field label={t("Provider")} className="flex-1">
                        <TextInput
                          value={draft.model.provider}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              model: { ...draft.model, provider: event.target.value },
                            })
                          }
                          placeholder={t("inherit")}
                          spellCheck={false}
                        />
                      </Field>
                      <Field label={t("Model")} className="flex-1">
                        <TextInput
                          value={draft.model.model}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              model: { ...draft.model, model: event.target.value },
                            })
                          }
                          placeholder={t("inherit")}
                          spellCheck={false}
                        />
                      </Field>
                      <Field label={t("Thinking")} className="w-32">
                        <Select
                          ariaLabel={t("Thinking")}
                          value={draft.model.thinking ?? ""}
                          onValueChange={(value) =>
                            setDraft({ ...draft, model: { ...draft.model, thinking: value } })
                          }
                          options={["", "off", "low", "medium", "high", "xhigh", "max"].map(
                            (value) => ({ value, label: value || t("Default") }),
                          )}
                        />
                      </Field>
                    </div>
                    <CheckboxField
                      checked={draft.enabled}
                      onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
                      ariaLabel={t("Enabled")}
                    >
                      {t("Enabled")}
                    </CheckboxField>
                    <div className="flex justify-end gap-2 border-t border-border/70 pt-3">
                      {draft.id ? (
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={busy !== null}
                          onClick={() => setDeleting(draft)}
                        >
                          <Trash2 size={11} />
                          {t("Delete")}
                        </Button>
                      ) : null}
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={busy !== null}
                        onClick={() => void save()}
                      >
                        {busy === "save" ? (
                          <Loader2 size={11} className="animate-spin" />
                        ) : (
                          <CircleCheck size={11} />
                        )}
                        {t("Save agent")}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </DialogSurface>
        </Dialog.Portal>
      </Dialog.Root>
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(next) => !next && setDeleting(null)}
        title={t("Delete {name}?", { name: deleting?.name ?? "" })}
        message={t("The agent definition is removed. Its past runs stay in this window.")}
        confirmLabel={t("Delete")}
        danger
        busy={busy !== null}
        onConfirm={async () => {
          if (!deleting) return;
          setBusy("delete");
          try {
            await api.agentRemoveDefinition(deleting.id);
            setDeleting(null);
            setDraft(BLANK);
            setMaxCostInput("0");
            setTools(BLANK.tools.join(", "));
            await load();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
          } finally {
            setBusy(null);
          }
        }}
      />
    </>
  );
}

import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import { Field, TextInput, Textarea } from "@/components/ui/field";
import { InfoTip } from "@/components/ui/info-tip";
import { SectionLabel } from "@/components/ui/section-label";
import { SwitchField } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Loader2, Pin, PinOff, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { Bootstrap } from "../lib/types";
import type { MemoryEntry, Settings } from "../mygo";
import { ConfirmDialog } from "./ConfirmDialog";
import { MEMORY_LINKS, SourceOption, integrationNote } from "./settings/SourceOption";

export function MemorySettings({
  boot,
  settings,
  onReload,
  docsBase,
}: {
  boot: Bootstrap;
  settings: Settings;
  onReload: () => void;
  docsBase: string;
}) {
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [editing, setEditing] = useState<MemoryEntry | null>(null);
  const [text, setText] = useState("");
  const [tags, setTags] = useState("");
  const [pinned, setPinned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [forgetting, setForgetting] = useState<MemoryEntry | null>(null);
  const [enabled, setEnabled] = useState(settings.memory.enabled);
  const [source, setSource] = useState(settings.memory.source || "pis");

  useEffect(() => {
    setEnabled(settings.memory.enabled);
    setSource(settings.memory.source || "pis");
  }, [settings.memory.enabled, settings.memory.source]);

  const load = () => {
    setLoading(true);
    void api
      .memoryList()
      .then(setEntries)
      .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const reset = () => {
    setEditing(null);
    setText("");
    setTags("");
    setPinned(false);
  };

  const edit = (entry: MemoryEntry) => {
    setEditing(entry);
    setText(entry.text);
    setTags((entry.tags ?? []).join(", "));
    setPinned(entry.pinned ?? false);
  };

  const save = async () => {
    if (!text.trim()) {
      toast.error(t("Write the memory first."));
      return;
    }
    setBusy(true);
    try {
      const list = tags
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean);
      if (editing) {
        await api.memoryUpdate(editing.id, text.trim(), list, pinned);
      } else {
        await api.memoryAdd(text.trim(), list, pinned, "user");
      }
      reset();
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const togglePin = async (entry: MemoryEntry) => {
    try {
      await api.memoryUpdate(entry.id, entry.text, entry.tags ?? [], !entry.pinned);
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleEnabled = async (next: boolean) => {
    setEnabled(next);
    try {
      await api.setPreferences({ memoryEnabled: next });
      onReload();
    } catch (err) {
      setEnabled(!next);
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const chooseSource = async (next: string) => {
    if (next === source) return;
    const previous = source;
    setSource(next);
    setBusy(true);
    try {
      await api.setPreferences({ memorySource: next });
      onReload();
    } catch (err) {
      setSource(previous);
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const hermes = (boot.integrations?.memory ?? []).find((pkg) => pkg.mode === "pi-hermes-memory");
  const piMemory = (boot.integrations?.memory ?? []).find((pkg) => pkg.mode === "pi-memory");
  const selectedExternal =
    source === "pi-hermes-memory" ? hermes : source === "pi-memory" ? piMemory : undefined;
  const local = source === "pis" || !selectedExternal?.active;

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center gap-1.5">
          <SectionLabel>{t("Memory source")}</SectionLabel>
          <InfoTip label={t("About memory sources")}>
            {t(
              "Choose one memory provider. External packages run inside pi and manage their own storage and recall.",
            )}
          </InfoTip>
        </div>
        <div className="mt-2 flex flex-col gap-2">
          <SourceOption
            title={t("PiS local memory")}
            badge={local ? t("Active") : t("Available")}
            selected={local}
            disabled={busy}
            note={t(
              "Stores explicit notes in this app's data folder and injects them at session start.",
            )}
            href={`${docsBase}/guide/settings`}
            onSelect={() => void chooseSource("pis")}
          />
          <SourceOption
            title="pi-hermes-memory"
            badge={
              !local && source === "pi-hermes-memory"
                ? t("Active")
                : hermes?.installed
                  ? t("Installed")
                  : t("Not installed")
            }
            selected={!local && source === "pi-hermes-memory"}
            disabled={busy || !hermes?.active}
            note={integrationNote(
              hermes,
              t(
                "Automatic background learning, session search, and consolidation. Closer to Claude Code and Codex.",
              ),
            )}
            href={MEMORY_LINKS["pi-hermes-memory"]}
            onSelect={() => void chooseSource("pi-hermes-memory")}
          />
          <SourceOption
            title="pi-memory"
            badge={
              !local && source === "pi-memory"
                ? t("Active")
                : piMemory?.installed
                  ? t("Installed")
                  : t("Not installed")
            }
            selected={!local && source === "pi-memory"}
            disabled={busy || !piMemory?.active}
            warning
            note={t(
              "Not recommended: pi-memory needs manual memory updates. pi-hermes-memory is closer to Claude Code and Codex.",
            )}
            href={MEMORY_LINKS["pi-memory"]}
            onSelect={() => void chooseSource("pi-memory")}
          />
        </div>
      </div>

      {local ? (
        <>
          <SwitchField
            checked={enabled}
            onCheckedChange={(next) => void toggleEnabled(next)}
            label={t("Enable memory")}
            description={t(
              "Saved notes are injected at session start. The pi tools can add and forget notes.",
            )}
            ariaLabel={t("Enable memory")}
          />
          <div className="space-y-2 rounded-lg border border-border bg-surface p-3.5">
            <div className="flex items-center gap-2">
              <span className="text-label font-medium text-fg">
                {editing ? t("Edit memory") : t("New memory")}
              </span>
              <div className="ml-auto flex items-center gap-1.5">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("Refresh")}
                        disabled={loading}
                        onClick={load}
                      >
                        <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
                      </Button>
                    }
                  />
                  <TooltipContent>{t("Refresh")}</TooltipContent>
                </Tooltip>
                {editing ? (
                  <Button variant="outline" size="xs" onClick={reset}>
                    {t("Cancel")}
                  </Button>
                ) : null}
              </div>
            </div>
            <Field label={t("Memory")}>
              <Textarea
                value={text}
                onChange={(event) => setText(event.target.value)}
                rows={2}
                placeholder={t("A fact, preference, or convention worth keeping.")}
              />
            </Field>
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t("Tags")} hint={t("Comma-separated.")} className="min-w-40 flex-1">
                <TextInput
                  value={tags}
                  onChange={(event) => setTags(event.target.value)}
                  placeholder="tests, tooling"
                />
              </Field>
              <CheckboxField
                checked={pinned}
                onCheckedChange={setPinned}
                ariaLabel={t("Pin this memory")}
                className="mb-1 flex items-center gap-1.5 text-label text-subtle"
              >
                {t("Pinned")}
              </CheckboxField>
              <Button variant="primary" size="sm" disabled={busy} onClick={() => void save()}>
                {busy ? <Loader2 size={11} className="animate-spin" /> : <Plus size={11} />}
                {editing ? t("Save memory") : t("Add memory")}
              </Button>
            </div>
          </div>

          <div className="space-y-1.5">
            {entries.length === 0 ? (
              <p className="px-3 py-6 text-center text-label leading-5 text-faint">
                {t("No memories saved.")}
              </p>
            ) : (
              entries.map((entry) => (
                <div
                  key={entry.id}
                  className={cn(
                    "rounded-lg border px-3 py-2.5",
                    entry.pinned ? "border-brand/30 bg-brand-soft/20" : "border-border",
                  )}
                >
                  <div className="flex items-start gap-2">
                    <Tooltip>
                      <TooltipTrigger
                        onClick={() => void togglePin(entry)}
                        className="mt-0.5 shrink-0 text-faint hover:text-brand-ink"
                        aria-label={entry.pinned ? t("Unpin") : t("Pin")}
                      >
                        {entry.pinned ? <Pin size={12} /> : <PinOff size={12} />}
                      </TooltipTrigger>
                      <TooltipContent>{entry.pinned ? t("Unpin") : t("Pin")}</TooltipContent>
                    </Tooltip>
                    <button
                      type="button"
                      onClick={() => edit(entry)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className="block whitespace-pre-wrap text-label leading-5 text-subtle">
                        {entry.text}
                      </span>
                      <span className="mt-1 flex flex-wrap gap-1 text-micro text-faint">
                        {(entry.tags ?? []).map((tag) => (
                          <span key={tag} className="rounded bg-surface-3 px-1.5 py-0.5">
                            {tag}
                          </span>
                        ))}
                        <span>{new Date(entry.updatedAt).toLocaleDateString()}</span>
                      </span>
                    </button>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t("Forget memory")}
                            onClick={() => setForgetting(entry)}
                          >
                            <Trash2 size={11} />
                          </Button>
                        }
                      />
                      <TooltipContent>{t("Forget memory")}</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      ) : (
        <div className="rounded-lg border border-border bg-surface px-3.5 py-3 text-label leading-5 text-subtle">
          <p>
            {t(
              "The selected package manages memory for new sessions. PiS local memory tools and notes are off while it runs.",
            )}
          </p>
          <p className="mt-1.5 text-micro leading-5 text-faint">
            {t(
              "Configure the package inside pi. Local notes stay on disk and return when you select PiS local memory again.",
            )}
          </p>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(forgetting)}
        onOpenChange={(next) => !next && setForgetting(null)}
        title={t("Forget this memory?")}
        message={forgetting?.text ?? ""}
        confirmLabel={t("Forget")}
        danger
        busy={busy}
        onConfirm={async () => {
          if (!forgetting) return;
          setBusy(true);
          try {
            await api.memoryForget(forgetting.id);
            setForgetting(null);
            if (editing?.id === forgetting.id) reset();
            load();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

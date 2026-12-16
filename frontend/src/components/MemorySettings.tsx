import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import { Field, TextInput, Textarea } from "@/components/ui/field";
import { Loader2, Pin, PinOff, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { MemoryEntry, Settings } from "../mygo";
import { ConfirmDialog } from "./ConfirmDialog";

export function MemorySettings({
  settings,
  onReload,
}: {
  settings: Settings;
  onReload: () => void;
}) {
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [editing, setEditing] = useState<MemoryEntry | null>(null);
  const [text, setText] = useState("");
  const [tags, setTags] = useState("");
  const [pinned, setPinned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [forgetting, setForgetting] = useState<MemoryEntry | null>(null);
  const [enabled, setEnabled] = useState(settings.memory.enabled);

  const load = () => {
    void api
      .memoryList()
      .then(setEntries)
      .catch((err) => toast.error(err instanceof Error ? err.message : String(err)));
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

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
        <CheckboxField
          checked={enabled}
          onCheckedChange={(next) => void toggleEnabled(next)}
          ariaLabel={t("Enable memory")}
          className="flex-1 items-start gap-2 text-label leading-4"
          checkboxClassName="mt-0.5"
        >
          <span>
            {t("Enable memory")}
            <span className="block text-micro text-faint">
              {t(
                "Saved notes are injected at session start. The pi tools can add and forget notes.",
              )}
            </span>
          </span>
        </CheckboxField>
        <span className="ml-auto shrink-0 text-micro text-faint">{t("Backend: local file")}</span>
      </div>

      <div className="space-y-2 rounded-lg border border-border p-3">
        <div className="flex items-center gap-2">
          <span className="text-label font-medium text-fg">
            {editing ? t("Edit memory") : t("New memory")}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto"
            aria-label={t("Refresh")}
            onClick={load}
          >
            <RefreshCw size={11} />
          </Button>
          {editing ? (
            <Button variant="outline" size="xs" onClick={reset}>
              {t("Cancel")}
            </Button>
          ) : null}
        </div>
        <Field label={t("Memory")}>
          <Textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={2}
            placeholder={t("A fact, preference, or convention worth keeping.")}
          />
        </Field>
        <div className="flex items-end gap-2">
          <Field label={t("Tags")} hint={t("Comma-separated.")} className="flex-1">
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

      <div className="space-y-1">
        {entries.length === 0 ? (
          <p className="px-3 py-6 text-center text-label text-faint">{t("No memories saved.")}</p>
        ) : (
          entries.map((entry) => (
            <div
              key={entry.id}
              className={cn(
                "rounded-md border px-3 py-2",
                entry.pinned ? "border-brand/30 bg-brand-soft/20" : "border-border",
              )}
            >
              <div className="flex items-start gap-2">
                <button
                  type="button"
                  onClick={() => void togglePin(entry)}
                  className="mt-0.5 shrink-0 text-faint hover:text-brand-ink"
                  aria-label={entry.pinned ? t("Unpin") : t("Pin")}
                >
                  {entry.pinned ? <Pin size={12} /> : <PinOff size={12} />}
                </button>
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
                      <span key={tag} className="rounded bg-surface-3 px-1">
                        {tag}
                      </span>
                    ))}
                    <span>{new Date(entry.updatedAt).toLocaleDateString()}</span>
                  </span>
                </button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("Forget memory")}
                  onClick={() => setForgetting(entry)}
                >
                  <Trash2 size={11} />
                </Button>
              </div>
            </div>
          ))
        )}
      </div>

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

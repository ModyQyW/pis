import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import { Field, Textarea, TextInput } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { BINDING_LABELS, DEFAULT_BINDINGS, type BindingAction } from "../lib/keybindings";
import { toast } from "../lib/toast";
import type { Bootstrap, Preferences, StreamRule } from "../mygo";

export type WorkflowSection =
  | "prewalk"
  | "advisor"
  | "voice"
  | "compaction"
  | "streamRules"
  | "keybindings"
  | "profiles";

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <CheckboxField
      checked={checked}
      onCheckedChange={onChange}
      ariaLabel={label}
      className="flex items-center gap-2 text-label text-fg"
    >
      {label}
    </CheckboxField>
  );
}

export function WorkflowSettings({
  section,
  boot,
  onReload,
  savePref,
}: {
  section: WorkflowSection;
  boot: Bootstrap;
  onReload: () => void;
  savePref: (pref: Preferences) => Promise<boolean>;
}) {
  const settings = boot.settings;
  const [busy, setBusy] = useState(false);

  if (section === "prewalk") {
    return (
      <PrewalkSettings settings={settings} busy={busy} setBusy={setBusy} savePref={savePref} />
    );
  }
  if (section === "advisor") {
    return (
      <AdvisorSettings settings={settings} busy={busy} setBusy={setBusy} savePref={savePref} />
    );
  }
  if (section === "voice") {
    return <VoiceSettings settings={settings} busy={busy} setBusy={setBusy} savePref={savePref} />;
  }
  if (section === "compaction") {
    return (
      <CompactionSettings settings={settings} busy={busy} setBusy={setBusy} savePref={savePref} />
    );
  }
  if (section === "streamRules") {
    return (
      <StreamRulesSettings settings={settings} busy={busy} setBusy={setBusy} savePref={savePref} />
    );
  }
  if (section === "keybindings") {
    return (
      <KeybindingsSettings settings={settings} busy={busy} setBusy={setBusy} savePref={savePref} />
    );
  }
  return <ProfilesSettings boot={boot} onReload={onReload} />;
}

type SectionProps = {
  settings: Bootstrap["settings"];
  busy: boolean;
  setBusy: (value: boolean) => void;
  savePref: (pref: Preferences) => Promise<boolean>;
};

function PrewalkSettings({ settings, busy, setBusy, savePref }: SectionProps) {
  const id = useId();
  const [enabled, setEnabled] = useState(settings.prewalk.enabled);
  const [into, setInto] = useState(settings.prewalk.into ?? "");
  useEffect(() => {
    setEnabled(settings.prewalk.enabled);
    setInto(settings.prewalk.into ?? "");
  }, [settings.prewalk.enabled, settings.prewalk.into]);
  const save = async () => {
    setBusy(true);
    try {
      if (await savePref({ prewalk: { enabled, into: into.trim() } })) {
        toast.success(t("Prewalk saved"));
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <Toggle
        checked={enabled}
        onChange={setEnabled}
        label={t("Switch model after the first edit")}
      />
      <Field
        label={t("Target model or role")}
        htmlFor={`${id}-into`}
        hint={t("A role id, provider/model, or provider/model:thinking. Empty uses the smol role.")}
      >
        <TextInput
          id={`${id}-into`}
          value={into}
          onChange={(event) => setInto(event.target.value)}
          placeholder={t("smol")}
          spellCheck={false}
        />
      </Field>
      <p className="text-micro leading-4 text-faint">
        {t(
          "The session plans and writes a todo list with the strong model, then switches after the first edit. Use /pis-prewalk off to cancel in a session.",
        )}
      </p>
      <Button variant="primary" size="sm" disabled={busy} onClick={() => void save()}>
        {t("Save prewalk")}
      </Button>
    </div>
  );
}

function AdvisorSettings({ settings, busy, setBusy, savePref }: SectionProps) {
  const id = useId();
  const [enabled, setEnabled] = useState(settings.advisor.enabled);
  const [role, setRole] = useState(settings.advisor.role ?? "");
  const [mode, setMode] = useState(settings.advisor.reviewMode ?? "turn");
  const [interval, setIntervalValue] = useState(String(settings.advisor.reviewInterval ?? 1));
  const [watch, setWatch] = useState(settings.advisor.watch ?? "");
  useEffect(() => {
    setEnabled(settings.advisor.enabled);
    setRole(settings.advisor.role ?? "");
    setMode(settings.advisor.reviewMode ?? "turn");
    setIntervalValue(String(settings.advisor.reviewInterval ?? 1));
    setWatch(settings.advisor.watch ?? "");
  }, [settings.advisor]);
  const save = async () => {
    setBusy(true);
    try {
      if (
        await savePref({
          advisor: {
            enabled,
            role: role.trim(),
            reviewMode: mode,
            reviewInterval: Number(interval) || 1,
            watch,
          },
        })
      ) {
        toast.success(t("Advisor saved"));
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <Toggle checked={enabled} onChange={setEnabled} label={t("Run an advisor model")} />
      <div className="grid grid-cols-2 gap-2">
        <Field
          label={t("Advisor role")}
          htmlFor={`${id}-role`}
          hint={t("Empty uses the advisor role, then slow.")}
        >
          <TextInput
            id={`${id}-role`}
            value={role}
            onChange={(event) => setRole(event.target.value)}
            placeholder={t("advisor")}
            spellCheck={false}
          />
        </Field>
        <Field label={t("When to review")}>
          <Select
            value={mode}
            options={[
              { value: "turn", label: t("After each turn") },
              { value: "agent-end", label: t("When the run ends") },
            ]}
            onValueChange={setMode}
            ariaLabel={t("When to review")}
            disabled={busy}
          />
        </Field>
      </div>
      <Field label={t("Review every N turns")} htmlFor={`${id}-interval`}>
        <TextInput
          id={`${id}-interval`}
          inputMode="numeric"
          value={interval}
          onChange={(event) => setIntervalValue(event.target.value)}
        />
      </Field>
      <Field
        label={t("What to watch")}
        htmlFor={`${id}-watch`}
        hint={t("Extra priorities for the reviewer. WATCHDOG.md in the project is read too.")}
      >
        <Textarea
          id={`${id}-watch`}
          value={watch}
          onChange={(event) => setWatch(event.target.value)}
          rows={3}
        />
      </Field>
      <p className="text-micro leading-4 text-faint">
        {t(
          "The advisor reads recent messages and sends at most two notes: nit, concern, or blocker.",
        )}
      </p>
      <Button variant="primary" size="sm" disabled={busy} onClick={() => void save()}>
        {t("Save advisor")}
      </Button>
    </div>
  );
}

function VoiceSettings({ settings, busy, setBusy, savePref }: SectionProps) {
  const id = useId();
  const [enabled, setEnabled] = useState(settings.voice.enabled);
  const [dictationKey, setDictationKey] = useState(settings.voice.dictationKey ?? "");
  const [speakReplies, setSpeakReplies] = useState(settings.voice.speakReplies ?? false);
  const [voice, setVoice] = useState(settings.voice.voice ?? "");
  useEffect(() => {
    setEnabled(settings.voice.enabled);
    setDictationKey(settings.voice.dictationKey ?? "");
    setSpeakReplies(settings.voice.speakReplies ?? false);
    setVoice(settings.voice.voice ?? "");
  }, [settings.voice]);
  const save = async () => {
    setBusy(true);
    try {
      if (
        await savePref({
          voice: {
            enabled,
            dictationKey: dictationKey.trim(),
            speakReplies,
            voice: voice.trim(),
          },
        })
      ) {
        toast.success(t("Voice saved"));
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <Toggle
        checked={enabled}
        onChange={setEnabled}
        label={t("Enable dictation and spoken replies")}
      />
      <Field
        label={t("Dictation shortcut")}
        htmlFor={`${id}-key`}
        hint={t("Example: Mod+Shift+V. Empty hides the shortcut.")}
      >
        <TextInput
          id={`${id}-key`}
          value={dictationKey}
          onChange={(event) => setDictationKey(event.target.value)}
          placeholder={t("Mod+Shift+V")}
          spellCheck={false}
        />
      </Field>
      <Field
        label={t("Speech voice")}
        htmlFor={`${id}-voice`}
        hint={t("A system voice name. Empty uses the default voice.")}
      >
        <TextInput
          id={`${id}-voice`}
          value={voice}
          onChange={(event) => setVoice(event.target.value)}
          placeholder={t("Samantha")}
        />
      </Field>
      <Toggle
        checked={speakReplies}
        onChange={setSpeakReplies}
        label={t("Speak assistant replies")}
      />
      <p className="text-micro leading-4 text-faint">
        {t("Dictation uses the browser speech engine when it is available.")}
      </p>
      <Button variant="primary" size="sm" disabled={busy} onClick={() => void save()}>
        {t("Save voice")}
      </Button>
    </div>
  );
}

function CompactionSettings({ settings, busy, setBusy, savePref }: SectionProps) {
  const id = useId();
  const [threshold, setThreshold] = useState(String(settings.compaction.thresholdTokens ?? 0));
  const [midTurn, setMidTurn] = useState(settings.compaction.midTurn ?? false);
  useEffect(() => {
    setThreshold(String(settings.compaction.thresholdTokens ?? 0));
    setMidTurn(settings.compaction.midTurn ?? false);
  }, [settings.compaction]);
  const save = async () => {
    setBusy(true);
    try {
      if (
        await savePref({
          compaction: {
            thresholdTokens: Math.max(0, Math.floor(Number(threshold) || 0)),
            midTurn,
          },
        })
      ) {
        toast.success(t("Compaction settings saved"));
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <Field
        label={t("Compact at token threshold")}
        htmlFor={`${id}-threshold`}
        hint={t("Zero turns the threshold check off. Automatic compaction in pi still works.")}
      >
        <TextInput
          id={`${id}-threshold`}
          inputMode="numeric"
          value={threshold}
          onChange={(event) => setThreshold(event.target.value)}
        />
      </Field>
      <Toggle
        checked={midTurn}
        onChange={setMidTurn}
        label={t("Check the threshold after each tool call")}
      />
      <p className="text-micro leading-4 text-faint">
        {t(
          "Use /pis-handoff for a structured checkpoint and /pis-shake to drop bulk tool output, images, or thinking without a model call.",
        )}
      </p>
      <Button variant="primary" size="sm" disabled={busy} onClick={() => void save()}>
        {t("Save compaction")}
      </Button>
    </div>
  );
}

function StreamRulesSettings({ settings, busy, setBusy, savePref }: SectionProps) {
  const id = useId();
  const [rules, setRules] = useState<StreamRule[]>(settings.streamRules ?? []);
  useEffect(() => {
    setRules(settings.streamRules ?? []);
  }, [settings.streamRules]);
  const update = (index: number, patch: Partial<StreamRule>) => {
    setRules((list) => list.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));
  };
  const save = async () => {
    setBusy(true);
    try {
      if (await savePref({ streamRules: rules })) {
        toast.success(t("Stream rules saved"));
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      {rules.length === 0 ? <p className="text-label text-faint">{t("No stream rules.")}</p> : null}
      {rules.map((rule, index) => (
        <div key={index} className="space-y-1.5 rounded-lg border border-border p-2.5">
          <div className="flex items-center gap-2">
            <TextInput
              id={`${id}-name-${index}`}
              value={rule.name ?? ""}
              onChange={(event) => update(index, { name: event.target.value })}
              placeholder={t("Name")}
              aria-label={t("Rule name")}
            />
            <TextInput
              id={`${id}-scope-${index}`}
              value={rule.scope ?? "text"}
              onChange={(event) => update(index, { scope: event.target.value })}
              placeholder={t("text, tool, tool:read")}
              aria-label={t("Rule scope")}
              className="w-40"
              spellCheck={false}
            />
            <Select
              value={rule.action ?? "block"}
              options={[
                { value: "block", label: t("Block") },
                { value: "remind", label: t("Remind") },
              ]}
              onValueChange={(value) => update(index, { action: value })}
              ariaLabel={t("Rule action")}
              disabled={busy}
            />
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => setRules((list) => list.filter((_, i) => i !== index))}
            >
              {t("Remove")}
            </Button>
          </div>
          <TextInput
            id={`${id}-pattern-${index}`}
            value={rule.pattern}
            onChange={(event) => update(index, { pattern: event.target.value })}
            placeholder={t("Pattern (regular expression)")}
            aria-label={t("Rule pattern")}
            className="font-mono"
            spellCheck={false}
          />
          <TextInput
            id={`${id}-message-${index}`}
            value={rule.message}
            onChange={(event) => update(index, { message: event.target.value })}
            placeholder={t("Correction for the model")}
            aria-label={t("Rule message")}
          />
        </div>
      ))}
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() =>
            setRules((list) => [
              ...list,
              { name: "", pattern: "", scope: "text", action: "block", message: "" },
            ])
          }
        >
          {t("Add rule")}
        </Button>
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void save()}>
          {t("Save stream rules")}
        </Button>
      </div>
      <p className="text-micro leading-4 text-faint">
        {t("Block stops the run and sends the correction. Remind adds a note without stopping.")}
      </p>
    </div>
  );
}

function KeybindingsSettings({ settings, busy, setBusy, savePref }: SectionProps) {
  const id = useId();
  const [bindings, setBindings] = useState<Record<string, string>>(settings.keybindings ?? {});
  const [vimMode, setVimMode] = useState(settings.vimMode ?? false);
  useEffect(() => {
    setBindings(settings.keybindings ?? {});
    setVimMode(settings.vimMode ?? false);
  }, [settings.keybindings, settings.vimMode]);
  const save = async () => {
    setBusy(true);
    try {
      if (await savePref({ keybindings: bindings, vimMode })) {
        toast.success(t("Keybindings saved"));
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <Toggle
        checked={vimMode}
        onChange={setVimMode}
        label={t("Vim keys in the prompt (Esc for normal mode)")}
      />
      <div className="space-y-2">
        {(Object.keys(DEFAULT_BINDINGS) as BindingAction[]).map((action) => (
          <div key={action} className="grid grid-cols-[1fr_190px] items-center gap-2">
            <span className="text-label text-subtle">{t(BINDING_LABELS[action])}</span>
            <TextInput
              id={`${id}-${action}`}
              value={bindings[action] ?? ""}
              onChange={(event) =>
                setBindings((current) => ({ ...current, [action]: event.target.value }))
              }
              placeholder={DEFAULT_BINDINGS[action]}
              aria-label={t(BINDING_LABELS[action])}
              className="font-mono"
              spellCheck={false}
            />
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setBindings({})}>
          {t("Reset defaults")}
        </Button>
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void save()}>
          {t("Save keybindings")}
        </Button>
      </div>
      <p className="text-micro leading-4 text-faint">
        {t("Use Mod for Command on macOS or Control elsewhere. Empty uses the default shortcut.")}
      </p>
    </div>
  );
}

function ProfilesSettings({ boot, onReload }: { boot: Bootstrap; onReload: () => void }) {
  const id = useId();
  const [profiles, setProfiles] = useState<string[]>(["default"]);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .profiles()
      .then((list) => setProfiles(list.length > 0 ? list : ["default"]))
      .catch(() => {});
  }, [boot.settings.profile]);
  const active = boot.settings.profile || "default";
  const switchTo = async (name: string) => {
    setBusy(true);
    try {
      await api.setProfile(name);
      onReload();
      toast.success(t("Profile switched to {name}", { name: name || "default" }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const create = async () => {
    const name = newName.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)) {
      toast.error(t("Profile names use lowercase letters, numbers, - and _."));
      return;
    }
    await switchTo(name);
    setNewName("");
  };
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        {profiles.map((name) => (
          <div
            key={name}
            className="flex items-center justify-between rounded-md border border-border px-2.5 py-1.5"
          >
            <span className="text-label text-fg">{name}</span>
            {name === active ? (
              <span className="text-micro text-success">{t("Active")}</span>
            ) : (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void switchTo(name)}
              >
                {t("Switch")}
              </Button>
            )}
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <TextInput
          id={`${id}-name`}
          value={newName}
          onChange={(event) => setNewName(event.target.value)}
          placeholder={t("New profile name")}
          aria-label={t("New profile name")}
          spellCheck={false}
        />
        <Button
          variant="primary"
          size="sm"
          disabled={busy || !newName.trim()}
          onClick={() => void create()}
        >
          {t("Create and switch")}
        </Button>
      </div>
      <p className="text-micro leading-4 text-faint">
        {t(
          "A profile keeps its own pi agent folder: sessions, credentials, and pi settings. Existing sessions keep the profile they started with; new sessions use the active profile.",
        )}
      </p>
    </div>
  );
}

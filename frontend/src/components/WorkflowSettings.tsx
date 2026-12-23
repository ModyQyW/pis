import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Textarea, TextInput } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { SwitchField } from "@/components/ui/switch";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { BINDING_LABELS, DEFAULT_BINDINGS, type BindingAction } from "../lib/keybindings";
import { toast } from "../lib/toast";
import type { Bootstrap, Preferences, StreamRule } from "../mygo";
import { SectionLabel } from "./ui/section-label";
import {
  ADVISOR_LINKS,
  PREWALK_LINKS,
  SourceOption,
  integrationNote,
} from "./settings/SourceOption";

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
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <SwitchField
      checked={checked}
      onCheckedChange={onChange}
      label={label}
      description={description}
      ariaLabel={label}
      disabled={disabled}
    />
  );
}

export function WorkflowSettings({
  section,
  boot,
  onReload,
  savePref,
  docsBase,
}: {
  section: WorkflowSection;
  boot: Bootstrap;
  onReload: () => void;
  savePref: (pref: Preferences) => Promise<boolean>;
  docsBase: string;
}) {
  const settings = boot.settings;
  const [busy, setBusy] = useState(false);

  if (section === "prewalk") {
    return (
      <PrewalkSettings
        boot={boot}
        settings={settings}
        busy={busy}
        setBusy={setBusy}
        savePref={savePref}
        docsBase={docsBase}
      />
    );
  }
  if (section === "advisor") {
    return (
      <AdvisorSettings
        boot={boot}
        settings={settings}
        busy={busy}
        setBusy={setBusy}
        savePref={savePref}
        docsBase={docsBase}
      />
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

type PackageSectionProps = SectionProps & {
  boot: Bootstrap;
  docsBase: string;
};

function PrewalkSettings({
  boot,
  settings,
  busy,
  setBusy,
  savePref,
  docsBase,
}: PackageSectionProps) {
  const id = useId();
  const [enabled, setEnabled] = useState(settings.prewalk.enabled);
  const [into, setInto] = useState(settings.prewalk.into ?? "");
  const [source, setSource] = useState(settings.prewalk.source || "pis");
  useEffect(() => {
    setEnabled(settings.prewalk.enabled);
    setInto(settings.prewalk.into ?? "");
    setSource(settings.prewalk.source || "pis");
  }, [settings.prewalk.enabled, settings.prewalk.into, settings.prewalk.source]);
  const external = (boot.integrations?.prewalk ?? []).find((pkg) => pkg.mode === "pi-prewalk");
  const effectiveSource = source !== "pis" && external?.active ? source : "pis";
  const usingExternal = effectiveSource !== "pis";
  const save = async (nextSource = effectiveSource) => {
    setBusy(true);
    try {
      if (
        await savePref({
          prewalk: {
            enabled,
            into: into.trim(),
            source: nextSource === "pis" ? "pis" : nextSource,
          },
        })
      ) {
        setSource(nextSource);
        toast.success(t("Prewalk saved"));
      }
    } finally {
      setBusy(false);
    }
  };
  const externalNote = integrationNote(
    external,
    t(
      "Loaded by pi. Configure the target in prewalk.json inside the pi agent folder. Use /prewalk status in pi to check it.",
    ),
  );
  return (
    <div className="space-y-4">
      <div>
        <SectionLabel>{t("Prewalk source")}</SectionLabel>
        <div className="mt-2 flex flex-col gap-2">
          <SourceOption
            title={t("PiS built-in")}
            badge={effectiveSource === "pis" ? t("Active") : t("Available")}
            selected={effectiveSource === "pis"}
            disabled={busy}
            note={t(
              "PiS arms the handoff in each session and switches after the first edit. Use /pis-prewalk off to cancel.",
            )}
            href={`${docsBase}/guide/settings`}
            onSelect={() => void save("pis")}
          />
          <SourceOption
            title="@oisin-ee/pi-prewalk"
            badge={
              effectiveSource === "pi-prewalk"
                ? t("Active")
                : external?.installed
                  ? t("Installed")
                  : t("Not installed")
            }
            selected={effectiveSource === "pi-prewalk"}
            disabled={busy || !external?.active}
            note={externalNote}
            href={PREWALK_LINKS["pi-prewalk"]}
            onSelect={() => void save("pi-prewalk")}
          />
        </div>
      </div>
      <div className="space-y-4 rounded-lg border border-border bg-surface p-3.5">
        <Toggle
          checked={enabled}
          onChange={setEnabled}
          disabled={usingExternal}
          label={t("Switch model after the first edit")}
          description={
            usingExternal
              ? t(
                  "The package controls switching. This built-in switch is ignored while pi-prewalk runs.",
                )
              : undefined
          }
        />
        <Field
          label={t("Target model or role")}
          htmlFor={`${id}-into`}
          hint={t(
            "A role id, provider/model, or provider/model:thinking. Empty uses the smol role.",
          )}
        >
          <TextInput
            id={`${id}-into`}
            value={into}
            onChange={(event) => setInto(event.target.value)}
            placeholder={t("smol")}
            spellCheck={false}
            disabled={usingExternal}
          />
        </Field>
        <p className="text-micro leading-5 text-faint">
          {usingExternal
            ? t(
                "Configure the target in prewalk.json inside the pi agent folder. PiS keeps its own handoff off so both modes do not run.",
              )
            : t(
                "The session plans and writes a todo list with the strong model, then switches after the first edit. Use /pis-prewalk off to cancel in a session.",
              )}
        </p>
        <Button
          variant="primary"
          size="sm"
          disabled={busy || usingExternal}
          onClick={() => void save()}
        >
          {t("Save prewalk")}
        </Button>
      </div>
    </div>
  );
}

function AdvisorSettings({
  boot,
  settings,
  busy,
  setBusy,
  savePref,
  docsBase,
}: PackageSectionProps) {
  const id = useId();
  const [enabled, setEnabled] = useState(settings.advisor.enabled);
  const [role, setRole] = useState(settings.advisor.role ?? "");
  const [mode, setMode] = useState(settings.advisor.reviewMode ?? "turn");
  const [interval, setIntervalValue] = useState(String(settings.advisor.reviewInterval ?? 1));
  const [watch, setWatch] = useState(settings.advisor.watch ?? "");
  const [source, setSource] = useState(settings.advisor.source || "pis");
  useEffect(() => {
    setEnabled(settings.advisor.enabled);
    setRole(settings.advisor.role ?? "");
    setMode(settings.advisor.reviewMode ?? "turn");
    setIntervalValue(String(settings.advisor.reviewInterval ?? 1));
    setWatch(settings.advisor.watch ?? "");
    setSource(settings.advisor.source || "pis");
  }, [settings.advisor]);
  const activeExternal = (boot.integrations?.advisor ?? []).find(
    (item) => item.mode === source,
  )?.active;
  const effectiveSource = source !== "pis" && activeExternal ? source : "pis";
  const usingExternal = effectiveSource !== "pis";
  const save = async (nextSource = effectiveSource) => {
    setBusy(true);
    try {
      if (
        await savePref({
          advisor: {
            enabled,
            role: role.trim(),
            reviewMode: mode,
            reviewInterval: Math.min(20, Math.max(1, Math.floor(Number(interval) || 1))),
            watch,
            source: nextSource === "pis" ? "pis" : nextSource,
          },
        })
      ) {
        setSource(nextSource);
        toast.success(t("Advisor saved"));
      }
    } finally {
      setBusy(false);
    }
  };
  const externalPackages = [
    {
      mode: "pi-advisor-flow",
      title: "pi-advisor-flow",
      href: ADVISOR_LINKS["pi-advisor-flow"],
      activeNote: t(
        "Loaded by pi. Configure advisor.json in the pi agent folder, or use /advisor-settings in a pi terminal.",
      ),
    },
    {
      mode: "rpiv-advisor",
      title: "@juicesharp/rpiv-advisor",
      href: ADVISOR_LINKS["rpiv-advisor"],
      activeNote: t(
        "Loaded by pi. Configure ~/.config/rpiv-advisor/advisor.json, or run /advisor in a pi terminal.",
      ),
    },
  ] as const;
  return (
    <div className="space-y-4">
      <div>
        <SectionLabel>{t("Advisor source")}</SectionLabel>
        <div className="mt-2 flex flex-col gap-2">
          <SourceOption
            title={t("PiS built-in")}
            badge={effectiveSource === "pis" ? t("Active") : t("Available")}
            selected={effectiveSource === "pis"}
            disabled={busy}
            note={t(
              "PiS calls the advisor model itself and adds short review notes to the transcript.",
            )}
            href={`${docsBase}/guide/settings`}
            onSelect={() => void save("pis")}
          />
          {externalPackages.map((entry) => {
            const pkg = (boot.integrations?.advisor ?? []).find((item) => item.mode === entry.mode);
            const selected = effectiveSource === entry.mode;
            const note = integrationNote(pkg, entry.activeNote);
            return (
              <SourceOption
                key={entry.mode}
                title={entry.title}
                badge={
                  selected ? t("Active") : pkg?.installed ? t("Installed") : t("Not installed")
                }
                selected={selected}
                disabled={busy || !pkg?.active}
                note={note}
                href={entry.href}
                onSelect={() => void save(entry.mode)}
              />
            );
          })}
        </div>
      </div>
      <div className="space-y-4 rounded-lg border border-border bg-surface p-3.5">
        <Toggle
          checked={enabled}
          onChange={setEnabled}
          disabled={usingExternal}
          label={t("Run an advisor model")}
          description={
            usingExternal
              ? t(
                  "The package runs the advisor. PiS keeps its built-in advisor off while this source is selected.",
                )
              : undefined
          }
        />
        <div className="grid grid-cols-2 gap-3">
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
              disabled={usingExternal}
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
              disabled={busy || usingExternal}
            />
          </Field>
        </div>
        <Field
          label={t("Review every N turns")}
          htmlFor={`${id}-interval`}
          hint={t("Example: 5 reviews after turns 5, 10, and 15. 1 reviews after every turn.")}
        >
          <TextInput
            id={`${id}-interval`}
            type="number"
            min="1"
            max="20"
            step="1"
            value={interval}
            onChange={(event) => setIntervalValue(event.target.value)}
            disabled={usingExternal}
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
            disabled={usingExternal}
          />
        </Field>
        <p className="text-micro leading-5 text-faint">
          {t(
            "The advisor reads recent messages and sends at most two notes: nit, concern, or blocker.",
          )}
        </p>
        <Button
          variant="primary"
          size="sm"
          disabled={busy || usingExternal}
          onClick={() => void save()}
        >
          {t("Save advisor")}
        </Button>
      </div>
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
    <div className="space-y-4">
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
      <p className="text-micro leading-5 text-faint">
        {t(
          "Dictation and spoken replies use the system speech engine through the desktop webview. Support and voices depend on the platform, and PiS bundles no speech model.",
        )}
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
    <div className="space-y-4">
      <Field
        label={t("Compact at token threshold")}
        htmlFor={`${id}-threshold`}
        hint={t(
          "0 turns the threshold check off. Example: 120000 checks the context after it passes 120,000 tokens. Automatic compaction in pi still works.",
        )}
      >
        <TextInput
          id={`${id}-threshold`}
          type="number"
          min="0"
          step="1000"
          value={threshold}
          onChange={(event) => setThreshold(event.target.value)}
        />
      </Field>
      <Toggle
        checked={midTurn}
        onChange={setMidTurn}
        label={t("Check the threshold after each tool call")}
      />
      <p className="text-micro leading-5 text-faint">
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
    <div className="space-y-4">
      {rules.length === 0 ? (
        <p className="text-label leading-5 text-faint">{t("No stream rules.")}</p>
      ) : null}
      {rules.map((rule, index) => (
        <div key={index} className="space-y-2.5 rounded-lg border border-border bg-surface p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <TextInput
              id={`${id}-name-${index}`}
              value={rule.name ?? ""}
              onChange={(event) => update(index, { name: event.target.value })}
              placeholder={t("Name")}
              aria-label={t("Rule name")}
              className="min-w-32 flex-1"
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
            placeholder={t("Example: git push .*--force")}
            aria-label={t("Rule pattern")}
            className="font-mono"
            spellCheck={false}
          />
          <TextInput
            id={`${id}-message-${index}`}
            value={rule.message}
            onChange={(event) => update(index, { message: event.target.value })}
            placeholder={t("Example: Use --force-with-lease instead.")}
            aria-label={t("Rule message")}
          />
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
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
      <div className="rounded-lg border border-border bg-surface p-3.5 text-micro leading-5 text-faint">
        <p className="font-medium text-subtle">{t("How stream rules work")}</p>
        <ul className="mt-1.5 list-disc space-y-1 pl-4">
          <li>
            {t(
              "Scope text checks streamed text. Scope tool checks any tool, and tool:name checks one tool, such as tool:bash.",
            )}
          </li>
          <li>
            {t(
              "Block stops the run and sends the correction to the model. Remind adds a note without stopping the run.",
            )}
          </li>
          <li>
            {t(
              "Example: block with scope tool:bash and pattern git push .*--force; message: Use --force-with-lease instead.",
            )}
          </li>
          <li>
            {t(
              "Example: remind with scope text and pattern console\\.log; message: Remove debug logs before finishing.",
            )}
          </li>
        </ul>
      </div>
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
    <div className="space-y-4">
      <Toggle
        checked={vimMode}
        onChange={setVimMode}
        label={t("Vim keys in the prompt (Esc for normal mode)")}
      />
      <div className="space-y-2">
        {(Object.keys(DEFAULT_BINDINGS) as BindingAction[]).map((action) => (
          <div key={action} className="grid grid-cols-[1fr_190px] items-center gap-3">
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
      <p className="text-micro leading-5 text-faint">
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
    <div className="space-y-4">
      <div className="space-y-2">
        {profiles.map((name) => (
          <div
            key={name}
            className="flex items-center justify-between rounded-lg border border-border bg-surface px-3.5 py-2.5"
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
      <p className="text-micro leading-5 text-faint">
        {t(
          "A profile keeps its own pi agent folder: sessions, credentials, and pi settings. Existing sessions keep the profile they started with; new sessions use the active profile.",
        )}
      </p>
    </div>
  );
}

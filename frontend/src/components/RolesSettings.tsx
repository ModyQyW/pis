import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Field, TextInput } from "@/components/ui/field";
import { InfoTip } from "@/components/ui/info-tip";
import { Select } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { AvailableModel, ModelChoice, Preset, Role, Settings } from "../mygo";
import { ConfirmDialog } from "./ConfirmDialog";

const ROLE_IDS = [
  "default",
  "smol",
  "slow",
  "vision",
  "plan",
  "commit",
  "task",
  "advisor",
  "judge",
  "review",
];

const THINKING = ["", "off", "minimal", "low", "medium", "high", "xhigh", "max"];

/** Explains the job and scenario of one model role. */
function roleDescription(id: string): string {
  switch (id) {
    case "default":
      return t("New sessions use this model when you do not choose one.");
    case "smol":
      return t("Fast, small model. Prewalk switches to this role by default after the first edit.");
    case "slow":
      return t("Larger model. Used as the advisor fallback when no advisor role is set.");
    case "vision":
      return t("Reserved for image-heavy tasks; no current feature uses it.");
    case "plan":
      return t("Model used when plan mode starts.");
    case "commit":
      return t("Drafts commit messages from the working diff.");
    case "task":
      return t("Model used by named child agents and task runs.");
    case "advisor":
      return t("Reviews the live run and writes short notes.");
    case "judge":
      return t("Reserved for judging and verification; no current feature uses it.");
    case "review":
      return t("Model used for code review and model security scans.");
    default:
      return "";
  }
}

const key = (choice: ModelChoice) => `${choice.provider}\u0000${choice.model}`;

function optionsFor(models: AvailableModel[], current: ModelChoice): ComboboxOption[] {
  const options = models.map((model) => ({
    value: `${model.provider}\u0000${model.id}`,
    label: model.id,
    detail: [model.provider, model.context].filter(Boolean).join(" · "),
  }));
  const value = key(current);
  if (current.model && !options.some((option) => option.value === value)) {
    options.unshift({
      value,
      label: current.model,
      detail: current.provider,
    });
  }
  return options;
}

function choiceFrom(option: ComboboxOption): ModelChoice {
  const [provider = "", model = ""] = option.value.split("\u0000");
  return { provider, model };
}

function ModelRow({
  choice,
  models,
  onChange,
}: {
  choice: ModelChoice;
  models: AvailableModel[];
  onChange: (choice: ModelChoice) => void;
}) {
  const options = useMemo(() => optionsFor(models, choice), [models, choice]);
  const selected = choice.model ? { value: key(choice), label: choice.model } : null;
  return (
    <div className="flex flex-1 items-center gap-2">
      <Combobox
        ariaLabel={t("Model")}
        value={selected}
        options={options}
        onValueChange={(option) => onChange({ ...choiceFrom(option), thinking: choice.thinking })}
        emptyLabel={t("No models. Sign in with pi first.")}
        placeholder={t("Choose a model")}
        className="min-w-0 flex-1"
      />
      <Select
        ariaLabel={t("Thinking")}
        value={choice.thinking ?? ""}
        onValueChange={(thinking) => onChange({ ...choice, thinking })}
        options={THINKING.map((value) => ({ value, label: value || t("Default") }))}
        className="w-28 shrink-0"
      />
    </div>
  );
}

export function RolesSettings({
  settings,
  onReload,
}: {
  settings: Settings;
  onReload: () => void;
}) {
  const [models, setModels] = useState<AvailableModel[]>([]);
  const [roles, setRoles] = useState<Record<string, Role>>(settings.roles ?? {});
  const [presets, setPresets] = useState<Preset[]>(settings.presets ?? []);
  const [editing, setEditing] = useState<string | null>(null);
  const [presetName, setPresetName] = useState("");
  const [presetModel, setPresetModel] = useState<ModelChoice>({ provider: "", model: "" });
  const [busy, setBusy] = useState(false);
  const [deletingPreset, setDeletingPreset] = useState<Preset | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .piConfigModels()
      .then((list) => alive && setModels(list))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const save = async (nextRoles: Record<string, Role>, nextPresets: Preset[]) => {
    setBusy(true);
    try {
      await api.setPreferences({ roles: nextRoles, presets: nextPresets });
      setRoles(nextRoles);
      setPresets(nextPresets);
      onReload();
      toast.success(t("Model roles saved"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const choose = (id: string, choice: ModelChoice) => {
    setRoles((current) => ({
      ...current,
      [id]: { ...(current[id] ?? { model: choice }), model: choice },
    }));
  };

  const fallback = (id: string, index: number, choice: ModelChoice) => {
    setRoles((current) => {
      const role = current[id];
      if (!role) return current;
      const fallbacks = [...(role.fallbacks ?? [])];
      fallbacks[index] = choice;
      return { ...current, [id]: { ...role, fallbacks } };
    });
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        {ROLE_IDS.map((id) => {
          const role = roles[id];
          const open = editing === id;
          return (
            <div key={id} className="rounded-lg border border-border bg-surface">
              <div className="flex items-center gap-2 px-3.5 py-2.5">
                <button
                  type="button"
                  onClick={() => setEditing(open ? null : id)}
                  aria-expanded={open}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <span className="w-24 shrink-0 text-label font-medium text-fg">{t(id)}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-micro text-faint">
                    {role?.model.model
                      ? `${role.model.provider}/${role.model.model}`
                      : t("Uses pi's current model")}
                  </span>
                  <span className="shrink-0 text-micro text-faint">
                    {role?.fallbacks?.length
                      ? t("{count} fallbacks", { count: role.fallbacks.length })
                      : ""}
                  </span>
                </button>
                <InfoTip label={t(id)}>{roleDescription(id)}</InfoTip>
              </div>
              {open ? (
                <div className="space-y-3 border-t border-border/70 px-3.5 py-3">
                  <ModelRow
                    choice={role?.model ?? { provider: "", model: "" }}
                    models={models}
                    onChange={(choice) => choose(id, choice)}
                  />
                  {(role?.fallbacks ?? []).map((item, index) => (
                    <div key={index} className="flex items-center gap-1.5">
                      <span className="w-8 shrink-0 text-micro text-faint">{index + 1}</span>
                      <ModelRow
                        choice={item}
                        models={models}
                        onChange={(choice) => fallback(id, index, choice)}
                      />
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("Remove fallback")}
                              onClick={() =>
                                setRoles((current) => {
                                  const next = current[id];
                                  if (!next) return current;
                                  return {
                                    ...current,
                                    [id]: {
                                      ...next,
                                      fallbacks: (next.fallbacks ?? []).filter(
                                        (_, i) => i !== index,
                                      ),
                                    },
                                  };
                                })
                              }
                            >
                              <Trash2 size={11} />
                            </Button>
                          }
                        />
                        <TooltipContent>{t("Remove fallback")}</TooltipContent>
                      </Tooltip>
                    </div>
                  ))}
                  <div className="flex justify-between gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setRoles((current) => {
                          const next = current[id];
                          if (!next) return current;
                          if ((next.fallbacks?.length ?? 0) >= 5) return current;
                          return {
                            ...current,
                            [id]: {
                              ...next,
                              fallbacks: [...(next.fallbacks ?? []), { provider: "", model: "" }],
                            },
                          };
                        })
                      }
                    >
                      <Plus size={11} />
                      {t("Add fallback")}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        const next = { ...roles };
                        if (!next[id]?.model.model) delete next[id];
                        else {
                          next[id] = {
                            ...next[id]!,
                            fallbacks: (next[id]!.fallbacks ?? []).filter(
                              (item) => item.provider && item.model,
                            ),
                          };
                        }
                        void save(next, presets);
                      }}
                    >
                      {busy ? <Loader2 size={11} className="animate-spin" /> : null}
                      {t("Save roles")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="space-y-2 rounded-lg border border-border bg-surface p-3.5">
        <div className="text-label font-medium text-fg">{t("Presets")}</div>
        <p className="text-micro leading-5 text-faint">
          {t("A preset sets the model and thinking level in one click from the model picker.")}
        </p>
        {presets.map((preset) => (
          <div key={preset.name} className="flex items-center gap-2 py-1 text-label">
            <span className="min-w-0 flex-1 truncate">{preset.name}</span>
            <span className="truncate font-mono text-micro text-faint">
              {preset.model.provider}/{preset.model.model}
            </span>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("Delete preset")}
                    onClick={() => setDeletingPreset(preset)}
                  >
                    <Trash2 size={11} />
                  </Button>
                }
              />
              <TooltipContent>{t("Delete preset")}</TooltipContent>
            </Tooltip>
          </div>
        ))}
        <div className="flex flex-wrap items-end gap-2 border-t border-border/70 pt-3">
          <Field label={t("Name")} className="w-36">
            <TextInput value={presetName} onChange={(event) => setPresetName(event.target.value)} />
          </Field>
          <ModelRow choice={presetModel} models={models} onChange={setPresetModel} />
          <Button
            variant="primary"
            size="sm"
            disabled={busy || !presetName.trim() || !presetModel.model}
            onClick={() => {
              const next = [
                ...presets.filter((item) => item.name !== presetName.trim()),
                { name: presetName.trim(), model: presetModel },
              ];
              setPresetName("");
              setPresetModel({ provider: "", model: "" });
              void save(roles, next);
            }}
          >
            <Plus size={11} />
            {t("Save preset")}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={deletingPreset !== null}
        onOpenChange={(next) => !next && setDeletingPreset(null)}
        title={t("Delete preset {name}?", { name: deletingPreset?.name ?? "" })}
        message={t(
          "The preset is removed from the model picker. Saved role models stay unchanged.",
        )}
        confirmLabel={t("Delete preset")}
        danger
        busy={busy}
        onConfirm={async () => {
          if (!deletingPreset) return;
          const next = presets.filter((item) => item.name !== deletingPreset.name);
          await save(roles, next);
          setDeletingPreset(null);
        }}
      />
    </div>
  );
}

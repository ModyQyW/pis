import { useEffect, useState } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { Button } from "./ui/button";
import { Textarea } from "./ui/field";
import { Select } from "./ui/select";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { RepoConfig, ResolvedSettings } from "../mygo";

const FIELDS = [
  ["theme", "Theme"],
  ["palette", "Palette"],
  ["language", "Language"],
  ["sendOnEnter", "Send on Enter"],
  ["sandbox", "Sandbox"],
  ["permissions", "Approvals"],
  ["roles", "Roles"],
  ["prewalk", "Prewalk"],
  ["compaction", "Compaction"],
  ["streamRules", "Stream rules"],
] as const;

const WORKFLOW_KEYS = ["roles", "prewalk", "compaction", "streamRules"] as const;

function workflowText(repo: RepoConfig): string {
  const out: Record<string, unknown> = {};
  for (const key of WORKFLOW_KEYS) {
    if (repo[key] !== undefined) out[key] = repo[key];
  }
  return Object.keys(out).length ? JSON.stringify(out, null, 2) : "";
}

function effectiveValue(resolved: ResolvedSettings, field: (typeof FIELDS)[number][0]): string {
  const settings = resolved.settings;
  switch (field) {
    case "theme":
      return settings.theme;
    case "palette":
      return settings.palette;
    case "language":
      return settings.language;
    case "sendOnEnter":
      return settings.sendOnEnter ? t("On") : t("Off");
    case "sandbox":
      return settings.sandbox ? t("On") : t("Off");
    case "permissions":
      return settings.permissions.policy;
    case "roles": {
      const entries = Object.entries(settings.roles ?? {});
      if (entries.length === 0) return t("None");
      return entries
        .map(([id, role]) => `${id}: ${role.model.provider}/${role.model.model}`)
        .join(", ");
    }
    case "prewalk":
      return settings.prewalk?.enabled ? settings.prewalk.into || "smol" : t("Off");
    case "compaction": {
      const threshold = settings.compaction?.thresholdTokens ?? 0;
      if (threshold <= 0) return t("Off");
      return [
        t("{count} tokens", { count: threshold.toLocaleString() }),
        settings.compaction?.midTurn ? t("mid-turn") : "",
      ]
        .filter(Boolean)
        .join(" · ");
    }
    case "streamRules":
      return String(settings.streamRules?.length ?? 0);
  }
}

export function RepositorySettings({
  workspace,
  onManageRoots,
  onReload,
}: {
  workspace?: string;
  onManageRoots?: () => void;
  onReload?: () => void;
}) {
  const [resolved, setResolved] = useState<ResolvedSettings | null>(null);
  const [theme, setTheme] = useState("inherit");
  const [palette, setPalette] = useState("inherit");
  const [language, setLanguage] = useState("inherit");
  const [sendOnEnter, setSendOnEnter] = useState("inherit");
  const [sandbox, setSandbox] = useState("inherit");
  const [workflow, setWorkflow] = useState("");
  const [busy, setBusy] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);

  const apply = (next: ResolvedSettings) => {
    setResolved(next);
    setTheme(next.repo.theme ?? "inherit");
    setPalette(next.repo.palette ?? "inherit");
    setLanguage(next.repo.language ?? "inherit");
    setSendOnEnter(next.repo.sendOnEnter === undefined ? "inherit" : String(next.repo.sendOnEnter));
    setSandbox(next.repo.sandbox === undefined ? "inherit" : String(next.repo.sandbox));
    setWorkflow(workflowText(next.repo));
  };

  useEffect(() => {
    if (!workspace) {
      setResolved(null);
      return;
    }
    let alive = true;
    api
      .effectiveSettings(workspace)
      .then((next) => {
        if (alive) apply(next);
      })
      .catch((err) => toast.error(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, [workspace]);

  const save = async () => {
    if (!workspace || !resolved) return;
    const base: Record<string, unknown> = { ...resolved.repo };
    for (const key of WORKFLOW_KEYS) delete base[key];
    if (workflow.trim()) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(workflow);
      } catch (err) {
        toast.error(
          t("Workflow overrides must be valid JSON: {error}", {
            error: err instanceof Error ? err.message : String(err),
          }),
        );
        return;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        toast.error(t("Workflow overrides must be a JSON object."));
        return;
      }
      const record = parsed as Record<string, unknown>;
      for (const key of WORKFLOW_KEYS) {
        if (record[key] !== undefined) base[key] = record[key];
      }
    }
    const cfg = {
      ...base,
      theme: theme === "inherit" ? undefined : (theme as "system" | "light" | "dark"),
      palette: palette === "inherit" ? undefined : palette,
      language: language === "inherit" ? undefined : language,
      sendOnEnter: sendOnEnter === "inherit" ? undefined : sendOnEnter === "true",
      sandbox: sandbox === "inherit" ? undefined : sandbox === "true",
    } as RepoConfig;
    setBusy(true);
    try {
      apply(await api.setRepoConfig(workspace, cfg));
      onReload?.();
      toast.success(t("Repository settings saved"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const clearOverrides = async () => {
    if (!workspace || !resolved) return;
    setBusy(true);
    try {
      apply(await api.setRepoConfig(workspace, { extraRoots: resolved.repo.extraRoots }));
      onReload?.();
      toast.success(t("Repository overrides cleared"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (!workspace) {
    return (
      <p className="text-label text-faint">
        {t("Open a project to configure repository settings.")}
      </p>
    );
  }
  if (!resolved) {
    return <p className="text-micro text-faint">{t("Reading repository settings…")}</p>;
  }

  const selects: {
    label: string;
    value: string;
    set: (value: string) => void;
    options: [string, string][];
  }[] = [
    {
      label: t("Theme"),
      value: theme,
      set: setTheme,
      options: [
        ["inherit", t("Inherit user")],
        ["system", t("System")],
        ["light", t("Light")],
        ["dark", t("Dark")],
      ],
    },
    {
      label: t("Palette"),
      value: palette,
      set: setPalette,
      options: [
        ["inherit", t("Inherit user")],
        ["amber", t("Amber")],
        ["graphite", t("Graphite")],
        ["teal", t("Teal")],
        ["ink", t("Ink")],
        ["rose", t("Rose")],
        ["olive", t("Olive")],
        ["plum", t("Plum")],
        ["forest", t("Forest")],
      ],
    },
    {
      label: t("Language"),
      value: language,
      set: setLanguage,
      options: [
        ["inherit", t("Inherit user")],
        ["auto", t("Auto")],
        ["en", t("English")],
        ["zh", "简体中文"],
      ],
    },
    {
      label: t("Send on Enter"),
      value: sendOnEnter,
      set: setSendOnEnter,
      options: [
        ["inherit", t("Inherit user")],
        ["true", t("On")],
        ["false", t("Off")],
      ],
    },
    {
      label: t("Sandbox"),
      value: sandbox,
      set: setSandbox,
      options: [
        ["inherit", t("Inherit user")],
        ["true", t("On")],
        ["false", t("Off")],
      ],
    },
  ];

  return (
    <div className="space-y-4">
      <p className="text-micro leading-5 text-faint">
        {t(
          "Repository values live in .pis/settings.json and override user settings for this workspace. The table shows which value wins.",
        )}
      </p>
      {resolved.repoExists && !resolved.trusted ? (
        <p className="text-micro leading-5 text-warning">
          {t("Trust this project to apply its sandbox, approvals, and extra roots.")}
        </p>
      ) : null}
      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full text-left text-label">
          <thead className="bg-surface-2 text-micro uppercase tracking-label text-faint">
            <tr>
              <th className="px-3 py-2 font-medium">{t("Field")}</th>
              <th className="px-3 py-2 font-medium">{t("Effective value")}</th>
              <th className="px-3 py-2 font-medium">{t("Source")}</th>
            </tr>
          </thead>
          <tbody>
            {FIELDS.map(([field, label]) => {
              const source = resolved.sources[field] ?? "user";
              return (
                <tr key={field} className="border-t border-border">
                  <td className="px-3 py-2 text-subtle">{t(label)}</td>
                  <td className="px-3 py-2 font-mono text-micro text-fg">
                    {effectiveValue(resolved, field)}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-micro ${
                        source === "repository"
                          ? "bg-brand-soft text-brand-ink"
                          : "bg-surface-2 text-faint"
                      }`}
                    >
                      {source === "repository" ? t("Repository") : t("User")}
                    </span>
                  </td>
                </tr>
              );
            })}
            <tr className="border-t border-border">
              <td className="px-3 py-2 text-subtle">{t("Workspace roots")}</td>
              <td className="px-3 py-2 font-mono text-micro text-fg">
                {resolved.extraRoots.length === 0 ? t("None") : resolved.extraRoots.join(", ")}
              </td>
              <td className="px-3 py-2">
                <Button size="xs" onClick={onManageRoots}>
                  {t("Manage roots")}
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {resolved.error ? <p className="text-micro leading-5 text-danger">{resolved.error}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {selects.map((item) => (
          <label key={item.label} className="flex items-center gap-2 text-label text-subtle">
            <span className="w-28 shrink-0">{item.label}</span>
            <Select
              value={item.value}
              options={item.options.map(([value, label]) => ({ value, label }))}
              onValueChange={item.set}
              ariaLabel={item.label}
            />
          </label>
        ))}
      </div>
      <div className="space-y-2">
        <label className="text-label text-subtle" htmlFor="repo-workflow">
          {t("Workflow overrides (JSON)")}
        </label>
        <Textarea
          id="repo-workflow"
          rows={6}
          spellCheck={false}
          value={workflow}
          onChange={(event) => setWorkflow(event.target.value)}
          placeholder={
            '{\n  "roles": { "default": { "model": { "provider": "anthropic", "model": "claude-sonnet-4" } } },\n  "prewalk": { "enabled": true, "into": "smol" },\n  "compaction": { "thresholdTokens": 100000 },\n  "streamRules": []\n}'
          }
          className="font-mono text-micro"
        />
        <p className="text-micro leading-5 text-faint">
          {t(
            "Set roles, prewalk, compaction, and streamRules in .pis/settings.json. Leave empty to inherit user settings.",
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void save()}>
          {t("Save repository settings")}
        </Button>
        <Button size="sm" disabled={busy} onClick={() => setClearConfirm(true)}>
          {t("Clear overrides")}
        </Button>
        <span className="min-w-0 flex-1 truncate font-mono text-micro text-faint">
          {resolved.repoPath}
        </span>
      </div>
      <ConfirmDialog
        open={clearConfirm}
        onOpenChange={setClearConfirm}
        title={t("Clear repository overrides?")}
        message={t(
          "This removes the .pis/settings.json overrides for this workspace and returns to user settings. Project files stay untouched.",
        )}
        confirmLabel={t("Clear overrides")}
        danger
        busy={busy}
        onConfirm={async () => {
          setClearConfirm(false);
          await clearOverrides();
        }}
      />
    </div>
  );
}

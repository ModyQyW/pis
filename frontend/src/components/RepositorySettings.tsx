import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import { Select } from "./ui/select";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { ResolvedSettings } from "../mygo";

const FIELDS = [
  ["theme", "Theme"],
  ["palette", "Palette"],
  ["language", "Language"],
  ["sendOnEnter", "Send on Enter"],
  ["sandbox", "Sandbox"],
  ["permissions", "Approvals"],
] as const;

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
  const [busy, setBusy] = useState(false);

  const apply = (next: ResolvedSettings) => {
    setResolved(next);
    setTheme(next.repo.theme ?? "inherit");
    setPalette(next.repo.palette ?? "inherit");
    setLanguage(next.repo.language ?? "inherit");
    setSendOnEnter(next.repo.sendOnEnter === undefined ? "inherit" : String(next.repo.sendOnEnter));
    setSandbox(next.repo.sandbox === undefined ? "inherit" : String(next.repo.sandbox));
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
    const cfg = {
      ...resolved.repo,
      theme: theme === "inherit" ? undefined : (theme as "system" | "light" | "dark"),
      palette: palette === "inherit" ? undefined : palette,
      language: language === "inherit" ? undefined : language,
      sendOnEnter: sendOnEnter === "inherit" ? undefined : sendOnEnter === "true",
      sandbox: sandbox === "inherit" ? undefined : sandbox === "true",
    };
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
    <div className="space-y-3">
      <p className="text-micro leading-4 text-faint">
        {t(
          "Repository values live in .pis/settings.json and override user settings for this workspace. The table shows which value wins.",
        )}
      </p>
      {resolved.repoExists && !resolved.trusted ? (
        <p className="text-micro leading-4 text-warning">
          {t("Trust this project to apply its sandbox, approvals, and extra roots.")}
        </p>
      ) : null}
      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full text-left text-label">
          <thead className="bg-surface-2 text-micro uppercase tracking-label text-faint">
            <tr>
              <th className="px-2.5 py-1.5 font-medium">{t("Field")}</th>
              <th className="px-2.5 py-1.5 font-medium">{t("Effective value")}</th>
              <th className="px-2.5 py-1.5 font-medium">{t("Source")}</th>
            </tr>
          </thead>
          <tbody>
            {FIELDS.map(([field, label]) => {
              const source = resolved.sources[field] ?? "user";
              return (
                <tr key={field} className="border-t border-border">
                  <td className="px-2.5 py-1.5 text-subtle">{t(label)}</td>
                  <td className="px-2.5 py-1.5 font-mono text-micro text-fg">
                    {effectiveValue(resolved, field)}
                  </td>
                  <td className="px-2.5 py-1.5">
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
              <td className="px-2.5 py-1.5 text-subtle">{t("Workspace roots")}</td>
              <td className="px-2.5 py-1.5 font-mono text-micro text-fg">
                {resolved.extraRoots.length === 0 ? t("None") : resolved.extraRoots.join(", ")}
              </td>
              <td className="px-2.5 py-1.5">
                <Button size="xs" onClick={onManageRoots}>
                  {t("Manage roots")}
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {resolved.error ? <p className="text-micro leading-4 text-danger">{resolved.error}</p> : null}
      <div className="grid gap-2 sm:grid-cols-2">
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
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void save()}>
          {t("Save repository settings")}
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void clearOverrides()}>
          {t("Clear overrides")}
        </Button>
        <span className="min-w-0 flex-1 truncate font-mono text-micro text-faint">
          {resolved.repoPath}
        </span>
      </div>
    </div>
  );
}

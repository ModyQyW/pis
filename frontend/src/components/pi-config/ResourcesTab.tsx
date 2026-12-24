import { Button } from "@/components/ui/button";
import { FormSection } from "@/components/ui/form-section";
import { InfoTip } from "@/components/ui/info-tip";
import { SectionLabel } from "@/components/ui/section-label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ExternalLink, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

import { api } from "../../lib/api";
import { t } from "../../lib/i18n";
import { toast } from "../../lib/toast";
import type { Resource, Snapshot as PiConfigSnapshot } from "../../mygo";
import { CatalogBrowser } from "../CatalogBrowser";
import { ConfirmDialog } from "../ConfirmDialog";
import { InactiveBadge, PathForm, ResourceList, SourceBadge } from "./shared";

// Renders the skills and extensions management sections.
export function ResourcesTab({
  snapshot,
  workspace,
  divided,
  showSkills,
  showExtensions,
  busy,
  onBusyChange,
  onReloadAndConfirm,
}: {
  snapshot: PiConfigSnapshot;
  workspace?: string;
  divided: boolean;
  showSkills: boolean;
  showExtensions: boolean;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onReloadAndConfirm: () => Promise<PiConfigSnapshot>;
}) {
  const [skillPath, setSkillPath] = useState("");
  const [skillQuery, setSkillQuery] = useState("");
  const [extensionPath, setExtensionPath] = useState("");
  const [packageSource, setPackageSource] = useState("");
  const [removingPackage, setRemovingPackage] = useState<string | null>(null);
  const [removingPath, setRemovingPath] = useState<{
    kind: "skills" | "extensions";
    path: string;
    label: string;
  } | null>(null);

  const visibleSkills = useMemo(() => {
    const items = snapshot.skills;
    const term = skillQuery.trim().toLowerCase();
    if (!term) return items;
    return items.filter((item) =>
      `${item.name} ${item.path} ${item.description ?? ""}`.toLowerCase().includes(term),
    );
  }, [snapshot.skills, skillQuery]);

  const addPath = async (kind: "skills" | "extensions", path: string) => {
    if (!path.trim()) return;
    onBusyChange(true);
    try {
      await api.piConfigAddPath(kind, path.trim());
      if (kind === "skills") setSkillPath("");
      else setExtensionPath("");
      await onReloadAndConfirm();
      toast.success(t("Path added"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      onBusyChange(false);
    }
  };

  const toggleResource = async (
    kind: "skills" | "extensions",
    item: Resource,
    enabled: boolean,
  ) => {
    onBusyChange(true);
    try {
      await api.piConfigSetResourceEnabled(
        workspace ?? "",
        kind,
        item.path,
        Boolean(item.project || item.source === "project"),
        enabled,
      );
      await onReloadAndConfirm();
      toast.success(enabled ? t("Resource enabled") : t("Resource disabled"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      onBusyChange(false);
    }
  };

  const importAgentConfig = async () => {
    if (!workspace) return;
    onBusyChange(true);
    try {
      const result = await api.importAgentConfig(workspace);
      await onReloadAndConfirm();
      const count = result.skills.length + result.prompts.length + result.mcpServers.length;
      if (count === 0) {
        toast.info(t("No new skills, commands, or MCP servers were found."));
      } else {
        toast.success(
          t("Imported {skills} skills, {prompts} commands, and {mcp} MCP servers.", {
            skills: result.skills.length,
            prompts: result.prompts.length,
            mcp: result.mcpServers.length,
          }),
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      onBusyChange(false);
    }
  };

  const removePath = async (kind: "skills" | "extensions", path: string) => {
    onBusyChange(true);
    try {
      await api.piConfigRemovePath(kind, path);
      setRemovingPath(null);
      await onReloadAndConfirm();
      toast.success(t("Path removed"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      onBusyChange(false);
    }
  };

  const addPackage = async () => {
    const source = packageSource.trim();
    if (!source) return;
    onBusyChange(true);
    try {
      await api.piConfigAddPackage(source);
      setPackageSource("");
      await onReloadAndConfirm();
      toast.success(t("Package added"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      onBusyChange(false);
    }
  };

  const removePackage = async () => {
    if (!removingPackage) return;
    onBusyChange(true);
    try {
      await api.piConfigUninstallPackage(removingPackage);
      setRemovingPackage(null);
      await onReloadAndConfirm();
      toast.success(t("Package removed"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      onBusyChange(false);
    }
  };

  return (
    <>
      {showSkills ? (
        <FormSection
          divided={divided}
          title={t("Skills")}
          titleInfo={
            <InfoTip label={t("About skills")}>
              {t(
                "A skill is a set of instructions pi loads when a task needs it. Each skill owns a folder with a SKILL.md file.",
              )}
            </InfoTip>
          }
          description={t(
            "Skills pi discovers in its folders and the paths configured in settings.json.",
          )}
        >
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                size={12}
                className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-faint"
              />
              <input
                value={skillQuery}
                onChange={(event) => setSkillQuery(event.target.value)}
                placeholder={t("Search skills…")}
                aria-label={t("Search skills…")}
                className="h-8 w-full rounded-md border border-control bg-canvas pl-7 pr-2 text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
              />
            </div>
            <a
              href="https://www.skills.sh/"
              target="_blank"
              rel="noreferrer"
              onClick={(event) => {
                event.preventDefault();
                void api.openExternal("https://www.skills.sh/");
              }}
              className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-control px-2.5 text-label text-subtle hover:bg-surface-2 hover:text-fg"
            >
              <ExternalLink size={11} />
              skills.sh
            </a>
          </div>
          <PathForm
            value={skillPath}
            onChange={setSkillPath}
            placeholder={t("Path to a skill file or folder")}
            button={t("Add skill path")}
            busy={busy}
            onAdd={() => void addPath("skills", skillPath)}
          />
          <div className="mt-2">
            <ResourceList
              items={visibleSkills}
              busy={busy}
              onRemove={(path, label) => setRemovingPath({ kind: "skills", path, label })}
              onToggle={(item, enabled) => void toggleResource("skills", item, enabled)}
              empty={skillQuery.trim() ? t("No skills match.") : t("No skills found.")}
              iconTip={t("A skill is instructions pi loads on demand.")}
            />
          </div>
          <CatalogBrowser kind="skills" onChanged={onReloadAndConfirm} />
        </FormSection>
      ) : null}

      {showExtensions ? (
        <FormSection
          divided={divided}
          title={t("Extensions")}
          titleInfo={
            <InfoTip label={t("About extensions")}>
              {t(
                "An extension is a file or folder pi loads directly. A Pi package is an install unit that can bring extensions, skills, and commands.",
              )}
            </InfoTip>
          }
          description={t(
            "Extension files and folders. Packages are installed by pi at session start.",
          )}
          actions={
            <Button
              size="xs"
              variant="outline"
              disabled={busy || !workspace}
              onClick={() => void importAgentConfig()}
            >
              {t("Import from other agents")}
            </Button>
          }
        >
          <PathForm
            value={extensionPath}
            onChange={setExtensionPath}
            placeholder={t("Path to an extension file or folder")}
            button={t("Add extension path")}
            busy={busy}
            onAdd={() => void addPath("extensions", extensionPath)}
          />
          <div className="mt-2">
            <ResourceList
              items={snapshot.extensions}
              busy={busy}
              onRemove={(path, label) => setRemovingPath({ kind: "extensions", path, label })}
              onToggle={(item, enabled) => void toggleResource("extensions", item, enabled)}
              empty={t("No extensions found.")}
            />
          </div>
          <div className="mt-4 border-t border-border pt-3">
            <div className="flex items-center gap-1.5">
              <SectionLabel>{t("Pi packages")}</SectionLabel>
              <InfoTip label={t("About Pi packages")}>
                {t(
                  "pi installs a package and loads what it exports at session start. Removing it from the list leaves its files on disk.",
                )}
              </InfoTip>
            </div>
            <PathForm
              value={packageSource}
              onChange={setPackageSource}
              placeholder={t("Package source")}
              button={t("Add package")}
              busy={busy}
              onAdd={() => void addPackage()}
            />
            <p className="mt-2 text-micro leading-5 text-faint">
              {t("Examples: npm:pi-web-access, git:github.com/user/repo, or a local path.")}
            </p>
            {snapshot.packages.length ? (
              <ul className="mt-2.5 space-y-2">
                {snapshot.packages.map((pkg) => (
                  <li
                    key={`${pkg.project}:${pkg.source}`}
                    className="flex items-center gap-2.5 rounded-lg bg-surface-2/40 px-3 py-2 text-label"
                  >
                    <span className="min-w-0 flex-1 truncate font-mono text-micro text-subtle">
                      {pkg.source}
                    </span>
                    <SourceBadge source={pkg.project ? "project" : "user"} />
                    {!pkg.active ? <InactiveBadge /> : null}
                    {!pkg.project ? (
                      <Tooltip>
                        <TooltipTrigger
                          onClick={() => setRemovingPackage(pkg.source)}
                          className="flex size-6 shrink-0 items-center justify-center rounded-md text-faint hover:bg-danger/10 hover:text-danger"
                          aria-label={t("Remove {name}", { name: pkg.source })}
                        >
                          <Trash2 size={11} />
                        </TooltipTrigger>
                        <TooltipContent>{t("Remove package")}</TooltipContent>
                      </Tooltip>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-label text-faint">{t("No packages configured.")}</p>
            )}
          </div>
          <CatalogBrowser kind="extensions" onChanged={onReloadAndConfirm} />
        </FormSection>
      ) : null}

      <ConfirmDialog
        open={removingPath !== null}
        onOpenChange={(next) => !next && setRemovingPath(null)}
        title={t("Remove configured path?")}
        message={t(
          "This removes {path} from pi's settings. Skills or extensions inside it stop loading.",
          { path: removingPath?.label ?? "" },
        )}
        confirmLabel={t("Remove")}
        danger
        busy={busy}
        onConfirm={() =>
          removingPath ? void removePath(removingPath.kind, removingPath.path) : undefined
        }
      />
      <ConfirmDialog
        open={removingPackage !== null}
        onOpenChange={(next) => !next && setRemovingPackage(null)}
        title={t("Remove package")}
        message={t("Remove {source} and its installed files with pi?", {
          source: removingPackage ?? "",
        })}
        confirmLabel={t("Remove")}
        danger
        onConfirm={() => void removePackage()}
      />
    </>
  );
}

import { Check, Info, TriangleAlert } from "lucide-react";

import { api } from "../../lib/api";
import { cn } from "../../lib/cn";
import { t as tr } from "../../lib/i18n";
import { toast } from "../../lib/toast";
import type { Bootstrap } from "../../lib/types";
import { Button } from "../ui/button";
import { Textarea } from "../ui/field";
import { FormSection } from "../ui/form-section";
import { SectionLabel } from "../ui/section-label";
import { GOAL_LINKS, GUARD_LINKS, SourceOption } from "./SourceOption";
import { useSettingsSave } from "./useSettingsSave";

export function ApprovalsSection({
  boot,
  onReload,
  workspace,
  docsBase,
  rulesDraft,
  onRulesDraftChange,
}: {
  boot: Bootstrap;
  onReload: () => void;
  workspace?: string;
  docsBase: string;
  rulesDraft: string;
  onRulesDraftChange: (value: string) => void;
}) {
  const { busy, setBusy, savePref } = useSettingsSave(onReload);
  // Only an approval package replaces PiS's own prompts.
  const approvals = (boot.guard.detected ?? [])
    .filter((pkg) => pkg.kind === "approval")
    .map((pkg) => pkg.name);

  const saveRules = async () => {
    setBusy(true);
    try {
      await api.setPreferences({ rules: rulesDraft });
      onReload();
      toast.success(tr("Rules saved"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const clearGrants = async () => {
    setBusy(true);
    try {
      await api.clearPermissionGrants();
      onReload();
      toast.success(tr("Saved grants cleared"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormSection
      title={tr("Approvals")}
      description={tr(
        "PiS can ask before a destructive command, a sensitive or protected read, or a change outside the project.",
      )}
    >
      <SectionLabel>{tr("Approval source")}</SectionLabel>
      <div className="mt-1.5 flex flex-col gap-1.5">
        <SourceOption
          title={tr("PiS built-in")}
          badge={boot.guard.active ? tr("Active") : tr("Off")}
          selected={boot.guard.active}
          disabled={busy}
          note={tr(
            boot.settings.permissions.policy === "ask"
              ? "Every tool call asks."
              : "Smart flags destructive commands, sensitive and protected reads, and changes outside the project. A rule check, not a sandbox.",
          )}
          href={`${docsBase}/guide/approvals`}
          onSelect={() =>
            void savePref({
              policy:
                boot.settings.permissions.policy === "allow"
                  ? "smart"
                  : boot.settings.permissions.policy,
              guardDisabled: false,
              guardForce: true,
            })
          }
        />
        {approvals.map((name) => {
          const asking = !boot.guard.active && boot.settings.permissions.policy !== "allow";
          return (
            <SourceOption
              key={name}
              title={name}
              badge={tr("Installed")}
              selected={asking}
              disabled={busy}
              note={
                asking
                  ? tr("Decides each tool call while PiS approvals are off.")
                  : tr("Installed. Inactive while PiS approvals are on.")
              }
              href={GUARD_LINKS[name]}
              onSelect={() => void savePref({ guardDisabled: true, guardForce: false })}
            />
          );
        })}
        <SourceOption
          title={tr("Allow all")}
          badge={boot.settings.permissions.policy === "allow" ? tr("Active") : tr("Off")}
          selected={boot.settings.permissions.policy === "allow"}
          disabled={busy}
          note={tr("No prompts. Built-in approvals stay off.")}
          onSelect={() =>
            void savePref({
              policy: "allow",
              guardDisabled: true,
              guardForce: false,
            })
          }
        />
      </div>

      {boot.conflicts && boot.conflicts.length > 0 ? (
        <div className="mt-3 rounded-lg border border-warning/30 bg-warning/5 p-2.5">
          <p className="text-label leading-5 text-warning">
            {tr("Two active packages declare the same tools. pi cannot load both.")}
          </p>
          <div className="mt-2 space-y-2">
            {boot.conflicts.map((conflict) => (
              <div key={conflict.sources.join("|")}>
                <p className="font-mono text-micro leading-4 text-subtle">
                  {conflict.tools.join(", ")}
                </p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {conflict.sources.map((source) => (
                    <Button
                      key={source}
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        void api
                          .disableGuardPackage(workspace ?? "", source)
                          .then(() => {
                            toast.success(tr("Disabled {source}", { source }));
                            onReload();
                          })
                          .catch((err) =>
                            toast.error(err instanceof Error ? err.message : String(err)),
                          )
                          .finally(() => setBusy(false));
                      }}
                    >
                      {tr("Disable {source}", { source })}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {boot.guard.active ? (
        <>
          <SectionLabel className="mt-3">{tr("PiS policy")}</SectionLabel>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            {(
              [
                ["smart", "Smart", "Risky calls ask first."],
                ["ask", "Ask all", "Every tool call asks."],
              ] as const
            ).map(([value, label, note]) => {
              const selected = boot.settings.permissions.policy === value;
              return (
                <button
                  key={value}
                  type="button"
                  disabled={busy}
                  aria-pressed={selected}
                  onClick={() =>
                    void savePref({
                      policy: value,
                      guardDisabled: false,
                      guardForce: true,
                    })
                  }
                  className={cn(
                    "rounded-lg border px-2.5 py-2 text-left transition-colors disabled:opacity-50",
                    selected ? "border-brand/40 bg-brand-soft" : "border-border hover:bg-surface-2",
                  )}
                >
                  <span
                    className={cn(
                      "flex items-center gap-1 text-label font-medium",
                      selected ? "text-brand-ink" : "text-fg",
                    )}
                  >
                    {selected ? <Check size={11} /> : null}
                    {tr(label)}
                  </span>
                  <span className="mt-0.5 block text-micro leading-4 text-faint">{tr(note)}</span>
                </button>
              );
            })}
          </div>

          <SectionLabel className="mt-3">{tr("Rules")}</SectionLabel>
          <p className="mt-1 text-micro leading-4 text-faint">
            {tr("One rule per line: allow, ask, or deny, then a tool and an optional match.")}
          </p>
          <Textarea
            value={rulesDraft}
            onChange={(event) => onRulesDraftChange(event.target.value)}
            rows={5}
            spellCheck={false}
            aria-label={tr("Rules")}
            placeholder={"allow bash(git status*)\nask read(src/**)"}
            className="mt-1.5 font-mono text-label"
          />
          <div className="mt-1.5 flex items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={busy || rulesDraft === (boot.settings.permissions.rules ?? "")}
              onClick={() => void saveRules()}
            >
              {tr("Save rules")}
            </Button>
            <span className="text-micro leading-4 text-faint">
              {tr("Rules apply to new sessions.")}
            </span>
          </div>
          {boot.guard.rulesError ? (
            <p className="mt-1 text-micro leading-4 text-danger">{boot.guard.rulesError}</p>
          ) : null}

          {boot.guard.grants.length > 0 ? (
            <>
              <SectionLabel className="mt-3">{tr("Saved grants")}</SectionLabel>
              <div className="mt-1.5 max-h-32 overflow-y-auto rounded-md border border-border bg-canvas">
                {boot.guard.grants.map((grant) => (
                  <div
                    key={grant}
                    className="break-all border-b border-border/60 px-2.5 py-1.5 font-mono text-micro leading-4 last:border-b-0"
                  >
                    {grant}
                  </div>
                ))}
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void clearGrants()}
                >
                  {tr("Clear saved grants")}
                </Button>
                <span className="text-micro leading-4 text-faint">
                  {tr("Saved grants apply to new sessions.")}
                </span>
              </div>
            </>
          ) : null}
          {boot.guard.grantsError ? (
            <p className="mt-1 text-micro leading-4 text-danger">{boot.guard.grantsError}</p>
          ) : null}
        </>
      ) : null}

      <p className="mt-2 flex items-start gap-2 text-micro leading-4 text-faint">
        <Info size={12} className="mt-px shrink-0" aria-hidden="true" />
        <span>
          {tr(
            "Selecting PiS forces its approvals on even when another guard is installed; both may ask. PiS cannot switch off an installed approval extension.",
          )}
        </span>
      </p>
    </FormSection>
  );
}

export function PlanSection({
  boot,
  onReload,
  docsBase,
}: {
  boot: Bootstrap;
  onReload: () => void;
  docsBase: string;
}) {
  const { busy, savePref } = useSettingsSave(onReload);
  return (
    <FormSection
      title={tr("Plan mode")}
      description={tr(
        "Planning stays read-only: one plan file, then an approval step. Choose what the Plan button runs.",
      )}
    >
      <SectionLabel>{tr("Plan source")}</SectionLabel>
      <div className="mt-1.5 flex flex-col gap-1.5">
        <SourceOption
          title={tr("PiS built-in")}
          badge={boot.plan.mode === "pis" ? tr("Active") : tr("Available")}
          selected={boot.plan.mode === "pis"}
          disabled={busy}
          note={tr(
            "Read-only tools, one plan file, and an approval step. Works with every pi install.",
          )}
          href={`${docsBase}/guide/approvals`}
          onSelect={() => void savePref({ planMode: "pis" })}
        />
        {(
          [
            ["pi-plan-mode", "pi-plan-mode", "https://github.com/narumitw/pi-plan-mode"],
            ["plannotator", "Plannotator", "https://github.com/backnotprop/plannotator"],
          ] as const
        ).map(([mode, label, href]) => {
          const installed = (boot.plan.installed ?? []).find((pkg) => pkg.mode === mode);
          return (
            <SourceOption
              key={mode}
              title={label}
              badge={installed ? tr("Installed") : tr("Not installed")}
              selected={boot.plan.mode === mode}
              disabled={busy || !installed}
              note={
                installed
                  ? tr("Installed · {source}", { source: installed.source })
                  : tr("Not installed. Install the package, then reopen Settings.")
              }
              href={href}
              onSelect={() => void savePref({ planMode: mode })}
            />
          );
        })}
        {(boot.plan.installed ?? [])
          .filter((pkg) => pkg.mode.startsWith("declared:"))
          .map((pkg) => (
            <SourceOption
              key={pkg.mode}
              title={pkg.source}
              badge={tr("Installed")}
              selected={boot.plan.mode === pkg.mode}
              disabled={busy}
              note={tr("Installed · {source}", { source: pkg.source })}
              href={`${docsBase}/guide/approvals`}
              onSelect={() => void savePref({ planMode: pkg.mode })}
            />
          ))}
      </div>
      <p className="mt-2 flex items-start gap-2 text-micro leading-4 text-faint">
        <Info size={12} className="mt-px shrink-0" aria-hidden="true" />
        <span>
          {tr(
            "Other planning extensions stay installed and keep their own commands; the Plan button runs only the selected source.",
          )}
        </span>
      </p>
    </FormSection>
  );
}

export function GoalSection({
  boot,
  onReload,
  workspace,
  docsBase,
}: {
  boot: Bootstrap;
  onReload: () => void;
  workspace?: string;
  docsBase: string;
}) {
  const { busy, setBusy, savePref } = useSettingsSave(onReload);
  return (
    <FormSection
      title={tr("Goal")}
      description={tr(
        "Keep one objective in the session. The Goal button sets or clears it and shows it above the composer.",
      )}
    >
      {(boot.goal.installed ?? []).length > 1 ? (
        <div className="mb-2 rounded-md border border-warning/25 bg-warning/5 px-2 py-1.5 text-micro leading-4 text-warning">
          <p className="flex items-start gap-2">
            <TriangleAlert size={12} className="mt-px shrink-0" aria-hidden="true" />
            <span>
              {tr(
                "Both packages declare the same tools. pi exits when both are enabled. Disable one below or remove one with pi remove.",
              )}
            </span>
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {(boot.conflicts ?? [])
              .flatMap((conflict) => conflict.sources)
              .filter((source, index, list) => list.indexOf(source) === index)
              .map((source) => (
                <Button
                  key={source}
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    void api
                      .disableGuardPackage(workspace ?? "", source)
                      .then(() => {
                        toast.success(tr("Disabled {source}", { source }));
                        onReload();
                      })
                      .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
                      .finally(() => setBusy(false));
                  }}
                >
                  {tr("Disable {source}", { source })}
                </Button>
              ))}
          </div>
        </div>
      ) : null}
      <SectionLabel>{tr("Goal source")}</SectionLabel>
      <div className="mt-1.5 flex flex-col gap-1.5">
        <SourceOption
          title={tr("PiS built-in")}
          badge={boot.goal.mode === "pis" ? tr("Active") : tr("Available")}
          selected={boot.goal.mode === "pis"}
          disabled={busy}
          note={tr(
            "Keeps one objective in the session's system context across turns. You still drive each turn.",
          )}
          href={`${docsBase}/guide/settings`}
          onSelect={() => void savePref({ goalMode: "pis" })}
        />
        {(
          [
            ["pi-goal-x", "pi-goal-x", GOAL_LINKS["pi-goal-x"]],
            ["pi-codex-goal", "pi-codex-goal", GOAL_LINKS["pi-codex-goal"]],
          ] as const
        ).map(([mode, label, href]) => {
          const installed = (boot.goal.installed ?? []).find((pkg) => pkg.mode === mode);
          return (
            <SourceOption
              key={mode}
              title={label}
              badge={installed ? tr("Installed") : tr("Not installed")}
              selected={boot.goal.mode === mode}
              disabled={busy || !installed}
              note={
                installed
                  ? tr("Installed · {source}. Adds autonomous goal runs.", {
                      source: installed.source,
                    })
                  : tr("Not installed. Install the package, then reopen Settings.")
              }
              href={href}
              onSelect={() => void savePref({ goalMode: mode })}
            />
          );
        })}
        {(boot.goal.installed ?? [])
          .filter((pkg) => pkg.mode.startsWith("declared:"))
          .map((pkg) => (
            <SourceOption
              key={pkg.mode}
              title={pkg.source}
              badge={tr("Installed")}
              selected={boot.goal.mode === pkg.mode}
              disabled={busy}
              note={tr("Installed · {source}. Adds autonomous goal runs.", {
                source: pkg.source,
              })}
              href={`${docsBase}/guide/settings`}
              onSelect={() => void savePref({ goalMode: pkg.mode })}
            />
          ))}
        <SourceOption
          title={tr("Off")}
          badge={boot.goal.mode === "off" ? tr("Active") : tr("Available")}
          selected={boot.goal.mode === "off"}
          disabled={busy}
          note={tr("Hide the Goal button and add no goal to the session.")}
          onSelect={() => void savePref({ goalMode: "off" })}
        />
      </div>
      <p className="mt-2 flex items-start gap-2 text-micro leading-4 text-faint">
        <Info size={12} className="mt-px shrink-0" aria-hidden="true" />
        <span>
          {tr(
            "PiS never disables or edits an installed goal package. Selecting one only changes what the Goal button runs.",
          )}
        </span>
      </p>
    </FormSection>
  );
}

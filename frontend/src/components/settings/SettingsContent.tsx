import type { Bootstrap, Palette, Theme } from "../../lib/types";
import { t as tr } from "../../lib/i18n";
import { MemorySettings } from "../MemorySettings";
import { RepositorySettings } from "../RepositorySettings";
import { RolesSettings } from "../RolesSettings";
import { UsageSettings } from "../UsageSettings";
import { WorkflowSettings, type WorkflowSection } from "../WorkflowSettings";
import { FormSection } from "../ui/form-section";
import { InfoTip } from "../ui/info-tip";
import { ApprovalsSection, CheckpointsSection, GoalSection, PlanSection } from "./ApprovalSettings";
import { AppearanceSection } from "./AppearanceSection";
import { ExecutableSection, NotificationsSection, TextSection } from "./GeneralSettings";
import { BrowserSection, ComputerSection, SandboxSection, WebSection } from "./SafetySettings";
import { DiagnosticsSection, UpdatesSection } from "./UpdatesSettings";
import { useSettingsSave } from "./useSettingsSave";

const WORKFLOW_SECTIONS: WorkflowSection[] = [
  "prewalk",
  "advisor",
  "voice",
  "compaction",
  "streamRules",
  "keybindings",
  "profiles",
];

/** Translated title, description, and header tooltip for one workflow section. */
function workflowCopy(section: WorkflowSection): {
  title: string;
  description: string;
  info: string;
} {
  switch (section) {
    case "prewalk":
      return {
        title: tr("Prewalk"),
        description: tr(
          "Plan with a strong model, then switch to a cheaper model after the first edit.",
        ),
        info: tr(
          "Starts with planning on a strong model, then switches to a cheaper model after the first edit.",
        ),
      };
    case "advisor":
      return {
        title: tr("Advisor"),
        description: tr("Attach a reviewer model that reads the run and sends short notes."),
        info: tr("Asks a reviewer model for short notes while the session runs."),
      };
    case "voice":
      return {
        title: tr("Voice"),
        description: tr("Dictate prompts and speak replies with the system speech engine."),
        info: tr("Turns spoken prompts into text and reads replies aloud."),
      };
    case "compaction":
      return {
        title: tr("Compaction"),
        description: tr(
          "Set a token threshold and mid-turn checks, and control how bulk content leaves the context.",
        ),
        info: tr("Controls when the context is compacted and how bulk content leaves the prompt."),
      };
    case "streamRules":
      return {
        title: tr("Stream rules"),
        description: tr("Watch streamed text or tool calls for a pattern, then remind or block."),
        info: tr("Checks streamed text or tool calls for a pattern, then blocks or reminds."),
      };
    case "keybindings":
      return {
        title: tr("Keybindings"),
        description: tr("Change page shortcuts and turn on Vim keys in the prompt editor."),
        info: tr("Changes page shortcuts and enables Vim keys in the prompt editor."),
      };
    case "profiles":
      return {
        title: tr("Profiles"),
        description: tr("Keep separate pi agent folders for sessions, credentials, and settings."),
        info: tr("Keeps separate pi agent folders for sessions, credentials, and pi settings."),
      };
  }
}

function WorkflowPanel({
  section,
  boot,
  onReload,
  docsBase,
}: {
  section: WorkflowSection;
  boot: Bootstrap;
  onReload: () => void;
  docsBase: string;
}) {
  const { savePref } = useSettingsSave(onReload);
  const copy = workflowCopy(section);
  return (
    <FormSection
      title={copy.title}
      titleInfo={<InfoTip label={copy.title}>{copy.info}</InfoTip>}
      description={copy.description}
    >
      <WorkflowSettings
        section={section}
        boot={boot}
        onReload={onReload}
        savePref={savePref}
        docsBase={docsBase}
      />
    </FormSection>
  );
}

export function SettingsSectionContent({
  section,
  boot,
  theme,
  onTheme,
  palette,
  onPalette,
  onReload,
  workspace,
  onManageRoots,
  docsBase,
  rulesDraft,
  onRulesDraftChange,
  piPathDraft,
  onPiPathDraftChange,
  piPathDirty,
  onPiPathSaved,
}: {
  section: string;
  boot: Bootstrap;
  theme: Theme;
  onTheme: (theme: Theme) => void;
  palette: Palette;
  onPalette: (palette: Palette) => void;
  onReload: () => void | Promise<void>;
  workspace?: string;
  onManageRoots?: () => void;
  docsBase: string;
  rulesDraft: string;
  onRulesDraftChange: (value: string) => void;
  piPathDraft: string;
  onPiPathDraftChange: (value: string) => void;
  piPathDirty: boolean;
  onPiPathSaved: (value: string) => void;
}) {
  if (section === "appearance") {
    return (
      <AppearanceSection
        boot={boot}
        theme={theme}
        palette={palette}
        onTheme={onTheme}
        onPalette={onPalette}
        onReload={onReload}
        workspace={workspace}
      />
    );
  }
  if (section === "notifications") {
    return <NotificationsSection boot={boot} onReload={onReload} />;
  }
  if (section === "text") {
    return <TextSection boot={boot} onReload={onReload} />;
  }
  if (section === "executable") {
    return (
      <ExecutableSection
        boot={boot}
        onReload={onReload}
        pathDraft={piPathDraft}
        onPathDraftChange={onPiPathDraftChange}
        pathDirty={piPathDirty}
        onPathSaved={onPiPathSaved}
      />
    );
  }
  if (section === "updates") {
    return <UpdatesSection boot={boot} onReload={onReload} />;
  }
  if (section === "diagnostics") {
    return <DiagnosticsSection boot={boot} />;
  }
  if (section === "approvals") {
    return (
      <ApprovalsSection
        boot={boot}
        onReload={onReload}
        workspace={workspace}
        docsBase={docsBase}
        rulesDraft={rulesDraft}
        onRulesDraftChange={onRulesDraftChange}
      />
    );
  }
  if (section === "plan") {
    return <PlanSection boot={boot} onReload={onReload} docsBase={docsBase} />;
  }
  if (section === "goal") {
    return (
      <GoalSection boot={boot} onReload={onReload} workspace={workspace} docsBase={docsBase} />
    );
  }
  if (section === "checkpoints") {
    return <CheckpointsSection boot={boot} onReload={onReload} docsBase={docsBase} />;
  }
  if (section === "web") {
    return <WebSection boot={boot} onReload={onReload} docsBase={docsBase} />;
  }
  if (section === "sandbox") {
    return (
      <SandboxSection boot={boot} onReload={onReload} workspace={workspace} docsBase={docsBase} />
    );
  }
  if (section === "computer") {
    return <ComputerSection boot={boot} onReload={onReload} docsBase={docsBase} />;
  }
  if (section === "browser") {
    return <BrowserSection boot={boot} onReload={onReload} docsBase={docsBase} />;
  }
  if (WORKFLOW_SECTIONS.includes(section as WorkflowSection)) {
    return (
      <WorkflowPanel
        section={section as WorkflowSection}
        boot={boot}
        onReload={onReload}
        docsBase={docsBase}
      />
    );
  }
  if (section === "roles") {
    return (
      <FormSection
        title={tr("Models and roles")}
        titleInfo={
          <InfoTip label={tr("About roles")}>
            {tr(
              "A role picks the model for one job, such as planning, commit messages, or review. Hover the info icon beside a role name to see its scenario.",
            )}
          </InfoTip>
        }
        description={tr(
          "Assign a model to a job. A role uses its fallbacks when the first model fails.",
        )}
      >
        <RolesSettings settings={boot.settings} onReload={onReload} />
      </FormSection>
    );
  }
  if (section === "usage") {
    return (
      <FormSection
        title={tr("Usage and spend")}
        titleInfo={
          <InfoTip label={tr("About usage and spend")}>
            {tr("See 30-day cost totals and set a per-run spend limit.")}
          </InfoTip>
        }
        description={tr("Costs come from pi's own usage reports.")}
      >
        <UsageSettings settings={boot.settings} onReload={onReload} />
      </FormSection>
    );
  }
  if (section === "memory") {
    return (
      <FormSection
        title={tr("Memory")}
        titleInfo={
          <InfoTip label={tr("About memory")}>
            {tr(
              "PiS local notes are explicit facts that load at session start. External memory packages add their own recall and learning tools.",
            )}
          </InfoTip>
        }
        description={tr(
          "Choose the memory provider. PiS local notes live in this app's data folder and never go to the project.",
        )}
      >
        <MemorySettings
          boot={boot}
          settings={boot.settings}
          onReload={onReload}
          docsBase={docsBase}
        />
      </FormSection>
    );
  }
  if (section === "repository") {
    return (
      <FormSection
        title={tr("Repository settings")}
        titleInfo={
          <InfoTip label={tr("About repository settings")}>
            {tr("Override user settings for this project in .pis/settings.json.")}
          </InfoTip>
        }
        description={tr(
          "A repository config overrides user settings for this workspace. The table shows which value wins.",
        )}
      >
        <RepositorySettings
          workspace={workspace}
          onManageRoots={onManageRoots}
          onReload={onReload}
        />
      </FormSection>
    );
  }
  return null;
}

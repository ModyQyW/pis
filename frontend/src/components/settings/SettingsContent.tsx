import type { Bootstrap, Palette, Theme } from "../../lib/types";
import { t as tr } from "../../lib/i18n";
import { MemorySettings } from "../MemorySettings";
import { RepositorySettings } from "../RepositorySettings";
import { RolesSettings } from "../RolesSettings";
import { UsageSettings } from "../UsageSettings";
import { WorkflowSettings, type WorkflowSection } from "../WorkflowSettings";
import { FormSection } from "../ui/form-section";
import { ApprovalsSection, GoalSection, PlanSection } from "./ApprovalSettings";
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

/** Translated title and description for one workflow section. */
export function workflowCopy(section: WorkflowSection): { title: string; description: string } {
  switch (section) {
    case "prewalk":
      return {
        title: tr("Prewalk"),
        description: tr(
          "Plan with a strong model, then switch to a cheaper model after the first edit.",
        ),
      };
    case "advisor":
      return {
        title: tr("Advisor"),
        description: tr("Attach a reviewer model that reads the run and sends short notes."),
      };
    case "voice":
      return {
        title: tr("Voice"),
        description: tr("Dictate prompts and speak replies with the browser speech engine."),
      };
    case "compaction":
      return {
        title: tr("Compaction"),
        description: tr(
          "Set a token threshold and mid-turn checks, and control how bulk content leaves the context.",
        ),
      };
    case "streamRules":
      return {
        title: tr("Stream rules"),
        description: tr("Watch streamed text or tool calls for a pattern, then remind or block."),
      };
    case "keybindings":
      return {
        title: tr("Keybindings"),
        description: tr("Change page shortcuts and turn on Vim keys in the prompt editor."),
      };
    case "profiles":
      return {
        title: tr("Profiles"),
        description: tr("Keep separate pi agent folders for sessions, credentials, and settings."),
      };
  }
}

function WorkflowPanel({
  section,
  boot,
  onReload,
}: {
  section: WorkflowSection;
  boot: Bootstrap;
  onReload: () => void;
}) {
  const { savePref } = useSettingsSave(onReload);
  const copy = workflowCopy(section);
  return (
    <FormSection title={copy.title} description={copy.description}>
      <WorkflowSettings section={section} boot={boot} onReload={onReload} savePref={savePref} />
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
}: {
  section: string;
  boot: Bootstrap;
  theme: Theme;
  onTheme: (theme: Theme) => void;
  palette: Palette;
  onPalette: (palette: Palette) => void;
  onReload: () => void;
  workspace?: string;
  onManageRoots?: () => void;
  docsBase: string;
  rulesDraft: string;
  onRulesDraftChange: (value: string) => void;
  piPathDraft: string;
  onPiPathDraftChange: (value: string) => void;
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
  if (section === "web") {
    return <WebSection boot={boot} onReload={onReload} />;
  }
  if (section === "sandbox") {
    return (
      <SandboxSection boot={boot} onReload={onReload} workspace={workspace} docsBase={docsBase} />
    );
  }
  if (section === "computer") {
    return <ComputerSection boot={boot} docsBase={docsBase} />;
  }
  if (section === "browser") {
    return <BrowserSection boot={boot} docsBase={docsBase} />;
  }
  if (WORKFLOW_SECTIONS.includes(section as WorkflowSection)) {
    return <WorkflowPanel section={section as WorkflowSection} boot={boot} onReload={onReload} />;
  }
  if (section === "roles") {
    return (
      <FormSection
        title={tr("Models and roles")}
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
        description={tr(
          "Notes live in this app's data folder. They are never written to the project.",
        )}
      >
        <MemorySettings settings={boot.settings} onReload={onReload} />
      </FormSection>
    );
  }
  if (section === "repository") {
    return (
      <FormSection
        title={tr("Repository settings")}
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

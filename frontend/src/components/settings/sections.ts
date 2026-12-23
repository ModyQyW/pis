import { t } from "../../lib/i18n";

export type SettingsCategory =
  | "general"
  | "appearance"
  | "models"
  | "agents"
  | "safety"
  | "advanced";

export type SettingsSection = {
  id: string;
  category: SettingsCategory;
  source: "general" | "pi";
  label: string;
  keywords: string[];
};

/** Category order in the settings navigation. */
export const SETTINGS_CATEGORIES: SettingsCategory[] = [
  "general",
  "appearance",
  "models",
  "agents",
  "safety",
  "advanced",
];

/** Translated category label. Call during render so locale changes apply. */
export function categoryLabel(category: SettingsCategory): string {
  switch (category) {
    case "general":
      return t("General");
    case "appearance":
      return t("Appearance");
    case "models":
      return t("Models");
    case "agents":
      return t("Agents & tools");
    case "safety":
      return t("Safety & sandbox");
    case "advanced":
      return t("Advanced");
  }
}

export const SETTINGS_SECTIONS: SettingsSection[] = [
  {
    id: "appearance",
    category: "appearance",
    source: "general",
    label: "Appearance",
    keywords: [
      "Theme",
      "System",
      "Light",
      "Dark",
      "Palette",
      "Amber",
      "Graphite",
      "Teal",
      "Ink",
      "Rose",
      "Olive",
      "Plum",
      "Forest",
      "Language",
      "Show raw extension widgets",
    ],
  },
  {
    id: "repository",
    category: "general",
    source: "general",
    label: "Repository settings",
    keywords: [
      "repository",
      "project settings",
      ".pis/settings.json",
      "effective",
      "override",
      "workspace roots",
    ],
  },
  {
    id: "notifications",
    category: "general",
    source: "general",
    label: "Notifications",
    keywords: ["Desktop notifications", "Test notification", "background run"],
  },
  {
    id: "text",
    category: "general",
    source: "general",
    label: "Text and input",
    keywords: [
      "Text font family",
      "Text size",
      "Code font family",
      "Code font size",
      "Interface size",
      "Send on Enter",
      "font",
      "serif",
    ],
  },
  {
    id: "executable",
    category: "general",
    source: "general",
    label: "pi executable",
    keywords: ["pi path", "Use path", "Check", "Auto-detect pi", "version"],
  },
  {
    id: "approvals",
    category: "safety",
    source: "general",
    label: "Approvals",
    keywords: [
      "Smart",
      "Ask all",
      "Allow all",
      "Approval source",
      "cc-safety-net",
      "permissions",
      "Rules",
      "Saved grants",
      "Always allow",
      "pi-permission-system",
      "@gotgenes/pi-permission-system",
      "rpiv-permissions",
    ],
  },
  {
    id: "plan",
    category: "agents",
    source: "general",
    label: "Plan mode",
    keywords: ["Plan", "plannotator", "pi-plan-mode", "planning extension", "disable plan mode"],
  },
  {
    id: "goal",
    category: "agents",
    source: "general",
    label: "Goal",
    keywords: ["Goal", "pi-goal-x", "pi-codex-goal", "objective", "disable goal"],
  },
  {
    id: "checkpoints",
    category: "agents",
    source: "general",
    label: "Checkpoints",
    keywords: ["Checkpoints", "rewind", "pi-rewind", "snapshot", "restore", "disable checkpoints"],
  },
  {
    id: "prewalk",
    category: "agents",
    source: "general",
    label: "Prewalk",
    keywords: [
      "Prewalk",
      "planning model",
      "first edit",
      "model switch",
      "Switch model after the first edit",
      "Target model or role",
      "Save prewalk",
      "pi-prewalk",
      "@oisin-ee/pi-prewalk",
      "prewalk.json",
    ],
  },
  {
    id: "advisor",
    category: "agents",
    source: "general",
    label: "Advisor",
    keywords: [
      "Advisor",
      "reviewer model",
      "watch",
      "turn",
      "Run an advisor model",
      "Advisor role",
      "When to review",
      "Review every N turns",
      "What to watch",
      "Save advisor",
      "pi-advisor-flow",
      "rpiv-advisor",
      "@juicesharp/rpiv-advisor",
    ],
  },
  {
    id: "voice",
    category: "advanced",
    source: "general",
    label: "Voice",
    keywords: [
      "Voice",
      "dictation",
      "speech",
      "microphone",
      "shortcut",
      "Enable dictation and spoken replies",
      "Dictation shortcut",
      "Speech voice",
      "Speak assistant replies",
      "Save voice",
    ],
  },
  {
    id: "compaction",
    category: "advanced",
    source: "general",
    label: "Compaction",
    keywords: [
      "Compaction",
      "threshold",
      "context",
      "mid-turn",
      "handoff",
      "Compact at token threshold",
      "Check the threshold after each tool call",
      "Save compaction",
    ],
  },
  {
    id: "streamRules",
    category: "advanced",
    source: "general",
    label: "Stream rules",
    keywords: [
      "Stream rules",
      "ttsr",
      "pattern",
      "block",
      "remind",
      "drift",
      "Add rule",
      "Save stream rules",
      "Rule name",
      "Rule scope",
      "Rule action",
      "Rule pattern",
      "Rule message",
      "Correction for the model",
    ],
  },
  {
    id: "keybindings",
    category: "advanced",
    source: "general",
    label: "Keybindings",
    keywords: [
      "Keybindings",
      "shortcuts",
      "keyboard",
      "vim",
      "normal mode",
      "Vim keys in the prompt (Esc for normal mode)",
      "Reset defaults",
      "Save keybindings",
    ],
  },
  {
    id: "profiles",
    category: "advanced",
    source: "general",
    label: "Profiles",
    keywords: [
      "Profiles",
      "agent folder",
      "sessions",
      "credentials",
      "switch",
      "New profile name",
      "Create and switch",
      "Switch",
    ],
  },
  {
    id: "roles",
    category: "models",
    source: "general",
    label: "Models and roles",
    keywords: [
      "default",
      "smol",
      "slow",
      "vision",
      "plan",
      "review",
      "fallback",
      "preset",
      "model role",
    ],
  },
  {
    id: "usage",
    category: "models",
    source: "general",
    label: "Usage and spend",
    keywords: ["cost", "spend cap", "usage", "tokens", "today", "budget"],
  },
  {
    id: "memory",
    category: "agents",
    source: "general",
    label: "Memory",
    keywords: [
      "memory",
      "remember",
      "notes",
      "pinned",
      "forget",
      "backend",
      "pi-hermes-memory",
      "pi-memory",
    ],
  },
  {
    id: "web",
    category: "agents",
    source: "general",
    label: "Web access",
    keywords: [
      "Web",
      "fetch",
      "search",
      "DuckDuckGo",
      "document",
      "PDF",
      "Office",
      "URL",
      "Enable web search",
      "pi-web-access",
      "web-search.json",
    ],
  },
  {
    id: "sandbox",
    category: "safety",
    source: "general",
    label: "Sandbox",
    keywords: [
      "Sandbox",
      "sandbox-exec",
      "bubblewrap",
      "bwrap",
      "write boundary",
      "isolation",
      "Enable PiS sandbox",
      "pi-sandbox",
      "pi-deltabox",
      "pi-agent-sandbox",
    ],
  },
  {
    id: "computer",
    category: "safety",
    source: "general",
    label: "Computer control",
    keywords: [
      "Desktop",
      "pi-computer-use",
      "@amaster.ai/pi-computer-use",
      "@nredd/pi-computer-use",
      "screen",
      "disable computer control",
      "Allow computer control",
    ],
  },
  {
    id: "browser",
    category: "safety",
    source: "general",
    label: "Browser control",
    keywords: [
      "Browser",
      "pi-browser-use",
      "pi-browser-use-lite",
      "chrome",
      "CDP",
      "disable browser control",
      "Allow browser control",
    ],
  },
  {
    id: "updates",
    category: "general",
    source: "general",
    label: "Updates",
    keywords: [
      "GitHub Releases",
      "Check for updates…",
      "Download update",
      "Restart to update",
      "Automatic checks",
      "Check interval",
    ],
  },
  {
    id: "diagnostics",
    category: "advanced",
    source: "general",
    label: "Diagnostics",
    keywords: ["Copy report", "Reveal data folder", "paths"],
  },
  {
    id: "defaults",
    category: "models",
    source: "pi",
    label: "Defaults",
    keywords: ["Default provider", "Default model", "Thinking level", "Automatic", "Save defaults"],
  },
  {
    id: "models",
    category: "models",
    source: "pi",
    label: "Models and providers",
    keywords: [
      "API key",
      "Base URL",
      "Add provider",
      "Sign in",
      "login",
      "credentials",
      "models.json",
    ],
  },
  {
    id: "skills",
    category: "agents",
    source: "pi",
    label: "Skills",
    keywords: ["Add skill path", "settings.json"],
  },
  {
    id: "extensions",
    category: "agents",
    source: "pi",
    label: "Extensions",
    keywords: ["Add package", "Add extension path", "Pi packages"],
  },
  { id: "mcp", category: "agents", source: "pi", label: "MCP servers", keywords: ["mcp.json"] },
];

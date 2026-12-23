import type {
  AvailableModel,
  Snapshot as PiConfigSnapshot,
  RepoConfig,
  ResolvedSettings,
  UpdatePreferences,
  UpdateStatus,
  Workspace,
} from "../mygo";
import type { Bootstrap, PiStatus, Preferences, Settings, Theme } from "./types";

const now = Date.now();
let grants = ["bash: git status"];
const pi: PiStatus = {
  found: true,
  path: "/Users/you/.bun/bin/pi",
  version: "1.8.0",
  compatible: true,
  source: "PATH",
  checking: false,
};

let settings: Settings = {
  version: 12,
  theme: "system",
  palette: "amber",
  lastWorkspace: "/Users/you/Projects/atlas",
  recents: [],
  trust: {},
  permissions: { policy: "smart", disabled: false, force: false, rules: "" },
  showWidgets: false,
  notifications: true,
  codeFontSize: 13,
  codeFontFamily: "system",
  uiFontSize: 14,
  textFontFamily: "system",
  textFontSize: 13.5,
  sendOnEnter: true,
  language: "auto",
  sandbox: false,
  checkInterval: 1440,
  showUpdateButton: true,
  resumeAfterUpdate: true,
  blockUpdateWhileRunning: true,
  roles: {},
  presets: [
    { name: "Fast", model: { provider: "anthropic", model: "claude-haiku", thinking: "low" } },
  ],
  spendCap: 0,
  memory: { enabled: false, source: "pis" },
  prewalk: { enabled: false, source: "pis" },
  advisor: { enabled: false, source: "pis" },
  voice: { enabled: false },
  compaction: { thresholdTokens: 0, midTurn: false },
  webSearch: false,
  computerDisabled: false,
  browserDisabled: false,
};

/** Clears the saved grants in the browser preview. */
export function clearMockGrants(): void {
  grants = [];
}

/** Applies a theme choice in the browser preview. */
export function setMockTheme(theme: Theme): void {
  settings.theme = theme;
}

/** Applies a custom pi executable in the browser preview. */
export function setMockPiPath(path: string): PiStatus {
  const next = path.trim();
  if (next) {
    pi.path = next;
    pi.source = "custom";
    pi.found = true;
    pi.compatible = true;
    settings.piPath = next;
    settings.piBundled = false;
  }
  return { ...pi };
}

/** Selects the bundled pi executable in the browser preview. */
export function setMockPiBundled(): PiStatus {
  pi.path = "/Applications/PiS.app/Contents/Resources/pi/pi";
  pi.source = "bundled";
  pi.found = true;
  pi.compatible = true;
  settings.piPath = "";
  settings.piBundled = true;
  return { ...pi };
}

/** Records the selected workspace for the browser preview. */
export function mockOpenProject(path: string): Workspace {
  settings.lastWorkspace = path;
  return {
    path,
    name: path.split("/").pop() || path,
    lastOpened: new Date().toISOString(),
  };
}

/** Applies a Preferences patch so the browser preview reflects its own UI. */
export function setMockPreferences(p: Preferences): void {
  if (p.language) settings.language = p.language;
  if (typeof p.sandbox === "boolean") settings.sandbox = p.sandbox;
  if (typeof p.showWidgets === "boolean") settings.showWidgets = p.showWidgets;
  if (typeof p.notifications === "boolean") settings.notifications = p.notifications;
  if (p.palette) settings.palette = p.palette;
  if (typeof p.codeFontSize === "number") settings.codeFontSize = p.codeFontSize;
  if (typeof p.codeFontFamily === "string") settings.codeFontFamily = p.codeFontFamily;
  if (typeof p.uiFontSize === "number") settings.uiFontSize = p.uiFontSize;
  if (typeof p.textFontFamily === "string") settings.textFontFamily = p.textFontFamily;
  if (typeof p.textFontSize === "number") settings.textFontSize = p.textFontSize;
  if (typeof p.sendOnEnter === "boolean") settings.sendOnEnter = p.sendOnEnter;
  if (p.policy === "smart" || p.policy === "ask" || p.policy === "allow") {
    settings.permissions.policy = p.policy;
  }
  if (typeof p.guardDisabled === "boolean") settings.permissions.disabled = p.guardDisabled;
  if (typeof p.guardForce === "boolean") settings.permissions.force = p.guardForce;
  if (typeof p.rules === "string") settings.permissions.rules = p.rules;
  if (p.goalMode) settings.goalMode = p.goalMode;
  if (p.checkpointMode) settings.checkpointMode = p.checkpointMode;
  if (p.planMode) settings.planMode = p.planMode;
  if (typeof p.checkInterval === "number") settings.checkInterval = p.checkInterval;
  if (typeof p.showUpdateButton === "boolean") settings.showUpdateButton = p.showUpdateButton;
  if (typeof p.resumeAfterUpdate === "boolean") settings.resumeAfterUpdate = p.resumeAfterUpdate;
  if (typeof p.blockWhileRunning === "boolean")
    settings.blockUpdateWhileRunning = p.blockWhileRunning;
  if (p.roles) settings.roles = p.roles;
  if (p.presets) settings.presets = p.presets;
  if (typeof p.spendCap === "number") settings.spendCap = p.spendCap;
  if (typeof p.memoryEnabled === "boolean") settings.memory.enabled = p.memoryEnabled;
  if (typeof p.memorySource === "string") settings.memory.source = p.memorySource;
  if (typeof p.webSearch === "boolean") settings.webSearch = p.webSearch;
  if (typeof p.computerDisabled === "boolean") settings.computerDisabled = p.computerDisabled;
  if (typeof p.browserDisabled === "boolean") settings.browserDisabled = p.browserDisabled;
  if (p.prewalk) settings.prewalk = p.prewalk;
  if (p.advisor) settings.advisor = p.advisor;
  if (p.voice) settings.voice = p.voice;
  if (p.compaction) settings.compaction = p.compaction;
  if (p.streamRules) settings.streamRules = p.streamRules;
  if (p.keybindings) settings.keybindings = p.keybindings;
  if (typeof p.vimMode === "boolean") settings.vimMode = p.vimMode;
}

let updateStatus: UpdateStatus = {
  current: "0.0.47",
  available: "0.0.48",
  ready: false,
  lastCheck: new Date(now - 1000 * 60 * 30).toISOString(),
  automaticChecks: true,
  automaticDownloads: false,
  blocked: false,
};

/** The update state of the browser-only UI dev server. */
export function mockUpdateStatus(): UpdateStatus {
  return { ...updateStatus };
}

export function setMockUpdatePreferences(p: UpdatePreferences): UpdateStatus {
  if (typeof p.automaticChecks === "boolean") updateStatus.automaticChecks = p.automaticChecks;
  if (typeof p.automaticDownloads === "boolean") {
    updateStatus.automaticDownloads = p.automaticDownloads;
  }
  return { ...updateStatus };
}

/** Pretends to stage a release for the browser-only UI dev server. */
export function mockDownloadUpdate(): UpdateStatus {
  updateStatus = { ...updateStatus, available: updateStatus.available || "0.0.48", ready: true };
  return { ...updateStatus };
}

/** A pi configuration for the browser-only UI dev server. */
export function mockPiConfig(): PiConfigSnapshot {
  return {
    agentDir: "/Users/you/.pi/agent",
    defaults: { provider: "magpie", model: "group/deepseek-flash", thinking: "high" },
    providers: [
      {
        id: "magpie",
        name: "Magpie",
        api: "openai-completions",
        baseUrl: "http://127.0.0.1:3425/v1",
        apiKeySet: true,
        apiKeyEnv: false,
        models: [
          {
            id: "group/deepseek-flash",
            name: "DeepSeek Flash · routing group",
            contextWindow: 1000000,
            maxTokens: 393216,
            reasoning: true,
          },
        ],
      },
    ],
    skills: [
      {
        name: "ste",
        description: "Write reports in Simplified Technical English.",
        path: "/Users/you/.pi/agent/skills/ste",
        source: "user",
        active: true,
      },
      {
        name: "repo-docs",
        description: "Write and audit README and CONTRIBUTING files.",
        path: "/Users/you/.pi/agent/skills/repo-docs",
        source: "user",
        active: true,
      },
      {
        name: "project-notes",
        description: "Project-specific release notes.",
        path: "/Users/you/Projects/atlas/.pi/skills/project-notes",
        source: "project",
        active: false,
      },
    ],
    extensions: [
      {
        name: "magpie",
        path: "/Users/you/.pi/agent/extensions/magpie.ts",
        source: "user",
        active: true,
      },
      {
        name: "local-tools",
        path: "/Users/you/Projects/atlas/.pi/extensions/local-tools.ts",
        source: "project",
        active: false,
      },
    ],
    packages: [
      { source: "npm:pi-subagents", project: false, active: true },
      { source: "npm:cc-safety-net", project: false, active: true },
    ],
    mcp: [
      {
        name: "docs",
        source: "user",
        kind: "http",
        url: "https://example.com/mcp",
        enabled: true,
      },
    ],
    trusted: false,
    fingerprint: "mock-pi-config",
  };
}

export function mockPiModels(): AvailableModel[] {
  return [
    { provider: "magpie", id: "group/deepseek-flash", context: "1.0M" },
    { provider: "deepseek", id: "deepseek-flash", context: "1M" },
    { provider: "openrouter", id: "anthropic/claude-sonnet-4.5", context: "1M" },
  ];
}

/** A believable first-run state for the browser-only UI dev server. */
export function mockBootstrap(): Bootstrap {
  const recents = [
    {
      path: "/Users/you/Projects/atlas",
      name: "atlas",
      lastOpened: new Date(now - 1000 * 60 * 18).toISOString(),
    },
    {
      path: "/Users/you/Projects/relay",
      name: "relay",
      lastOpened: new Date(now - 1000 * 60 * 60 * 26).toISOString(),
    },
  ];
  return {
    appName: "PiS",
    appVersion: "0.1.0-dev",
    platform: "darwin",
    arch: "arm64",
    dataDir: "/Users/you/Library/Application Support/PiS",
    settings: { ...settings, permissions: { ...settings.permissions }, recents: [] },
    recents,
    pi,
    plan: { mode: settings.planMode || "pis", installed: [] },
    goal: { mode: settings.goalMode || "pis", installed: [] },
    checkpoint: { mode: settings.checkpointMode || "pis", installed: [] },
    computer: [],
    browser: [
      {
        mode: "browser-pi",
        name: "pi-browser-use",
        kind: "browser",
        source: "npm:pi-browser-use",
      },
    ],
    locale: settings.language === "zh" ? "zh" : "en",
    conflicts: [],
    guard: {
      policy: settings.permissions.disabled ? "off" : settings.permissions.policy,
      detected: [
        { name: "cc-safety-net", kind: "approval" as const },
        { name: "pi-sandbox", kind: "sandbox" as const },
      ],
      active: !settings.permissions.disabled && settings.permissions.policy !== "allow",
      force: settings.permissions.force,
      disabled: settings.permissions.disabled,
      grants,
      sandboxSupported: true,
    },
    integrations: {
      prewalk: [
        {
          mode: "pi-prewalk",
          name: "@oisin-ee/pi-prewalk",
          source: "npm:@oisin-ee/pi-prewalk",
          installed: true,
          active: false,
        },
      ],
      advisor: [
        {
          mode: "pi-advisor-flow",
          name: "pi-advisor-flow",
          source: "npm:pi-advisor-flow",
          installed: true,
          active: false,
        },
        {
          mode: "rpiv-advisor",
          name: "@juicesharp/rpiv-advisor",
          installed: false,
          active: false,
        },
      ],
      memory: [
        {
          mode: "pi-hermes-memory",
          name: "pi-hermes-memory",
          source: "npm:pi-hermes-memory",
          installed: true,
          active: false,
        },
        {
          mode: "pi-memory",
          name: "pi-memory",
          source: "npm:pi-memory",
          installed: true,
          active: false,
        },
      ],
      web: [
        {
          mode: "pi-web-access",
          name: "pi-web-access",
          source: "npm:pi-web-access",
          installed: true,
          active: true,
        },
      ],
      sandbox: [
        {
          mode: "pi-sandbox",
          name: "pi-sandbox",
          source: "npm:pi-sandbox",
          installed: true,
          active: false,
        },
        {
          mode: "pi-deltabox",
          name: "pi-deltabox",
          installed: false,
          active: false,
        },
        {
          mode: "pi-agent-sandbox",
          name: "pi-agent-sandbox",
          installed: false,
          active: false,
        },
      ],
      approvals: [
        {
          mode: "cc-safety-net",
          name: "cc-safety-net",
          source: "npm:cc-safety-net",
          installed: true,
          active: true,
        },
        {
          mode: "@gotgenes/pi-permission-system",
          name: "@gotgenes/pi-permission-system",
          source: "npm:@gotgenes/pi-permission-system",
          installed: true,
          active: false,
        },
        {
          mode: "rpiv-permissions",
          name: "@juicesharp/rpiv-permissions",
          installed: false,
          active: false,
        },
      ],
    },
  };
}

export {
  mockDiff,
  mockGitStatus,
  mockModels,
  mockStart,
  mockSummary,
  mockTranscript,
  mockTree,
} from "./mock-chat";

const mockRepoConfigs = new Map<string, RepoConfig>();

/** Merged preview settings for the browser-only UI dev server. */
export function mockEffectiveSettings(workspace: string): ResolvedSettings {
  const repo = mockRepoConfigs.get(workspace) ?? {};
  const merged = {
    ...settings,
    permissions: { ...settings.permissions },
    recents: [],
    theme: repo.theme ?? settings.theme,
    palette: repo.palette ?? settings.palette,
    language: repo.language ?? settings.language,
    sendOnEnter: repo.sendOnEnter ?? settings.sendOnEnter,
    sandbox: repo.sandbox ?? settings.sandbox,
    roles: repo.roles ? { ...settings.roles, ...repo.roles } : settings.roles,
    prewalk: repo.prewalk ?? settings.prewalk,
    compaction: repo.compaction ?? settings.compaction,
    streamRules: repo.streamRules ?? settings.streamRules,
  };
  const sources = {
    theme: repo.theme ? "repository" : "user",
    palette: repo.palette ? "repository" : "user",
    language: repo.language ? "repository" : "user",
    sendOnEnter: repo.sendOnEnter !== undefined ? "repository" : "user",
    sandbox: repo.sandbox !== undefined ? "repository" : "user",
    permissions: "user",
    roles: repo.roles !== undefined ? "repository" : "user",
    prewalk: repo.prewalk !== undefined ? "repository" : "user",
    compaction: repo.compaction !== undefined ? "repository" : "user",
    streamRules: repo.streamRules !== undefined ? "repository" : "user",
    extraRoots: (repo.extraRoots?.length ?? 0) > 0 ? "repository" : "user",
  };
  return {
    settings: merged,
    sources,
    repoPath: `${workspace}/.pis/settings.json`,
    repoExists: mockRepoConfigs.has(workspace),
    repo,
    extraRoots: repo.extraRoots ?? [],
    trusted: true,
    locale: merged.language === "zh" ? "zh" : "en",
  };
}

/** Saves a preview repository config and returns the merged result. */
export function mockSetRepoConfig(workspace: string, cfg: RepoConfig): ResolvedSettings {
  mockRepoConfigs.set(workspace, cfg);
  return mockEffectiveSettings(workspace);
}

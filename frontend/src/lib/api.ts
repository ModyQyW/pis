import { isMyGo } from "mygo-runtime";

import {
  Agent,
  Agents,
  Auth,
  Collab,
  Forge,
  Memory,
  PiConfig,
  Desktop,
  Files,
  Git,
  MCP,
  Security,
  Sessions,
  Vibe,
  events,
  type AddRequest,
  type AgentImport,
  type AvailableModel,
  type Check as ForgeCheck,
  type CommitRequest,
  type CreateRequest as ForgeCreateRequest,
  type Definition as AgentDefinition,
  type Item as ForgeItem,
  type MemoryEntry,
  type ReviewDiff,
  type Run as AgentRun,
  type Tool as ForgeTool,
  type UsageDay,
  type UsageToday,
  type Bootstrap,
  type Diagnostics,
  type Event,
  type Exit,
  type FileView,
  type Hit,
  type Info,
  type MenuCommand,
  type Model,
  type MoveResult,
  type Output,
  type PiStatus,
  type Preferences,
  type PromptRequest,
  type ProviderInput,
  type SearchHit,
  type Server,
  type Snapshot as PiConfigSnapshot,
  type SessionInfo,
  type StartRequest,
  type Status,
  type Summary,
  type Transcript,
  type UIResponse,
  type UpdatePreferences,
  type UpdateStatus,
  type Workspace,
  type Checkpoint,
  type Worktree,
  type CatalogItem,
  type Schedule,
  type AuthStatus,
  type Page,
  type Recording,
  type ReplayEntry,
  type ResolvedSettings,
  type RepoConfig,
  type ScanResult,
  type Share,
  type VibeRun,
} from "../mygo";

/** True when the page is running inside the mygo shell. */
export const insideShell = isMyGo();

// The browser preview is a development tool. A dynamic, DEV-guarded import
// keeps its fixture data out of packaged builds.
const MOCK = import.meta.env.DEV;
type MockModule = typeof import("./mock");
let mockModule: Promise<MockModule> | null = null;
async function loadMock(): Promise<MockModule> {
  if (!MOCK) throw new Error("mock mode is only available in development");
  mockModule ??= import("./mock");
  return mockModule;
}

export const api = {
  async bootstrap(): Promise<Bootstrap> {
    if (!insideShell && MOCK) return (await loadMock()).mockBootstrap();
    return Desktop.bootstrap();
  },
  async chooseProject(): Promise<Workspace | null> {
    if (!insideShell) return null;
    const ws = await Desktop.chooseProject();
    return ws.path ? ws : null;
  },
  async openProject(path: string): Promise<Workspace> {
    return Desktop.openProject(path);
  },
  async removeRecent(path: string): Promise<void> {
    if (!insideShell) return;
    await Desktop.removeRecent(path);
  },
  async workspaceTrust(workspace: string): Promise<Info> {
    if (!insideShell) {
      return {
        path: workspace,
        requiresTrust: false,
        resources: [],
        decision: "trusted",
        source: "none",
        effective: true,
      };
    }
    return Desktop.workspaceTrust(workspace);
  },
  async setTrust(workspace: string, decision: string): Promise<Info> {
    if (!insideShell) {
      return {
        path: workspace,
        requiresTrust: true,
        resources: [".pi/extensions"],
        decision,
        source: "app",
        effective: decision === "trusted",
      };
    }
    return Desktop.setTrust(workspace, decision);
  },
  async setTheme(theme: string): Promise<void> {
    if (!insideShell) return;
    await Desktop.setTheme(theme);
  },
  async setPreferences(p: Preferences): Promise<void> {
    if (!insideShell) {
      if (MOCK) (await loadMock()).setMockPreferences(p);
      return;
    }
    await Desktop.setPreferences(p);
  },
  async clearPermissionGrants(): Promise<void> {
    if (!insideShell) {
      if (MOCK) (await loadMock()).clearMockGrants();
      return;
    }
    await Desktop.clearPermissionGrants();
  },
  async notify(id: string, title: string, body: string): Promise<void> {
    if (!insideShell) return;
    await Desktop.notify(id, title, body);
  },
  async setPiPath(path: string): Promise<PiStatus> {
    if (!insideShell && MOCK) return (await loadMock()).mockBootstrap().pi;
    return Desktop.setPiPath(path);
  },
  async setPiBundled(): Promise<PiStatus> {
    if (!insideShell && MOCK) return (await loadMock()).mockBootstrap().pi;
    return Desktop.setPiBundled();
  },
  async checkPi(): Promise<PiStatus> {
    if (!insideShell && MOCK) return (await loadMock()).mockBootstrap().pi;
    return Desktop.checkPi();
  },
  async checkUpdates(): Promise<void> {
    if (!insideShell) return;
    await Desktop.checkUpdates();
  },
  async updateStatus(): Promise<UpdateStatus | null> {
    if (!insideShell) return (await loadMock()).mockUpdateStatus();
    return Desktop.updateStatus();
  },
  async downloadUpdate(): Promise<UpdateStatus | null> {
    if (!insideShell) return (await loadMock()).mockDownloadUpdate();
    return Desktop.downloadUpdate();
  },
  async restartToUpdate(): Promise<void> {
    if (!insideShell) return;
    await Desktop.restartToUpdate();
  },
  async setUpdatePreferences(p: UpdatePreferences): Promise<UpdateStatus | null> {
    if (!insideShell) return (await loadMock()).setMockUpdatePreferences(p);
    return Desktop.setUpdatePreferences(p);
  },
  async diagnostics(): Promise<Diagnostics | null> {
    if (!insideShell) return null;
    return Desktop.diagnostics();
  },
  async collectDiagnostics(): Promise<string> {
    if (!insideShell) return "/tmp/pis-diagnostics.zip";
    return Desktop.collectDiagnostics();
  },
  async effectiveSettings(workspace: string): Promise<ResolvedSettings> {
    if (!insideShell && MOCK) return (await loadMock()).mockEffectiveSettings(workspace);
    return Desktop.effectiveSettings(workspace);
  },
  async setRepoConfig(workspace: string, cfg: RepoConfig): Promise<ResolvedSettings> {
    if (!insideShell && MOCK) return (await loadMock()).mockSetRepoConfig(workspace, cfg);
    return Desktop.setRepoConfig(workspace, cfg);
  },
  async importAgentConfig(workspace: string): Promise<AgentImport> {
    if (!insideShell) {
      return { skills: [], prompts: [], mcpServers: [] };
    }
    return Desktop.importAgentConfig(workspace);
  },
  async chooseWorkspaceRoot(): Promise<string> {
    if (!insideShell) return "";
    return Desktop.chooseWorkspaceRoot();
  },
  async setWorkspaceRoots(workspace: string, roots: string[], sessionID = ""): Promise<string[]> {
    if (!insideShell && MOCK) return roots;
    return Desktop.setWorkspaceRoots(workspace, roots, sessionID);
  },
  async removeWorkspaceRoot(workspace: string, root: string, sessionID = ""): Promise<string[]> {
    if (!insideShell && MOCK) return [];
    return Desktop.removeWorkspaceRoot(workspace, root, sessionID);
  },
  async disableGuardPackage(workspace: string, source: string): Promise<void> {
    if (!insideShell) return;
    await Desktop.disableGuardPackage(workspace, source);
  },
  async openExternal(url: string): Promise<void> {
    if (!insideShell) return;
    await Desktop.openExternal(url);
  },
  async reveal(path: string): Promise<void> {
    if (!insideShell) return;
    await Desktop.reveal(path);
  },
  onMenuCommand(listener: (payload: MenuCommand) => void): () => void {
    if (!insideShell) return () => {};
    return events.menuCommand.on(listener);
  },
  onPiStatus(listener: (status: PiStatus) => void): () => void {
    if (!insideShell) return () => {};
    return events.piStatusChanged.on((p) => listener(p.status));
  },
  onUpdateStatus(listener: (status: UpdateStatus) => void): () => void {
    if (!insideShell) return () => {};
    return events.updateStatusChanged.on((p) => listener(p.status));
  },
  async listSessions(workspace: string, limit = 50): Promise<Summary[]> {
    if (!insideShell && MOCK) return [(await loadMock()).mockSummary()];
    return Sessions.list(workspace, limit);
  },
  async listSessionsPage(workspace: string, offset = 0, limit = 50): Promise<Page> {
    if (!insideShell && MOCK) return { items: [(await loadMock()).mockSummary()], hasMore: false };
    return Sessions.listPage(workspace, offset, limit);
  },
  async searchSessions(workspace: string, query: string, limit = 12): Promise<SearchHit[]> {
    if (!insideShell && MOCK) {
      const hit = (await loadMock()).mockSummary();
      return [{ ...hit, snippet: `…${query}…`, role: "assistant" }];
    }
    return Sessions.search(workspace, query, limit);
  },
  async readSession(path: string): Promise<Transcript> {
    if (!insideShell && MOCK) return (await loadMock()).mockTranscript(path);
    return Sessions.read(path);
  },
  async summarySession(path: string): Promise<Summary> {
    if (!insideShell && MOCK) return (await loadMock()).mockSummary();
    return Sessions.summary(path);
  },
  async readSessionAt(path: string, leafId: string): Promise<Transcript> {
    if (!insideShell && MOCK) return (await loadMock()).mockTranscript(path);
    return Sessions.readAt(path, leafId);
  },
  async packSession(path: string): Promise<string> {
    if (!insideShell) return `${path}.tar.gz`;
    return Sessions.pack(path);
  },
  async unpackSession(workspace: string): Promise<string> {
    if (!insideShell) return "";
    return Sessions.unpack(workspace);
  },
  async importSession(workspace: string): Promise<string> {
    if (!insideShell) return "";
    return Sessions.import(workspace);
  },
  async redactSession(path: string): Promise<string> {
    if (!insideShell) return path.replace(/\.jsonl$/i, ".redacted.jsonl");
    return Sessions.redact(path);
  },
  async collectSessions(workspace: string, olderDays = 30): Promise<string[]> {
    if (!insideShell) return [];
    return Sessions.collect(workspace, olderDays);
  },
  async schedules(): Promise<Schedule[]> {
    if (!insideShell) return [];
    return Sessions.schedules();
  },
  async addSchedule(
    sessionFile: string,
    workspace: string,
    message: string,
    dueAt: string,
  ): Promise<Schedule> {
    if (!insideShell) {
      return { id: "mock", sessionFile, workspace, message, dueAt };
    }
    return Sessions.addSchedule(sessionFile, workspace, message, dueAt);
  },
  async cancelSchedule(id: string): Promise<void> {
    if (!insideShell) return;
    await Sessions.cancelSchedule(id);
  },
  async getTree(id: string): Promise<unknown> {
    if (!insideShell && MOCK) return (await loadMock()).mockTree();
    return Agent.getTree(id);
  },
  async getEntries(id: string): Promise<unknown> {
    if (!insideShell) return { leafId: "a3", entries: [] };
    return Agent.getEntries(id);
  },
  async forkSession(id: string, entryId: string): Promise<SessionInfo> {
    if (!insideShell && MOCK) return (await loadMock()).mockStart({ trusted: false });
    return Agent.fork(id, entryId);
  },
  async cloneSession(id: string): Promise<SessionInfo> {
    if (!insideShell && MOCK) return (await loadMock()).mockStart({ trusted: false });
    return Agent.clone(id);
  },
  async clearSessionContext(id: string): Promise<SessionInfo> {
    if (!insideShell && MOCK) return (await loadMock()).mockStart({ trusted: false });
    return Agent.newSession(id);
  },
  async navigateTree(id: string, entryId: string, summarize: boolean): Promise<void> {
    if (!insideShell) return;
    await Agent.navigateTree(id, entryId, summarize);
  },
  async setName(id: string, name: string): Promise<void> {
    if (!insideShell) return;
    await Agent.setName(id, name);
  },
  async sessionPinned(): Promise<string[]> {
    if (!insideShell) return [];
    return Sessions.pinned();
  },
  async setSessionPinned(path: string, pinned: boolean): Promise<void> {
    if (!insideShell) return;
    await Sessions.setPinned(path, pinned);
  },
  async moveSessionToWorktree(
    sessionPath: string,
    workspace: string,
    branch: string,
    path: string,
  ): Promise<MoveResult> {
    if (!insideShell) {
      return { worktree: path, branch, session: sessionPath };
    }
    return Sessions.moveToWorktree(sessionPath, workspace, branch, path);
  },
  async exportSession(path: string): Promise<string> {
    if (!insideShell) return "/tmp/mock-session.html";
    return Sessions.exportHtml(path);
  },
  async deleteSession(path: string): Promise<void> {
    if (!insideShell) return;
    await Sessions.delete(path);
  },
  async revealSession(path: string): Promise<void> {
    if (!insideShell) return;
    await Sessions.reveal(path);
  },
  async startSession(req: StartRequest): Promise<SessionInfo> {
    if (!insideShell && MOCK) return (await loadMock()).mockStart(req);
    return Agent.start(req);
  },
  async closeSession(id: string): Promise<void> {
    if (!insideShell) return;
    await Agent.close(id);
  },
  async previewApproval(sessionId: string): Promise<void> {
    if (insideShell) return;
    mockEmit({
      sessionId,
      kind: "extension-ui",
      raw: {
        type: "extension_ui_request",
        id: `mock-approval-${Date.now()}`,
        method: "select",
        title: "Allow bash?",
        message:
          "Command:\nrm -rf /tmp/pis-old-cache\n\nRisk: deletes files outside the workspace.",
        options: ["Allow once", "Allow for session", "Deny"],
      },
    });
  },
  async prompt(req: PromptRequest): Promise<{ disposition: string }> {
    if (!insideShell) {
      if (!MOCK) throw new Error("mock mode is only available in development");
      return mockPrompt(req, mockEmit);
    }
    return Agent.prompt(req);
  },
  async abortSession(id: string): Promise<void> {
    if (!insideShell) {
      if (!MOCK) return;
      clearInterval(mockStream);
      mockStream = undefined;
      mockEmit({ sessionId: id, kind: "event", raw: { type: "agent_settled", aborted: true } });
      return;
    }
    await Agent.abort(id);
  },
  async respondUI(sessionId: string, resp: UIResponse): Promise<void> {
    if (!insideShell) return;
    await Agent.respondUI(sessionId, resp);
  },
  async compactSession(id: string, focus?: string): Promise<unknown> {
    if (!insideShell) return null;
    if (focus?.trim()) return Agent.compactWithFocus(id, focus.trim());
    return Agent.compact(id);
  },
  async getModels(id: string): Promise<Model[]> {
    if (!insideShell && MOCK) return (await loadMock()).mockModels();
    return Agent.getModels(id);
  },
  async getThinkingLevels(id: string): Promise<string[]> {
    if (!insideShell) return ["off", "low", "medium", "high"];
    return Agent.getThinkingLevels(id);
  },
  async setModel(id: string, provider: string, model: string): Promise<Model> {
    if (!insideShell && MOCK) return (await loadMock()).mockModels()[0]!;
    return Agent.setModel(id, provider, model);
  },
  async setThinking(id: string, level: string): Promise<void> {
    if (!insideShell) return;
    await Agent.setThinking(id, level);
  },
  async setAutoCompaction(id: string, enabled: boolean): Promise<void> {
    if (!insideShell) return;
    await Agent.setAutoCompaction(id, enabled);
  },
  async mcpList(workspace: string): Promise<Server[]> {
    if (!insideShell) {
      return [
        {
          name: "filesystem",
          source: "user",
          kind: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
          description: "Project files",
          enabled: true,
        },
        {
          name: "docs",
          source: "project",
          kind: "http",
          url: "https://example.com/mcp",
          description: "Documentation search",
          enabled: false,
        },
      ];
    }
    return MCP.list(workspace);
  },
  async mcpSetEnabled(
    workspace: string,
    name: string,
    enabled: boolean,
    local: boolean,
  ): Promise<void> {
    if (!insideShell) return;
    await MCP.setEnabled(workspace, name, enabled, local);
  },
  async mcpRemove(workspace: string, name: string, local: boolean): Promise<void> {
    if (!insideShell) return;
    await MCP.remove(workspace, name, local);
  },
  async mcpAdd(workspace: string, req: AddRequest): Promise<void> {
    if (!insideShell) return;
    await MCP.add(workspace, req);
  },
  async mcpLogin(workspace: string, name: string, local: boolean): Promise<string> {
    if (!insideShell) return "mock sign-in";
    return MCP.login(workspace, name, local);
  },
  async mcpTest(workspace: string): Promise<string> {
    if (!insideShell) return "mock servers ready";
    return MCP.test(workspace);
  },
  async mcpReload(sessionId: string): Promise<void> {
    if (!insideShell) return;
    await MCP.reload(sessionId);
  },
  async piConfigInspect(workspace: string): Promise<PiConfigSnapshot> {
    if (!insideShell && MOCK) return (await loadMock()).mockPiConfig();
    return PiConfig.inspect(workspace);
  },
  async piConfigModels(): Promise<AvailableModel[]> {
    if (!insideShell && MOCK) return (await loadMock()).mockPiModels();
    return PiConfig.models();
  },
  async authReady(workspace: string): Promise<AuthStatus> {
    if (!insideShell) {
      return mockAuthReady
        ? { ready: true, status: "ready", provider: "mock" }
        : { ready: false, status: "not_ready", error: "no provider is signed in" };
    }
    return PiConfig.authReady(workspace);
  },
  async piConfigSetDefaults(provider: string, model: string, thinking: string): Promise<void> {
    if (!insideShell) return;
    await PiConfig.setDefaults(provider, model, thinking);
  },
  async piConfigSaveProvider(input: ProviderInput): Promise<void> {
    if (!insideShell) return;
    await PiConfig.saveProvider(input);
  },
  async piConfigRemoveProvider(id: string): Promise<void> {
    if (!insideShell) return;
    await PiConfig.removeProvider(id);
  },
  async piConfigAddPath(kind: string, path: string): Promise<void> {
    if (!insideShell) return;
    await PiConfig.addPath(kind, path);
  },
  async piConfigRemovePath(kind: string, path: string): Promise<void> {
    if (!insideShell) return;
    await PiConfig.removePath(kind, path);
  },
  async piConfigSetResourceEnabled(
    workspace: string,
    kind: string,
    path: string,
    project: boolean,
    enabled: boolean,
  ): Promise<PiConfigSnapshot> {
    if (!insideShell && MOCK) {
      const snap = (await loadMock()).mockPiConfig();
      const apply = (items: PiConfigSnapshot["skills"]) =>
        items.map((item) =>
          item.path === path && item.source !== "configured" ? { ...item, active: enabled } : item,
        );
      if (kind === "skills") snap.skills = apply(snap.skills);
      if (kind === "extensions") snap.extensions = apply(snap.extensions);
      return snap;
    }
    return PiConfig.setResourceEnabled(workspace, kind, path, project, enabled);
  },
  async piConfigAddPackage(source: string): Promise<void> {
    if (!insideShell) return;
    await PiConfig.addPackage(source);
  },
  async piConfigCatalog(query: string): Promise<CatalogItem[]> {
    if (!insideShell) return [];
    return PiConfig.catalog(query);
  },
  async piConfigInstallPackage(source: string): Promise<void> {
    if (!insideShell) return;
    await PiConfig.installPackage(source);
  },
  async piConfigUninstallPackage(source: string): Promise<void> {
    if (!insideShell) return;
    await PiConfig.uninstallPackage(source);
  },
  async piConfigUpdatePackages(): Promise<void> {
    if (!insideShell) return;
    await PiConfig.updatePackages();
  },
  async gitStatus(workspace: string): Promise<Status> {
    if (!insideShell && MOCK) return (await loadMock()).mockGitStatus();
    return Git.status(workspace);
  },
  async gitDiff(workspace: string, path: string): Promise<string> {
    if (!insideShell && MOCK) return (await loadMock()).mockDiff(path);
    return Git.diff(workspace, path);
  },
  async revertFile(workspace: string, path: string): Promise<void> {
    if (!insideShell) return;
    await Git.revert(workspace, path);
  },
  async gitUnstagedDiff(workspace: string, path: string): Promise<string> {
    if (!insideShell) return (await loadMock()).mockDiff(path);
    return Git.unstagedDiff(workspace, path);
  },
  async gitStage(workspace: string, paths: string[]): Promise<void> {
    if (!insideShell) return;
    await Git.stage(workspace, paths);
  },
  async gitUnstage(workspace: string, paths: string[]): Promise<void> {
    if (!insideShell) return;
    await Git.unstage(workspace, paths);
  },
  async gitStagePatch(workspace: string, patch: string): Promise<void> {
    if (!insideShell) return;
    await Git.stagePatch(workspace, patch);
  },
  async gitDiscardPatch(workspace: string, patch: string): Promise<void> {
    if (!insideShell) return;
    await Git.discardPatch(workspace, patch);
  },
  async gitReviewDiff(
    workspace: string,
    kind: string,
    value: string,
    head: string,
  ): Promise<ReviewDiff> {
    if (!insideShell) {
      return {
        label: "Working tree",
        diff: (await loadMock()).mockDiff("src/cache/watch.ts"),
        truncated: false,
        files: 1,
      };
    }
    return Git.reviewDiff(workspace, kind, value, head);
  },
  async gitCommit(
    workspace: string,
    req: CommitRequest,
  ): Promise<{ hash: string; summary: string }> {
    if (!insideShell) return { hash: "0000000", summary: "Mock commit" };
    return Git.commit(workspace, req);
  },
  async generateCommitMessage(workspace: string): Promise<string> {
    if (!insideShell) return "feat: describe the change";
    return Desktop.generateCommitMessage(workspace);
  },
  async worktrees(workspace: string): Promise<Worktree[]> {
    if (!insideShell) {
      return [
        { path: "/Users/you/Projects/atlas", branch: "main", head: "9f3c2a1" },
        { path: "/Users/you/Projects/atlas-feature", branch: "feature/cache", head: "2b7d9e0" },
      ];
    }
    return Git.worktrees(workspace);
  },
  async addWorktree(
    workspace: string,
    path: string,
    branch: string,
    createBranch: boolean,
  ): Promise<void> {
    if (!insideShell) return;
    await Git.addWorktree(workspace, path, branch, createBranch);
  },
  async removeWorktree(workspace: string, path: string, force: boolean): Promise<void> {
    if (!insideShell) return;
    await Git.removeWorktree(workspace, path, force);
  },
  async createCheckpoint(workspace: string, sessionID: string, label: string): Promise<Checkpoint> {
    if (!insideShell) {
      return {
        id: String(Date.now()),
        sessionId: sessionID,
        workspace,
        commit: "0000000000000000000000000000000000000000",
        label,
        createdAt: new Date().toISOString(),
      };
    }
    return Git.createCheckpoint(workspace, sessionID, label);
  },
  async listCheckpoints(workspace: string, sessionID: string): Promise<Checkpoint[]> {
    if (!insideShell) return [];
    return Git.listCheckpoints(workspace, sessionID);
  },
  async diffCheckpoint(workspace: string, commit: string): Promise<string> {
    if (!insideShell) return "";
    return Git.diffCheckpoint(workspace, commit);
  },
  async restoreCheckpoint(workspace: string, commit: string): Promise<void> {
    if (!insideShell) return;
    await Git.restoreCheckpoint(workspace, commit);
  },
  async listFiles(workspace: string, limit = 300): Promise<Hit[]> {
    if (!insideShell) {
      return [
        "src/cache/watch.ts",
        "src/cache/index.ts",
        "src/api/client.ts",
        "tests/cache.test.ts",
        "README.md",
      ].map((path) => ({ path, name: path.split("/").pop() ?? path }));
    }
    return Files.list(workspace, limit);
  },
  async readFile(workspace: string, path: string): Promise<FileView> {
    if (!insideShell) {
      return {
        path,
        text: `// ${path}\n\nexport const demo = true;\n`,
        size: 42,
        truncated: false,
        binary: false,
        kind: "text",
      };
    }
    return Files.read(workspace, path, 512 * 1024);
  },
  async previewFile(workspace: string, path: string): Promise<FileView> {
    if (!insideShell) return api.readFile(workspace, path);
    return Files.preview(workspace, path, 512 * 1024);
  },
  async fetchURL(url: string): Promise<FileView> {
    if (!insideShell) {
      return {
        path: url,
        text: `Preview of ${url}`,
        size: 0,
        truncated: false,
        binary: false,
        kind: "text",
      };
    }
    return Files.fetchURL(url);
  },
  async searchFiles(workspace: string, query: string, limit = 12): Promise<Hit[]> {
    if (!insideShell) {
      const files = [
        "src/cache/watch.ts",
        "src/cache/index.ts",
        "src/api/client.ts",
        "tests/cache.test.ts",
        "README.md",
      ];
      return files
        .filter((f) => !query || f.toLowerCase().includes(query.toLowerCase()))
        .slice(0, limit)
        .map((path) => ({ path, name: path.split("/").pop() ?? path }));
    }
    return Files.search(workspace, query, limit);
  },
  async applyRole(id: string, role: string): Promise<Model> {
    if (!insideShell && MOCK) return (await loadMock()).mockModels()[0]!;
    return Agent.applyRole(id, role);
  },
  async profiles(): Promise<string[]> {
    if (!insideShell) return ["default"];
    return Desktop.profiles();
  },
  async setProfile(name: string): Promise<void> {
    if (!insideShell) return;
    await Desktop.setProfile(name);
  },
  async todayUsage(): Promise<UsageToday> {
    if (!insideShell) {
      return { date: new Date().toISOString().slice(0, 10), cost: 1.23, tokens: 42000, runs: 3 };
    }
    return Agent.todayUsage();
  },
  async usageHistory(days = 30): Promise<UsageDay[]> {
    if (!insideShell) {
      const today = new Date();
      return [0, 1, 2].map((offset) => {
        const date = new Date(today);
        date.setDate(today.getDate() - offset);
        return {
          date: date.toISOString().slice(0, 10),
          cost: offset === 0 ? 1.23 : 0.84 + offset * 0.2,
          tokens: 42000 - offset * 6000,
          runs: 3 + offset,
        };
      });
    }
    return Agent.usageHistory(days);
  },
  async forgeDetect(workspace: string): Promise<ForgeTool[]> {
    if (!insideShell) {
      return [
        { name: "gh", path: "/opt/homebrew/bin/gh", version: "gh 2.83.0", authenticated: true },
      ];
    }
    return Forge.detect(workspace);
  },
  async forgeList(
    workspace: string,
    tool: string,
    kind: string,
    state: string,
    limit = 20,
  ): Promise<ForgeItem[]> {
    if (!insideShell) return mockForgeItems(kind).slice(0, limit);
    return Forge.list(workspace, tool, kind, state, limit);
  },
  async forgeView(
    workspace: string,
    tool: string,
    kind: string,
    number: number,
  ): Promise<ForgeItem> {
    if (!insideShell) {
      return (
        mockForgeItems(kind).find((item) => item.number === number) ?? mockForgeItems(kind)[0]!
      );
    }
    return Forge.view(workspace, tool, kind, number);
  },
  async forgeChecks(workspace: string, tool: string, number: number): Promise<ForgeCheck[]> {
    if (!insideShell) {
      return [
        { name: "check", state: "SUCCESS", description: "mock" },
        { name: "web", state: "IN_PROGRESS" },
      ];
    }
    return Forge.checks(workspace, tool, number);
  },
  async forgeDiff(workspace: string, tool: string, number: number): Promise<string> {
    if (!insideShell) return (await loadMock()).mockDiff("src/cache/watch.ts");
    return Forge.diff(workspace, tool, number);
  },
  async forgeCheckout(workspace: string, tool: string, number: number): Promise<void> {
    if (!insideShell) return;
    await Forge.checkout(workspace, tool, number);
  },
  async forgeCreate(workspace: string, tool: string, req: ForgeCreateRequest): Promise<ForgeItem> {
    if (!insideShell) {
      return {
        kind: "pr",
        number: 99,
        title: req.title,
        state: "OPEN",
        body: req.body,
        base: req.base,
        branch: req.head,
        draft: req.draft,
      };
    }
    return Forge.create(workspace, tool, req);
  },
  async forgeUpdate(
    workspace: string,
    tool: string,
    number: number,
    title: string | null,
    body: string | null,
  ): Promise<void> {
    if (!insideShell) return;
    await Forge.update(workspace, tool, number, title, body);
  },
  async memoryList(): Promise<MemoryEntry[]> {
    if (!insideShell) return mockMemories();
    return Memory.list();
  },
  async memoryAdd(
    text: string,
    tags: string[],
    pinned: boolean,
    source = "user",
  ): Promise<MemoryEntry> {
    if (!insideShell) {
      return {
        id: `mock-${Date.now()}`,
        text,
        tags,
        pinned,
        source,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }
    return Memory.add(text, tags, pinned, source);
  },
  async memoryUpdate(
    id: string,
    text: string,
    tags: string[],
    pinned: boolean | null,
  ): Promise<MemoryEntry> {
    if (!insideShell) {
      return {
        id,
        text,
        tags,
        pinned: pinned ?? false,
        source: "user",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }
    return Memory.update(id, text, tags, pinned);
  },
  async memoryForget(id: string): Promise<void> {
    if (!insideShell) return;
    await Memory.forget(id);
  },
  async agentDefinitions(): Promise<AgentDefinition[]> {
    if (!insideShell) return mockAgentDefinitions();
    return Agents.definitions();
  },
  async agentSaveDefinition(def: AgentDefinition): Promise<AgentDefinition> {
    if (!insideShell) return def;
    return Agents.saveDefinition(def);
  },
  async agentRemoveDefinition(id: string): Promise<void> {
    if (!insideShell) return;
    await Agents.removeDefinition(id);
  },
  async agentRuns(): Promise<AgentRun[]> {
    if (!insideShell) return [];
    return Agents.runs();
  },
  async agentStartRun(
    defId: string,
    task: string,
    workspace: string,
    parent: string,
  ): Promise<AgentRun> {
    if (!insideShell) {
      return {
        id: `run-${Date.now()}`,
        definitionId: defId,
        name: mockAgentDefinitions()[0]?.name ?? "Agent",
        task,
        workspace,
        sessionId: "mock",
        status: "running",
        startedAt: new Date().toISOString(),
        cost: 0,
        tokens: 0,
        depth: 0,
      };
    }
    return Agents.startRun(defId, task, workspace, parent);
  },
  async agentSteer(runId: string, message: string): Promise<void> {
    if (!insideShell) return;
    await Agents.steer(runId, message);
  },
  async agentStop(runId: string): Promise<void> {
    if (!insideShell) return;
    await Agents.stop(runId);
  },
  async agentOutput(runId: string): Promise<string> {
    if (!insideShell) return "The mock agent finished.";
    return Agents.output(runId);
  },
  async getStats(id: string): Promise<unknown> {
    if (!insideShell) {
      return { contextUsage: { tokens: 128000, contextWindow: 200000, percent: 64 } };
    }
    return Agent.getStats(id);
  },
  async getCommands(id: string): Promise<unknown> {
    if (!insideShell) {
      return {
        commands: [
          { name: "review", description: "Review the current changes", source: "prompt" },
          {
            name: "skill:frontend-design",
            description: "Apply the frontend design skill",
            source: "skill",
          },
          { name: "subagents", description: "Administer subagents", source: "extension" },
        ],
      };
    }
    return Agent.getCommands(id);
  },
  async startAuth(provider: string, apiKey: boolean): Promise<{ id: string; provider: string }> {
    if (!insideShell) {
      const id = `mock-login-${Date.now()}`;
      setTimeout(() => {
        for (const listener of mockAuthOutput)
          listener({
            id,
            data: "Provider login (mock)\r\nPaste your key or complete the browser flow.\r\n> ",
          });
      }, 150);
      return { id, provider };
    }
    return Auth.start(provider, apiKey);
  },
  async authWrite(id: string, data: string): Promise<void> {
    if (!insideShell) {
      for (const listener of mockAuthOutput)
        listener({ id, data: data === "\r" ? "\r\nDone.\r\n" : data });
      if (data === "\r") {
        mockAuthReady = true;
        for (const listener of mockAuthExit) listener({ id, code: 0 });
      }
      return;
    }
    await Auth.write(id, data);
  },
  async authResize(id: string, cols: number, rows: number): Promise<void> {
    if (!insideShell) return;
    await Auth.resize(id, cols, rows);
  },
  async authCancel(id: string): Promise<void> {
    if (!insideShell) return;
    await Auth.cancel(id);
  },
  onAuthOutput(listener: (o: Output) => void): () => void {
    if (!insideShell) {
      if (!MOCK) return () => {};
      mockAuthOutput.add(listener);
      return () => mockAuthOutput.delete(listener);
    }
    return events.authOutput.on(listener);
  },
  onAuthExit(listener: (o: Exit) => void): () => void {
    if (!insideShell) {
      if (!MOCK) return () => {};
      mockAuthExit.add(listener);
      return () => mockAuthExit.delete(listener);
    }
    return events.authExit.on(listener);
  },
  async vibeRuns(): Promise<VibeRun[]> {
    if (!insideShell) return mockVibeRuns;
    return Vibe.runs();
  },
  async vibeStart(workspace: string, prompt: string, workers: number): Promise<VibeRun> {
    if (!insideShell) {
      const run: VibeRun = {
        id: `vibe-mock-${Date.now()}`,
        workspace,
        prompt,
        status: "settled",
        startedAt: new Date().toISOString(),
        review: "Workers agree on the change; worker 2 found one missing test.",
        workers: Array.from({ length: workers }, (_, index) => ({
          id: `worker-${index + 1}`,
          index,
          sessionId: `mock-vibe-${index + 1}`,
          status: "settled",
          output: `Worker ${index + 1} completed the task.`,
        })),
      };
      mockVibeRuns = [run, ...mockVibeRuns];
      return run;
    }
    return Vibe.start(workspace, prompt, workers);
  },
  async vibeFollowUp(runID: string, workerID: string, message: string): Promise<VibeRun> {
    if (!insideShell) {
      const run = mockVibeRuns.find((item) => item.id === runID);
      if (run) {
        run.workers = run.workers.map((worker) =>
          worker.id === workerID ? { ...worker, output: `Follow-up: ${message}` } : worker,
        );
      }
      return run ?? mockVibeRuns[0]!;
    }
    return Vibe.followUp(runID, workerID, message);
  },
  async vibeStop(runID: string): Promise<void> {
    if (!insideShell) {
      mockVibeRuns = mockVibeRuns.map((run) =>
        run.id === runID ? { ...run, status: "stopped" } : run,
      );
      return;
    }
    await Vibe.stop(runID);
  },
  async collabRecordings(): Promise<Recording[]> {
    if (!insideShell) return mockRecordings;
    return Collab.recordings();
  },
  async collabStartRecording(
    sessionId: string,
    title: string,
    workspace: string,
  ): Promise<Recording> {
    if (!insideShell) {
      const rec: Recording = {
        id: `rec-${Date.now()}`,
        sessionId,
        title,
        workspace,
        startedAt: new Date().toISOString(),
        events: 0,
      };
      mockRecordings = [rec, ...mockRecordings];
      return rec;
    }
    return Collab.startRecording(sessionId, title, workspace);
  },
  async collabStopRecording(sessionId: string): Promise<Recording> {
    if (!insideShell) {
      const index = mockRecordings.findIndex((rec) => rec.sessionId === sessionId && !rec.endedAt);
      if (index >= 0) {
        mockRecordings[index] = {
          ...mockRecordings[index]!,
          endedAt: new Date().toISOString(),
        };
        return mockRecordings[index]!;
      }
      return mockRecordings[0]!;
    }
    return Collab.stopRecording(sessionId);
  },
  async collabReplay(id: string): Promise<ReplayEntry[]> {
    if (!insideShell) {
      return [
        { at: new Date().toISOString(), kind: "message", role: "user", text: "Mock prompt" },
        {
          at: new Date().toISOString(),
          kind: "message",
          role: "assistant",
          text: "Mock response.",
        },
      ];
    }
    return Collab.replay(id);
  },
  async collabShares(): Promise<Share[]> {
    if (!insideShell) return mockShares;
    return Collab.shares();
  },
  async collabStartShare(
    sessionId: string,
    title: string,
    workspace: string,
    network: boolean,
  ): Promise<Share> {
    if (!insideShell) {
      const share: Share = {
        sessionId,
        title,
        network,
        url: `http://127.0.0.1:43123/s/mock-token`,
        startedAt: new Date().toISOString(),
      };
      mockShares = [share, ...mockShares.filter((item) => item.sessionId !== sessionId)];
      return share;
    }
    return Collab.startShare(sessionId, title, workspace, network);
  },
  async collabStopShare(sessionId: string): Promise<void> {
    if (!insideShell) {
      mockShares = mockShares.filter((item) => item.sessionId !== sessionId);
      return;
    }
    await Collab.stopShare(sessionId);
  },
  async securityFindings(workspace: string): Promise<ScanResult> {
    if (!insideShell) {
      return {
        workspace,
        scope: "",
        scannedAt: "",
        files: 0,
        open: 0,
        dismissed: 0,
        findings: [],
      };
    }
    return Security.findings(workspace);
  },
  async securityModelScan(workspace: string, scope: string): Promise<ScanResult> {
    if (!insideShell) return this.securityScan(workspace, scope);
    return Security.modelScan(workspace, scope);
  },
  async securityScan(workspace: string, scope: string): Promise<ScanResult> {
    if (!insideShell) {
      return {
        workspace,
        scope,
        scannedAt: new Date().toISOString(),
        files: 12,
        open: 2,
        dismissed: 0,
        findings: [
          {
            id: "mock-high",
            rule: "github-token",
            severity: "high",
            title: "GitHub token",
            message: "A GitHub token appears in the file.",
            file: "src/config.ts",
            line: 4,
            excerpt: 'token: "[REDACTED]"',
            status: "open",
            firstSeen: new Date().toISOString(),
            lastSeen: new Date().toISOString(),
          },
          {
            id: "mock-medium",
            rule: "raw-html",
            severity: "medium",
            title: "Unsanitized HTML sink",
            message: "Rendering raw HTML can introduce cross-site scripting.",
            file: "src/view.tsx",
            line: 18,
            excerpt: "dangerouslySetInnerHTML={{ __html: value }}",
            status: "open",
            firstSeen: new Date().toISOString(),
            lastSeen: new Date().toISOString(),
          },
        ],
      };
    }
    return Security.scan(workspace, scope);
  },
  async securityDismiss(workspace: string, id: string): Promise<ScanResult> {
    if (!insideShell) {
      return api.securityFindings(workspace);
    }
    return Security.dismiss(workspace, id);
  },
  async securityExport(workspace: string, format: string): Promise<string> {
    if (!insideShell) return `/tmp/security.${format}`;
    return Security.export(workspace, format);
  },
  onAgentEvent(listener: (ev: Event) => void): () => void {
    if (!insideShell) {
      if (!MOCK) return () => {};
      mockListeners.add(listener);
      return () => mockListeners.delete(listener);
    }
    return events.agentEvent.on(listener);
  },
};

function mockForgeItems(kind: string) {
  return [
    {
      kind,
      number: 12,
      title:
        kind === "issue" ? "Cache invalidation misses renamed files" : "Fix rename invalidation",
      state: "OPEN",
      author: "you",
      branch: "fix/rename-cache",
      base: "main",
      url: "https://example.com/pull/12",
      body: "The watcher deletes the old path only.",
      updatedAt: new Date().toISOString(),
    },
    {
      kind,
      number: 9,
      title: "Add a watch mode",
      state: "CLOSED",
      author: "you",
      branch: "feat/watch",
      base: "main",
      url: "https://example.com/pull/9",
      body: "Adds the watcher.",
      updatedAt: new Date().toISOString(),
    },
  ];
}

function mockMemories() {
  const now = new Date().toISOString();
  return [
    {
      id: "mem-1",
      text: "Use bun, not npm, in this repository.",
      tags: ["tooling"],
      pinned: true,
      source: "user",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "mem-2",
      text: "The cache invalidation test lives in tests/cache.test.ts.",
      tags: ["tests"],
      pinned: false,
      source: "agent",
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function mockAgentDefinitions() {
  return [
    {
      id: "scout",
      name: "Scout",
      instructions: "Explore the workspace and return a map.",
      tools: ["read", "grep", "find", "ls"],
      model: { provider: "", model: "", thinking: "" },
      enabled: true,
    },
    {
      id: "reviewer",
      name: "Reviewer",
      instructions: "Review the change for bugs only.",
      tools: ["read", "grep", "find", "ls"],
      model: { provider: "", model: "", thinking: "" },
      enabled: true,
    },
  ];
}

let mockAuthReady = false;
let mockVibeRuns: VibeRun[] = [];
let mockRecordings: Recording[] = [];
let mockShares: Share[] = [];

const mockListeners = new Set<(ev: Event) => void>();
const mockAuthOutput = new Set<(o: Output) => void>();
const mockAuthExit = new Set<(o: Exit) => void>();
function mockEmit(ev: Event) {
  for (const listener of mockListeners) listener(ev);
}

let mockStream: ReturnType<typeof setInterval> | undefined;
function mockPrompt(req: PromptRequest, emit: (ev: Event) => void): { disposition: string } {
  if (req.message === "/pis-plan on" || req.message === "/pis-plan off") {
    emit({
      sessionId: req.sessionId,
      kind: "extension-ui",
      raw: {
        type: "extension_ui_request",
        id: `mock-plan-${Date.now()}`,
        method: "setStatus",
        statusKey: "pis:plan",
        statusText: req.message.endsWith("on") ? "plan" : undefined,
      },
    });
    return { disposition: "handled" };
  }
  if (req.message.startsWith("/pis-goal ")) {
    const args = req.message.slice("/pis-goal ".length).trim();
    const goal = args === "clear" ? undefined : args.startsWith("set ") ? args.slice(4) : args;
    emit({
      sessionId: req.sessionId,
      kind: "extension-ui",
      raw: {
        type: "extension_ui_request",
        id: `mock-goal-${Date.now()}`,
        method: "setStatus",
        statusKey: "pis:goal",
        statusText: goal,
      },
    });
    return { disposition: "handled" };
  }
  if (mockStream) clearInterval(mockStream);
  const sessionId = req.sessionId;
  const stamp = Date.now();
  emit({ sessionId, kind: "event", raw: { type: "agent_start" } });
  emit({
    sessionId,
    kind: "event",
    raw: {
      type: "message_end",
      message: { role: "user", content: req.message, timestamp: stamp },
    },
  });
  const text =
    "Here is the shape of the change I would make.\n\n```go\nfunc invalidateRename(oldPath, newPath string) {\n    cache.Delete(oldPath)\n    cache.Delete(newPath)\n}\n```\n\n```mermaid\nflowchart LR\n  A[Watcher] --> B[Cache]\n  B --> C{Rename?}\n  C -->|yes| D[Invalidate old + new]\n  C -->|no| E[Keep entry]\n```\n\n| Path | Cache result |\n| --- | --- |\n| old | invalidated |\n| new | reloaded |\n\nThe old path alone was not enough: the next read reused the stale entry under the new path. The lookup is $O(1)$ either way.";
  let i = 0;
  mockStream = setInterval(() => {
    if (i === 0) {
      emit({
        sessionId,
        kind: "event",
        raw: {
          type: "message_start",
          message: {
            role: "assistant",
            content: [],
            model: "claude-sonnet-4-5",
            provider: "anthropic",
          },
        },
      });
    }
    const step = Math.max(2, Math.ceil(text.length / 90));
    const next = text.slice(i, i + step);
    i += step;
    if (next) emit({ sessionId, kind: "text", contentIndex: 0, delta: next });
    if (i >= text.length) {
      if (mockStream) clearInterval(mockStream);
      mockStream = undefined;
      emit({
        sessionId,
        kind: "event",
        raw: {
          type: "message_end",
          message: {
            role: "assistant",
            content: [{ type: "text", text }],
            model: "claude-sonnet-4-5",
            provider: "anthropic",
            stopReason: "stop",
            timestamp: stamp + 1,
            usage: {
              input: 100,
              output: 80,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 180,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
          },
        },
      });
      emit({ sessionId, kind: "event", raw: { type: "agent_settled", aborted: false } });
    }
  }, 24);
  return { disposition: "started" };
}

import {
  Desktop,
  events,
  type AgentImport,
  type Bootstrap,
  type Diagnostics,
  type Info,
  type MenuCommand,
  type PiStatus,
  type Preferences,
  type RepoConfig,
  type ResolvedSettings,
  type UpdatePreferences,
  type UpdateStatus,
  type Workspace,
} from "../mygo";
import { MOCK, insideShell, loadMock } from "./api-env";
import type { Theme } from "./types";

export const desktopApi = {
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
    if (!insideShell && MOCK) return (await loadMock()).mockOpenProject(path);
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
    if (!insideShell) {
      if (MOCK) (await loadMock()).setMockTheme(theme as Theme);
      return;
    }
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
    if (!insideShell && MOCK) return (await loadMock()).setMockPiPath(path);
    return Desktop.setPiPath(path);
  },
  async setPiBundled(): Promise<PiStatus> {
    if (!insideShell && MOCK) return (await loadMock()).setMockPiBundled();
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
};

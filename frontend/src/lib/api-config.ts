import {
  MCP,
  PiConfig,
  type AddRequest,
  type AuthStatus,
  type AvailableModel,
  type CatalogItem,
  type ProviderInput,
  type Server,
  type Snapshot as PiConfigSnapshot,
} from "../mygo";
import { MOCK, insideShell, loadMock } from "./api-env";
import { mockState } from "./api-mock";

export const configApi = {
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
      return mockState.authReady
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
};

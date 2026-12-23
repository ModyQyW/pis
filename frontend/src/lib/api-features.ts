import {
  Agent,
  Agents,
  Desktop,
  Forge,
  Memory,
  type Check as ForgeCheck,
  type CreateRequest as ForgeCreateRequest,
  type Definition as AgentDefinition,
  type Item as ForgeItem,
  type MemoryEntry,
  type Run as AgentRun,
  type Tool as ForgeTool,
  type Model,
  type UsageDay,
  type UsageToday,
} from "../mygo";
import { MOCK, insideShell, loadMock } from "./api-env";
import { mockAgentDefinitions, mockForgeItems, mockMemories } from "./api-mock";

export const featuresApi = {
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
};

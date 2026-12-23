import {
  Agent,
  Sessions,
  type Model,
  type MoveResult,
  type Page,
  type PromptRequest,
  type Schedule,
  type SearchHit,
  type SessionInfo,
  type StartRequest,
  type Summary,
  type Transcript,
  type UIResponse,
} from "../mygo";
import { MOCK, insideShell, loadMock } from "./api-env";
import { mockAbort, mockEmit, mockPrompt } from "./api-mock";

export const sessionsApi = {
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
      mockAbort(id);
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
};

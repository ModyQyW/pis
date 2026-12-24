import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionInfo } from "../mygo";
import { buildTranscript } from "../lib/transcript";
import { useChat } from "./chat";
import { draftKey } from "./chat-drafts";
import { diffCommentKey, useDiffComments } from "./diff-comments";

/** The transcript the page builds from one session's state. */
function transcriptOf(key: string) {
  const session = useChat.getState().sessions[key];
  if (!session) throw new Error(`no session ${key}`);
  return buildTranscript(session.entries, session.live, session.runs, session.truncated);
}

const mocks = vi.hoisted(() => ({
  prompt: vi.fn(),
  abortSession: vi.fn(),
  closeSession: vi.fn(),
  getModels: vi.fn(),
  getThinkingLevels: vi.fn(),
  getCommands: vi.fn(),
  getStats: vi.fn(),
  startSession: vi.fn(),
  readSession: vi.fn(),
  readSessionAt: vi.fn(),
  setName: vi.fn(),
  setModel: vi.fn(),
  setThinking: vi.fn(),
  setAutoCompaction: vi.fn(),
  forkSession: vi.fn(),
  cloneSession: vi.fn(),
  clearSessionContext: vi.fn(),
  navigateTree: vi.fn(),
  getEntries: vi.fn(),
  respondUI: vi.fn(),
}));

vi.mock("../lib/api", () => ({ api: mocks }));
vi.mock("../lib/toast", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn(), promise: vi.fn() },
}));

function info(id: string): SessionInfo {
  return {
    id,
    piSessionId: id,
    file: `/sessions/${id}.jsonl`,
    cwd: "/work",
    name: "Session",
    model: null,
    thinkingLevel: "medium",
    streaming: false,
    compacting: false,
    autoCompaction: true,
    messageCount: 0,
    startedAt: new Date().toISOString(),
  };
}

beforeEach(() => {
  useChat.setState({ sessions: {}, activeKey: null, orphan: {} });
  useDiffComments.setState({ comments: {}, queued: {} });
  localStorage.clear();
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.closeSession.mockResolvedValue(undefined);
  mocks.abortSession.mockResolvedValue(undefined);
  mocks.getModels.mockResolvedValue([]);
  mocks.getThinkingLevels.mockResolvedValue([]);
  mocks.getCommands.mockResolvedValue({ commands: [] });
  mocks.getStats.mockResolvedValue(null);
  mocks.readSession.mockResolvedValue({ entries: [], name: "" });
  mocks.readSessionAt.mockResolvedValue({ entries: [], name: "" });
});

function seedLiveRun(key: string) {
  useChat.getState().applyEvent({
    sessionId: key,
    kind: "text",
    contentIndex: 0,
    delta: "partial output",
  });
  useChat.getState().applyEvent({
    sessionId: key,
    kind: "event",
    raw: {
      type: "tool_execution_start",
      toolCallId: "c1",
      toolName: "bash",
      args: { command: "ls" },
    },
  });
  useChat.getState().applyEvent({
    sessionId: key,
    kind: "event",
    raw: {
      type: "tool_execution_update",
      toolCallId: "c1",
      toolName: "bash",
      args: { command: "ls" },
      partialResult: { content: [{ type: "text", text: "file.ts" }] },
    },
  });
  useChat.getState().applyEvent({
    sessionId: key,
    kind: "event",
    raw: { type: "compaction_start", reason: "auto" },
  });
  useChat.getState().applyEvent({
    sessionId: key,
    kind: "event",
    raw: { type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 100 },
  });
  useChat.getState().applyEvent({
    sessionId: key,
    kind: "event",
    raw: { type: "queue_update", steering: ["steer"], followUp: ["follow"] },
  });
}

describe("chat store", () => {
  it("restores the draft and attachments when a prompt fails", async () => {
    mocks.startSession.mockResolvedValue(info("send-1"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    const key = "send-1";
    useChat.getState().setDraft(key, "explain the cache");
    useChat.getState().addAttachment(key, {
      id: "a1",
      kind: "text",
      name: "notes.txt",
      mimeType: "text/plain",
      text: "notes",
      size: 5,
    });
    mocks.prompt.mockRejectedValueOnce(new Error("pi exited"));

    await useChat.getState().send(key, "explain the cache");

    const session = useChat.getState().sessions[key];
    expect(session?.draft).toBe("explain the cache");
    expect(session?.attachments).toHaveLength(1);
    expect(session?.error).toBe("pi exited");
  });

  it("merges text typed during a failed send with the restored prompt and attachments", async () => {
    mocks.startSession.mockResolvedValue(info("send-2"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    const key = "send-2";
    useChat.getState().setDraft(key, "first prompt");
    useChat.getState().addAttachment(key, {
      id: "a1",
      kind: "text",
      name: "notes.txt",
      mimeType: "text/plain",
      text: "notes",
      size: 5,
    });
    const pending = Promise.withResolvers<void>();
    mocks.prompt.mockReturnValueOnce(pending.promise);

    const sending = useChat.getState().send(key, "first prompt");
    useChat.getState().setDraft(key, "second prompt");
    useChat.getState().addAttachment(key, {
      id: "a2",
      kind: "text",
      name: "more.txt",
      mimeType: "text/plain",
      text: "more",
      size: 4,
    });
    pending.reject(new Error("pi exited"));
    const sent = await sending;

    expect(sent).toBe(false);
    const session = useChat.getState().sessions[key];
    expect(session?.draft).toBe("first prompt\n\nsecond prompt");
    expect(session?.attachments.map((item) => item.id)).toEqual(["a1", "a2"]);
  });

  it("keeps diff comments after a failed send and clears them after a successful send", async () => {
    mocks.startSession.mockResolvedValue(info("diff-1"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    const key = "diff-1";
    const id = diffCommentKey(key, "src/cache.ts", "new", 12);
    useDiffComments.getState().setComment({
      sessionKey: key,
      filePath: "src/cache.ts",
      side: "new",
      lineNumber: 12,
      snippet: "const seen = new Set()",
      text: "Reuse the existing set.",
    });
    useDiffComments.getState().queueComments(key, [id]);
    const block =
      "- `src/cache.ts:12` (new)\n  > const seen = new Set()\n  Reuse the existing set.";
    useChat.getState().setDraft(key, block);
    mocks.prompt.mockRejectedValueOnce(new Error("pi exited"));

    const failed = await useChat.getState().send(key, block);

    expect(failed).toBe(false);
    expect(useDiffComments.getState().comments[id]).toBeDefined();
    expect(useDiffComments.getState().queued[key]).toEqual([id]);

    mocks.prompt.mockResolvedValueOnce(undefined);
    const sent = await useChat.getState().send(key, block);

    expect(sent).toBe(true);
    expect(useDiffComments.getState().comments[id]).toBeUndefined();
    expect(useDiffComments.getState().queued[key]).toBeUndefined();
  });

  it("sends a programmatic prompt without using the composer draft or attachments", async () => {
    mocks.startSession.mockResolvedValue(info("plan-1"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    const key = "plan-1";
    useChat.getState().setDraft(key, "keep this draft");
    useChat.getState().addAttachment(key, {
      id: "a1",
      kind: "text",
      name: "notes.txt",
      mimeType: "text/plain",
      text: "notes",
      size: 5,
    });
    mocks.prompt.mockResolvedValueOnce(undefined);

    const sent = await useChat.getState().sendProgrammatic(key, "/command");

    expect(sent).toBe(true);
    expect(mocks.prompt.mock.calls[0]![0].message).toBe("/command");
    const session = useChat.getState().sessions[key];
    expect(session?.draft).toBe("keep this draft");
    expect(session?.attachments).toHaveLength(1);
  });

  it("removes a temporary session after a failed start and allows a retry", async () => {
    mocks.startSession
      .mockRejectedValueOnce(new Error("pi failed"))
      .mockResolvedValueOnce(info("retry-1"));
    await expect(useChat.getState().startNew({ cwd: "/work", trusted: false })).rejects.toThrow(
      "pi failed",
    );
    expect(useChat.getState().sessions).toEqual({});
    expect(useChat.getState().activeKey).toBeNull();

    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    expect(useChat.getState().sessions["retry-1"]?.appId).toBe("retry-1");
  });

  it("removes a failed summary session and lets the user open it again", async () => {
    mocks.startSession
      .mockRejectedValueOnce(new Error("start failed"))
      .mockResolvedValueOnce(info("summary-1"));
    await expect(
      useChat.getState().openSummary({
        path: "/sessions/summary-1.jsonl",
        title: "Summary",
        cwd: "/work",
        trusted: false,
      }),
    ).rejects.toThrow("start failed");
    expect(useChat.getState().sessions).toEqual({});

    await useChat.getState().openSummary({
      path: "/sessions/summary-1.jsonl",
      title: "Summary",
      cwd: "/work",
      trusted: false,
    });
    expect(useChat.getState().sessions["summary-1"]?.appId).toBe("summary-1");
  });

  it("sends a text attachment without prompt text", async () => {
    mocks.startSession.mockResolvedValue(info("attach-1"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    const key = "attach-1";
    useChat.getState().addAttachment(key, {
      id: "a1",
      kind: "text",
      name: "notes.txt",
      mimeType: "text/plain",
      text: "notes",
      size: 5,
    });

    await useChat.getState().send(key, "");

    expect(mocks.prompt).toHaveBeenCalledTimes(1);
    expect(mocks.prompt.mock.calls[0]![0].message).toBe('<file name="notes.txt">\nnotes\n</file>');
    expect(useChat.getState().sessions[key]?.attachments).toHaveLength(0);
  });

  it("keeps a timestamp on completed messages", async () => {
    mocks.startSession.mockResolvedValue(info("time-1"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });

    useChat.getState().applyEvent({
      sessionId: "time-1",
      kind: "event",
      raw: {
        type: "message_end",
        message: { role: "user", content: "hello", timestamp: 1730000000000 },
      },
    });

    const item = transcriptOf("time-1")[0];
    expect(item?.kind).toBe("user");
    if (item?.kind === "user") {
      expect(item.timestamp).toBe(new Date(1730000000000).toISOString());
    }
  });

  it("keeps the context breakdown from the session transcript", async () => {
    mocks.startSession.mockResolvedValue(info("ctx-1"));
    mocks.readSession.mockResolvedValue({
      entries: [],
      name: "Session",
      context: { system: 100, tools: 200, skills: 50, project: 25 },
    });

    await useChat.getState().openSummary({
      path: "/sessions/ctx-1.jsonl",
      title: "Session",
      cwd: "/work",
      trusted: false,
    });

    expect(useChat.getState().sessions["ctx-1"]?.context).toEqual({
      system: 100,
      tools: 200,
      skills: 50,
      project: 25,
    });
  });

  it("refreshes the context breakdown on demand", async () => {
    mocks.startSession.mockResolvedValue(info("ctx-2"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    mocks.readSessionAt.mockResolvedValue({
      entries: [],
      name: "",
      context: { system: 1, tools: 2, skills: 3, project: 4 },
    });

    await useChat.getState().refreshContext("ctx-2");

    expect(useChat.getState().sessions["ctx-2"]?.context).toEqual({
      system: 1,
      tools: 2,
      skills: 3,
      project: 4,
    });
  });

  it("loads context stats when a session starts", async () => {
    mocks.startSession.mockResolvedValue(info("stats-1"));
    mocks.getStats.mockResolvedValue({
      contextUsage: { tokens: 12000, contextWindow: 200000, percent: 6 },
    });

    await useChat.getState().startNew({ cwd: "/work", trusted: false });

    await vi.waitFor(() => {
      expect(useChat.getState().sessions["stats-1"]?.stats?.contextUsage?.tokens).toBe(12000);
    });
    expect(mocks.getStats).toHaveBeenCalledWith("stats-1");
  });

  it("closes a process that finishes starting after its tab was closed", async () => {
    const start = Promise.withResolvers<SessionInfo>();
    mocks.startSession.mockReturnValue(start.promise);

    const opening = useChat.getState().startNew({ cwd: "/work", trusted: false });
    const tempKey = Object.keys(useChat.getState().sessions)[0]!;
    await useChat.getState().close(tempKey);
    start.resolve(info("late-1"));
    await opening;

    expect(mocks.closeSession).toHaveBeenCalledWith("late-1");
    expect(useChat.getState().sessions["late-1"]).toBeUndefined();
  });

  it("drops late events from a closed session", async () => {
    mocks.startSession.mockResolvedValue(info("closed-1"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    await useChat.getState().close("closed-1");
    useChat.getState().applyEvent({
      sessionId: "closed-1",
      kind: "status",
      status: "exited",
    });
    expect(useChat.getState().orphan["closed-1"]).toBeUndefined();
  });

  it("appends a background task notification from a live entry event", async () => {
    mocks.startSession.mockResolvedValue(info("notice-1"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });

    useChat.getState().applyEvent({
      sessionId: "notice-1",
      kind: "event",
      raw: {
        type: "entry_appended",
        entry: {
          id: "n1",
          type: "custom_message",
          customType: "background-task-notification",
          display: true,
          content:
            "<background-task-notification><task-name>Build</task-name><status>failed</status></background-task-notification>",
          details: { name: "Build", status: "failed" },
        },
      },
    });

    expect(transcriptOf("notice-1")[0]).toMatchObject({
      kind: "notification",
      name: "Build",
      status: "failed",
    });
  });

  it("keeps the viewed chat when another chat closes", async () => {
    mocks.startSession
      .mockResolvedValueOnce(info("one-1"))
      .mockResolvedValueOnce(info("two-1"))
      .mockResolvedValueOnce(info("three-1"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    useChat.getState().setActive("three-1");

    await useChat.getState().close("one-1");

    expect(useChat.getState().activeKey).toBe("three-1");
  });

  it("moves a pending draft to the new session path after start", async () => {
    vi.useFakeTimers();
    try {
      const start = Promise.withResolvers<SessionInfo>();
      mocks.startSession.mockReturnValue(start.promise);
      const opening = useChat.getState().startNew({ cwd: "/work", trusted: false });
      const tempKey = useChat.getState().activeKey!;
      useChat.getState().setDraft(tempKey, "draft to move");
      start.resolve(info("draft-1"));
      await opening;

      const session = useChat.getState().sessions["draft-1"]!;
      expect(session.draft).toBe("draft to move");
      expect(localStorage.getItem(draftKey(session))).toBe("draft to move");
      expect(localStorage.getItem(`pis:draft:${tempKey}`)).toBeNull();
      vi.advanceTimersByTime(350);
      expect(localStorage.getItem(`pis:draft:${tempKey}`)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves the draft key when fork and clearContext change the session path", async () => {
    mocks.startSession.mockResolvedValue(info("fork-1"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    useChat.getState().setDraft("fork-1", "keep draft");
    mocks.forkSession.mockResolvedValue({
      ...info("fork-1"),
      file: "/sessions/fork-2.jsonl",
      name: "Forked",
    });
    mocks.readSession.mockResolvedValue({ entries: [], name: "Forked" });

    await useChat.getState().fork("fork-1", "entry-1");
    const forked = useChat.getState().sessions["fork-1"]!;
    expect(forked.path).toBe("/sessions/fork-2.jsonl");
    expect(localStorage.getItem(draftKey(forked))).toBe("keep draft");
    expect(localStorage.getItem("pis:draft:/sessions/fork-1.jsonl")).toBeNull();

    mocks.clearSessionContext.mockResolvedValue({
      ...info("fork-1"),
      file: "/sessions/clear-1.jsonl",
    });
    mocks.readSessionAt.mockResolvedValue({ entries: [], name: "" });
    await useChat.getState().clearContext("fork-1");
    const cleared = useChat.getState().sessions["fork-1"]!;
    expect(cleared.path).toBe("/sessions/clear-1.jsonl");
    expect(localStorage.getItem(draftKey(cleared))).toBe("keep draft");
    expect(localStorage.getItem("pis:draft:/sessions/fork-2.jsonl")).toBeNull();
  });

  it("surfaces a saved transcript read failure instead of opening an empty chat", async () => {
    mocks.startSession.mockResolvedValue(info("read-fail"));
    mocks.readSession.mockRejectedValue(new Error("permission denied"));

    await useChat.getState().openSummary({
      path: "/sessions/read-fail.jsonl",
      title: "Saved",
      cwd: "/work",
      trusted: false,
    });

    const session = useChat.getState().sessions["read-fail"];
    expect(session?.entries).toEqual([]);
    expect(session?.status).toBe("error");
    expect(session?.error).toContain("permission denied");
    expect(useChat.getState().activeKey).toBe("read-fail");

    // A late ready event from the started process must not turn the failed
    // read into an empty ready chat.
    useChat.getState().applyEvent({
      sessionId: "read-fail",
      kind: "status",
      status: "ready",
    });
    expect(useChat.getState().sessions["read-fail"]?.status).toBe("error");
    expect(useChat.getState().sessions["read-fail"]?.error).toContain("permission denied");
  });

  it("settles live state when the session exits", async () => {
    mocks.startSession.mockResolvedValue(info("exit-live"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    seedLiveRun("exit-live");

    useChat.getState().applyEvent({
      sessionId: "exit-live",
      kind: "status",
      status: "exited",
      error: "pi exited",
    });

    const session = useChat.getState().sessions["exit-live"]!;
    expect(session.status).toBe("exited");
    expect(session.streaming).toBe(false);
    expect(session.live).toBeNull();
    expect(session.runs.c1).toMatchObject({ running: false, text: "file.ts" });
    expect(session.compacting).toBe(false);
    expect(session.retry).toBeUndefined();
    expect(session.queues).toEqual({ steering: [], followUp: [] });
    const assistant = transcriptOf("exit-live").find((item) => item.kind === "assistant");
    expect(
      assistant?.kind === "assistant" &&
        assistant.blocks.some((block) => block.kind === "text" && block.text === "partial output"),
    ).toBe(true);
  });

  it("settles live state when the spend cap stops the run", async () => {
    mocks.startSession.mockResolvedValue(info("cap-live"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    seedLiveRun("cap-live");

    useChat.getState().applyEvent({
      sessionId: "cap-live",
      kind: "status",
      status: "spend-cap",
    });

    const session = useChat.getState().sessions["cap-live"]!;
    expect(session.status).toBe("ready");
    expect(session.streaming).toBe(false);
    expect(session.error).toBe("spend cap reached");
    expect(session.live).toBeNull();
    expect(session.runs.c1).toMatchObject({ running: false, text: "file.ts" });
    expect(session.compacting).toBe(false);
    expect(session.retry).toBeUndefined();
    expect(session.queues).toEqual({ steering: [], followUp: [] });
    const assistant = transcriptOf("cap-live").find((item) => item.kind === "assistant");
    expect(
      assistant?.kind === "assistant" &&
        assistant.blocks.some((block) => block.kind === "text" && block.text === "partial output"),
    ).toBe(true);
  });

  it("dismisses a dialog without answering it", async () => {
    mocks.startSession.mockResolvedValue(info("dialog-1"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    useChat.getState().applyEvent({
      sessionId: "dialog-1",
      kind: "extension-ui",
      raw: {
        type: "extension_ui_request",
        id: "d1",
        method: "select",
        title: "Pick",
        options: ["A", "B"],
      },
    });
    expect(useChat.getState().sessions["dialog-1"]?.dialogs).toHaveLength(1);
    useChat.getState().dismissDialog("dialog-1", "d1");
    expect(useChat.getState().sessions["dialog-1"]?.dialogs).toHaveLength(0);
  });

  it("clears pending dialogs when the session exits", async () => {
    mocks.startSession.mockResolvedValue(info("exit-1"));
    await useChat.getState().startNew({ cwd: "/work", trusted: false });
    useChat.getState().applyEvent({
      sessionId: "exit-1",
      kind: "extension-ui",
      raw: {
        type: "extension_ui_request",
        id: "d1",
        method: "select",
        title: "Pick",
        options: ["A", "B"],
      },
    });
    expect(useChat.getState().sessions["exit-1"]?.dialogs).toHaveLength(1);
    useChat.getState().applyEvent({
      sessionId: "exit-1",
      kind: "status",
      status: "exited",
    });
    expect(useChat.getState().sessions["exit-1"]?.status).toBe("exited");
    expect(useChat.getState().sessions["exit-1"]?.dialogs).toHaveLength(0);
  });
});

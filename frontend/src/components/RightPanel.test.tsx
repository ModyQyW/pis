import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Hit, Status } from "../mygo";
import type { ChatSession } from "../store/chat";
import { RightPanel } from "./RightPanel";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const apiMocks = vi.hoisted(() => ({
  gitStatus: vi.fn<(workspace: string) => Promise<Status>>(),
  listFiles: vi.fn<(workspace: string, limit: number) => Promise<Hit[]>>(),
}));

vi.mock("../lib/api", () => ({ api: apiMocks }));
vi.mock("../lib/toast", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const workspace = { path: "/ws/a", name: "a", lastOpened: "2026-01-01T00:00:00Z" };

function makeSession(entries: number, streaming = false): ChatSession {
  return {
    key: "s1",
    appId: "s1",
    path: "/sessions/s1.jsonl",
    cwd: workspace.path,
    name: "Chat",
    entries: Array.from({ length: entries }, (_, i) => ({
      id: `e${i}`,
      type: "message",
      role: "user",
      message: { role: "user", content: "hi" },
    })),
    transcriptLoaded: true,
    live: null,
    runs: {},
    streaming,
    compacting: false,
    status: "ready",
    draft: "",
    models: [],
    thinkingLevels: [],
    autoCompaction: true,
    commands: [],
    queues: { steering: [], followUp: [] },
    attachments: [],
    dialogs: [],
    statuses: {},
    widgets: {},
    startedAt: 1,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  apiMocks.gitStatus.mockResolvedValue({
    isRepo: true,
    branch: "main",
    files: [],
  } as unknown as Status);
  apiMocks.listFiles.mockResolvedValue([]);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
});

async function flushTimers(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("RightPanel refresh behavior", () => {
  it("debounces entry refreshes, waits for settle, and loads files only on the Files tab", async () => {
    const renderPanel = async (session: ChatSession) => {
      await act(async () => {
        root.render(<RightPanel workspace={workspace} session={session} onClose={() => {}} />);
      });
    };

    await renderPanel(makeSession(0));
    expect(apiMocks.gitStatus).toHaveBeenCalledTimes(1);
    expect(apiMocks.listFiles).not.toHaveBeenCalled();

    // Entry changes while idle are debounced.
    await renderPanel(makeSession(1));
    expect(apiMocks.gitStatus).toHaveBeenCalledTimes(1);
    await flushTimers(399);
    expect(apiMocks.gitStatus).toHaveBeenCalledTimes(1);
    await flushTimers(1);
    expect(apiMocks.gitStatus).toHaveBeenCalledTimes(2);

    // Files load only after the Files tab is active.
    const filesTab = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Files"),
    );
    await act(async () => {
      filesTab?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(apiMocks.listFiles).toHaveBeenCalledTimes(1);

    // Streaming entries do not trigger refetches.
    await renderPanel(makeSession(2, true));
    await renderPanel(makeSession(3, true));
    await flushTimers(500);
    expect(apiMocks.gitStatus).toHaveBeenCalledTimes(2);
    expect(apiMocks.listFiles).toHaveBeenCalledTimes(1);

    // Settling refreshes both status and files once.
    await renderPanel(makeSession(3, false));
    await flushTimers(0);
    expect(apiMocks.gitStatus).toHaveBeenCalledTimes(3);
    expect(apiMocks.listFiles).toHaveBeenCalledTimes(2);
  });
});

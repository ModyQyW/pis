import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Attachment } from "../lib/pi-types";
import type { Bootstrap, Workspace } from "../lib/types";
import type { Info as TrustInfo, Summary } from "../mygo";
import { useChat } from "../store/chat";
import { useProjectSessions } from "./use-project-sessions";
import { useWorkspaceLifecycle, useWorkspaceSelection } from "./use-workspace-lifecycle";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const apiMocks = vi.hoisted(() => ({
  sessionPinned: vi.fn<() => Promise<string[]>>(),
  listSessionsPage:
    vi.fn<
      (
        cwd: string,
        offset: number,
        limit: number,
      ) => Promise<{ items: Summary[]; hasMore: boolean }>
    >(),
  workspaceTrust: vi.fn<(cwd: string) => Promise<TrustInfo>>(),
  setTrust: vi.fn<(cwd: string, decision: string) => Promise<void>>(),
  authReady: vi.fn<(cwd: string) => Promise<{ ready: boolean; error?: string }>>(),
  openProject: vi.fn<(cwd: string) => Promise<Workspace>>(),
  summarySession: vi.fn<(path: string) => Promise<Summary>>(),
  startSession: vi.fn(),
  closeSession: vi.fn(),
}));

const toastMocks = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: apiMocks,
}));

vi.mock("../lib/api-env", () => ({
  insideShell: false,
}));

vi.mock("../lib/toast", () => ({
  toast: toastMocks,
}));

function makeWorkspace(path: string, name = "demo"): Workspace {
  return { path, name, lastOpened: "2026-01-01T00:00:00Z" };
}

function makeSummary(path: string, title: string, cwd = "/ws/a"): Summary {
  return {
    path,
    id: path,
    title,
    cwd,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function makeBoot(ws: Workspace, compatible = true): Bootstrap {
  return {
    recents: [ws],
    pi: { compatible, error: compatible ? "" : "missing pi" },
    settings: {
      lastWorkspace: ws.path,
      onboardingDismissed: true,
      resumeAfterUpdate: false,
    },
  } as unknown as Bootstrap;
}

const initialChatState = useChat.getState();

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.sessionPinned.mockResolvedValue([]);
  apiMocks.listSessionsPage.mockResolvedValue({ items: [], hasMore: false });
  apiMocks.workspaceTrust.mockResolvedValue({
    path: "/ws/a",
    requiresTrust: false,
    decision: "trusted",
  } as TrustInfo);
  apiMocks.setTrust.mockResolvedValue(undefined);
  apiMocks.authReady.mockResolvedValue({ ready: true });
  apiMocks.openProject.mockImplementation(async (cwd) => makeWorkspace(cwd));
  useChat.setState(initialChatState, true);

  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  useChat.setState(initialChatState, true);
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe("useProjectSessions", () => {
  it("resolves an earlier undecided trust prompt when a second trust prompt opens", async () => {
    const wsA = makeWorkspace("/ws/a", "a");
    const wsB = makeWorkspace("/ws/b", "b");
    apiMocks.workspaceTrust.mockImplementation(
      async (path) =>
        ({
          path,
          requiresTrust: true,
          decision: "undecided",
        }) as TrustInfo,
    );

    const boot = makeBoot(wsA);
    let apiRef!: ReturnType<typeof useProjectSessions>;
    function Harness() {
      apiRef = useProjectSessions({ boot, selected: wsA });
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
    });

    let firstPromise!: Promise<{ decided: boolean; trusted: boolean }>;
    let secondPromise!: Promise<{ decided: boolean; trusted: boolean }>;

    await act(async () => {
      firstPromise = apiRef.ensureTrust(wsA);
    });
    await act(async () => {
      secondPromise = apiRef.ensureTrust(wsB);
    });

    await expect(firstPromise).resolves.toEqual({ decided: false, trusted: false });

    await act(async () => {
      await apiRef.chooseTrust(true);
    });

    await expect(secondPromise).resolves.toEqual({ decided: true, trusted: true });
    expect(apiMocks.setTrust).toHaveBeenCalledWith("/ws/b", "trusted");
  });

  it("retains existing project sessions on refresh error and deduplicates loadMoreSessions", async () => {
    const ws = makeWorkspace("/ws/a");
    apiMocks.listSessionsPage
      .mockResolvedValueOnce({
        items: [makeSummary("/s/1.jsonl", "One"), makeSummary("/s/2.jsonl", "Two")],
        hasMore: true,
      })
      .mockRejectedValueOnce(new Error("disk busy"))
      .mockResolvedValueOnce({
        items: [makeSummary("/s/2.jsonl", "Two"), makeSummary("/s/3.jsonl", "Three")],
        hasMore: false,
      });

    const boot = makeBoot(ws);
    let apiRef!: ReturnType<typeof useProjectSessions>;
    function Harness() {
      apiRef = useProjectSessions({ boot, selected: ws });
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
    });

    expect(apiRef.projectSessions[ws.path]?.map((s) => s.path)).toEqual([
      "/s/1.jsonl",
      "/s/2.jsonl",
    ]);
    expect(apiRef.sessionHasMore[ws.path]).toBe(true);

    await act(async () => {
      await apiRef.refreshProjectSessions();
    });

    expect(apiRef.projectSessions[ws.path]?.map((s) => s.path)).toEqual([
      "/s/1.jsonl",
      "/s/2.jsonl",
    ]);

    await act(async () => {
      await apiRef.loadMoreSessions(ws.path);
    });

    expect(apiRef.projectSessions[ws.path]?.map((s) => s.path)).toEqual([
      "/s/1.jsonl",
      "/s/2.jsonl",
      "/s/3.jsonl",
    ]);
    expect(apiRef.sessionHasMore[ws.path]).toBe(false);
  });
});

describe("useWorkspaceLifecycle", () => {
  it("guards ensureSession against loading sessions and migrates draft + attachments on startChat", async () => {
    const ws = makeWorkspace("/ws/a");
    const ensureTrust = vi.fn(async () => ({ decided: true, trusted: true }));
    const refreshProjectSessions = vi.fn(async () => {});
    const load = vi.fn(async () => {});

    const startNew = vi.fn(async () => "key-1");
    const setDraftStore = vi.fn();
    const addAttachment = vi.fn();
    const close = vi.fn(async () => {});

    useChat.setState({
      startNew,
      setDraft: setDraftStore,
      addAttachment,
      close,
      sessions: {},
      activeKey: null,
    });

    const sampleAttachment: Attachment = {
      id: "att-1",
      kind: "text",
      name: "note.txt",
      text: "hello",
      mimeType: "text/plain",
      size: 5,
    };

    const boot = makeBoot(ws);
    let lifecycle!: ReturnType<typeof useWorkspaceLifecycle>;
    let currentDraft = "";
    let currentAttachments: Attachment[] = [];

    function Harness() {
      const selection = useWorkspaceSelection({ boot, activeCwd: undefined });
      const [draft, setDraft] = useState("initial draft");
      const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([
        sampleAttachment,
      ]);
      currentDraft = draft;
      currentAttachments = pendingAttachments;
      lifecycle = useWorkspaceLifecycle({
        boot,
        selected: selection.selected ?? ws,
        setSelected: selection.setSelected,
        load,
        selectWorkspace: selection.selectWorkspace,
        ensureTrust,
        refreshProjectSessions,
        active: null,
        draft,
        setDraft,
        pendingAttachments,
        setPendingAttachments,
      });
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
    });

    // While active session is loading, ensureSession must not start a duplicate session.
    useChat.setState({
      activeKey: "loading-key",
      sessions: {
        "loading-key": {
          key: "loading-key",
          appId: null,
          status: "loading",
          cwd: ws.path,
        } as never,
      },
    });
    await expect(lifecycle.ensureSession()).resolves.toBeNull();
    expect(startNew).not.toHaveBeenCalled();

    // When active session is dead/error without appId, ensureSession closes it and starts fresh.
    useChat.setState({
      activeKey: "err-key",
      sessions: {
        "err-key": {
          key: "err-key",
          appId: null,
          status: "error",
          cwd: ws.path,
        } as never,
      },
    });

    let startedKey: string | null = null;
    await act(async () => {
      startedKey = await lifecycle.ensureSession();
    });
    expect(close).toHaveBeenCalledWith("err-key");
    expect(startedKey).toBe("key-1");
    expect(addAttachment).toHaveBeenCalledWith("key-1", sampleAttachment);
    expect(currentAttachments).toEqual([]);
    // ensureSession calls startChat(selected, true) so composer draft stays until submitted.
    expect(currentDraft).toBe("initial draft");

    // Direct handleNewChatIn(ws) moves the draft into the new session and clears local draft.
    await act(async () => {
      await lifecycle.handleNewChatIn(ws);
    });
    expect(setDraftStore).toHaveBeenCalledWith("key-1", "initial draft");
    expect(currentDraft).toBe("");
  });

  it("aborts handleNewChatIn when the user cancels the trust dialog", async () => {
    const ws = makeWorkspace("/ws/a");
    const ensureTrust = vi.fn(async () => ({ decided: false, trusted: false }));
    const startNew = vi.fn(async () => "key-should-not-run");
    useChat.setState({ startNew, sessions: {}, activeKey: null });

    const boot = makeBoot(ws);
    let lifecycle!: ReturnType<typeof useWorkspaceLifecycle>;
    function Harness() {
      const selection = useWorkspaceSelection({ boot, activeCwd: undefined });
      const [draft, setDraft] = useState("");
      const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
      lifecycle = useWorkspaceLifecycle({
        boot,
        selected: ws,
        setSelected: selection.setSelected,
        load: async () => {},
        selectWorkspace: selection.selectWorkspace,
        ensureTrust,
        refreshProjectSessions: async () => {},
        active: null,
        draft,
        setDraft,
        pendingAttachments,
        setPendingAttachments,
      });
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
    });

    await act(async () => {
      await lifecycle.handleNewChatIn(ws);
    });
    expect(startNew).not.toHaveBeenCalled();
  });
});

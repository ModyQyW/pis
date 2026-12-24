import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { api } from "../lib/api";
import { insideShell } from "../lib/api-env";
import { t } from "../lib/i18n";
import type { Attachment } from "../lib/pi-types";
import { toast } from "../lib/toast";
import type { Bootstrap, Workspace } from "../lib/types";
import type { Summary } from "../mygo";
import { LAST_SESSION_KEY, useChat, type ChatSession } from "../store/chat";
import type { TrustChoice } from "./use-project-sessions";

/**
 * Manage the selected workspace and derive the visible workspace from the active session.
 */
export function useWorkspaceSelection({
  boot,
  activeCwd,
}: {
  boot: Bootstrap | null;
  activeCwd?: string;
}) {
  const [selected, setSelected] = useState<Workspace | null>(null);
  const displayWorkspace = useMemo(() => {
    if (!activeCwd) return selected;
    return (
      boot?.recents.find((r) => r.path === activeCwd) ??
      (selected?.path === activeCwd
        ? selected
        : {
            path: activeCwd,
            name: activeCwd.split("/").pop() ?? activeCwd,
            lastOpened: new Date().toISOString(),
          })
    );
  }, [activeCwd, boot?.recents, selected]);

  useEffect(() => {
    if (!activeCwd) return;
    setSelected((current) => {
      if (current?.path === activeCwd) return current;
      return (
        boot?.recents.find((project) => project.path === activeCwd) ?? {
          path: activeCwd,
          name: activeCwd.split("/").pop() ?? activeCwd,
          lastOpened: new Date().toISOString(),
        }
      );
    });
  }, [activeCwd, boot?.recents]);

  const selectWorkspace = useCallback((ws: Workspace) => {
    const open = Object.values(useChat.getState().sessions).find(
      (session) => session.cwd === ws.path,
    );
    useChat.getState().setActive(open?.key ?? null);
    setSelected(ws);
  }, []);

  return { selected, setSelected, displayWorkspace, selectWorkspace };
}

export type WorkspaceLifecycle = {
  syncWorkspace: (ws: Workspace) => Promise<boolean>;
  ensureSession: () => Promise<string | null>;
  handleNewChatIn: (ws: Workspace) => Promise<void>;
  handleRemoveProject: (ws: Workspace) => Promise<void>;
  handleOpenProject: () => Promise<void>;
  handleNewChat: () => Promise<void>;
  handleOpenPath: (path: string) => Promise<void>;
  handleOpenSummary: (summary: Summary) => Promise<void>;
  submit: () => Promise<void>;
  stop: () => void;
};

/**
 * Manage chat startup, session restore, and prompt submission for a workspace.
 */
export function useWorkspaceLifecycle({
  boot,
  selected,
  setSelected,
  load,
  selectWorkspace,
  ensureTrust,
  refreshProjectSessions,
  active,
  draft,
  setDraft,
  pendingAttachments,
  setPendingAttachments,
}: {
  boot: Bootstrap | null;
  selected: Workspace | null;
  setSelected: Dispatch<SetStateAction<Workspace | null>>;
  load: () => Promise<void>;
  selectWorkspace: (ws: Workspace) => void;
  ensureTrust: (ws: Workspace | null) => Promise<TrustChoice>;
  refreshProjectSessions: () => Promise<void>;
  active: ChatSession | null;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  pendingAttachments: Attachment[];
  setPendingAttachments: Dispatch<SetStateAction<Attachment[]>>;
}): WorkspaceLifecycle {
  const syncWorkspace = useCallback(
    async (ws: Workspace) => {
      try {
        await api.openProject(ws.path);
        await load();
        return true;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    [load],
  );

  // Development deep link lets `mygo dev` open a real session for QA.
  const restoredLast = useRef(false);
  useEffect(() => {
    if (!boot || !insideShell) return;
    const params = new URLSearchParams(window.location.search);
    const path = params.get("session");
    const prompt = params.get("prompt");
    if (!path && !prompt) return;
    if (path) restoredLast.current = true;
    history.replaceState(null, "", window.location.pathname);
    if (!path) return;
    void (async () => {
      const summary = await api.summarySession(path);
      if (!summary.path) return;
      const ws = boot.recents.find((r) => r.path === summary.cwd) ?? {
        path: summary.cwd,
        name: summary.cwd.split("/").pop() ?? summary.cwd,
        lastOpened: new Date().toISOString(),
      };
      if (boot.settings.lastWorkspace !== ws.path) await syncWorkspace(ws);
      setSelected(ws);
      await useChat.getState().openSummary({
        path: summary.path,
        title: summary.title,
        cwd: summary.cwd,
        trusted: false,
      });
      if (prompt) {
        const key = useChat.getState().activeKey;
        if (key) await useChat.getState().sendProgrammatic(key, prompt);
      }
    })().catch((err) => toast.error(err instanceof Error ? err.message : String(err)));
  }, [boot, setSelected, syncWorkspace]);

  // Launch restore runs once so enabling the setting later does not open an old chat.
  useEffect(() => {
    if (!boot || !insideShell || restoredLast.current) return;
    restoredLast.current = true;
    if (!boot.settings.resumeAfterUpdate) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("session")) return;
    let last = "";
    try {
      last = localStorage.getItem(LAST_SESSION_KEY) ?? "";
    } catch {
      return;
    }
    if (!last) return;
    void (async () => {
      try {
        const summary = await api.summarySession(last);
        if (!summary.path) return;
        const ws: Workspace = boot.recents.find((r) => r.path === summary.cwd) ?? {
          path: summary.cwd,
          name: summary.cwd.split("/").pop() ?? summary.cwd,
          lastOpened: new Date().toISOString(),
        };
        const choice = await ensureTrust(ws);
        if (!choice.decided) return;
        if (boot.settings.lastWorkspace !== ws.path && !(await syncWorkspace(ws))) return;
        setSelected(ws);
        await useChat.getState().openSummary({
          path: summary.path,
          title: summary.title,
          cwd: summary.cwd,
          trusted: choice.trusted,
        });
        void refreshProjectSessions();
      } catch {
        try {
          localStorage.removeItem(LAST_SESSION_KEY);
        } catch {
          // Ignore storage removal errors.
        }
      }
    })();
  }, [boot, ensureTrust, refreshProjectSessions, setSelected, syncWorkspace]);

  const piReady = useCallback(() => {
    if (boot?.pi.compatible) return true;
    toast.error(t("pi is not ready"), {
      description: boot?.pi.error ?? t("Open Settings to locate a supported pi."),
    });
    return false;
  }, [boot?.pi.compatible, boot?.pi.error]);

  const startInFlight = useRef<Promise<string | null> | null>(null);
  const submittingRef = useRef(false);

  const startChat = useCallback(
    (ws: Workspace, preserveDraft = false): Promise<string | null> => {
      if (startInFlight.current) return startInFlight.current;
      const activeBefore = useChat.getState().activeKey;
      let run: Promise<string | null> | null = null;
      run = (async () => {
        try {
          const choice = await ensureTrust(ws);
          if (!choice.decided) return null;
          if (boot?.settings.lastWorkspace !== ws.path && !(await syncWorkspace(ws))) {
            return null;
          }
          setSelected(ws);
          // Another flow may have opened a session while trust or workspace awaited.
          const currentKey = useChat.getState().activeKey;
          if (currentKey && currentKey !== activeBefore) {
            const current = useChat.getState().sessions[currentKey];
            if (current?.appId) return current.key;
          }
          let key: string | null;
          try {
            key = await useChat.getState().startNew({ cwd: ws.path, trusted: choice.trusted });
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
            return null;
          }
          if (!key) return null;
          if (!preserveDraft) {
            if (draft) useChat.getState().setDraft(key, draft);
            setDraft("");
          }
          if (pendingAttachments.length > 0) {
            for (const attachment of pendingAttachments) {
              useChat.getState().addAttachment(key, attachment);
            }
            setPendingAttachments([]);
          }
          void refreshProjectSessions();
          return key;
        } finally {
          if (startInFlight.current === run) startInFlight.current = null;
        }
      })();
      startInFlight.current = run;
      return run;
    },
    [
      boot?.settings.lastWorkspace,
      draft,
      ensureTrust,
      pendingAttachments,
      refreshProjectSessions,
      setDraft,
      setPendingAttachments,
      setSelected,
      syncWorkspace,
    ],
  );

  const ensureSession = useCallback(async () => {
    if (startInFlight.current) return startInFlight.current;
    const existing = useChat.getState().activeKey;
    if (existing) {
      const session = useChat.getState().sessions[existing];
      if (session?.appId) return existing;
      if (session?.status === "loading") return null;
      await useChat.getState().close(existing);
    }
    if (!piReady()) return null;
    if (!selected) {
      toast.error(t("Open a project first"));
      return null;
    }
    return startChat(selected, true);
  }, [piReady, selected, startChat]);

  const handleNewChatIn = useCallback(
    async (ws: Workspace) => {
      if (!piReady()) return;
      await startChat(ws);
    },
    [piReady, startChat],
  );

  const handleRemoveProject = useCallback(
    async (ws: Workspace) => {
      try {
        const live = Object.values(useChat.getState().sessions).filter(
          (session) => session.cwd === ws.path,
        );
        await Promise.all(live.map((session) => useChat.getState().close(session.key)));
        try {
          const last = localStorage.getItem(LAST_SESSION_KEY);
          if (last) {
            const summary = await api.summarySession(last);
            if (summary.path && summary.cwd === ws.path) localStorage.removeItem(LAST_SESSION_KEY);
          }
        } catch {
          // The restore path drops sessions it cannot read.
        }
        await api.removeRecent(ws.path);
        setSelected((current) => (current?.path === ws.path ? null : current));
        await load();
        toast.success(t("Removed {name}", { name: ws.name }));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    },
    [load, setSelected],
  );

  const handleOpenProject = useCallback(async () => {
    try {
      const ws = await api.chooseProject();
      if (!ws) return;
      toast.success(t("Opened {name}", { name: ws.name }));
      await load();
      selectWorkspace(ws);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, [load, selectWorkspace]);

  const handleNewChat = useCallback(async () => {
    if (!piReady()) return;
    if (!selected) {
      await handleOpenProject();
      return;
    }
    await startChat(selected);
  }, [handleOpenProject, piReady, selected, startChat]);

  const handleOpenPath = useCallback(
    async (path: string) => {
      try {
        const ws = await api.openProject(path);
        toast.success(t("Opened {name}", { name: ws.name }));
        await load();
        selectWorkspace(ws);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    },
    [load, selectWorkspace],
  );

  const handleOpenSummary = useCallback(
    async (summary: Summary) => {
      if (!selected) return;
      const cwd = summary.cwd || selected.path;
      const ws =
        boot?.recents.find((item) => item.path === cwd) ??
        ({
          path: cwd,
          name: cwd.split("/").pop() ?? cwd,
          lastOpened: new Date().toISOString(),
        } satisfies Workspace);
      const choice = await ensureTrust(ws);
      if (!choice.decided) return;
      if (boot?.settings.lastWorkspace !== ws.path && !(await syncWorkspace(ws))) {
        return;
      }
      setSelected(ws);
      try {
        await useChat.getState().openSummary({
          path: summary.path,
          title: summary.title,
          cwd,
          trusted: choice.trusted,
        });
        setPendingAttachments([]);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    },
    [
      boot?.recents,
      boot?.settings.lastWorkspace,
      ensureTrust,
      selected,
      setPendingAttachments,
      setSelected,
      syncWorkspace,
    ],
  );

  const submit = useCallback(async () => {
    if (submittingRef.current) return;
    const text = active ? active.draft : draft;
    const hasAttachments = active ? active.attachments.length > 0 : pendingAttachments.length > 0;
    if (!text.trim() && !hasAttachments) return;
    if (!piReady()) return;
    if (!selected) {
      toast.error(t("Open a project first"));
      return;
    }
    submittingRef.current = true;
    try {
      let key = useChat.getState().activeKey;
      if (!key || !useChat.getState().sessions[key]?.appId) {
        key = await ensureSession();
        if (!key) return;
        if (!useChat.getState().sessions[key]?.appId) return;
        if (text) useChat.getState().setDraft(key, text);
        if (!active) setDraft("");
      }
      const sent = await useChat.getState().send(key, text);
      if (sent) {
        setPendingAttachments([]);
      } else {
        const failure = useChat.getState().sessions[key]?.error;
        if (failure) toast.error(failure);
      }
      void refreshProjectSessions();
    } finally {
      submittingRef.current = false;
    }
  }, [
    active,
    draft,
    ensureSession,
    pendingAttachments,
    piReady,
    refreshProjectSessions,
    selected,
    setDraft,
    setPendingAttachments,
  ]);

  const stop = useCallback(() => {
    const key = useChat.getState().activeKey;
    if (key) void useChat.getState().stop(key);
  }, []);

  return {
    syncWorkspace,
    ensureSession,
    handleNewChatIn,
    handleRemoveProject,
    handleOpenProject,
    handleNewChat,
    handleOpenPath,
    handleOpenSummary,
    submit,
    stop,
  };
}

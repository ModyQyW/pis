import { useCallback, type Dispatch, type SetStateAction } from "react";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";
import type { Workspace } from "../lib/types";
import type { Summary } from "../mygo";
import { useChat } from "../store/chat";

export function useSessionActions({
  selected,
  refreshProjectSessions,
  openSummary,
  setPinnedPaths,
}: {
  selected: Workspace | null;
  refreshProjectSessions: () => Promise<void>;
  openSummary: (summary: Summary) => Promise<void>;
  setPinnedPaths: Dispatch<SetStateAction<Set<string>>>;
}) {
  const handleCompact = useCallback(async () => {
    const id = useChat.getState().activeSession()?.appId;
    if (!id) {
      toast(t("No live session to compact"));
      return;
    }
    try {
      await api.compactSession(id);
      toast.success(t("Context compacted"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("Compaction failed"));
    }
  }, []);

  const handleCompactFocus = useCallback(async (focus: string) => {
    const id = useChat.getState().activeSession()?.appId;
    if (!id) {
      toast(t("No live session to compact"));
      return;
    }
    try {
      await api.compactSession(id, focus);
      toast.success(t("Context compacted"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("Compaction failed"));
      throw err;
    }
  }, []);

  const handleHandoff = useCallback(async (focus: string) => {
    const session = useChat.getState().activeSession();
    if (!session?.appId) {
      toast(t("Open a live session first"));
      return;
    }
    try {
      await api.prompt({
        sessionId: session.appId,
        message: focus ? `/pis-handoff ${focus}` : "/pis-handoff",
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      throw err;
    }
  }, []);

  const handleShake = useCallback(async (mode: "elide" | "images" | "thinking") => {
    const session = useChat.getState().activeSession();
    if (!session?.appId) {
      toast(t("Open a live session first"));
      return;
    }
    try {
      await api.prompt({ sessionId: session.appId, message: `/pis-shake ${mode}` });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      throw err;
    }
  }, []);

  const handlePack = useCallback(async () => {
    const session = useChat.getState().activeSession();
    if (!session?.path) {
      toast(t("Open a saved session before packing"));
      return;
    }
    try {
      const dest = await api.packSession(session.path);
      if (dest) toast.success(t("Session packed"), { description: dest });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleRedact = useCallback(async () => {
    const session = useChat.getState().activeSession();
    if (!session?.path) {
      toast(t("Open a saved session before redacting"));
      return;
    }
    try {
      const dest = await api.redactSession(session.path);
      toast.success(t("Redacted copy written"), { description: dest });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleClone = useCallback(async () => {
    const key = useChat.getState().activeKey;
    if (!key) return;
    try {
      await useChat.getState().clone(key);
      toast.success(t("Branch cloned"));
      void refreshProjectSessions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, [refreshProjectSessions]);

  const handleClearContext = useCallback(async () => {
    const key = useChat.getState().activeKey;
    if (!key) return;
    try {
      await useChat.getState().clearContext(key);
      toast.success(t("Context cleared"));
      void refreshProjectSessions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, [refreshProjectSessions]);

  const handleTogglePin = useCallback(async (path: string, pinned: boolean) => {
    try {
      await api.setSessionPinned(path, pinned);
      setPinnedPaths((current) => {
        const next = new Set(current);
        if (pinned) next.add(path);
        else next.delete(path);
        return next;
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleNavigate = useCallback(async (entryId: string, summarize: boolean) => {
    const key = useChat.getState().activeKey;
    if (!key) return;
    try {
      await useChat.getState().navigateTree(key, entryId, summarize);
      toast.success(t("Moved to that point in the session"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      throw err;
    }
  }, []);

  const handleFork = useCallback(
    async (entryId: string) => {
      const key = useChat.getState().activeKey;
      if (!key) return;
      try {
        await useChat.getState().fork(key, entryId);
        toast.success(t("Forked into a new session"));
        void refreshProjectSessions();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    },
    [refreshProjectSessions],
  );

  const handleRename = useCallback(
    async (name: string) => {
      const key = useChat.getState().activeKey;
      if (!key) return;
      try {
        await useChat.getState().rename(key, name);
        toast.success(t("Session renamed"));
        void refreshProjectSessions();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
        throw err;
      }
    },
    [refreshProjectSessions],
  );

  const handleExport = useCallback(async () => {
    const s = useChat.getState().activeSession();
    if (!s?.path) {
      toast(t("Open a session before exporting"));
      return;
    }
    try {
      const path = await api.exportSession(s.path);
      toast.success(t("Session exported"), { description: path });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleReveal = useCallback(async () => {
    const s = useChat.getState().activeSession();
    if (!s?.path) return;
    try {
      await api.revealSession(s.path);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleImportSession = useCallback(async () => {
    if (!selected) {
      toast(t("Open a project first"));
      return;
    }
    try {
      const path = await api.importSession(selected.path);
      if (!path) return;
      toast.success(t("Session imported"));
      await refreshProjectSessions();
      const summary = await api.summarySession(path);
      await openSummary(summary);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, [openSummary, refreshProjectSessions, selected]);

  const handleUnpackSession = useCallback(async () => {
    if (!selected) {
      toast(t("Open a project first"));
      return;
    }
    try {
      const path = await api.unpackSession(selected.path);
      if (!path) return;
      toast.success(t("Session unpacked"));
      await refreshProjectSessions();
      const summary = await api.summarySession(path);
      await openSummary(summary);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, [openSummary, refreshProjectSessions, selected]);

  const handleCollectSessions = useCallback(async () => {
    if (!selected) return;
    try {
      const moved = await api.collectSessions(selected.path, 30);
      toast.success(
        t(moved.length === 1 ? "Archived {count} session" : "Archived {count} sessions", {
          count: moved.length,
        }),
      );
      await refreshProjectSessions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, [refreshProjectSessions, selected]);

  return {
    handleCompact,
    handleCompactFocus,
    handleHandoff,
    handleShake,
    handlePack,
    handleRedact,
    handleClone,
    handleClearContext,
    handleTogglePin,
    handleNavigate,
    handleFork,
    handleRename,
    handleExport,
    handleReveal,
    handleImportSession,
    handleUnpackSession,
    handleCollectSessions,
  };
}

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { api } from "../lib/api";
import { insideShell } from "../lib/api-env";
import { t } from "../lib/i18n";
import { actionForEvent, type BindingAction } from "../lib/keybindings";
import { toast } from "../lib/toast";
import type { Bootstrap, MenuCommand } from "../lib/types";
import { useChat } from "../store/chat";

const OVERLAY_SELECTOR =
  '[data-slot="dialog-popup"], [role="dialog"][aria-modal="true"], [role="menu"]';

function overlayOpen(): boolean {
  return document.querySelector(OVERLAY_SELECTOR) !== null;
}

/**
 * Subscribe to native shell events, global shortcuts, updates, notifications,
 * and first-run pi configuration inspection.
 */
export function useShellCommands({
  boot,
  setBoot,
  bindings,
  activeKey,
  selectedPath,
  sessionRunSignature,
  handleNewChat,
  handleOpenProject,
  handleCompact,
  handleExport,
  handleReveal,
  stop,
  toggleSidebar,
  toggleRight,
  setSettingsOpen,
  setPaletteOpen,
  setTreeOpen,
  setRenameOpen,
  setModelPickerOpen,
  setPiConfigOpen,
}: {
  boot: Bootstrap | null;
  setBoot: Dispatch<SetStateAction<Bootstrap | null>>;
  bindings: Record<BindingAction, string>;
  activeKey: string | null;
  selectedPath?: string;
  sessionRunSignature: string;
  handleNewChat: () => Promise<void>;
  handleOpenProject: () => Promise<void>;
  handleCompact: () => Promise<void>;
  handleExport: () => Promise<void>;
  handleReveal: () => Promise<void>;
  stop: () => void;
  toggleSidebar: () => void;
  toggleRight: () => void;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setPaletteOpen: Dispatch<SetStateAction<boolean>>;
  setTreeOpen: Dispatch<SetStateAction<boolean>>;
  setRenameOpen: Dispatch<SetStateAction<boolean>>;
  setModelPickerOpen: Dispatch<SetStateAction<boolean>>;
  setPiConfigOpen: Dispatch<SetStateAction<boolean>>;
}) {
  const [updateReady, setUpdateReady] = useState(false);
  const [updateBlocked, setUpdateBlocked] = useState(false);
  const [restartingUpdate, setRestartingUpdate] = useState(false);
  const piConfigChecked = useRef(false);
  const busySessions = useRef<Record<string, boolean>>({});

  useEffect(() => {
    return api.onAgentEvent((ev) => useChat.getState().applyEvent(ev));
  }, []);

  // Review pi configuration once per app session when it changed since confirmation.
  useEffect(() => {
    if (!boot || !insideShell || boot.pi.checking || !boot.pi.compatible) return;
    if (piConfigChecked.current) return;
    piConfigChecked.current = true;
    void api
      .piConfigInspect(selectedPath ?? "")
      .then((snap) => {
        // Skip the prompt when the configuration is empty.
        const empty =
          !snap.defaults.provider &&
          !snap.defaults.model &&
          !snap.defaults.thinking &&
          snap.providers.length === 0 &&
          snap.skills.length === 0 &&
          snap.extensions.length === 0 &&
          snap.packages.length === 0 &&
          snap.mcp.every((server) => server.source !== "user");
        if (!empty && snap.fingerprint !== (boot.settings.piConfigHash ?? "")) {
          setPiConfigOpen(true);
        }
      })
      .catch(() => {});
  }, [boot, selectedPath, setPiConfigOpen]);

  // Listen for staged updater state changes after startup.
  useEffect(() => {
    if (!boot) return;
    let alive = true;
    const apply = (status: { ready: boolean; blocked: boolean } | null) => {
      if (!alive) return;
      setUpdateReady(status?.ready ?? false);
      setUpdateBlocked(status?.blocked ?? false);
    };
    void api
      .updateStatus()
      .then(apply)
      .catch(() => {});
    return api.onUpdateStatus((status) => apply(status));
  }, [boot]);

  const restartToUpdate = useCallback(async () => {
    if (restartingUpdate || updateBlocked) return;
    setRestartingUpdate(true);
    try {
      await api.restartToUpdate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setRestartingUpdate(false);
    }
  }, [restartingUpdate, updateBlocked]);

  useEffect(() => {
    const enabled = Boolean(boot?.settings.notifications);
    const next: Record<string, boolean> = {};
    for (const session of Object.values(useChat.getState().sessions)) {
      const busy = session.streaming;
      next[session.key] = busy;
      const wasBusy = busySessions.current[session.key];
      if (enabled && wasBusy && !busy && session.status === "ready" && !document.hasFocus()) {
        void api
          .notify(
            session.key,
            session.name || "PiS",
            session.error ? t("Run failed") : t("Run finished"),
          )
          .catch(() => {});
      }
    }
    busySessions.current = next;
  }, [sessionRunSignature, boot?.settings.notifications]);

  const runMenu = useCallback(
    (command: MenuCommand["command"]) => {
      if (overlayOpen()) return;
      switch (command) {
        case "newChat":
          void handleNewChat();
          break;
        case "openProject":
          void handleOpenProject();
          break;
        case "settings":
          setSettingsOpen(true);
          break;
        case "commandPalette":
          setPaletteOpen(true);
          break;
        case "toggleSidebar":
          toggleSidebar();
          break;
        case "toggleChanges":
          toggleRight();
          break;
        case "stop":
          stop();
          break;
        case "closeSession":
          if (activeKey) void useChat.getState().close(activeKey);
          break;
        case "compact":
          void handleCompact();
          break;
        case "sessionTree":
          setTreeOpen(true);
          break;
        case "renameSession":
          setRenameOpen(true);
          break;
        case "exportHtml":
          void handleExport();
          break;
        case "revealSession":
          void handleReveal();
          break;
        case "modelPicker":
          setModelPickerOpen(true);
          break;
        default:
          toast(t("Unhandled menu command: {command}", { command }));
      }
    },
    [
      activeKey,
      handleCompact,
      handleExport,
      handleNewChat,
      handleOpenProject,
      handleReveal,
      setModelPickerOpen,
      setPaletteOpen,
      setRenameOpen,
      setSettingsOpen,
      setTreeOpen,
      stop,
      toggleRight,
      toggleSidebar,
    ],
  );

  const runMenuRef = useRef(runMenu);
  runMenuRef.current = runMenu;

  useEffect(() => {
    const offMenu = api.onMenuCommand((p) => runMenuRef.current(p.command));
    const offPi = api.onPiStatus((pi) => setBoot((b) => (b ? { ...b, pi } : b)));
    return () => {
      offMenu();
      offPi();
    };
  }, [setBoot]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.defaultPrevented) return;
        if (overlayOpen()) return;
        const session = useChat.getState().activeSession();
        if (!session?.dialogs.length && session?.streaming) {
          e.preventDefault();
          stop();
        }
        return;
      }
      if (overlayOpen()) return;
      const action = actionForEvent(e, bindings);
      if (!action) return;
      const target = e.target as HTMLElement | null;
      const editable =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (editable && !e.metaKey && !e.ctrlKey && !e.altKey) return;
      e.preventDefault();
      if (action === "commandPalette") setPaletteOpen(true);
      else if (action === "toggleSidebar") toggleSidebar();
      else if (action === "toggleRight") toggleRight();
      else if (action === "sessionTree") setTreeOpen(true);
      else if (action === "compact") void handleCompact();
      else if (action === "modelPicker") setModelPickerOpen(true);
      else if (action === "settings") setSettingsOpen(true);
      else if (action === "newChat") void handleNewChat();
      else if (action === "openProject") void handleOpenProject();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    bindings,
    handleCompact,
    handleNewChat,
    handleOpenProject,
    setModelPickerOpen,
    setPaletteOpen,
    setSettingsOpen,
    setTreeOpen,
    stop,
    toggleRight,
    toggleSidebar,
  ]);

  return { updateReady, updateBlocked, restartToUpdate };
}

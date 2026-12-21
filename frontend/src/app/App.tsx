import {
  AlertCircle,
  Clock,
  Copy,
  Eraser,
  FileUp,
  FolderOpen,
  FolderGit2,
  FolderPlus,
  GitBranch,
  HelpCircle,
  LogIn,
  Minimize2,
  PanelLeft,
  Palette as PaletteIcon,
  PanelRight,
  Pencil,
  Plus,
  RefreshCw,
  Scissors,
  Server,
  Settings2,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Toaster, toast } from "../lib/toast";

import { BrandMark } from "../components/BrandMark";
import { CollabDialog } from "../components/CollabDialog";
import { CommandPalette, type PaletteAction } from "../components/CommandPalette";
import { CompactDialog, type CompactMode } from "../components/CompactDialog";
import { Composer } from "../components/Composer";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { OnboardingChecklist } from "../components/OnboardingChecklist";
import { DialogDock } from "../components/DialogDock";
import { EmptyState } from "../components/EmptyState";
import { ExtensionStatusRail } from "../components/ExtensionStatusRail";
import { FilePreviewDialog } from "../components/FilePreviewDialog";
import { MCPDialog } from "../components/MCPDialog";
import { ModelPickerDialog } from "../components/ModelPickerDialog";
import { PiConfigDialog } from "../components/PiConfigDialog";
import { PlanReviewDialog } from "../components/PlanReviewDialog";
import { RenameDialog } from "../components/RenameDialog";
import { RightPanel } from "../components/RightPanel";
import { SessionActions } from "../components/SessionActions";
import { SessionTranscript } from "../components/SessionTranscript";
import { ScheduleDialog } from "../components/ScheduleDialog";
import { SecurityDialog } from "../components/SecurityDialog";
import { SessionTreeDialog } from "../components/SessionTreeDialog";
import { SettingsDialog } from "../components/SettingsDialog";
import { TrustDialog } from "../components/TrustDialog";
import { VibeDialog } from "../components/VibeDialog";
import { WebPreviewDialog } from "../components/WebPreviewDialog";
import { WorkspaceRootsDialog } from "../components/WorkspaceRootsDialog";
import { CheckpointsDialog } from "../components/CheckpointsDialog";
import { WorktreeDialog } from "../components/WorktreeDialog";
import { Sidebar } from "../components/Sidebar";
import { TopBar } from "../components/TopBar";
import { Button } from "../components/ui/button";
import { api, insideShell } from "../lib/api";
import { setLocale, t } from "../lib/i18n";
import { actionForEvent, effectiveBindings, formatCombo } from "../lib/keybindings";
import { speakText } from "../lib/voice";
import { indexEntries, withLive } from "../lib/transcript";
import type { AuthStatus, Info as TrustInfo, Summary } from "../mygo";
import { LAST_SESSION_KEY, useChat } from "../store/chat";
import type { Attachment } from "../lib/pi-types";
import {
  paletteOf,
  type Bootstrap,
  type MenuCommand,
  type Palette,
  type Theme,
  type Workspace,
} from "../lib/types";

const LoginDialog = lazy(() =>
  import("../components/LoginDialog").then((m) => ({ default: m.LoginDialog })),
);

export function App() {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [selected, setSelected] = useState<Workspace | null>(null);
  const [projectSessions, setProjectSessions] = useState<Record<string, Summary[]>>({});
  const [sessionHasMore, setSessionHasMore] = useState<Record<string, boolean>>({});
  const [vibeOpen, setVibeOpen] = useState(false);
  const [collabOpen, setCollabOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [rootsOpen, setRootsOpen] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authChecking, setAuthChecking] = useState(false);
  const [draft, setDraft] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [theme, setTheme] = useState<Theme>("system");
  const [colorPalette, setColorPalette] = useState<Palette>("amber");
  const [effectiveSendOnEnter, setEffectiveSendOnEnter] = useState<boolean | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(
    () => typeof window === "undefined" || !window.matchMedia("(max-width: 900px)").matches,
  );
  const [rightOpen, setRightOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mcpOpen, setMCPOpen] = useState(false);
  const [piConfigOpen, setPiConfigOpen] = useState(false);
  const [piConfigHash, setPiConfigHash] = useState("");
  const [updateReady, setUpdateReady] = useState(false);
  const piConfigChecked = useRef(false);
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  const [checkpointsOpen, setCheckpointsOpen] = useState(false);
  const [treeOpen, setTreeOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [trustOpen, setTrustOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [deleteTargets, setDeleteTargets] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [projectDelete, setProjectDelete] = useState<Workspace | null>(null);
  const [pinnedPaths, setPinnedPaths] = useState<Set<string>>(new Set());
  const [planApproval, setPlanApproval] = useState<{
    id: string;
    sessionKey: string;
    plan: string;
  } | null>(null);
  const [compactDialog, setCompactDialog] = useState<{ mode: CompactMode } | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [webPreviewOpen, setWebPreviewOpen] = useState(false);
  const [collectConfirm, setCollectConfirm] = useState(false);
  const [trustInfo, setTrustInfo] = useState<TrustInfo | null>(null);
  const trustResolver = useRef<((choice: { decided: boolean; trusted: boolean }) => void) | null>(
    null,
  );
  const toggleSidebar = useCallback(() => {
    setSidebarOpen((open) => !open);
    if (window.matchMedia("(max-width: 900px)").matches) setRightOpen(false);
  }, []);
  const toggleRight = useCallback(() => {
    setRightOpen((open) => !open);
    if (window.matchMedia("(max-width: 900px)").matches) setSidebarOpen(false);
  }, []);

  const sessions = useChat((s) => s.sessions);
  const activeKey = useChat((s) => s.activeKey);
  const active = activeKey ? (sessions[activeKey] ?? null) : null;
  const bindings = useMemo(
    () => effectiveBindings(boot?.settings.keybindings),
    [boot?.settings.keybindings],
  );
  const displayWorkspace = useMemo(() => {
    if (!active?.cwd) return selected;
    return (
      boot?.recents.find((r) => r.path === active.cwd) ??
      (selected?.path === active.cwd
        ? selected
        : {
            path: active.cwd,
            name: active.cwd.split("/").pop() ?? active.cwd,
            lastOpened: new Date().toISOString(),
          })
    );
  }, [active?.cwd, boot?.recents, selected]);
  useEffect(() => {
    const cwd = active?.cwd;
    if (!cwd) return;
    setSelected((current) => {
      if (current?.path === cwd) return current;
      return (
        boot?.recents.find((project) => project.path === cwd) ?? {
          path: cwd,
          name: cwd.split("/").pop() ?? cwd,
          lastOpened: new Date().toISOString(),
        }
      );
    });
  }, [active?.cwd, boot?.recents]);
  const selectWorkspace = useCallback((ws: Workspace) => {
    const open = Object.values(useChat.getState().sessions).find(
      (session) => session.cwd === ws.path,
    );
    useChat.getState().setActive(open?.key ?? null);
    setSelected(ws);
  }, []);
  const openSessions = useMemo(() => Object.values(sessions), [sessions]);
  // Streaming text changes only the live tail. The recorded entries compile
  // once per change to entries or tool runs, not once per delta.
  const transcript = useMemo(
    () => (active ? indexEntries(active.entries, active.runs) : null),
    [active?.entries, active?.runs],
  );
  const items = useMemo(
    () =>
      transcript && active ? withLive(transcript, active.live, active.runs, active.truncated) : [],
    [transcript, active?.live, active?.runs, active?.truncated],
  );
  const spokenRef = useRef<{ session: string; id: string } | null>(null);
  useEffect(() => {
    const voice = boot?.settings.voice;
    if (
      !voice?.enabled ||
      !voice.speakReplies ||
      !active ||
      active.status === "loading" ||
      active.streaming
    )
      return;
    let last: Extract<(typeof items)[number], { kind: "assistant" }> | null = null;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i];
      if (item?.kind === "assistant") {
        last = item;
        break;
      }
    }
    if (!spokenRef.current || spokenRef.current.session !== activeKey) {
      spokenRef.current = { session: activeKey ?? "", id: last?.id ?? "" };
      return;
    }
    if (!last || spokenRef.current.id === last.id) return;
    const text = last.blocks
      .filter(
        (block): block is Extract<(typeof last.blocks)[number], { kind: "text" }> =>
          block.kind === "text",
      )
      .map((block) => block.text)
      .join("\n");
    if (!text.trim()) return;
    spokenRef.current = { session: activeKey ?? "", id: last.id };
    speakText(text, voice.voice);
  }, [active, activeKey, boot?.settings.voice, items]);

  // A completed plan is a hard boundary: PiS asks before anything runs it. It
  // asks once per plan: a cancelled prompt must not return on the next event,
  // and a plan that is already in the transcript when a chat opens is history.
  const completedPlan = useMemo(() => {
    // A paired tool result lives inside the assistant item's blocks; only an
    // unpaired one becomes a top-level tool item.
    const consider = (block: { name: string; id: string; result?: { details?: unknown } }) => {
      if (block.name !== "plan_mode_complete") return null;
      const details = block.result?.details;
      if (!details || typeof details !== "object" || !("plan" in details)) return null;
      const plan = details.plan;
      return typeof plan === "string" && plan.trim()
        ? { id: `${activeKey}:${block.id}`, plan }
        : null;
    };
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i];
      if (!item) continue;
      if (item.kind === "tool") {
        const found = consider(item.tool);
        if (found) return found;
        continue;
      }
      if (item.kind !== "assistant") continue;
      for (let j = item.blocks.length - 1; j >= 0; j -= 1) {
        const block = item.blocks[j];
        if (block?.kind !== "tool") continue;
        const found = consider(block);
        if (found) return found;
      }
    }
    return null;
  }, [items, activeKey]);

  const askedPlans = useRef<Set<string>>(new Set());
  // A plan that finished before this visit is history, not a new decision:
  // mark it as seen when the chat changes, so returning to a chat does not
  // re-open a prompt the user already answered. Declared before the prompt
  // effect because effects run in order and both fire on a chat switch.
  useEffect(() => {
    if (completedPlan) askedPlans.current.add(completedPlan.id);
    // Runs on chat switch only; a new plan in the same chat still prompts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);
  useEffect(() => {
    if (!completedPlan) return;
    if (askedPlans.current.has(completedPlan.id)) return;
    askedPlans.current.add(completedPlan.id);
    if (activeKey) {
      setPlanApproval({
        id: completedPlan.id,
        sessionKey: activeKey,
        plan: completedPlan.plan,
      });
    }
  }, [completedPlan, activeKey]);

  const load = useCallback(async () => {
    try {
      const next = await api.bootstrap();
      setBoot(next);
      setTheme(next.settings.theme);
      setColorPalette(paletteOf(next.settings.palette));
      setSelected((current) => {
        if (current) {
          return next.recents.find((r) => r.path === current.path) ?? current;
        }
        return (
          next.recents.find((r) => r.path === next.settings.lastWorkspace) ??
          next.recents[0] ??
          null
        );
      });
      setFatal(null);
    } catch (err) {
      setFatal(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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

  useEffect(() => {
    let alive = true;
    void api
      .sessionPinned()
      .then((paths) => {
        if (alive) setPinnedPaths(new Set(paths));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    // The locale comes from Go, which resolves "auto" against the system.
    if (boot) setLocale(boot.locale);
    if (boot) setPiConfigHash(boot.settings.piConfigHash ?? "");
  }, [boot?.locale, boot?.settings.piConfigHash, boot]);

  useEffect(() => {
    const path = displayWorkspace?.path;
    if (!path) {
      setEffectiveSendOnEnter(null);
      return;
    }
    let alive = true;
    void api
      .effectiveSettings(path)
      .then((resolved) => {
        if (!alive) return;
        setTheme(resolved.settings.theme);
        setColorPalette(paletteOf(resolved.settings.palette));
        setLocale(resolved.locale || boot?.locale || "en");
        setEffectiveSendOnEnter(resolved.settings.sendOnEnter);
      })
      .catch(() => {
        if (!alive || !boot) return;
        setTheme(boot.settings.theme);
        setColorPalette(paletteOf(boot.settings.palette));
        setLocale(boot.locale);
        setEffectiveSendOnEnter(null);
      });
    return () => {
      alive = false;
    };
  }, [displayWorkspace?.path, boot]);

  // Review pi's configuration once per app session when it changed since the
  // last confirmation. This reads only; the dialog writes after a user action.
  useEffect(() => {
    if (!boot || !insideShell || boot.pi.checking || !boot.pi.compatible) return;
    if (piConfigChecked.current) return;
    piConfigChecked.current = true;
    void api
      .piConfigInspect(selected?.path ?? "")
      .then((snap) => {
        // An empty configuration has nothing to review; do not interrupt.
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
  }, [boot, selected?.path]);

  useLayoutEffect(() => {
    if (!boot) return;
    const root = document.documentElement;
    root.style.setProperty("--code-font-size", `${boot.settings.codeFontSize}px`);
    root.style.setProperty("--ui-scale", String(boot.settings.uiFontSize / 14));
  }, [boot]);

  // Development-only deep link: `mygo dev` can open a real session for QA.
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
  }, [boot, syncWorkspace]);

  useEffect(() => {
    return api.onAgentEvent((ev) => useChat.getState().applyEvent(ev));
  }, []);

  // A staged update shows a top-bar button. The updater plugin can finish a
  // background download after the page started, so listen for the change too.
  useEffect(() => {
    if (!boot) return;
    let alive = true;
    const apply = (ready: boolean) => {
      if (alive) setUpdateReady(ready);
    };
    void api
      .updateStatus()
      .then((status) => apply(status?.ready ?? false))
      .catch(() => {});
    return api.onUpdateStatus((status) => apply(status.ready));
  }, [boot]);

  const restartToUpdate = async () => {
    try {
      await api.restartToUpdate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const sessionRequest = useRef(0);
  const busySessions = useRef<Record<string, boolean>>({});
  useEffect(() => {
    const enabled = Boolean(boot?.settings.notifications);
    const next: Record<string, boolean> = {};
    for (const session of Object.values(sessions)) {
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
  }, [sessions, boot?.settings.notifications]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (!href) return;
      if (/^(https?:|mailto:)/i.test(href)) {
        event.preventDefault();
        void api
          .openExternal(href)
          .catch((err) => toast.error(err instanceof Error ? err.message : String(err)));
      } else if (!anchor.hasAttribute("download") && !href.startsWith("#")) {
        // Relative, data:, javascript: and other scheme links must not replace
        // the app page. Downloads and in-page fragments are allowed.
        event.preventDefault();
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  useEffect(() => {
    if (!boot) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && media.matches);
      document.documentElement.classList.toggle("dark", dark);
      document.documentElement.style.colorScheme =
        theme === "light" ? "light" : theme === "dark" ? "dark" : "light dark";
    };
    apply();
    if (theme !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme, boot]);

  useEffect(() => {
    if (!boot) return;
    document.documentElement.dataset.palette = colorPalette;
  }, [colorPalette, boot]);

  const refreshProjectSessions = useCallback(async () => {
    const paths = new Set((boot?.recents ?? []).map((project) => project.path));
    if (selected?.path) paths.add(selected.path);
    if (paths.size === 0) {
      setProjectSessions({});
      setSessionHasMore({});
      return;
    }
    const request = ++sessionRequest.current;
    const entries = await Promise.all(
      [...paths].map(async (path) => {
        try {
          const page = await api.listSessionsPage(path, 0, 80);
          return [path, page] as const;
        } catch {
          return [path, { items: [] as Summary[], hasMore: false }] as const;
        }
      }),
    );
    if (request === sessionRequest.current) {
      setProjectSessions(Object.fromEntries(entries.map(([path, page]) => [path, page.items])));
      setSessionHasMore(Object.fromEntries(entries.map(([path, page]) => [path, page.hasMore])));
    }
  }, [boot?.recents, selected?.path]);

  const loadMoreSessions = useCallback(
    async (path: string) => {
      const existing = projectSessions[path] ?? [];
      const page = await api.listSessionsPage(path, existing.length, 50);
      setProjectSessions((current) => {
        const known = new Set((current[path] ?? []).map((item) => item.path));
        return {
          ...current,
          [path]: [...(current[path] ?? []), ...page.items.filter((item) => !known.has(item.path))],
        };
      });
      setSessionHasMore((current) => ({ ...current, [path]: page.hasMore }));
    },
    [projectSessions],
  );

  const openSessionPaths = useMemo(
    () =>
      Object.values(sessions)
        .map((session) => session.path)
        .filter((path): path is string => Boolean(path))
        .sort((a, b) => a.localeCompare(b))
        .join("\n"),
    [sessions],
  );

  useEffect(() => {
    void refreshProjectSessions();
  }, [refreshProjectSessions]);

  useEffect(() => {
    if (openSessionPaths) void refreshProjectSessions();
  }, [openSessionPaths, refreshProjectSessions]);

  const ensureTrust = useCallback(async (ws: Workspace | null) => {
    if (!ws) return { decided: true, trusted: false };
    try {
      const info = await api.workspaceTrust(ws.path);
      if (!info.requiresTrust) return { decided: true, trusted: true };
      if (info.decision === "trusted") return { decided: true, trusted: true };
      if (info.decision === "untrusted") return { decided: true, trusted: false };
      return await new Promise<{ decided: boolean; trusted: boolean }>((resolve) => {
        // Only one dialog exists. A pending request is answered first, so its
        // caller stops instead of waiting for a dialog that is already gone.
        trustResolver.current?.({ decided: false, trusted: false });
        trustResolver.current = resolve;
        setTrustInfo(info);
        setTrustOpen(true);
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      return { decided: false, trusted: false };
    }
  }, []);

  useEffect(() => {
    if (!boot || !insideShell || restoredLast.current) return;
    // The user can turn off reopening the chat after a restart.
    if (!boot.settings.resumeAfterUpdate) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("session")) return;
    restoredLast.current = true;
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
        if (boot.settings.lastWorkspace !== ws.path) await syncWorkspace(ws);
        setSelected(ws);
        const choice = await ensureTrust(ws);
        if (!choice.decided) return;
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
          // ignore
        }
      }
    })();
  }, [boot, ensureTrust, refreshProjectSessions, syncWorkspace]);

  const checkAuth = useCallback(async () => {
    if (!boot?.pi.compatible) {
      setAuthStatus(null);
      return;
    }
    setAuthChecking(true);
    try {
      setAuthStatus(await api.authReady(selected?.path ?? ""));
    } catch (err) {
      setAuthStatus({
        ready: false,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setAuthChecking(false);
    }
  }, [boot?.pi.compatible, selected?.path]);

  useEffect(() => {
    if (!boot || boot.settings.onboardingDismissed) return;
    void checkAuth();
  }, [boot?.settings.onboardingDismissed, boot?.pi.compatible, selected?.path, checkAuth]);

  // A login that succeeds reloads the model list. The callback is stable, so
  // the dialog's IPC listeners stay subscribed while a chat streams.
  const loginDone = useCallback(() => {
    void load();
    void checkAuth();
    const key = useChat.getState().activeKey;
    if (key) {
      void useChat
        .getState()
        .refreshModels(key)
        .catch(() => {});
    }
  }, [checkAuth, load]);

  const settleTrust = useCallback((choice: { decided: boolean; trusted: boolean }) => {
    const resolve = trustResolver.current;
    trustResolver.current = null;
    setTrustOpen(false);
    setTrustInfo(null);
    resolve?.(choice);
  }, []);

  const chooseTrust = useCallback(
    async (trustedChoice: boolean) => {
      const info = trustInfo;
      if (info) {
        try {
          await api.setTrust(info.path, trustedChoice ? "trusted" : "untrusted");
          toast.success(
            trustedChoice ? t("Project trusted for new sessions") : t("Project set to untrusted"),
          );
        } catch (err) {
          toast.error(err instanceof Error ? err.message : String(err));
        }
      }
      settleTrust({ decided: true, trusted: trustedChoice });
    },
    [settleTrust, trustInfo],
  );

  const piReady = useCallback(() => {
    if (boot?.pi.compatible) return true;
    toast.error(t("pi is not ready"), {
      description: boot?.pi.error ?? t("Open Settings to locate a supported pi."),
    });
    return false;
  }, [boot?.pi.compatible, boot?.pi.error]);

  const startChat = useCallback(
    async (ws: Workspace, preserveDraft = false) => {
      const choice = await ensureTrust(ws);
      if (!choice.decided) return null;
      if (boot?.settings.lastWorkspace !== ws.path && !(await syncWorkspace(ws))) {
        return null;
      }
      setSelected(ws);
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
    },
    [
      boot?.settings.lastWorkspace,
      draft,
      ensureTrust,
      pendingAttachments,
      refreshProjectSessions,
      syncWorkspace,
    ],
  );

  const ensureSession = useCallback(async () => {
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
    await startChat(selected, true);
    return useChat.getState().activeKey ?? null;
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
    [load],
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
      if (boot?.settings.lastWorkspace !== ws.path && !(await syncWorkspace(ws))) {
        return;
      }
      const choice = await ensureTrust(ws);
      if (!choice.decided) return;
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
    [boot?.recents, boot?.settings.lastWorkspace, selected, ensureTrust, syncWorkspace],
  );

  const submit = useCallback(async () => {
    const text = active ? active.draft : draft;
    const hasAttachments = active ? active.attachments.length > 0 : pendingAttachments.length > 0;
    if (!text.trim() && !hasAttachments) return;
    if (!piReady()) return;
    if (!selected) {
      toast.error(t("Open a project first"));
      return;
    }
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
  }, [active, boot, draft, ensureSession, pendingAttachments, refreshProjectSessions, selected]);

  const stop = useCallback(() => {
    const key = useChat.getState().activeKey;
    if (key) void useChat.getState().stop(key);
  }, []);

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
      await handleOpenSummary(summary);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, [handleOpenSummary, refreshProjectSessions, selected]);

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
      await handleOpenSummary(summary);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, [handleOpenSummary, refreshProjectSessions, selected]);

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

  const runMenu = useCallback(
    (command: MenuCommand["command"]) => {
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
    [activeKey, handleCompact, handleExport, handleNewChat, handleOpenProject, handleReveal, stop],
  );

  useEffect(() => {
    const offMenu = api.onMenuCommand((p) => runMenu(p.command));
    const offPi = api.onPiStatus((pi) => setBoot((b) => (b ? { ...b, pi } : b)));
    return () => {
      offMenu();
      offPi();
    };
  }, [runMenu]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.defaultPrevented) return;
        if (
          document.querySelector(
            '[data-slot="dialog-popup"], [role="dialog"][aria-modal="true"], [role="menu"]',
          )
        )
          return;
        const session = useChat.getState().activeSession();
        if (!session?.dialogs.length && session?.streaming) {
          e.preventDefault();
          stop();
        }
        return;
      }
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
  }, [bindings, handleNewChat, handleOpenProject, handleCompact, stop, toggleRight, toggleSidebar]);

  const chooseTheme = useCallback(async (next: Theme) => {
    setTheme(next);
    try {
      await api.setTheme(next);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const choosePalette = useCallback(async (next: Palette) => {
    setColorPalette(next);
    try {
      await api.setPreferences({ palette: next });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const actions = useMemo<PaletteAction[]>(() => {
    if (!boot) return [];
    return [
      {
        id: "new",
        label: "New chat",
        group: "Session",
        icon: Plus,
        shortcut: formatCombo(bindings.newChat),
        run: () => void handleNewChat(),
      },
      {
        id: "open",
        label: "Open project…",
        group: "Workspace",
        icon: FolderOpen,
        shortcut: formatCombo(bindings.openProject),
        run: () => void handleOpenProject(),
      },
      {
        id: "worktrees",
        label: "Manage worktrees…",
        group: "Workspace",
        icon: FolderGit2,
        run: () => setWorktreeOpen(true),
      },
      {
        id: "checkpoints",
        label: "Checkpoints…",
        group: "Session",
        icon: FolderGit2,
        run: () => setCheckpointsOpen(true),
      },
      {
        id: "tree",
        label: "Session tree…",
        group: "Session",
        icon: GitBranch,
        shortcut: formatCombo(bindings.sessionTree),
        run: () => setTreeOpen(true),
      },
      {
        id: "clone",
        label: "Clone branch",
        group: "Session",
        icon: Copy,
        run: () => void handleClone(),
      },
      {
        id: "compact",
        label: "Compact context",
        group: "Session",
        icon: Minimize2,
        shortcut: formatCombo(bindings.compact),
        run: () => void handleCompact(),
      },
      {
        id: "compact-focus",
        label: "Compact with focus…",
        group: "Session",
        icon: Scissors,
        run: () => setCompactDialog({ mode: "compact" }),
      },
      {
        id: "handoff",
        label: "Handoff checkpoint…",
        group: "Session",
        icon: Eraser,
        run: () => setCompactDialog({ mode: "handoff" }),
      },
      {
        id: "shake",
        label: "Drop bulk output…",
        group: "Session",
        icon: FileUp,
        run: () => setCompactDialog({ mode: "shake" }),
      },
      {
        id: "schedule",
        label: "Schedule prompt…",
        group: "Session",
        icon: Clock,
        run: () => setScheduleOpen(true),
      },
      {
        id: "pack",
        label: "Pack session…",
        group: "Session",
        icon: Copy,
        run: () => void handlePack(),
      },
      {
        id: "redact",
        label: "Redact session copy",
        group: "Session",
        icon: Copy,
        run: () => void handleRedact(),
      },
      {
        id: "import-session",
        label: "Import session from another agent…",
        group: "Session",
        icon: FileUp,
        run: () => void handleImportSession(),
      },
      {
        id: "unpack-session",
        label: "Unpack session archive…",
        group: "Session",
        icon: FileUp,
        run: () => void handleUnpackSession(),
      },
      {
        id: "collect-sessions",
        label: "Archive old sessions",
        group: "Session",
        icon: Clock,
        run: () => setCollectConfirm(true),
      },
      {
        id: "rename",
        label: "Rename session…",
        group: "Session",
        icon: Pencil,
        run: () => setRenameOpen(true),
      },
      {
        id: "login",
        label: "Connect a provider…",
        group: "Providers",
        icon: LogIn,
        run: () => setLoginOpen(true),
      },
      {
        id: "mcp",
        label: "Manage MCP servers…",
        group: "Providers",
        icon: Server,
        run: () => setMCPOpen(true),
      },
      {
        id: "model",
        label: "Model & thinking…",
        group: "Preferences",
        icon: Sparkles,
        shortcut: formatCombo(bindings.modelPicker),
        run: () => setModelPickerOpen(true),
      },
      {
        id: "vibe",
        label: "Vibe team…",
        group: "Session",
        icon: Users,
        run: () => setVibeOpen(true),
      },
      {
        id: "collab",
        label: "Live collaboration…",
        group: "Session",
        icon: Share2,
        run: () => setCollabOpen(true),
      },
      {
        id: "security",
        label: "Security scan…",
        group: "Workspace",
        icon: ShieldCheck,
        run: () => setSecurityOpen(true),
      },
      {
        id: "roots",
        label: "Workspace roots…",
        group: "Workspace",
        icon: FolderPlus,
        run: () => setRootsOpen(true),
      },
      {
        id: "palette-amber",
        label: "Palette: Amber",
        group: "Preferences",
        icon: PaletteIcon,
        run: () => void choosePalette("amber"),
      },
      {
        id: "palette-graphite",
        label: "Palette: Graphite",
        group: "Preferences",
        icon: PaletteIcon,
        run: () => void choosePalette("graphite"),
      },
      {
        id: "palette-teal",
        label: "Palette: Teal",
        group: "Preferences",
        icon: PaletteIcon,
        run: () => void choosePalette("teal"),
      },
      {
        id: "palette-ink",
        label: "Palette: Ink",
        group: "Preferences",
        icon: PaletteIcon,
        run: () => void choosePalette("ink"),
      },
      {
        id: "settings",
        label: "Open settings",
        group: "Preferences",
        icon: Settings2,
        shortcut: formatCombo(bindings.settings),
        run: () => setSettingsOpen(true),
      },
      {
        id: "sidebar",
        label: "Toggle sidebar",
        group: "View",
        icon: PanelLeft,
        shortcut: formatCombo(bindings.toggleSidebar),
        run: toggleSidebar,
      },
      {
        id: "changes",
        label: "Toggle changes panel",
        group: "View",
        icon: PanelRight,
        shortcut: formatCombo(bindings.toggleRight),
        run: toggleRight,
      },
      {
        id: "preview-url",
        label: "Preview web page…",
        group: "View",
        icon: FileUp,
        run: () => setWebPreviewOpen(true),
      },
      {
        id: "pi",
        label: "Check pi installation",
        group: "Help",
        icon: RefreshCw,
        run: async () => {
          const st = await api.checkPi();
          toast(
            st.compatible
              ? t("pi {version} is ready", { version: st.version ?? "" })
              : (st.error ?? t("pi was not found")),
          );
          await load();
        },
      },
      {
        id: "pi-docs",
        label: "Open pi documentation",
        group: "Help",
        icon: HelpCircle,
        run: () => void api.openExternal("https://pi.dev/docs/latest"),
      },
      ...(!insideShell
        ? [
            {
              id: "preview-trust",
              label: "Preview trust dialog",
              group: "Preview",
              icon: Settings2,
              run: () => {
                setTrustInfo({
                  path: "/Users/you/Projects/atlas",
                  requiresTrust: true,
                  resources: [".pi/settings.json", ".pi/extensions/local-tools.ts", ".pi/skills"],
                  decision: "undecided",
                  source: "none",
                  effective: false,
                });
                setTrustOpen(true);
              },
            },
            {
              id: "preview-approval",
              label: "Preview approval dock",
              group: "Preview",
              icon: ShieldAlert,
              run: () => {
                const state = useChat.getState();
                const active = state.activeKey ? state.sessions[state.activeKey] : undefined;
                if (!active?.appId) {
                  toast("Open a chat before previewing an approval.");
                  return;
                }
                void api.previewApproval(active.appId);
              },
            },
          ]
        : []),
    ];
  }, [
    bindings,
    boot,
    load,
    handleClone,
    handleCollectSessions,
    handleCompact,
    handleImportSession,
    handleNewChat,
    handleOpenProject,
    handlePack,
    handleRedact,
    handleUnpackSession,
    toggleRight,
    toggleSidebar,
  ]);

  if (fatal) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas p-8">
        <div className="w-full max-w-[440px] rounded-xl border border-border bg-surface p-6">
          <BrandMark size={34} />
          <h1 className="mt-4 text-title font-semibold">{t("PiS could not start")}</h1>
          <p className="mt-2 text-label leading-5 text-subtle">{fatal}</p>
          <Button variant="primary" size="md" className="mt-5" onClick={() => void load()}>
            {t("Try again")}
          </Button>
        </div>
      </div>
    );
  }

  if (!boot) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas">
        <div className="flex items-center gap-3 text-label text-subtle">
          <BrandMark size={30} />
          <span className="pulse-soft">{t("Starting PiS…")}</span>
        </div>
      </div>
    );
  }

  const state = active?.dialogs.length
    ? "needs-input"
    : active?.status === "error" || active?.status === "exited"
      ? "error"
      : active?.streaming
        ? "working"
        : active?.status === "loading"
          ? "working"
          : boot.pi.found && !boot.pi.compatible
            ? "error"
            : "idle";
  const running = Boolean(active?.streaming);
  const closeNarrowSidebar = () => {
    if (window.matchMedia("(max-width: 900px)").matches) setSidebarOpen(false);
  };
  const composerDraft = active ? active.draft : draft;
  const setComposerDraft = (text: string) => {
    if (activeKey) useChat.getState().setDraft(activeKey, text);
    else setDraft(text);
  };

  return (
    <div className="relative flex h-full bg-canvas text-fg">
      {sidebarOpen ? (
        <>
          <button
            type="button"
            className="sidebar-scrim"
            aria-label={t("Hide sidebar")}
            onClick={() => setSidebarOpen(false)}
          />
          <div className="sidebar-shell">
            <Sidebar
              boot={boot}
              selected={displayWorkspace}
              onSelect={(ws) => {
                closeNarrowSidebar();
                selectWorkspace(ws);
                if (boot?.settings.lastWorkspace !== ws.path) void syncWorkspace(ws);
              }}
              onNewChat={(ws) => {
                closeNarrowSidebar();
                void handleNewChatIn(ws);
              }}
              onOpenProject={() => {
                closeNarrowSidebar();
                void handleOpenProject();
              }}
              onRemoveProject={(ws) => {
                closeNarrowSidebar();
                setProjectDelete(ws);
              }}
              onSettings={() => {
                closeNarrowSidebar();
                setSettingsOpen(true);
              }}
              projectSessions={projectSessions}
              sessionHasMore={sessionHasMore}
              onLoadMore={loadMoreSessions}
              openSessions={openSessions}
              activeKey={activeKey}
              onOpenSummary={(summary) => {
                closeNarrowSidebar();
                void handleOpenSummary(summary);
              }}
              onDeleteSession={(path) => setDeleteTargets([path])}
              onDeleteSessions={(paths) => setDeleteTargets(paths)}
              pinnedPaths={pinnedPaths}
              onTogglePin={handleTogglePin}
              onSelectOpen={(key) => {
                closeNarrowSidebar();
                const s = useChat.getState().sessions[key];
                if (s) {
                  const ws = boot.recents.find((r) => r.path === s.cwd) ?? {
                    path: s.cwd,
                    name: s.cwd.split("/").pop() ?? s.cwd,
                    lastOpened: new Date().toISOString(),
                  };
                  setSelected(ws);
                  if (boot.settings.lastWorkspace !== ws.path) void syncWorkspace(ws);
                }
                useChat.getState().setActive(key);
              }}
            />
          </div>
        </>
      ) : null}

      <main className="flex min-w-0 flex-1 flex-col">
        <TopBar
          workspace={displayWorkspace}
          title={active?.name || t("New chat")}
          state={state}
          rightOpen={rightOpen}
          sidebarOpen={sidebarOpen}
          preview={!insideShell}
          updateReady={updateReady && boot.settings.showUpdateButton}
          paletteShortcut={formatCombo(bindings.commandPalette)}
          onRestartUpdate={() => void restartToUpdate()}
          sessionActions={
            active ? (
              <SessionActions
                onRename={() => setRenameOpen(true)}
                onClone={() => void handleClone()}
                onTree={() => setTreeOpen(true)}
                onCompact={() => void handleCompact()}
                onCompactFocus={() => setCompactDialog({ mode: "compact" })}
                onClearContext={() => void handleClearContext()}
                onMoveWorktree={() => setWorktreeOpen(true)}
                onCheckpoints={() => setCheckpointsOpen(true)}
                onHandoff={() => setCompactDialog({ mode: "handoff" })}
                onShake={() => setCompactDialog({ mode: "shake" })}
                onSchedule={() => setScheduleOpen(true)}
                onVibe={() => setVibeOpen(true)}
                onCollab={() => setCollabOpen(true)}
                onSecurity={() => setSecurityOpen(true)}
                onPack={() => void handlePack()}
                onRedact={() => void handleRedact()}
                onExport={() => void handleExport()}
                onReveal={() => void handleReveal()}
                onClose={() => void useChat.getState().close(active.key)}
                onDelete={() => active?.path && setDeleteTargets([active.path])}
              />
            ) : undefined
          }
          onPalette={() => setPaletteOpen(true)}
          onToggleRight={toggleRight}
          onToggleSidebar={toggleSidebar}
        />
        <div className="flex min-h-0 flex-1">
          <section className="flex min-w-0 flex-1 flex-col">
            {boot.pi.compatible &&
            !boot.settings.onboardingDismissed &&
            authStatus &&
            !authStatus.ready ? (
              <div className="pt-3">
                <OnboardingChecklist
                  workspace={selected?.path}
                  auth={authStatus}
                  checking={authChecking}
                  onOpenProject={() => void handleOpenProject()}
                  onConnect={() => setLoginOpen(true)}
                  onDismiss={() => {
                    setBoot((current) =>
                      current
                        ? {
                            ...current,
                            settings: { ...current.settings, onboardingDismissed: true },
                          }
                        : current,
                    );
                    void api
                      .setPreferences({ onboardingDismissed: true })
                      .catch((err) =>
                        toast.error(err instanceof Error ? err.message : String(err)),
                      );
                  }}
                />
              </div>
            ) : null}
            {!boot.pi.checking && !boot.pi.compatible ? (
              <div className="flex items-start gap-2 border-b border-warning/25 bg-warning/5 px-4 py-2.5 text-label leading-5 text-warning">
                <AlertCircle size={13} className="mt-0.5 shrink-0" />
                <span className="min-w-0 flex-1">
                  {boot.pi.found ? (
                    boot.pi.error ||
                    t("pi {version} is outside the supported range.", {
                      version: boot.pi.version ?? "",
                    })
                  ) : (
                    <>
                      {t("pi was not found. Set the path of a pi installation in Settings.")}
                      {boot.pi.error ? (
                        <span className="mt-0.5 block font-mono text-micro break-all opacity-75">
                          {boot.pi.error}
                        </span>
                      ) : null}
                    </>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="shrink-0 rounded border border-warning/30 px-2 py-0.5 text-micro hover:bg-warning/10"
                >
                  {t("Locate pi")}
                </button>
                <button
                  type="button"
                  onClick={() => void api.openExternal("https://pi.dev/docs/latest/quickstart")}
                  className="shrink-0 rounded border border-warning/30 px-2 py-0.5 text-micro hover:bg-warning/10"
                >
                  {t("Install guide")}
                </button>
              </div>
            ) : null}
            {active?.error ? (
              <div className="flex items-start gap-2 border-b border-danger/20 bg-danger/5 px-4 py-2.5 text-label leading-5 text-danger">
                <AlertCircle size={13} className="mt-0.5 shrink-0" />
                <span className="min-w-0 flex-1 whitespace-pre-wrap">{active.error}</span>
                <button
                  type="button"
                  onClick={() => useChat.getState().close(active.key)}
                  className="shrink-0 rounded border border-danger/30 px-1.5 py-0.5 text-micro hover:bg-danger/10"
                >
                  {t("Close")}
                </button>
              </div>
            ) : null}
            <div className="min-h-0 flex-1 overflow-hidden">
              {active && active.status === "ready" && active.models.length === 0 ? (
                <div className="flex items-center gap-2 border-b border-brand/20 bg-brand-soft/40 px-4 py-2 text-label text-subtle">
                  <span className="min-w-0 flex-1">
                    {t("No models are available. Connect a provider in pi to start.")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLoginOpen(true)}
                    className="shrink-0 rounded-md border border-brand/30 bg-surface px-2 py-1 text-micro text-brand-ink hover:bg-surface-2"
                  >
                    {t("Connect")}
                  </button>
                </div>
              ) : null}
              {active &&
              (items.length > 0 ||
                active.streaming ||
                active.status === "loading" ||
                active.error) ? (
                <SessionTranscript
                  session={active}
                  items={items}
                  onFork={(entryId) => void handleFork(entryId)}
                />
              ) : (
                <div className="h-full overflow-y-auto scroll-thin">
                  <EmptyState
                    workspace={selected}
                    onStarter={(prompt) => setComposerDraft(prompt)}
                  />
                </div>
              )}
            </div>
            {active ? (
              <ExtensionStatusRail
                statuses={active.statuses}
                widgets={active.widgets}
                showWidgets={boot.settings.showWidgets}
              />
            ) : null}
            {active && active.dialogs[0] ? (
              <DialogDock
                key={active.dialogs[0].id}
                dialog={active.dialogs[0]}
                pending={active.dialogs.length}
                onRespond={(response) =>
                  useChat.getState().respondDialog(active.key, active.dialogs[0]!.id, response)
                }
                onTimeout={() =>
                  useChat.getState().dismissDialog(active.key, active.dialogs[0]!.id)
                }
              />
            ) : null}
            <Composer
              draft={composerDraft}
              onDraft={setComposerDraft}
              onSubmit={() => void submit()}
              running={running}
              onStop={stop}
              disabled={!boot.pi.compatible || active?.status === "loading"}
              modelLabel={active?.model?.name ?? t("Choose model")}
              thinking={active?.thinking}
              contextUsage={active?.stats?.contextUsage ?? null}
              contextBreakdown={active?.context ?? null}
              compacting={active?.compacting}
              onCompact={() => void handleCompact()}
              onContextOpen={() => {
                const key = useChat.getState().activeKey;
                if (key) void useChat.getState().refreshContext(key);
              }}
              onOpenModelPicker={() => setModelPickerOpen(true)}
              workspace={selected?.path}
              commands={active?.commands}
              sessionKey={activeKey ?? undefined}
              attachments={active ? active.attachments : pendingAttachments}
              onAddAttachment={(a) => {
                const key = useChat.getState().activeKey;
                if (key) useChat.getState().addAttachment(key, a);
                else
                  setPendingAttachments((current) =>
                    current.some((item) => item.id === a.id) ? current : [...current, a],
                  );
              }}
              onRemoveAttachment={(id) => {
                const key = useChat.getState().activeKey;
                if (key) useChat.getState().removeAttachment(key, id);
                else setPendingAttachments((current) => current.filter((item) => item.id !== id));
              }}
              planEnabled={boot.plan?.mode !== "off" || active?.statuses["pis:plan"] === "plan"}
              planMode={active?.statuses["pis:plan"] === "plan"}
              externalPlanCommand={
                boot.plan?.mode === "pis" || !boot.plan || boot.plan.mode === "off"
                  ? undefined
                  : boot.plan.mode === "plannotator"
                    ? (active?.commands.find((c) => c.name === "plannotator-plan-mode")?.name ??
                      "plannotator-plan-mode")
                    : (active?.commands.find((c) => /^plan(-mode)?$/i.test(c.name))?.name ?? "plan")
              }
              goalEnabled={boot.goal?.mode !== "off"}
              externalGoalCommand={
                boot.goal?.mode === "pi-goal-x"
                  ? (active?.commands.find((c) => c.name === "goal")?.name ?? "goal")
                  : boot.goal?.mode === "pi-codex-goal"
                    ? (active?.commands.find((c) => c.name === "create-goal")?.name ??
                      "create-goal")
                    : undefined
              }
              vimMode={boot.settings.vimMode ?? false}
              voiceEnabled={boot.settings.voice.enabled}
              dictationKey={boot.settings.voice.dictationKey ?? ""}
              goal={active?.statuses["pis:goal"]}
              onSetGoal={(goal) => {
                void (async () => {
                  const key = await ensureSession();
                  if (key) await useChat.getState().setGoal(key, goal);
                })().catch((err) => toast.error(err instanceof Error ? err.message : String(err)));
              }}
              onClearGoal={() => {
                const key = useChat.getState().activeKey;
                if (key)
                  void useChat
                    .getState()
                    .clearGoal(key)
                    .catch((err) => toast.error(err instanceof Error ? err.message : String(err)));
              }}
              sendOnEnter={effectiveSendOnEnter ?? boot.settings.sendOnEnter}
              onTogglePlan={() => {
                const key = useChat.getState().activeKey;
                if (key)
                  void useChat
                    .getState()
                    .togglePlan(key)
                    .catch((err) => toast.error(err instanceof Error ? err.message : String(err)));
              }}
            />
          </section>
          {rightOpen ? (
            <>
              <button
                type="button"
                className="right-scrim"
                aria-label={t("Close panel")}
                onClick={() => setRightOpen(false)}
              />
              <div className="right-shell">
                <RightPanel
                  workspace={displayWorkspace}
                  session={active}
                  onClose={() => setRightOpen(false)}
                />
              </div>
            </>
          ) : null}
        </div>
      </main>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        actions={actions}
        workspace={displayWorkspace?.path}
        onOpenSession={(summary) => void handleOpenSummary(summary)}
      />
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        boot={boot}
        theme={theme}
        onTheme={(t) => void chooseTheme(t)}
        palette={colorPalette}
        onPalette={(p) => void choosePalette(p)}
        onReload={() => void load()}
        onMCP={() => {
          setSettingsOpen(false);
          setMCPOpen(true);
        }}
        onLogin={() => {
          setSettingsOpen(false);
          setLoginOpen(true);
        }}
        workspace={displayWorkspace?.path}
        confirmedHash={piConfigHash}
        onConfirmed={setPiConfigHash}
        onManageRoots={() => {
          setSettingsOpen(false);
          setRootsOpen(true);
        }}
      />
      <VibeDialog open={vibeOpen} onOpenChange={setVibeOpen} workspace={displayWorkspace?.path} />
      <CollabDialog
        open={collabOpen}
        onOpenChange={setCollabOpen}
        sessionId={active?.appId}
        sessionTitle={active?.name}
        workspace={active?.cwd ?? displayWorkspace?.path}
      />
      <SecurityDialog
        open={securityOpen}
        onOpenChange={setSecurityOpen}
        workspace={displayWorkspace?.path}
      />
      <WorkspaceRootsDialog
        open={rootsOpen}
        onOpenChange={setRootsOpen}
        workspace={displayWorkspace?.path}
        sessionId={active?.appId}
        onChanged={() => void load()}
      />
      <PiConfigDialog
        open={piConfigOpen}
        onOpenChange={setPiConfigOpen}
        onReload={() => void load()}
        workspace={displayWorkspace?.path}
        confirmedHash={piConfigHash}
        onConfirmed={setPiConfigHash}
        onOpenMCP={() => {
          setPiConfigOpen(false);
          setMCPOpen(true);
        }}
        onLogin={() => {
          setPiConfigOpen(false);
          setLoginOpen(true);
        }}
      />
      <MCPDialog
        open={mcpOpen}
        onOpenChange={setMCPOpen}
        workspace={displayWorkspace?.path}
        sessionId={active?.appId}
      />
      <FilePreviewDialog
        open={previewUrl !== null}
        onOpenChange={(next) => {
          if (!next) setPreviewUrl(null);
        }}
        workspace=""
        path={previewUrl ?? ""}
      />
      <WebPreviewDialog
        open={webPreviewOpen}
        onOpenChange={setWebPreviewOpen}
        onPreview={setPreviewUrl}
      />
      <ConfirmDialog
        open={collectConfirm}
        onOpenChange={setCollectConfirm}
        title={t("Archive old sessions?")}
        message={t(
          "Sessions older than 30 days move to the archive folder. The newest five sessions and open sessions stay in place.",
        )}
        confirmLabel={t("Archive sessions")}
        onConfirm={async () => {
          setCollectConfirm(false);
          await handleCollectSessions();
        }}
      />
      <CheckpointsDialog
        open={checkpointsOpen}
        onOpenChange={setCheckpointsOpen}
        workspace={displayWorkspace?.path}
        sessionId={active?.appId}
      />
      <WorktreeDialog
        open={worktreeOpen}
        onOpenChange={setWorktreeOpen}
        workspace={displayWorkspace?.path}
        onOpen={(path) => {
          setWorktreeOpen(false);
          void handleOpenPath(path);
        }}
        sessionPath={active?.path}
        sessionWorkspace={active?.cwd}
        onMoved={async (result) => {
          setWorktreeOpen(false);
          try {
            const ws = await api.openProject(result.worktree);
            await load();
            const oldKey = useChat.getState().activeKey;
            const choice = await ensureTrust(ws);
            if (!choice.decided) return false;
            setSelected(ws);
            const summary = await api.summarySession(result.session);
            await useChat.getState().openSummary({
              path: result.session,
              title: summary.title || t("Worktree session"),
              cwd: result.worktree,
              trusted: choice.trusted,
            });
            if (oldKey) {
              await useChat
                .getState()
                .close(oldKey)
                .catch(() => {});
            }
            await refreshProjectSessions();
            return true;
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
            return false;
          }
        }}
      />
      <Suspense fallback={null}>
        <LoginDialog
          open={loginOpen}
          onOpenChange={setLoginOpen}
          codeFontSize={boot.settings.codeFontSize}
          onDone={loginDone}
        />
      </Suspense>
      <ConfirmDialog
        open={deleteTargets.length > 0}
        onOpenChange={(next) => {
          if (!next && deleting) return;
          if (!next) setDeleteTargets([]);
        }}
        busy={deleting}
        title={
          deleteTargets.length > 1
            ? t("Delete {count} sessions?", { count: deleteTargets.length })
            : t("Delete this session?")
        }
        message={
          deleteTargets.length > 1
            ? t("The session files move to the Trash. Your project files are untouched.")
            : t("The session file moves to the Trash. Your project files are untouched.")
        }
        confirmLabel={t("Move to Trash")}
        danger
        onConfirm={async () => {
          if (deleting) return;
          setDeleting(true);
          const targets = [...deleteTargets];
          let deleted = 0;
          let closedUnsaved = 0;
          let failed = 0;
          let firstError = "";
          try {
            const live = Object.values(useChat.getState().sessions).filter(
              (item) => item.path && targets.includes(item.path),
            );
            await Promise.all(
              live.map(async (item) => {
                try {
                  await useChat.getState().close(item.key);
                } catch (err) {
                  if (!firstError) firstError = err instanceof Error ? err.message : String(err);
                }
              }),
            );
            for (const path of targets) {
              try {
                await api.deleteSession(path);
                deleted++;
              } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (msg.includes("not a pi session file")) {
                  // Unsaved new chats have no JSONL file on disk yet; treat as closed.
                  closedUnsaved++;
                  continue;
                }
                failed++;
                if (!firstError) firstError = msg;
              }
            }
            if (failed > 0) {
              toast.error(
                t(
                  failed === 1 ? "Session was not deleted." : "{count} sessions were not deleted.",
                  { count: failed },
                ),
                firstError ? { description: firstError } : undefined,
              );
            }
            if (deleted > 0) {
              toast.success(
                t(deleted === 1 ? "Session moved to Trash" : "{count} sessions moved to Trash", {
                  count: deleted,
                }),
              );
            } else if (closedUnsaved > 0) {
              toast.success(t("New chat closed."));
            }
          } finally {
            setDeleting(false);
            setDeleteTargets([]);
            void refreshProjectSessions();
          }
        }}
      />
      <ConfirmDialog
        open={projectDelete !== null}
        onOpenChange={(next) => {
          if (!next) setProjectDelete(null);
        }}
        title={t("Remove this project?")}
        message={t(
          "{name} disappears from the sidebar and its open chats close. Files on disk stay untouched.",
          { name: projectDelete?.name ?? "" },
        )}
        confirmLabel={t("Remove project")}
        danger
        onConfirm={async () => {
          const target = projectDelete;
          setProjectDelete(null);
          if (target) await handleRemoveProject(target);
        }}
      />
      <PlanReviewDialog
        open={planApproval !== null}
        onOpenChange={(next) => {
          if (!next) setPlanApproval(null);
        }}
        plan={planApproval?.plan ?? ""}
        sessionId={
          planApproval ? useChat.getState().sessions[planApproval.sessionKey]?.appId : undefined
        }
        onImplement={async ({ plan, comments, model, mode }) => {
          const target = planApproval;
          if (!target) return;
          const key = target.sessionKey;
          if (!key) return;
          const session = useChat.getState().sessions[key];
          try {
            const body = comments
              ? `Implement the plan below. Comments:\n${comments}\n\n${plan}`
              : `Implement the plan below:\n\n${plan}`;
            if (mode === "fresh") {
              if (!session?.cwd) throw new Error("The planning session has no workspace");
              const trust = await api.workspaceTrust(session.cwd);
              const freshKey = await useChat.getState().startNew({
                cwd: session.cwd,
                trusted: trust.effective,
              });
              if (!freshKey) throw new Error("Could not start the implementation session");
              if (model) {
                await api.setModel(freshKey, model.provider, model.id);
              } else if (session.model) {
                await api.setModel(freshKey, session.model.provider, session.model.id);
                if (session.thinking) await api.setThinking(freshKey, session.thinking);
              }
              const sent = await useChat.getState().sendProgrammatic(freshKey, body);
              if (!sent) throw new Error("Could not send the plan to the new session");
              setPlanApproval(null);
              return;
            }
            if (session?.appId && model) {
              await api.setModel(session.appId, model.provider, model.id);
            }
            // Leave plan mode first: the guard blocks writes while it is on.
            if (session?.appId && session.statuses["pis:plan"] === "plan") {
              await api.prompt({ sessionId: session.appId, message: "/pis-plan off" });
            }
            if (mode === "compact" && session?.appId) {
              await api.compactSession(session.appId);
            }
            const sent = await useChat.getState().sendProgrammatic(key, body);
            if (!sent)
              throw new Error(useChat.getState().sessions[key]?.error ?? "Could not send the plan");
            setPlanApproval(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
            throw err;
          }
        }}
        onRefine={async ({ plan, comments }) => {
          const target = planApproval;
          if (!target) return;
          const key = target.sessionKey;
          if (!key) return;
          try {
            const body = `Refine the plan below. Comments:\n${comments}\n\n${plan}`;
            const sent = await useChat.getState().sendProgrammatic(key, body);
            if (!sent)
              throw new Error(useChat.getState().sessions[key]?.error ?? "Could not send the plan");
            setPlanApproval(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
            throw err;
          }
        }}
      />
      <CompactDialog
        open={compactDialog !== null}
        onOpenChange={(next) => {
          if (!next) setCompactDialog(null);
        }}
        mode={compactDialog?.mode ?? "compact"}
        onCompact={handleCompactFocus}
        onHandoff={handleHandoff}
        onShake={handleShake}
      />
      <ScheduleDialog
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
        sessionFile={active?.path}
        workspace={active?.cwd ?? selected?.path ?? ""}
      />
      <SessionTreeDialog
        open={treeOpen}
        onOpenChange={setTreeOpen}
        sessionId={active?.appId}
        onNavigate={handleNavigate}
        onClone={handleClone}
      />
      <TrustDialog
        info={trustInfo}
        open={trustOpen}
        onOpenChange={(open) => {
          if (!open) settleTrust({ decided: false, trusted: false });
        }}
        onChoose={(trusted) => void chooseTrust(trusted)}
      />
      <ModelPickerDialog
        open={modelPickerOpen}
        onOpenChange={setModelPickerOpen}
        session={active}
        onChooseModel={async (model) => {
          const key = useChat.getState().activeKey;
          if (key) await useChat.getState().chooseModel(key, model);
        }}
        onChooseThinking={async (level) => {
          const key = useChat.getState().activeKey;
          if (key) await useChat.getState().chooseThinking(key, level);
        }}
        onToggleAutoCompaction={async (enabled) => {
          const key = useChat.getState().activeKey;
          if (key) await useChat.getState().setAutoCompaction(key, enabled);
        }}
        onRefresh={async () => {
          const key = useChat.getState().activeKey;
          if (key) await useChat.getState().refreshModels(key);
        }}
      />
      <RenameDialog
        open={renameOpen}
        onOpenChange={setRenameOpen}
        initial={active?.name ?? ""}
        onSave={handleRename}
      />
      <Toaster />
    </div>
  );
}

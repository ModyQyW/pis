import { AlertCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "../lib/toast";

import { BrandMark } from "../components/BrandMark";
import type { PaletteAction } from "../components/CommandPalette";
import type { CompactMode } from "../components/CompactDialog";
import { Composer, type ComposerHandle } from "../components/Composer";
import { DialogDock } from "../components/DialogDock";
import { EmptyState } from "../components/EmptyState";
import { ExtensionStatusRail } from "../components/ExtensionStatusRail";
import { OnboardingChecklist } from "../components/OnboardingChecklist";
import { RightPanel } from "../components/RightPanel";
import { SessionActions } from "../components/SessionActions";
import { SessionTranscript } from "../components/SessionTranscript";
import { Sidebar } from "../components/Sidebar";
import { TopBar } from "../components/TopBar";
import { Button } from "../components/ui/button";
import { api } from "../lib/api";
import { insideShell } from "../lib/api-env";
import { checkpointExternalCommand } from "../lib/checkpoint-mode";
import { insertSlashCommand } from "../lib/composer-command";
import { t } from "../lib/i18n";
import { effectiveBindings, formatCombo } from "../lib/keybindings";
import type { Attachment } from "../lib/pi-types";
import { indexEntries, overlayRuns, withLive } from "../lib/transcript";
import type { Bootstrap, Workspace } from "../lib/types";
import { useChat } from "../store/chat";
import { AppDialogs, type PlanApproval } from "./AppDialogs";
import { buildPaletteActions } from "./palette-actions";
import { useAppearance } from "./use-appearance";
import { useExternalLinks } from "./use-external-links";
import { useProjectSessions } from "./use-project-sessions";
import { useSessionActions } from "./use-session-actions";
import { useShellCommands } from "./use-shell-commands";
import { useTranscriptEffects } from "./use-transcript-effects";
import { useWorkspaceLifecycle, useWorkspaceSelection } from "./use-workspace-lifecycle";

export function App() {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(
    () => typeof window === "undefined" || !window.matchMedia("(max-width: 900px)").matches,
  );
  const [rightOpen, setRightOpen] = useState(false);

  const [vibeOpen, setVibeOpen] = useState(false);
  const [collabOpen, setCollabOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [rootsOpen, setRootsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mcpOpen, setMCPOpen] = useState(false);
  const [piConfigOpen, setPiConfigOpen] = useState(false);
  const [piConfigHash, setPiConfigHash] = useState("");
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  const [checkpointsOpen, setCheckpointsOpen] = useState(false);
  const [treeOpen, setTreeOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [deleteTargets, setDeleteTargets] = useState<string[]>([]);
  const [projectDelete, setProjectDelete] = useState<Workspace | null>(null);
  const [planApproval, setPlanApproval] = useState<PlanApproval | null>(null);
  const [compactDialog, setCompactDialog] = useState<{ mode: CompactMode } | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [webPreviewOpen, setWebPreviewOpen] = useState(false);
  const [collectConfirm, setCollectConfirm] = useState(false);

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((open) => !open);
    if (window.matchMedia("(max-width: 900px)").matches) setRightOpen(false);
  }, []);
  const toggleRight = useCallback(() => {
    setRightOpen((open) => !open);
    if (window.matchMedia("(max-width: 900px)").matches) setSidebarOpen(false);
  }, []);

  const activeKey = useChat((s) => s.activeKey);
  const active = useChat((s) => (s.activeKey ? (s.sessions[s.activeKey] ?? null) : null));
  // Subscribe to compact signatures so streaming deltas do not rebuild Sidebar nodes.
  const sessionMetaSignature = useChat((s) =>
    Object.values(s.sessions)
      .map(
        (session) =>
          `${session.key}\0${session.cwd}\0${session.path ?? ""}\0${session.name}\0${session.status}\0${session.streaming ? 1 : 0}\0${session.dialogs.length}`,
      )
      .join("\n"),
  );
  const sessionRunSignature = useChat((s) =>
    Object.values(s.sessions)
      .map(
        (session) =>
          `${session.key}:${session.streaming ? 1 : 0}:${session.status}:${session.error ? 1 : 0}`,
      )
      .join("\n"),
  );
  const bindings = useMemo(
    () => effectiveBindings(boot?.settings.keybindings),
    [boot?.settings.keybindings],
  );
  const { selected, setSelected, displayWorkspace, selectWorkspace } = useWorkspaceSelection({
    boot,
    activeCwd: active?.cwd,
  });

  const openSessions = useMemo(
    () => Object.values(useChat.getState().sessions),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessionMetaSignature],
  );
  // Compile recorded entries once per entry change, then overlay live tool runs
  // without reindexing the transcript on every tool_execution_update.
  const baseTranscript = useMemo(
    () => (active ? indexEntries(active.entries) : null),
    [active?.entries],
  );
  const transcript = useMemo(
    () => (baseTranscript && active ? overlayRuns(baseTranscript, active.runs) : null),
    [baseTranscript, active?.runs],
  );
  const items = useMemo(
    () =>
      transcript && active ? withLive(transcript, active.live, active.runs, active.truncated) : [],
    [transcript, active?.live, active?.runs, active?.truncated],
  );

  useTranscriptEffects({
    voice: boot?.settings.voice,
    activeKey,
    activeStatus: active?.status,
    streaming: Boolean(active?.streaming),
    transcript,
    transcriptLoaded: Boolean(active?.transcriptLoaded),
    items,
    setPlanApproval,
  });

  const {
    theme,
    colorPalette,
    effectiveSendOnEnter,
    applyBootstrapAppearance,
    chooseTheme,
    choosePalette,
  } = useAppearance({
    boot,
    workspacePath: displayWorkspace?.path,
  });

  const load = useCallback(async () => {
    try {
      const next = await api.bootstrap();
      setBoot(next);
      applyBootstrapAppearance(next);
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
  }, [applyBootstrapAppearance]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (boot) setPiConfigHash(boot.settings.piConfigHash ?? "");
  }, [boot]);

  useExternalLinks();

  const {
    projectSessions,
    sessionHasMore,
    pinnedPaths,
    setPinnedPaths,
    refreshProjectSessions,
    loadMoreSessions,
    trustInfo,
    setTrustInfo,
    trustOpen,
    setTrustOpen,
    ensureTrust,
    settleTrust,
    chooseTrust,
    authStatus,
    authChecking,
    checkAuth,
  } = useProjectSessions({ boot, selected });

  // Keep the callback stable so LoginDialog IPC listeners stay subscribed during streaming.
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

  const {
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
  } = useWorkspaceLifecycle({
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
  });

  const {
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
  } = useSessionActions({
    selected,
    refreshProjectSessions,
    openSummary: handleOpenSummary,
    setPinnedPaths,
  });

  const { updateReady, updateBlocked, restartToUpdate } = useShellCommands({
    boot,
    setBoot,
    bindings,
    activeKey,
    selectedPath: selected?.path,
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
  });

  const checkpointMode = boot?.checkpoint?.mode ?? "pis";
  const externalCheckpointCommand = checkpointExternalCommand(checkpointMode);
  const composerRef = useRef<ComposerHandle>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const composerDraft = active ? active.draft : draft;
  const setComposerDraft = useCallback(
    (text: string) => {
      if (activeKey) useChat.getState().setDraft(activeKey, text);
      else setDraft(text);
    },
    [activeKey],
  );
  const insertComposerCommand = useCallback(
    (command: string) => {
      if (composerRef.current) {
        composerRef.current.insertCommand(command);
        return;
      }
      const session = activeKey ? useChat.getState().activeSession() : undefined;
      setComposerDraft(insertSlashCommand(session?.draft ?? draftRef.current, command));
    },
    [activeKey, setComposerDraft],
  );

  const actions = useMemo<PaletteAction[]>(
    () =>
      buildPaletteActions({
        ready: Boolean(boot),
        bindings,
        checkpointMode,
        insertComposerCommand,
        load,
        handleNewChat,
        handleOpenProject,
        handleClone,
        handleCompact,
        handlePack,
        handleRedact,
        handleImportSession,
        handleUnpackSession,
        choosePalette,
        toggleRight,
        toggleSidebar,
        setWorktreeOpen,
        setCheckpointsOpen,
        setTreeOpen,
        setCompactDialog,
        setScheduleOpen,
        setMCPOpen,
        setSettingsOpen,
        setRenameOpen,
        setModelPickerOpen,
        setLoginOpen,
        setTrustOpen,
        setVibeOpen,
        setSecurityOpen,
        setCollabOpen,
        setRootsOpen,
        setCollectConfirm,
        setWebPreviewOpen,
        setTrustInfo,
      }),
    [
      boot,
      bindings,
      checkpointMode,
      insertComposerCommand,
      load,
      handleNewChat,
      handleOpenProject,
      handleClone,
      handleCompact,
      handlePack,
      handleRedact,
      handleImportSession,
      handleUnpackSession,
      choosePalette,
      toggleRight,
      toggleSidebar,
      setTrustInfo,
      setTrustOpen,
    ],
  );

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
          updateBlocked={updateBlocked}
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
                onCheckpoints={
                  checkpointMode === "off"
                    ? undefined
                    : () => {
                        if (externalCheckpointCommand) {
                          insertComposerCommand(externalCheckpointCommand);
                        } else setCheckpointsOpen(true);
                      }
                }
                externalCheckpointCommand={externalCheckpointCommand}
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
            (!authStatus.ready || !selected?.path) ? (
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
              ref={composerRef}
              draft={composerDraft}
              onDraft={setComposerDraft}
              onSubmit={() => void submit()}
              running={running}
              onStop={stop}
              disabled={
                !boot.pi.compatible || active?.status === "loading" || active?.status === "error"
              }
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
                void (async () => {
                  const key = await ensureSession();
                  if (key) await useChat.getState().togglePlan(key);
                })().catch((err) => toast.error(err instanceof Error ? err.message : String(err)));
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

      <AppDialogs
        boot={boot}
        active={active}
        displayWorkspace={displayWorkspace}
        actions={actions}
        theme={theme}
        colorPalette={colorPalette}
        piConfigHash={piConfigHash}
        setPiConfigHash={setPiConfigHash}
        paletteOpen={paletteOpen}
        setPaletteOpen={setPaletteOpen}
        settingsOpen={settingsOpen}
        setSettingsOpen={setSettingsOpen}
        vibeOpen={vibeOpen}
        setVibeOpen={setVibeOpen}
        collabOpen={collabOpen}
        setCollabOpen={setCollabOpen}
        securityOpen={securityOpen}
        setSecurityOpen={setSecurityOpen}
        rootsOpen={rootsOpen}
        setRootsOpen={setRootsOpen}
        piConfigOpen={piConfigOpen}
        setPiConfigOpen={setPiConfigOpen}
        mcpOpen={mcpOpen}
        setMCPOpen={setMCPOpen}
        previewUrl={previewUrl}
        setPreviewUrl={setPreviewUrl}
        webPreviewOpen={webPreviewOpen}
        setWebPreviewOpen={setWebPreviewOpen}
        collectConfirm={collectConfirm}
        setCollectConfirm={setCollectConfirm}
        checkpointsOpen={checkpointsOpen}
        setCheckpointsOpen={setCheckpointsOpen}
        worktreeOpen={worktreeOpen}
        setWorktreeOpen={setWorktreeOpen}
        loginOpen={loginOpen}
        setLoginOpen={setLoginOpen}
        deleteTargets={deleteTargets}
        setDeleteTargets={setDeleteTargets}
        projectDelete={projectDelete}
        setProjectDelete={setProjectDelete}
        planApproval={planApproval}
        setPlanApproval={setPlanApproval}
        compactDialog={compactDialog}
        setCompactDialog={setCompactDialog}
        scheduleOpen={scheduleOpen}
        setScheduleOpen={setScheduleOpen}
        treeOpen={treeOpen}
        setTreeOpen={setTreeOpen}
        trustInfo={trustInfo}
        trustOpen={trustOpen}
        settleTrust={settleTrust}
        chooseTrust={chooseTrust}
        ensureTrust={ensureTrust}
        modelPickerOpen={modelPickerOpen}
        setModelPickerOpen={setModelPickerOpen}
        renameOpen={renameOpen}
        setRenameOpen={setRenameOpen}
        setSelected={setSelected}
        load={load}
        refreshProjectSessions={refreshProjectSessions}
        chooseTheme={chooseTheme}
        choosePalette={choosePalette}
        loginDone={loginDone}
        handleOpenSummary={handleOpenSummary}
        handleOpenPath={handleOpenPath}
        handleRemoveProject={handleRemoveProject}
        handleCollectSessions={handleCollectSessions}
        handleCompactFocus={handleCompactFocus}
        handleHandoff={handleHandoff}
        handleShake={handleShake}
        handleNavigate={handleNavigate}
        handleClone={handleClone}
        handleRename={handleRename}
      />
    </div>
  );
}

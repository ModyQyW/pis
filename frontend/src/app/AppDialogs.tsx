import { lazy, Suspense, useState, type Dispatch, type SetStateAction } from "react";
import { CheckpointsDialog } from "../components/CheckpointsDialog";
import { CollabDialog } from "../components/CollabDialog";
import { CommandPalette, type PaletteAction } from "../components/CommandPalette";
import { CompactDialog, type CompactMode } from "../components/CompactDialog";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FilePreviewDialog } from "../components/FilePreviewDialog";
import { MCPDialog } from "../components/MCPDialog";
import { ModelPickerDialog } from "../components/ModelPickerDialog";
import { PiConfigDialog } from "../components/PiConfigDialog";
import { PlanReviewDialog } from "../components/PlanReviewDialog";
import { RenameDialog } from "../components/RenameDialog";
import { ScheduleDialog } from "../components/ScheduleDialog";
import { SecurityDialog } from "../components/SecurityDialog";
import { SessionTreeDialog } from "../components/SessionTreeDialog";
import { SettingsDialog } from "../components/SettingsDialog";
import { TrustDialog } from "../components/TrustDialog";
import { VibeDialog } from "../components/VibeDialog";
import { WebPreviewDialog } from "../components/WebPreviewDialog";
import { WorkspaceRootsDialog } from "../components/WorkspaceRootsDialog";
import { WorktreeDialog } from "../components/WorktreeDialog";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { Toaster, toast } from "../lib/toast";
import type { Bootstrap, Palette, Theme, Workspace } from "../lib/types";
import type { Info as TrustInfo, Summary } from "../mygo";
import { useChat, type ChatSession } from "../store/chat";
import type { TrustChoice } from "./use-project-sessions";

const LoginDialog = lazy(() =>
  import("../components/LoginDialog").then((m) => ({ default: m.LoginDialog })),
);

export type PlanApproval = {
  id: string;
  sessionKey: string;
  plan: string;
};

export type AppDialogsProps = {
  boot: Bootstrap;
  active: ChatSession | null;
  displayWorkspace: Workspace | null;
  actions: PaletteAction[];
  theme: Theme;
  colorPalette: Palette;
  piConfigHash: string;
  setPiConfigHash: Dispatch<SetStateAction<string>>;
  paletteOpen: boolean;
  setPaletteOpen: Dispatch<SetStateAction<boolean>>;
  settingsOpen: boolean;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  vibeOpen: boolean;
  setVibeOpen: Dispatch<SetStateAction<boolean>>;
  collabOpen: boolean;
  setCollabOpen: Dispatch<SetStateAction<boolean>>;
  securityOpen: boolean;
  setSecurityOpen: Dispatch<SetStateAction<boolean>>;
  rootsOpen: boolean;
  setRootsOpen: Dispatch<SetStateAction<boolean>>;
  piConfigOpen: boolean;
  setPiConfigOpen: Dispatch<SetStateAction<boolean>>;
  mcpOpen: boolean;
  setMCPOpen: Dispatch<SetStateAction<boolean>>;
  previewUrl: string | null;
  setPreviewUrl: Dispatch<SetStateAction<string | null>>;
  webPreviewOpen: boolean;
  setWebPreviewOpen: Dispatch<SetStateAction<boolean>>;
  collectConfirm: boolean;
  setCollectConfirm: Dispatch<SetStateAction<boolean>>;
  checkpointsOpen: boolean;
  setCheckpointsOpen: Dispatch<SetStateAction<boolean>>;
  worktreeOpen: boolean;
  setWorktreeOpen: Dispatch<SetStateAction<boolean>>;
  loginOpen: boolean;
  setLoginOpen: Dispatch<SetStateAction<boolean>>;
  deleteTargets: string[];
  setDeleteTargets: Dispatch<SetStateAction<string[]>>;
  projectDelete: Workspace | null;
  setProjectDelete: Dispatch<SetStateAction<Workspace | null>>;
  planApproval: PlanApproval | null;
  setPlanApproval: Dispatch<SetStateAction<PlanApproval | null>>;
  compactDialog: { mode: CompactMode } | null;
  setCompactDialog: Dispatch<SetStateAction<{ mode: CompactMode } | null>>;
  scheduleOpen: boolean;
  setScheduleOpen: Dispatch<SetStateAction<boolean>>;
  treeOpen: boolean;
  setTreeOpen: Dispatch<SetStateAction<boolean>>;
  trustInfo: TrustInfo | null;
  trustOpen: boolean;
  settleTrust: (choice: TrustChoice) => void;
  chooseTrust: (trustedChoice: boolean) => Promise<void>;
  ensureTrust: (ws: Workspace | null) => Promise<TrustChoice>;
  modelPickerOpen: boolean;
  setModelPickerOpen: Dispatch<SetStateAction<boolean>>;
  renameOpen: boolean;
  setRenameOpen: Dispatch<SetStateAction<boolean>>;
  setSelected: Dispatch<SetStateAction<Workspace | null>>;
  load: () => Promise<void>;
  refreshProjectSessions: () => Promise<void>;
  chooseTheme: (next: Theme) => Promise<void>;
  choosePalette: (next: Palette) => Promise<void>;
  loginDone: () => void;
  handleOpenSummary: (summary: Summary) => Promise<void>;
  handleOpenPath: (path: string) => Promise<void>;
  handleRemoveProject: (ws: Workspace) => Promise<void>;
  handleCollectSessions: () => Promise<void>;
  handleCompactFocus: (focus: string) => Promise<void>;
  handleHandoff: (focus: string) => Promise<void>;
  handleShake: (mode: "elide" | "images" | "thinking") => Promise<void>;
  handleNavigate: (entryId: string, summarize: boolean) => Promise<void>;
  handleClone: () => Promise<void>;
  handleRename: (name: string) => Promise<void>;
};

/**
 * Mount all top-level application dialogs and the toast container.
 */
export function AppDialogs({
  boot,
  active,
  displayWorkspace,
  actions,
  theme,
  colorPalette,
  piConfigHash,
  setPiConfigHash,
  paletteOpen,
  setPaletteOpen,
  settingsOpen,
  setSettingsOpen,
  vibeOpen,
  setVibeOpen,
  collabOpen,
  setCollabOpen,
  securityOpen,
  setSecurityOpen,
  rootsOpen,
  setRootsOpen,
  piConfigOpen,
  setPiConfigOpen,
  mcpOpen,
  setMCPOpen,
  previewUrl,
  setPreviewUrl,
  webPreviewOpen,
  setWebPreviewOpen,
  collectConfirm,
  setCollectConfirm,
  checkpointsOpen,
  setCheckpointsOpen,
  worktreeOpen,
  setWorktreeOpen,
  loginOpen,
  setLoginOpen,
  deleteTargets,
  setDeleteTargets,
  projectDelete,
  setProjectDelete,
  planApproval,
  setPlanApproval,
  compactDialog,
  setCompactDialog,
  scheduleOpen,
  setScheduleOpen,
  treeOpen,
  setTreeOpen,
  trustInfo,
  trustOpen,
  settleTrust,
  chooseTrust,
  ensureTrust,
  modelPickerOpen,
  setModelPickerOpen,
  renameOpen,
  setRenameOpen,
  setSelected,
  load,
  refreshProjectSessions,
  chooseTheme,
  choosePalette,
  loginDone,
  handleOpenSummary,
  handleOpenPath,
  handleRemoveProject,
  handleCollectSessions,
  handleCompactFocus,
  handleHandoff,
  handleShake,
  handleNavigate,
  handleClone,
  handleRename,
}: AppDialogsProps) {
  const [deleting, setDeleting] = useState(false);

  return (
    <>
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
        onTheme={(next) => void chooseTheme(next)}
        palette={colorPalette}
        onPalette={(next) => void choosePalette(next)}
        onReload={load}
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
            const ws: Workspace = {
              path: result.worktree,
              name:
                result.branch ||
                result.worktree.split(/[\\/]/).filter(Boolean).pop() ||
                result.worktree,
              lastOpened: new Date().toISOString(),
            };
            const choice = await ensureTrust(ws);
            if (!choice.decided) return false;
            const opened = await api.openProject(result.worktree);
            await load();
            const oldKey = useChat.getState().activeKey;
            setSelected(opened);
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
                  // Unsaved new chats have no JSONL file on disk yet; treat them as closed.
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
            // Leave plan mode first because the guard blocks writes while it is active.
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
        workspace={displayWorkspace?.path ?? ""}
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
    </>
  );
}

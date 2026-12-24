import {
  Bot,
  Circle,
  CircleAlert,
  CircleCheck,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  ListTodo,
  Loader2,
  Minus,
  PanelRightClose,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  Undo2,
  Users,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";

import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { t } from "../lib/i18n";
import { extractSubagents, type SubagentRun } from "../lib/subagents";
import { extractTodos, type TodoItem } from "../lib/todos";
import { toast } from "../lib/toast";
import type { Hit, Status } from "../mygo";
import type { ChatSession } from "../store/chat";
import type { Workspace } from "../lib/types";
const AgentsDialog = lazy(() =>
  import("./AgentsDialog").then((m) => ({ default: m.AgentsDialog })),
);
const CommitDialog = lazy(() =>
  import("./CommitDialog").then((m) => ({ default: m.CommitDialog })),
);
const ConfirmDialog = lazy(() =>
  import("./ConfirmDialog").then((m) => ({ default: m.ConfirmDialog })),
);
const DiffDialog = lazy(() => import("./DiffDialog").then((m) => ({ default: m.DiffDialog })));
const FilePreviewDialog = lazy(() =>
  import("./FilePreviewDialog").then((m) => ({ default: m.FilePreviewDialog })),
);
const ForgeDialog = lazy(() => import("./ForgeDialog").then((m) => ({ default: m.ForgeDialog })));
const ReviewDialog = lazy(() =>
  import("./ReviewDialog").then((m) => ({ default: m.ReviewDialog })),
);
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

type Tab = "changes" | "files" | "plan" | "agents";

export function RightPanel({
  workspace,
  session,
  onClose,
}: {
  workspace: Workspace | null;
  session?: ChatSession | null;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>("changes");
  const [status, setStatus] = useState<Status | null>(null);
  const [files, setFiles] = useState<Hit[]>([]);
  const [query, setQuery] = useState("");
  const [statusLoading, setStatusLoading] = useState(false);
  const [filesLoading, setFilesLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [diffPath, setDiffPath] = useState<string | null>(null);
  const [filePath, setFilePath] = useState<string | null>(null);
  const [revertPath, setRevertPath] = useState<string | null>(null);
  const [commitOpen, setCommitOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [forgeOpen, setForgeOpen] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);

  const workspacePath = workspace?.path;
  const sessionKey = session?.key;
  const streaming = Boolean(session?.streaming);
  const entriesLength = session?.entries.length ?? 0;
  const [transcriptTick, setTranscriptTick] = useState(0);
  const previousStreaming = useRef(false);
  const previousSessionKey = useRef<string | undefined>(undefined);
  const loading = statusLoading || filesLoading;

  // A workspace switch must not leave the previous project's rows clickable.
  useEffect(() => {
    setStatus(null);
    setFiles([]);
    setError(null);
    setQuery("");
    setDiffPath(null);
    setFilePath(null);
    setRevertPath(null);
    setCommitOpen(false);
    setReviewOpen(false);
    setForgeOpen(false);
    setStatusLoading(false);
    setFilesLoading(false);
  }, [workspacePath]);

  // Refresh once when a turn settles, and debounce entry changes while idle.
  useEffect(() => {
    const keyChanged = previousSessionKey.current !== sessionKey;
    previousSessionKey.current = sessionKey;
    const settled = previousStreaming.current && !streaming;
    previousStreaming.current = streaming;
    if (!sessionKey || keyChanged) return;
    if (settled) {
      setTranscriptTick((value) => value + 1);
      return;
    }
    if (streaming) return;
    const timer = window.setTimeout(() => setTranscriptTick((value) => value + 1), 400);
    return () => window.clearTimeout(timer);
  }, [sessionKey, streaming, entriesLength]);

  useEffect(() => {
    if (!workspacePath) {
      setStatus(null);
      setStatusLoading(false);
      return;
    }
    let alive = true;
    setStatusLoading(true);
    setError(null);
    void api
      .gitStatus(workspacePath)
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
        return null;
      })
      .then((st) => {
        if (!alive) return;
        if (st) setStatus(st);
      })
      .finally(() => {
        if (alive) setStatusLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [workspacePath, sessionKey, transcriptTick, refresh]);

  useEffect(() => {
    if (!workspacePath || tab !== "files") return;
    let alive = true;
    setFilesLoading(true);
    void api
      .listFiles(workspacePath, 300)
      .catch(() => [])
      .then((list) => {
        if (alive) setFiles(list);
      })
      .finally(() => {
        if (alive) setFilesLoading(false);
      });
    return () => {
      alive = false;
      setFilesLoading(false);
    };
  }, [workspacePath, tab, transcriptTick, refresh]);

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, query]);
  const todos = useMemo(() => extractTodos(session?.entries ?? []), [session?.entries]);
  const subagents = useMemo(
    () => extractSubagents(session?.entries ?? [], session?.live?.blocks ?? []),
    [session?.entries, session?.live?.blocks],
  );

  const changed = status?.files.length ?? 0;
  const staged = status?.files.filter((file) => file.staged).length ?? 0;
  const canReview = Boolean(session?.appId);
  const doneTodos = todos.filter((todo) => todo.done).length;

  return (
    <aside className="flex w-[var(--right-width)] shrink-0 flex-col border-l border-border bg-surface/50">
      <div className="flex h-[52px] shrink-0 items-center gap-1 border-b border-border/70 px-2">
        <TabButton active={tab === "changes"} onClick={() => setTab("changes")}>
          <GitBranch size={12} />
          {t("Changes")}
          {changed > 0 ? (
            <span className="ml-0.5 rounded-full bg-surface-3 px-1 text-micro tabular-nums text-subtle">
              {changed}
            </span>
          ) : null}
        </TabButton>
        <TabButton active={tab === "files"} onClick={() => setTab("files")}>
          <FileText size={12} />
          {t("Files")}
        </TabButton>
        <TabButton active={tab === "plan"} onClick={() => setTab("plan")}>
          <ListTodo size={12} />
          {t("Plan")}
          {todos.length > 0 ? (
            <span className="ml-0.5 rounded-full bg-surface-3 px-1 text-micro tabular-nums text-subtle">
              {doneTodos}/{todos.length}
            </span>
          ) : null}
        </TabButton>
        <TabButton active={tab === "agents"} onClick={() => setTab("agents")}>
          <Users size={12} />
          {t("Agents")}
          {subagents.length > 0 ? (
            <span className="ml-0.5 rounded-full bg-surface-3 px-1 text-micro tabular-nums text-subtle">
              {subagents.length}
            </span>
          ) : null}
        </TabButton>
        <Tooltip>
          <TooltipTrigger
            onClick={() => setRefresh((v) => v + 1)}
            className="ml-auto flex size-7 items-center justify-center rounded-md text-subtle transition-colors hover:bg-surface-2 hover:text-fg"
            aria-label={t("Refresh panel")}
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
          </TooltipTrigger>
          <TooltipContent>{t("Refresh panel")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            onClick={onClose}
            className="flex size-7 items-center justify-center rounded-md text-subtle transition-colors hover:bg-surface-2 hover:text-fg"
            aria-label={t("Close panel")}
          >
            <PanelRightClose size={14} />
          </TooltipTrigger>
          <TooltipContent>{t("Close panel")}</TooltipContent>
        </Tooltip>
      </div>

      {workspace ? (
        <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2 text-label text-subtle">
          <GitBranch size={11} className="text-faint" />
          <span className="truncate font-mono">{status?.branch || "—"}</span>
          {status?.ahead ? <span className="text-success">↑{status.ahead}</span> : null}
          {status?.behind ? <span className="text-warning">↓{status.behind}</span> : null}
          <span className="ml-auto truncate text-micro text-faint">
            {tab === "changes"
              ? t("{count} changed", { count: changed })
              : tab === "files"
                ? t("{count} files", { count: files.length })
                : tab === "plan"
                  ? t("{done}/{total} steps", { done: doneTodos, total: todos.length })
                  : t("{count} subagents", { count: subagents.length })}
          </span>
        </div>
      ) : null}

      {tab === "changes" && workspace ? (
        <div className="flex items-center gap-1 border-b border-border/60 px-2 py-1.5">
          <button
            type="button"
            disabled={changed === 0}
            onClick={() => setCommitOpen(true)}
            className="flex h-6 items-center gap-1 rounded-md border border-control px-2 text-micro text-subtle transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40"
          >
            <GitCommitHorizontal size={11} />
            {t("Commit")}
            {staged > 0 ? <span className="text-faint">· {staged}</span> : null}
          </button>
          <button
            type="button"
            disabled={!canReview}
            onClick={() => setReviewOpen(true)}
            className="flex h-6 items-center gap-1 rounded-md border border-control px-2 text-micro text-subtle transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40"
          >
            <ScanSearch size={11} />
            {t("Review")}
          </button>
          <button
            type="button"
            onClick={() => setForgeOpen(true)}
            className="flex h-6 items-center gap-1 rounded-md border border-control px-2 text-micro text-subtle transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <GitPullRequest size={11} />
            {t("Pull requests")}
          </button>
          <button
            type="button"
            onClick={() => setAgentsOpen(true)}
            className="ml-auto flex h-6 items-center gap-1 rounded-md px-1.5 text-micro text-faint transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <Bot size={11} />
            {t("Agents")}
          </button>
        </div>
      ) : null}

      {tab === "files" ? (
        <div className="flex items-center gap-2 border-b border-border/60 px-3">
          <Search size={12} className="text-faint" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("Filter files…")}
            aria-label={t("Filter files…")}
            className="h-8 min-w-0 flex-1 bg-transparent text-label placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)]"
          />
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin p-1.5">
        {!workspace ? (
          <Empty
            icon={<GitBranch size={15} />}
            title={t("No project")}
            detail={t("Open a project to see changes.")}
          />
        ) : tab === "changes" ? (
          tabChanges(
            status,
            error,
            statusLoading,
            setDiffPath,
            setRevertPath,
            async (paths) => {
              try {
                await api.gitStage(workspace.path, paths);
                setRefresh((value) => value + 1);
              } catch (err) {
                toast.error(err instanceof Error ? err.message : String(err));
              }
            },
            async (paths) => {
              try {
                await api.gitUnstage(workspace.path, paths);
                setRefresh((value) => value + 1);
              } catch (err) {
                toast.error(err instanceof Error ? err.message : String(err));
              }
            },
          )
        ) : tab === "files" ? (
          <FileList files={filteredFiles} onOpen={setFilePath} />
        ) : tab === "plan" ? (
          <TodoList todos={todos} />
        ) : (
          <SubagentList runs={subagents} />
        )}
      </div>

      {workspace && diffPath ? (
        <Suspense fallback={null}>
          <DiffDialog
            open
            onOpenChange={(open) => !open && setDiffPath(null)}
            workspace={status?.root || workspace.path}
            path={diffPath}
            sessionKey={session?.key}
            onChanged={() => setRefresh((value) => value + 1)}
          />
        </Suspense>
      ) : null}
      {workspace && filePath ? (
        <Suspense fallback={null}>
          <FilePreviewDialog
            open
            onOpenChange={(open) => !open && setFilePath(null)}
            workspace={workspace.path}
            path={filePath}
          />
        </Suspense>
      ) : null}
      {workspace && commitOpen ? (
        <Suspense fallback={null}>
          <CommitDialog
            open={commitOpen}
            onOpenChange={setCommitOpen}
            workspace={status?.root || workspace.path}
            status={status}
            onCommitted={() => setRefresh((value) => value + 1)}
          />
        </Suspense>
      ) : null}
      {workspace && reviewOpen ? (
        <Suspense fallback={null}>
          <ReviewDialog
            open={reviewOpen}
            onOpenChange={setReviewOpen}
            workspace={status?.root || workspace.path}
            sessionId={session?.appId ?? null}
          />
        </Suspense>
      ) : null}
      {workspace && forgeOpen ? (
        <Suspense fallback={null}>
          <ForgeDialog
            open={forgeOpen}
            onOpenChange={setForgeOpen}
            workspace={status?.root || workspace.path}
            sessionId={session?.appId ?? null}
          />
        </Suspense>
      ) : null}
      {workspace && agentsOpen ? (
        <Suspense fallback={null}>
          <AgentsDialog open={agentsOpen} onOpenChange={setAgentsOpen} workspace={workspace.path} />
        </Suspense>
      ) : null}
      {revertPath ? (
        <Suspense fallback={null}>
          <ConfirmDialog
            open={Boolean(revertPath)}
            onOpenChange={(next) => !next && setRevertPath(null)}
            title={t("Revert {path}?", { path: revertPath ?? "file" })}
            message={t(
              "This restores the file from HEAD and discards both staged and unstaged changes. This cannot be undone by PiS.",
            )}
            confirmLabel={t("Revert file")}
            danger
            onConfirm={async () => {
              if (!workspace || !revertPath) return;
              try {
                await api.revertFile(workspace.path, revertPath);
                setRevertPath(null);
                setRefresh((v) => v + 1);
                toast.success(t("File reverted"));
              } catch (err) {
                toast.error(err instanceof Error ? err.message : String(err));
              }
            }}
          />
        </Suspense>
      ) : null}
    </aside>
  );
}

function tabChanges(
  status: Status | null,
  error: string | null,
  loading: boolean,
  onOpenDiff: (path: string) => void,
  onRevert: (path: string) => void,
  onStage: (paths: string[]) => Promise<void>,
  onUnstage: (paths: string[]) => Promise<void>,
) {
  if (loading && !status) {
    return <Loading />;
  }
  if (error) {
    return <Empty icon={<GitBranch size={15} />} title={t("Git error")} detail={error} />;
  }
  if (status && !status.isRepo) {
    return (
      <Empty
        icon={<GitBranch size={15} />}
        title={t("Not a git repository")}
        detail={t("Changes are shown for Git projects.")}
      />
    );
  }
  if (!status || status.files.length === 0) {
    return (
      <Empty
        icon={<GitBranch size={15} />}
        title={t("No changes")}
        detail={t("Edits made by pi and your working tree changes appear here.")}
      />
    );
  }
  return (
    <ul className="space-y-1">
      {status.files.map((file) => (
        <li
          key={file.path}
          className="group flex items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-surface-2"
        >
          <button
            type="button"
            onClick={() => onOpenDiff(file.path)}
            className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left"
          >
            <span
              className={cn(
                "flex size-4 shrink-0 items-center justify-center rounded text-micro font-semibold",
                file.status === "??"
                  ? "bg-success/10 text-success"
                  : file.status === "D"
                    ? "bg-danger/10 text-danger"
                    : "bg-surface-3 text-subtle",
              )}
            >
              {file.status === "??" ? "U" : file.status}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-label text-subtle group-hover:text-fg">
                {file.path}
              </span>
              {file.oldPath ? (
                <span className="block truncate text-micro text-faint">
                  {t("from {path}", { path: file.oldPath })}
                </span>
              ) : null}
            </span>
            <span className="shrink-0 text-micro tabular-nums text-faint">
              <span className="text-success">+{file.additions}</span>{" "}
              <span className="text-danger">−{file.deletions}</span>
            </span>
            {file.staged ? <span className="size-1 rounded-full bg-brand" /> : null}
          </button>
          <Tooltip>
            <TooltipTrigger
              onClick={() => void (file.staged ? onUnstage([file.path]) : onStage([file.path]))}
              className="flex size-6 shrink-0 items-center justify-center rounded text-faint opacity-0 transition-opacity hover:bg-surface-2 hover:text-fg focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
              aria-label={
                file.staged
                  ? t("Unstage {path}", { path: file.path })
                  : t("Stage {path}", { path: file.path })
              }
            >
              {file.staged ? <Minus size={11} /> : <Plus size={11} />}
            </TooltipTrigger>
            <TooltipContent>{file.staged ? t("Unstage file") : t("Stage file")}</TooltipContent>
          </Tooltip>
          {file.status !== "??" ? (
            <Tooltip>
              <TooltipTrigger
                onClick={() => onRevert(file.path)}
                className="flex size-6 shrink-0 items-center justify-center rounded text-faint opacity-0 transition-opacity hover:bg-danger/10 hover:text-danger focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
                aria-label={`Revert ${file.path}`}
              >
                <Undo2 size={11} />
              </TooltipTrigger>
              <TooltipContent>{t("Revert to HEAD")}</TooltipContent>
            </Tooltip>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function FileList({ files, onOpen }: { files: Hit[]; onOpen: (path: string) => void }) {
  if (files.length === 0) {
    return (
      <Empty
        icon={<FileText size={15} />}
        title={t("No files")}
        detail={t("No files match this project.")}
      />
    );
  }
  return (
    <ul className="space-y-1">
      {files.map((file) => (
        <li key={file.path}>
          <button
            type="button"
            onClick={() => onOpen(file.path)}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface-2"
          >
            <FileText size={11} className="shrink-0 text-faint" />
            <span className="truncate font-mono text-micro text-subtle">{file.path}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function TodoList({ todos }: { todos: TodoItem[] }) {
  if (todos.length === 0) {
    return (
      <Empty
        icon={<ListTodo size={15} />}
        title={t("No plan yet")}
        detail={t("Plans and todo lists created by pi appear here.")}
      />
    );
  }
  return (
    <ul className="space-y-1 p-1">
      {todos.map((todo) => (
        <li
          key={todo.id}
          className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-label leading-5"
        >
          {todo.done ? (
            <CircleCheck size={13} className="mt-0.5 shrink-0 text-success" />
          ) : (
            <Circle
              size={13}
              className={cn("mt-0.5 shrink-0", todo.active ? "text-brand-ink" : "text-faint")}
            />
          )}
          <span
            className={cn(
              "min-w-0 flex-1",
              todo.done ? "text-faint line-through" : todo.active ? "text-fg" : "text-subtle",
            )}
          >
            {todo.text}
          </span>
          {todo.active ? (
            <span className="shrink-0 text-micro uppercase tracking-label text-brand-ink">
              {t("now")}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function SubagentList({ runs }: { runs: SubagentRun[] }) {
  if (runs.length === 0) {
    return (
      <Empty
        icon={<Users size={15} />}
        title={t("No subagents yet")}
        detail={t("Subagent activity from pi appears here.")}
      />
    );
  }
  return (
    <ul className="space-y-1 p-1">
      {runs.map((run) => (
        <li
          key={run.id}
          className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-label leading-5"
        >
          {run.status === "running" ? (
            <Loader2 size={12} className="mt-1 shrink-0 animate-spin text-brand-ink" />
          ) : run.status === "error" ? (
            <CircleAlert size={13} className="mt-0.5 shrink-0 text-danger" />
          ) : (
            <CircleCheck size={13} className="mt-0.5 shrink-0 text-success" />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-subtle">{run.label}</span>
            {run.agent ? (
              <span className="mt-0.5 block truncate text-micro text-faint">{run.agent}</span>
            ) : null}
            {run.result ? (
              <span className="mt-0.5 line-clamp-2 block text-micro leading-5 text-faint">
                {run.result}
              </span>
            ) : null}
          </span>
          <span className="shrink-0 text-micro uppercase tracking-label text-faint">
            {t(run.status)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Loading() {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-label text-faint">
      <Loader2 size={13} className="animate-spin" />
      {t("Reading changes…")}
    </div>
  );
}

function Empty({ icon, title, detail }: { icon: React.ReactNode; title: string; detail: string }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="flex size-9 items-center justify-center rounded-xl border border-border bg-surface text-faint">
        {icon}
      </div>
      <div className="mt-3 text-label font-medium">{title}</div>
      <p className="mt-1.5 max-w-[240px] text-label leading-5 text-faint">{detail}</p>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex h-7 items-center gap-1.5 rounded-md px-2 text-label font-medium transition-colors",
        active ? "bg-surface-3 text-fg" : "text-subtle hover:bg-surface-2 hover:text-fg",
      )}
    >
      {children}
    </button>
  );
}

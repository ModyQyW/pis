import {
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Folder,
  ListChecks,
  MessageSquare,
  Pin,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { cn } from "../lib/cn";
import { relativeTime } from "../lib/format";
import { pruneSelection } from "../lib/session-selection";
import { t } from "../lib/i18n";
import type { Summary } from "../mygo";
import type { ChatSession } from "../store/chat";
import type { Bootstrap, Workspace } from "../lib/types";
import { BrandMark } from "./BrandMark";
import { Checkbox } from "./ui/checkbox";
import { SectionLabel } from "./ui/section-label";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

/** Controls that stay hidden until hover or keyboard focus on desktop. */
const HOVER_ONLY =
  "focus-visible:opacity-100 group-focus-within:opacity-100 pointer-fine:sm:opacity-0 pointer-fine:sm:group-hover:opacity-100 pointer-fine:sm:group-focus-within:opacity-100";

type SidebarChat = {
  key: string;
  path?: string;
  title: string;
  meta: string;
  leading: ReactNode;
  active: boolean;
  liveKey?: string;
  summary?: Summary;
};

export function Sidebar({
  boot,
  selected,
  onSelect,
  onNewChat,
  onOpenProject,
  onRemoveProject,
  onSettings,
  projectSessions,
  sessionHasMore,
  onLoadMore,
  openSessions,
  activeKey,
  onOpenSummary,
  onSelectOpen,
  onDeleteSession,
  onDeleteSessions,
  pinnedPaths,
  onTogglePin,
}: {
  boot: Bootstrap;
  selected: Workspace | null;
  onSelect: (workspace: Workspace) => void;
  onNewChat: (workspace: Workspace) => void;
  onOpenProject: () => void;
  onRemoveProject: (workspace: Workspace) => void;
  onSettings: () => void;
  projectSessions: Record<string, Summary[]>;
  sessionHasMore: Record<string, boolean>;
  onLoadMore: (projectPath: string) => Promise<void>;
  openSessions: ChatSession[];
  activeKey: string | null;
  onOpenSummary: (summary: Summary) => void;
  onSelectOpen: (key: string) => void;
  onDeleteSession: (path: string) => void;
  onDeleteSessions: (paths: string[]) => void;
  pinnedPaths: Set<string>;
  onTogglePin: (path: string, pinned: boolean) => void | Promise<void>;
}) {
  const [selecting, setSelecting] = useState<string | null>(null);
  const [selectedChats, setSelectedChats] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loadingMore, setLoadingMore] = useState<string | null>(null);
  const term = query.trim().toLowerCase();

  const projects = useMemo(() => {
    const list = [...boot.recents];
    const known = new Set(list.map((project) => project.path));
    for (const session of openSessions) {
      if (!session.cwd || known.has(session.cwd)) continue;
      known.add(session.cwd);
      list.push({
        path: session.cwd,
        name: session.cwd.split("/").pop() ?? session.cwd,
        lastOpened: new Date().toISOString(),
      });
    }
    if (selected && !known.has(selected.path)) list.unshift(selected);
    return list;
  }, [boot.recents, openSessions, selected]);

  const nodes = useMemo(
    () =>
      projects.map((project) => {
        const live = openSessions.filter((session) => session.cwd === project.path);
        const livePaths = new Set(live.map((session) => session.path).filter(Boolean));
        const chats: SidebarChat[] = [
          ...live.map((session) => ({
            key: session.key,
            path: session.path,
            title: session.name || t("New chat"),
            meta:
              session.dialogs.length > 0
                ? t("Needs input")
                : session.streaming
                  ? t("Working")
                  : session.status === "loading"
                    ? t("Starting pi…")
                    : session.status === "error" || session.status === "exited"
                      ? t("Stopped")
                      : t("Open"),
            leading: (
              <span
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  session.dialogs.length > 0
                    ? "bg-warning pulse-soft"
                    : session.status === "error" || session.status === "exited"
                      ? "bg-danger"
                      : session.streaming
                        ? "bg-brand pulse-soft"
                        : session.status === "loading"
                          ? "bg-warning pulse-soft"
                          : "bg-success/70",
                )}
              />
            ),
            active: activeKey === session.key,
            liveKey: session.key,
          })),
          ...(projectSessions[project.path] ?? [])
            .filter((summary) => !livePaths.has(summary.path))
            .map((summary) => ({
              key: summary.path,
              path: summary.path,
              title: summary.title,
              meta: relativeTime(summary.updatedAt),
              leading: <MessageSquare size={12} className="shrink-0 text-faint" />,
              active: false,
              summary,
            })),
        ];
        chats.sort((a, b) => {
          const aPinned = Boolean(a.path && pinnedPaths.has(a.path));
          const bPinned = Boolean(b.path && pinnedPaths.has(b.path));
          return Number(bPinned) - Number(aPinned);
        });
        return { project, chats };
      }),
    [activeKey, openSessions, pinnedPaths, projectSessions, projects],
  );

  const visibleNodes = useMemo(() => {
    if (!term) return nodes;
    return nodes.flatMap((node) => {
      const projectMatch = `${node.project.name} ${node.project.path}`.toLowerCase().includes(term);
      const chats = projectMatch
        ? node.chats
        : node.chats.filter((chat) => chat.title.toLowerCase().includes(term));
      return projectMatch || chats.length > 0 ? [{ ...node, chats }] : [];
    });
  }, [nodes, term]);

  const allPaths = useMemo(
    () => nodes.flatMap((node) => node.chats.map((chat) => chat.path)).filter(Boolean),
    [nodes],
  );
  const openCwds = useMemo(
    () =>
      openSessions
        .map((session) => session.cwd)
        .sort()
        .join("\n"),
    [openSessions],
  );

  useEffect(() => {
    setSelecting(null);
    setSelectedChats(new Set());
  }, [selected?.path]);
  useEffect(() => {
    setSelectedChats((current) => pruneSelection(current, allPaths));
  }, [allPaths]);
  useEffect(() => {
    setExpanded((current) => {
      const next = new Set(current);
      if (selected?.path) next.add(selected.path);
      for (const cwd of openCwds.split("\n")) if (cwd) next.add(cwd);
      return next;
    });
  }, [selected?.path, openCwds]);

  const toggleSelected = (path?: string) => {
    if (!path) return;
    setSelectedChats((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };
  const toggleExpanded = (path: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };
  const pi = boot.pi;
  const loadMore = (path: string) => {
    if (loadingMore) return;
    setLoadingMore(path);
    void onLoadMore(path)
      .catch(() => {})
      .finally(() => setLoadingMore((current) => (current === path ? null : current)));
  };
  const onListScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 80) return;
    const candidates = [selected?.path, ...expanded].filter((path): path is string =>
      Boolean(path && sessionHasMore[path]),
    );
    if (candidates[0]) loadMore(candidates[0]);
  };

  return (
    <aside className="drag flex w-[var(--sidebar-width)] shrink-0 flex-col border-r border-border bg-surface/60">
      <div className="sidebar-head select-none px-3 pb-2">
        <div className="flex items-center gap-2.5 px-1">
          <BrandMark size={26} />
          <div className="min-w-0">
            <div className="truncate text-body font-semibold tracking-[-0.01em]">PiS</div>
            <div className="truncate text-micro text-faint">{t("desktop coding agent")}</div>
          </div>
        </div>
      </div>

      <div
        className="no-drag mt-3 min-h-0 flex-1 overflow-y-auto scroll-thin px-2 pb-3"
        onScroll={onListScroll}
      >
        <div className="relative mb-2 h-8">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint"
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search projects and chats…")}
            aria-label={t("Search projects and chats…")}
            className="h-8 w-full rounded-md border border-control bg-canvas pl-7 pr-7 text-label focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] placeholder:text-faint focus:border-brand"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t("Clear search")}
              className="absolute right-2 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-faint hover:bg-surface-2 hover:text-fg"
            >
              <X size={11} />
            </button>
          ) : null}
        </div>

        {openSessions.length > 1 ? (
          <div className="mb-3 rounded-lg border border-border bg-canvas/70 p-1.5">
            <div className="flex items-center justify-between px-1.5 pb-1">
              <span className="text-micro font-medium text-subtle">{t("Active sessions")}</span>
              <span className="text-micro text-faint">{openSessions.length}</span>
            </div>
            <ul className="space-y-0.5">
              {openSessions.map((session) => {
                const isCurrent = session.key === activeKey;
                const stopped = session.status === "error" || session.status === "exited";
                const needsInput = !stopped && session.dialogs.length > 0;
                const statusText = needsInput
                  ? t("Needs input")
                  : session.streaming
                    ? t("Working")
                    : session.status === "loading"
                      ? t("Starting pi…")
                      : stopped
                        ? t("Stopped")
                        : t("Open");
                return (
                  <li key={session.key}>
                    <button
                      type="button"
                      onClick={() => onSelectOpen(session.key)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-micro transition-colors",
                        isCurrent
                          ? "bg-surface-3 text-fg font-medium"
                          : "text-subtle hover:bg-surface-2 hover:text-fg",
                      )}
                    >
                      <span
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          needsInput
                            ? "bg-warning pulse-soft"
                            : stopped
                              ? "bg-danger"
                              : session.streaming
                                ? "bg-brand pulse-soft"
                                : session.status === "loading"
                                  ? "bg-warning pulse-soft"
                                  : "bg-success/70",
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {session.name || t("New chat")}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 text-micro",
                          needsInput ? "text-warning" : stopped ? "text-danger" : "text-faint",
                        )}
                      >
                        {statusText}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        <div className="flex items-center justify-between pb-2">
          <SectionLabel group>{t("Projects")}</SectionLabel>
          <Tooltip>
            <TooltipTrigger
              onClick={onOpenProject}
              className="flex size-6 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-subtle"
              aria-label={t("Open a project folder")}
            >
              <Plus size={13} />
            </TooltipTrigger>
            <TooltipContent>{t("Open a project folder")}</TooltipContent>
          </Tooltip>
        </div>

        {projects.length === 0 ? (
          <button
            type="button"
            onClick={onOpenProject}
            className="mx-1 mt-1 flex w-[calc(100%-8px)] items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2.5 text-left text-label text-subtle transition-colors hover:border-border-strong hover:text-fg"
          >
            <Folder size={14} />
            {t("Open a project folder")}
          </button>
        ) : visibleNodes.length === 0 ? (
          <div className="rounded-lg p-2.5 text-label leading-5 text-faint">
            {t("No projects or chats match.")}
          </div>
        ) : (
          <ul className="space-y-0.5">
            {visibleNodes.map(({ project, chats }) => {
              const active = selected?.path === project.path;
              const isOpen = term ? true : expanded.has(project.path);
              return (
                <li key={project.path}>
                  <div
                    className={cn(
                      "group relative flex items-center gap-0.5 rounded-lg pr-1 transition-colors",
                      active ? "bg-surface-3/80 text-fg" : "hover:bg-surface-2",
                    )}
                  >
                    {term ? (
                      <span
                        className="flex size-6 shrink-0 items-center justify-center rounded-md text-faint/60"
                        aria-hidden="true"
                      >
                        <ChevronDown size={12} />
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => toggleExpanded(project.path)}
                        aria-label={isOpen ? t("Collapse project") : t("Expand project")}
                        className="flex size-6 shrink-0 items-center justify-center rounded-md text-faint hover:text-fg"
                      >
                        {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(project);
                        if (!isOpen) toggleExpanded(project.path);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left"
                    >
                      <Folder
                        size={14}
                        className={cn("shrink-0", active ? "text-brand-ink" : "text-faint")}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-label font-medium">
                          {project.name}
                        </span>
                        <span className="mt-0.5 block truncate text-micro text-faint">
                          {relativeTime(project.lastOpened)}
                        </span>
                      </span>
                    </button>
                    {selecting === project.path ? (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <Tooltip>
                          <TooltipTrigger
                            onClick={() => {
                              const paths = chats.flatMap((chat) => (chat.path ? [chat.path] : []));
                              const all = paths.every((path) => selectedChats.has(path));
                              setSelectedChats((current) => {
                                const next = new Set(current);
                                for (const path of paths) {
                                  if (all) next.delete(path);
                                  else next.add(path);
                                }
                                return next;
                              });
                            }}
                            disabled={chats.length === 0}
                            className="flex size-6 items-center justify-center rounded-md text-subtle hover:bg-surface-3 hover:text-fg disabled:opacity-40"
                            aria-label={
                              chats.length > 0 &&
                              chats.every((chat) => !chat.path || selectedChats.has(chat.path))
                                ? t("Clear all")
                                : t("Select all")
                            }
                          >
                            <CheckCheck size={12} />
                          </TooltipTrigger>
                          <TooltipContent>
                            {chats.length > 0 &&
                            chats.every((chat) => !chat.path || selectedChats.has(chat.path))
                              ? t("Clear all")
                              : t("Select all")}
                          </TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger
                            onClick={() => {
                              setSelectedChats(new Set());
                              setSelecting(null);
                            }}
                            className="flex h-6 items-center gap-1 rounded-md bg-surface-3 px-1.5 text-micro text-fg hover:bg-surface-3"
                            aria-label={t("Stop selecting")}
                            aria-pressed={selecting === project.path}
                          >
                            <ListChecks size={11} />
                          </TooltipTrigger>
                          <TooltipContent>{t("Stop selecting")}</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger
                            aria-disabled={selectedChats.size === 0}
                            onClick={() => {
                              if (selectedChats.size > 0) onDeleteSessions([...selectedChats]);
                            }}
                            aria-label={t("Delete selected chats")}
                            className={cn(
                              "flex h-6 items-center gap-1 rounded-md px-1.5 text-micro text-danger hover:bg-danger/10",
                              selectedChats.size === 0 && "opacity-40",
                            )}
                          >
                            <Trash2 size={11} />
                            {selectedChats.size > 0 ? selectedChats.size : null}
                          </TooltipTrigger>
                          <TooltipContent>{t("Delete selected chats")}</TooltipContent>
                        </Tooltip>
                      </div>
                    ) : (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <Tooltip>
                          <TooltipTrigger
                            onClick={() => onNewChat(project)}
                            className={cn(
                              "flex size-6 items-center justify-center rounded-md text-faint hover:bg-surface-3 hover:text-fg",
                              HOVER_ONLY,
                            )}
                            aria-label={t("New chat in {name}", { name: project.name })}
                          >
                            <Plus size={12} />
                          </TooltipTrigger>
                          <TooltipContent>{t("New chat")}</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger
                            onClick={() => {
                              setSelectedChats(new Set());
                              setSelecting(project.path);
                              if (!isOpen) toggleExpanded(project.path);
                            }}
                            className={cn(
                              "flex size-6 items-center justify-center rounded-md text-faint hover:bg-surface-3 hover:text-fg",
                              HOVER_ONLY,
                            )}
                            aria-label={t("Select chats")}
                            aria-pressed={selecting === project.path}
                          >
                            <ListChecks size={12} />
                          </TooltipTrigger>
                          <TooltipContent>{t("Select chats")}</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger
                            onClick={() => onRemoveProject(project)}
                            className={cn(
                              "flex size-6 items-center justify-center rounded-md text-faint hover:bg-danger/10 hover:text-danger",
                              HOVER_ONLY,
                            )}
                            aria-label={t("Remove project")}
                          >
                            <Trash2 size={11} />
                          </TooltipTrigger>
                          <TooltipContent>{t("Remove project")}</TooltipContent>
                        </Tooltip>
                      </div>
                    )}
                  </div>
                  {isOpen ? (
                    <div className="ml-3 border-l border-border/70 pl-1.5">
                      {chats.length === 0 ? (
                        <p className="px-2 py-2 text-micro leading-5 text-faint">
                          {t("No chats yet.")}
                        </p>
                      ) : (
                        <ul className="space-y-0.5 py-0.5">
                          {sessionHasMore[project.path] ? (
                            <li>
                              <button
                                type="button"
                                disabled={loadingMore === project.path}
                                onClick={() => loadMore(project.path)}
                                className="w-full rounded-lg px-2.5 py-2 text-left text-micro leading-5 text-faint hover:bg-surface-2 hover:text-subtle disabled:opacity-60"
                              >
                                {loadingMore === project.path
                                  ? t("Loading more…")
                                  : t("Show older chats")}
                              </button>
                            </li>
                          ) : null}
                          {chats.map((chat) => (
                            <ChatRow
                              key={chat.key}
                              id={chat.path}
                              title={chat.title}
                              meta={chat.meta}
                              leading={chat.leading}
                              active={chat.active}
                              selecting={selecting === project.path}
                              selected={Boolean(chat.path && selectedChats.has(chat.path))}
                              onOpen={() =>
                                chat.liveKey
                                  ? onSelectOpen(chat.liveKey)
                                  : chat.summary
                                    ? onOpenSummary(chat.summary)
                                    : undefined
                              }
                              onToggle={() => toggleSelected(chat.path)}
                              onDelete={() => chat.path && onDeleteSession(chat.path)}
                              pinned={Boolean(chat.path && pinnedPaths.has(chat.path))}
                              onPin={() =>
                                chat.path &&
                                void onTogglePin(chat.path, !pinnedPaths.has(chat.path))
                              }
                            />
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="no-drag border-t border-border/70 p-2">
        <button
          type="button"
          onClick={onSettings}
          className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-label text-subtle transition-colors hover:bg-surface-2 hover:text-fg"
        >
          <Settings2 size={14} />
          {t("Settings")}
        </button>
        <div className="mt-1 flex items-center gap-2 px-2 py-1.5 text-micro text-faint">
          <span
            className={cn(
              "size-1.5 rounded-full",
              pi.compatible ? "bg-success" : pi.checking ? "bg-warning pulse-soft" : "bg-danger",
            )}
          />
          <span className="truncate">
            {pi.checking
              ? t("Finding pi…")
              : pi.compatible
                ? `pi ${pi.version}`
                : pi.found
                  ? t("pi version unsupported")
                  : t("pi not found")}
          </span>
        </div>
      </div>
    </aside>
  );
}

function ChatRow({
  id,
  title,
  meta,
  leading,
  active,
  selecting,
  selected,
  onOpen,
  onToggle,
  onDelete,
  pinned,
  onPin,
}: {
  id?: string;
  title: string;
  meta: string;
  leading: ReactNode;
  active: boolean;
  selecting: boolean;
  selected: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onDelete: () => void;
  pinned: boolean;
  onPin: () => void;
}) {
  return (
    <li>
      <div
        className={cn(
          "group flex items-center gap-1 rounded-lg pr-1 transition-colors",
          active ? "bg-surface-3/80" : selected ? "bg-brand-soft/30" : "hover:bg-surface-2",
        )}
      >
        {selecting && id ? (
          <Checkbox
            checked={selected}
            onCheckedChange={onToggle}
            className="ml-1"
            ariaLabel={t("Select {name}", { name: title })}
          />
        ) : null}
        <button
          type="button"
          onClick={selecting ? onToggle : onOpen}
          disabled={selecting && !id}
          className={cn(
            "flex min-w-0 flex-1 items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors disabled:opacity-50",
            active || selected ? "text-fg" : "text-subtle group-hover:text-fg",
          )}
        >
          <span className="flex h-5 w-3 shrink-0 items-center justify-center">{leading}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-label font-medium">{title}</span>
            <span
              className={cn(
                "mt-0.5 block truncate text-micro",
                active || selected ? "text-subtle" : "text-faint",
              )}
            >
              {meta}
            </span>
          </span>
        </button>
        {!selecting && id ? (
          <Tooltip>
            <TooltipTrigger
              onClick={onPin}
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-md text-faint transition-opacity hover:bg-surface-2 hover:text-brand-ink focus-visible:opacity-100 group-focus-within:opacity-100 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100",
                pinned
                  ? "text-brand-ink opacity-100"
                  : cn("opacity-60 pointer-fine:sm:opacity-0", HOVER_ONLY),
              )}
              aria-label={pinned ? t("Unpin chat") : t("Pin chat")}
            >
              <Pin size={11} fill={pinned ? "currentColor" : "none"} />
            </TooltipTrigger>
            <TooltipContent>{pinned ? t("Unpin chat") : t("Pin chat")}</TooltipContent>
          </Tooltip>
        ) : null}
        {!selecting && id ? (
          <Tooltip>
            <TooltipTrigger
              onClick={onDelete}
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-md text-faint opacity-60 transition-opacity hover:bg-danger/10 hover:text-danger",
                HOVER_ONLY,
              )}
              aria-label={t("Delete {name}", { name: title })}
            >
              <Trash2 size={11} />
            </TooltipTrigger>
            <TooltipContent>{t("Delete chat")}</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
    </li>
  );
}

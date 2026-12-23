import { toast } from "../lib/toast";
import { create } from "zustand";

import type { ContextBreakdown, Entry, Event, Model, SessionInfo } from "../mygo";
import { api } from "../lib/api";
import {
  normalizeUsage,
  type Attachment,
  type CommandInfo,
  type ExtensionDialog,
  type ExtensionUIRequest,
  type ExtensionUIResponse,
  type PiEvent,
  type SessionStats,
} from "../lib/pi-types";
import type { LiveAssistant, ToolRunView } from "../lib/transcript";
import { useDiffComments } from "./diff-comments";

export type SessionStatus = "loading" | "ready" | "error" | "exited";

export type ChatSession = {
  key: string;
  appId?: string;
  path?: string;
  cwd: string;
  name: string;
  entries: Entry[];
  /** The transcript file was longer than the read limit; entries are a prefix. */
  truncated?: boolean;
  live: LiveAssistant | null;
  runs: Record<string, ToolRunView>;
  streaming: boolean;
  compacting: boolean;
  status: SessionStatus;
  error?: string;
  model?: Model | null;
  models: Model[];
  thinking?: string;
  thinkingLevels: string[];
  autoCompaction: boolean;
  draft: string;
  stats?: SessionStats;
  context?: ContextBreakdown;
  commands: CommandInfo[];
  queues: { steering: string[]; followUp: string[] };
  retry?: { attempt: number; maxAttempts: number; message?: string };
  attachments: Attachment[];
  dialogs: ExtensionDialog[];
  statuses: Record<string, string>;
  widgets: Record<string, string[]>;
  extensionTitle?: string;
  startedAt: number;
  removedAttachmentIds?: string[];
};

type Store = {
  sessions: Record<string, ChatSession>;
  activeKey: string | null;
  orphan: Record<string, Event[]>;
  setActive: (key: string | null) => void;
  openSummary: (input: {
    path: string;
    title: string;
    cwd: string;
    trusted: boolean;
  }) => Promise<void>;
  startNew: (input: { cwd: string; trusted: boolean }) => Promise<string | null>;
  close: (key: string) => Promise<void>;
  send: (
    key: string,
    text: string,
    behavior?: "steer" | "followUp",
    options?: { preserveDraft?: boolean },
  ) => Promise<boolean>;
  sendProgrammatic: (key: string, text: string) => Promise<boolean>;
  stop: (key: string) => Promise<void>;
  setDraft: (key: string, draft: string) => void;
  addAttachment: (key: string, attachment: Attachment) => void;
  removeAttachment: (key: string, id: string) => void;
  respondDialog: (
    key: string,
    dialogId: string,
    response: Omit<ExtensionUIResponse, "id">,
  ) => Promise<void>;
  dismissDialog: (key: string, dialogId: string) => void;
  refreshTranscript: (key: string, leafId?: string) => Promise<void>;
  refreshContext: (key: string) => Promise<void>;
  fork: (key: string, entryId: string) => Promise<void>;
  clone: (key: string) => Promise<void>;
  clearContext: (key: string) => Promise<void>;
  navigateTree: (key: string, entryId: string, summarize: boolean) => Promise<void>;
  rename: (key: string, name: string) => Promise<void>;
  refreshModels: (key: string) => Promise<void>;
  chooseModel: (key: string, model: Model) => Promise<void>;
  chooseThinking: (key: string, level: string) => Promise<void>;
  setAutoCompaction: (key: string, enabled: boolean) => Promise<void>;
  togglePlan: (key: string) => Promise<void>;
  setGoal: (key: string, goal: string) => Promise<void>;
  clearGoal: (key: string) => Promise<void>;
  applyEvent: (ev: Event) => void;
  activeSession: () => ChatSession | null;
};

const now = () => Date.now();

const DRAFT_PREFIX = "pis:draft:";
/** LAST_SESSION_KEY is the chat the app reopened at the next launch. */
export const LAST_SESSION_KEY = "pis:last-session";

// Session ids are unique per pi process. Once a session is closed, late
// events are dropped instead of piling up in `orphan`.
const closedSessions = new Set<string>();
const respondingDialogs = new Set<string>();
const inFlightStarts = new Map<string, { promise: Promise<SessionInfo>; trusted: boolean }>();
const refreshSequences = new Map<string, number>();
const draftTimers = new Map<string, number>();
const pendingDrafts = new Map<string, string>();
const MAX_CLOSED_SESSIONS = 200;
const DRAFT_SAVE_DELAY_MS = 300;

function markClosed(id: string) {
  closedSessions.add(id);
  if (closedSessions.size <= MAX_CLOSED_SESSIONS) return;
  const oldest = closedSessions.values().next().value;
  if (oldest) closedSessions.delete(oldest);
}

function draftKey(session: ChatSession): string {
  return DRAFT_PREFIX + (session.path || session.appId || session.key);
}

function loadDraft(session: ChatSession): string {
  const storageKey = draftKey(session);
  if (pendingDrafts.has(storageKey)) return pendingDrafts.get(storageKey) ?? "";
  try {
    return localStorage.getItem(storageKey) ?? "";
  } catch {
    return "";
  }
}

function writeDraftNow(storageKey: string, text: string) {
  try {
    if (text.trim()) localStorage.setItem(storageKey, text.slice(0, 200_000));
    else localStorage.removeItem(storageKey);
  } catch {
    // Drafts are a convenience; a full quota must not break sending.
  }
}

function flushDraft(storageKey: string) {
  const timer = draftTimers.get(storageKey);
  if (timer !== undefined) {
    clearTimeout(timer);
    draftTimers.delete(storageKey);
  }
  if (!pendingDrafts.has(storageKey)) return;
  const text = pendingDrafts.get(storageKey) ?? "";
  pendingDrafts.delete(storageKey);
  writeDraftNow(storageKey, text);
}

function flushAllDrafts() {
  for (const storageKey of draftTimers.keys()) {
    flushDraft(storageKey);
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", flushAllDrafts);
}

function saveDraft(session: ChatSession, text: string) {
  const storageKey = draftKey(session);
  pendingDrafts.set(storageKey, text);
  clearTimeout(draftTimers.get(storageKey));
  const timer = setTimeout(() => {
    draftTimers.delete(storageKey);
    const latest = pendingDrafts.get(storageKey);
    pendingDrafts.delete(storageKey);
    if (latest !== undefined) writeDraftNow(storageKey, latest);
  }, DRAFT_SAVE_DELAY_MS) as unknown as number;
  draftTimers.set(storageKey, timer);
}

function clearSavedDraft(session: ChatSession) {
  const storageKey = draftKey(session);
  clearTimeout(draftTimers.get(storageKey));
  draftTimers.delete(storageKey);
  pendingDrafts.delete(storageKey);
  writeDraftNow(storageKey, "");
}

function emptySession(input: {
  key: string;
  cwd: string;
  name: string;
  path?: string;
}): ChatSession {
  const session: ChatSession = {
    key: input.key,
    cwd: input.cwd,
    name: input.name,
    path: input.path,
    entries: [],
    live: null,
    runs: {},
    streaming: false,
    compacting: false,
    status: "loading",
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
    startedAt: now(),
  };
  session.draft = loadDraft(session);
  return session;
}

export const useChat = create<Store>((set, get) => ({
  sessions: {},
  activeKey: null,
  orphan: {},

  setActive: (key) => {
    set({ activeKey: key });
    const session = key ? get().sessions[key] : null;
    if (session?.path) rememberSessionPath(session.path);
  },

  async openSummary({ path, title, cwd, trusted }) {
    const existing = Object.values(get().sessions).find(
      (s) => s.path === path && (s.appId || s.status !== "error"),
    );
    if (existing) {
      const { key: existingKey } = existing;
      get().setActive(existingKey);
      return;
    }
    const tempKey = `path:${path}:${crypto.randomUUID()}`;
    const previousActive = get().activeKey;
    set((state) => ({
      sessions: {
        ...state.sessions,
        [tempKey]: { ...emptySession({ key: tempKey, cwd, name: title, path }), status: "loading" },
      },
      activeKey: tempKey,
    }));

    // Fast transcript first; pi starts in parallel. Deduplicate concurrent
    // starts for the same path so close-then-reopen reuses the live start.
    let readFailed = false;
    const readPromise = api.readSession(path).catch(() => {
      readFailed = true;
      return null;
    });
    let inFlight = inFlightStarts.get(path);
    if (inFlight && inFlight.trusted !== trusted) {
      // Wait for the superseded start with the old trust flag before starting a new process.
      const prev = await inFlight.promise.catch(() => null);
      if (prev?.id) {
        const stillLive = Object.values(get().sessions).some((s) => s.appId === prev.id);
        if (!stillLive) await api.closeSession(prev.id).catch(() => {});
      }
      inFlight = inFlightStarts.get(path);
    }
    let startPromise = inFlight && inFlight.trusted === trusted ? inFlight.promise : undefined;
    if (!startPromise) {
      const entry = {
        trusted,
        promise: Promise.resolve() as unknown as Promise<SessionInfo>,
      };
      startPromise = api.startSession({ path, cwd, trusted }).finally(() => {
        if (inFlightStarts.get(path) === entry) {
          inFlightStarts.delete(path);
        }
      });
      entry.promise = startPromise;
      inFlightStarts.set(path, entry);
    }
    void readPromise.then((tr) => {
      if (!tr) return;
      set((state) => {
        const s = state.sessions[tempKey];
        if (!s) return state;
        return {
          sessions: {
            ...state.sessions,
            [tempKey]: {
              ...s,
              entries: tr.entries,
              truncated: tr.truncated,
              name: s.name || tr.name,
              context: tr.context,
            },
          },
        };
      });
    });

    try {
      const info = await startPromise;
      let transcript = await readPromise;
      if (!transcript && readFailed) {
        transcript = await api.readSession(info.file || path).catch(() => null);
      }
      let kept = false;
      set((state) => {
        const s = state.sessions[tempKey];
        if (!s) return state;
        kept = true;
        const next: Record<string, ChatSession> = { ...state.sessions };
        delete next[tempKey];
        const session: ChatSession = {
          ...s,
          entries: s.entries.length > 0 ? s.entries : (transcript?.entries ?? []),
          key: info.id,
          appId: info.id,
          path: info.file || path,
          name: info.name || s.name,
          context: s.context ?? transcript?.context,
          draft: s.draft || loadDraft({ ...s, path: info.file || path }),
          model: info.model,
          thinking: info.thinkingLevel,
          autoCompaction: info.autoCompaction,
          models: s.models,
          thinkingLevels: s.thinkingLevels,
          streaming: info.streaming,
          compacting: info.compacting,
          status: "ready",
        };
        next[info.id] = session;
        try {
          if (session.path) localStorage.setItem(LAST_SESSION_KEY, session.path);
        } catch {
          // ignore
        }
        const orphan = state.orphan[info.id];
        if (orphan && orphan.length) {
          // Replay events emitted before the app id was known.
          delete state.orphan[info.id];
          for (const ev of orphan) queueMicrotask(() => get().applyEvent(ev));
        }
        return {
          sessions: next,
          activeKey: state.activeKey === tempKey ? info.id : state.activeKey,
        };
      });
      if (!kept) {
        useDiffComments.getState().clearSession(tempKey);
        const stillOpen = Object.values(get().sessions).some(
          (s) =>
            s.appId === info.id ||
            (s.status === "loading" &&
              (s.path === path || (Boolean(info.file) && s.path === info.file))),
        );
        if (!stillOpen) closeLateStart(info.id);
        return;
      }
      useDiffComments.getState().renameSession(tempKey, info.id);
      void loadModelData(set, info.id);
      refreshStats(set, info.id, info.id);
      void api
        .getCommands(info.id)
        .then((raw) => {
          const commands = (raw as { commands?: CommandInfo[] } | null)?.commands ?? [];
          set((state) => {
            const s = state.sessions[info.id];
            if (!s) return state;
            return { sessions: { ...state.sessions, [info.id]: { ...s, commands } } };
          });
        })
        .catch(() => {});
    } catch (err) {
      set((state) => {
        const s = state.sessions[tempKey];
        if (!s) return state;
        const sessions = { ...state.sessions };
        delete sessions[tempKey];
        const fallback =
          previousActive && sessions[previousActive] && previousActive !== tempKey
            ? previousActive
            : (Object.keys(sessions)[0] ?? null);
        return {
          sessions,
          activeKey: state.activeKey === tempKey ? fallback : state.activeKey,
        };
      });
      useDiffComments.getState().clearSession(tempKey);
      throw err;
    }
  },

  async startNew({ cwd, trusted }) {
    const tempKey = `new:${crypto.randomUUID()}`;
    const previousActive = get().activeKey;
    set((state) => ({
      sessions: {
        ...state.sessions,
        [tempKey]: { ...emptySession({ key: tempKey, cwd, name: "New chat" }), status: "loading" },
      },
      activeKey: tempKey,
    }));
    try {
      const info = await api.startSession({ cwd, trusted });
      let kept = false;
      set((state) => {
        const s = state.sessions[tempKey];
        if (!s) return state;
        kept = true;
        const next = { ...state.sessions };
        delete next[tempKey];
        next[info.id] = {
          ...s,
          key: info.id,
          appId: info.id,
          path: info.file,
          name: info.name || "New chat",
          draft: s.draft || loadDraft({ ...s, path: info.file }),
          model: info.model,
          thinking: info.thinkingLevel,
          autoCompaction: info.autoCompaction,
          models: s.models,
          thinkingLevels: s.thinkingLevels,
          streaming: info.streaming,
          compacting: info.compacting,
          status: "ready",
        };
        const orphan = state.orphan[info.id];
        if (orphan && orphan.length) {
          delete state.orphan[info.id];
          for (const ev of orphan) queueMicrotask(() => get().applyEvent(ev));
        }
        return {
          sessions: next,
          activeKey: state.activeKey === tempKey ? info.id : state.activeKey,
        };
      });
      if (!kept) {
        useDiffComments.getState().clearSession(tempKey);
        closeLateStart(info.id);
        return null;
      }
      useDiffComments.getState().renameSession(tempKey, info.id);
      void loadModelData(set, info.id);
      refreshStats(set, info.id, info.id);
      void api
        .getCommands(info.id)
        .then((raw) => {
          const commands = (raw as { commands?: CommandInfo[] } | null)?.commands ?? [];
          set((state) => {
            const s = state.sessions[info.id];
            if (!s) return state;
            return { sessions: { ...state.sessions, [info.id]: { ...s, commands } } };
          });
        })
        .catch(() => {});
      return info.id;
    } catch (err) {
      set((state) => {
        const s = state.sessions[tempKey];
        if (!s) return state;
        const sessions = { ...state.sessions };
        delete sessions[tempKey];
        const fallback =
          previousActive && sessions[previousActive] && previousActive !== tempKey
            ? previousActive
            : (Object.keys(sessions)[0] ?? null);
        return {
          sessions,
          activeKey: state.activeKey === tempKey ? fallback : state.activeKey,
        };
      });
      useDiffComments.getState().clearSession(tempKey);
      throw err;
    }
  },

  async close(key) {
    const s = get().sessions[key];
    if (!s) return;
    flushDraft(draftKey(s));
    refreshSequences.delete(key);
    useDiffComments.getState().clearSession(key);
    if (s.appId) {
      markClosed(s.appId);
      await api.closeSession(s.appId).catch(() => {});
    }
    set((state) => {
      const next = { ...state.sessions };
      delete next[key];
      const orphan = { ...state.orphan };
      if (s.appId) delete orphan[s.appId];
      const keys = Object.keys(next);
      return {
        sessions: next,
        activeKey: state.activeKey === key ? (keys[0] ?? null) : state.activeKey,
        orphan,
      };
    });
    try {
      if (s.path && localStorage.getItem(LAST_SESSION_KEY) === s.path) {
        const active = get().activeSession();
        if (active?.path) localStorage.setItem(LAST_SESSION_KEY, active.path);
        else localStorage.removeItem(LAST_SESSION_KEY);
      }
    } catch {
      // Ignore storage failures.
    }
  },

  async send(key, text, behavior, options) {
    const preserveDraft = options?.preserveDraft === true;
    const s = get().sessions[key];
    const source = preserveDraft ? [] : (s?.attachments ?? []);
    const images = source
      .filter((a) => a.kind === "image" && a.data)
      .map((a) => ({ type: "image", data: a.data!, mimeType: a.mimeType }));
    const textFiles = source.filter((a) => a.kind === "text" && a.text);
    if (!s?.appId || (!text.trim() && images.length === 0 && textFiles.length === 0)) return false;
    const message = [text, ...textFiles.map((a) => `<file name="${a.name}">\n${a.text}\n</file>`)]
      .filter(Boolean)
      .join("\n\n");
    const previous = { draft: s.draft, attachments: s.attachments };
    if (!preserveDraft) {
      set((state) => {
        const cur = state.sessions[key];
        if (!cur) return state;
        clearSavedDraft(cur);
        if (cur.path) rememberSessionPath(cur.path);
        return {
          sessions: {
            ...state.sessions,
            [key]: { ...cur, draft: "", attachments: [], removedAttachmentIds: [] },
          },
        };
      });
    }
    try {
      await api.prompt({
        sessionId: s.appId,
        message,
        images: images.length ? images : undefined,
        behavior: s.streaming ? (behavior ?? "steer") : undefined,
      });
      if (!preserveDraft) {
        useDiffComments.getState().clearSent(key, message);
        set((state) => {
          const cur = state.sessions[key];
          if (!cur) return state;
          return { sessions: { ...state.sessions, [key]: { ...cur, removedAttachmentIds: [] } } };
        });
      }
      return true;
    } catch (err) {
      const failure = err instanceof Error ? err.message : String(err);
      set((state) => {
        const cur = state.sessions[key];
        if (!cur) return state;
        if (preserveDraft) {
          return { sessions: { ...state.sessions, [key]: { ...cur, error: failure } } };
        }
        // A rejected prompt must not swallow what the user wrote. Keep text
        // typed while the request was in flight next to the restored draft.
        let draft = cur.draft;
        if (previous.draft.trim() && previous.draft !== draft) {
          draft = draft.trim() ? `${previous.draft}\n\n${draft}` : previous.draft;
        }
        const removed = new Set(cur.removedAttachmentIds ?? []);
        const attachments = [
          ...previous.attachments.filter((a) => !removed.has(a.id)),
          ...cur.attachments.filter(
            (a) => !previous.attachments.some((saved) => saved.id === a.id),
          ),
        ];
        const next = { ...cur, draft, attachments, error: failure, removedAttachmentIds: [] };
        if (draft) saveDraft(next, draft);
        return { sessions: { ...state.sessions, [key]: next } };
      });
      return false;
    }
  },

  sendProgrammatic(key, text) {
    return get().send(key, text, undefined, { preserveDraft: true });
  },

  async stop(key) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    await api.abortSession(s.appId).catch(() => {});
  },

  setDraft(key, draft) {
    set((state) => {
      const s = state.sessions[key];
      if (!s) return state;
      saveDraft(s, draft);
      return { sessions: { ...state.sessions, [key]: { ...s, draft } } };
    });
  },

  addAttachment(key, attachment) {
    set((state) => {
      const s = state.sessions[key];
      if (!s) return state;
      if (s.attachments.some((a) => a.id === attachment.id)) return state;
      return {
        sessions: {
          ...state.sessions,
          [key]: { ...s, attachments: [...s.attachments, attachment] },
        },
      };
    });
  },

  removeAttachment(key, id) {
    set((state) => {
      const s = state.sessions[key];
      if (!s) return state;
      return {
        sessions: {
          ...state.sessions,
          [key]: {
            ...s,
            attachments: s.attachments.filter((a) => a.id !== id),
            removedAttachmentIds: [...(s.removedAttachmentIds ?? []), id],
          },
        },
      };
    });
  },

  async refreshTranscript(key, leafId) {
    const s = get().sessions[key];
    if (!s?.path) return;
    const seq = (refreshSequences.get(key) ?? 0) + 1;
    refreshSequences.set(key, seq);
    const tr = await api.readSessionAt(s.path, leafId ?? "");
    if (refreshSequences.get(key) !== seq) return;
    set((state) => {
      const cur = state.sessions[key];
      if (!cur) return state;
      return {
        sessions: {
          ...state.sessions,
          [key]: {
            ...cur,
            entries: tr.entries,
            truncated: tr.truncated,
            name: cur.name || tr.name,
            context: tr.context,
            live: cur.streaming ? cur.live : null,
          },
        },
      };
    });
  },

  async refreshContext(key) {
    const s = get().sessions[key];
    if (!s?.path) return;
    const tr = await api.readSessionAt(s.path, "").catch(() => null);
    if (!tr?.context) return;
    set((state) => {
      const cur = state.sessions[key];
      if (!cur) return state;
      return { sessions: { ...state.sessions, [key]: { ...cur, context: tr.context } } };
    });
  },

  async fork(key, entryId) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    const info = await api.forkSession(s.appId, entryId);
    const file = info.file || s.path;
    if (file) rememberSessionPath(file);
    const tr = await api.readSession(file ?? info.file);
    set((state) => {
      const cur = state.sessions[key];
      if (!cur) return state;
      return {
        sessions: {
          ...state.sessions,
          [key]: {
            ...cur,
            path: info.file || cur.path,
            name: info.name || "Forked chat",
            model: info.model,
            entries: tr.entries,
            truncated: tr.truncated,
            context: tr.context,
            live: null,
            streaming: info.streaming,
          },
        },
      };
    });
  },

  async clone(key) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    const info = await api.cloneSession(s.appId);
    const file = info.file || s.path;
    if (file) rememberSessionPath(file);
    const tr = await api.readSession(file ?? info.file);
    set((state) => {
      const cur = state.sessions[key];
      if (!cur) return state;
      return {
        sessions: {
          ...state.sessions,
          [key]: {
            ...cur,
            path: info.file || cur.path,
            name: info.name || cur.name,
            model: info.model,
            entries: tr.entries,
            truncated: tr.truncated,
            context: tr.context,
            live: null,
            streaming: info.streaming,
          },
        },
      };
    });
  },

  async clearContext(key) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    const info = await api.clearSessionContext(s.appId);
    const newPath = info.file || s.path;
    if (newPath) rememberSessionPath(newPath);
    set((state) => {
      const cur = state.sessions[key];
      if (!cur) return state;
      return {
        sessions: {
          ...state.sessions,
          [key]: {
            ...cur,
            path: info.file || cur.path,
            model: info.model ?? cur.model,
            entries: [],
            truncated: false,
            context: undefined,
            stats: undefined,
            live: null,
            runs: {},
            streaming: info.streaming,
            compacting: info.compacting,
            error: undefined,
            statuses: {},
            dialogs: [],
            queues: { steering: [], followUp: [] },
            status: "ready",
          },
        },
      };
    });
    await get()
      .refreshTranscript(key)
      .catch(() => {});
  },

  async navigateTree(key, entryId, summarize) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    await api.navigateTree(s.appId, entryId, summarize);
    const raw = (await api.getEntries(s.appId)) as { leafId?: string } | null;
    await get().refreshTranscript(key, raw?.leafId ?? "");
  },

  async rename(key, name) {
    const s = get().sessions[key];
    if (!s?.appId || !name.trim()) return;
    await api.setName(s.appId, name.trim());
    set((state) => {
      const cur = state.sessions[key];
      if (!cur) return state;
      return { sessions: { ...state.sessions, [key]: { ...cur, name: name.trim() } } };
    });
  },

  async respondDialog(key, dialogId, response) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    const dialog = s.dialogs.find((d) => d.id === dialogId);
    if (!dialog) return;
    const token = `${s.appId}:${dialogId}`;
    if (respondingDialogs.has(token)) return;
    respondingDialogs.add(token);
    try {
      await api.respondUI(s.appId, { id: dialogId, ...response });
      set((state) => {
        const cur = state.sessions[key];
        if (!cur) return state;
        return {
          sessions: {
            ...state.sessions,
            [key]: { ...cur, dialogs: cur.dialogs.filter((d) => d.id !== dialogId) },
          },
        };
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      respondingDialogs.delete(token);
    }
  },

  dismissDialog(key, dialogId) {
    set((state) => {
      const cur = state.sessions[key];
      if (!cur) return state;
      const dialogs = cur.dialogs.filter((d) => d.id !== dialogId);
      if (dialogs.length === cur.dialogs.length) return state;
      return { sessions: { ...state.sessions, [key]: { ...cur, dialogs } } };
    });
  },

  async refreshModels(key) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    await loadModelData(set, s.appId, key);
  },

  async chooseModel(key, model) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    const next = await api.setModel(s.appId, model.provider, model.id);
    set((state) => {
      const cur = state.sessions[key];
      if (!cur) return state;
      return { sessions: { ...state.sessions, [key]: { ...cur, model: next } } };
    });
    const levels = await api.getThinkingLevels(s.appId).catch(() => []);
    set((state) => {
      const cur = state.sessions[key];
      if (!cur) return state;
      return { sessions: { ...state.sessions, [key]: { ...cur, thinkingLevels: levels } } };
    });
  },

  async chooseThinking(key, level) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    await api.setThinking(s.appId, level);
    set((state) => {
      const cur = state.sessions[key];
      if (!cur) return state;
      return { sessions: { ...state.sessions, [key]: { ...cur, thinking: level } } };
    });
  },

  async togglePlan(key) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    const on = s.statuses["pis:plan"] !== "plan";
    await api.prompt({ sessionId: s.appId, message: `/pis-plan ${on ? "on" : "off"}` });
    // A plan runs on the plan role when one is configured; leaving plan mode
    // returns to the default role. A missing role keeps the current model.
    await api.applyRole(s.appId, on ? "plan" : "default").catch(() => {});
  },

  async setGoal(key, goal) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    const objective = goal.replace(/\s+/g, " ").trim();
    if (!objective) return;
    await api.prompt({ sessionId: s.appId, message: `/pis-goal set ${objective}` });
  },

  async clearGoal(key) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    await api.prompt({ sessionId: s.appId, message: "/pis-goal clear" });
  },

  async setAutoCompaction(key, enabled) {
    const s = get().sessions[key];
    if (!s?.appId) return;
    await api.setAutoCompaction(s.appId, enabled);
    set((state) => {
      const cur = state.sessions[key];
      if (!cur) return state;
      return { sessions: { ...state.sessions, [key]: { ...cur, autoCompaction: enabled } } };
    });
  },

  applyEvent(ev) {
    if (closedSessions.has(ev.sessionId)) return;
    const state = get();
    let key = Object.keys(state.sessions).find((k) => state.sessions[k]?.appId === ev.sessionId);
    if (!key) {
      // Only a start in flight can make an unknown id known. Other unknown
      // ids are PiS-owned subagent sessions; their events belong to the
      // Agents view, not this store, and must not accumulate.
      const starting = Object.values(state.sessions).some((s) => s.status === "loading");
      if (!starting) return;
      set((s) => {
        const keys = Object.keys(s.orphan);
        const orphan = { ...s.orphan };
        if (keys.length >= 20 && !orphan[ev.sessionId]) {
          delete orphan[keys[0]!];
        }
        orphan[ev.sessionId] = [...(orphan[ev.sessionId] ?? []), ev].slice(-200);
        return { orphan };
      });
      return;
    }
    const cur = state.sessions[key];
    if (!cur) return;

    if (ev.kind === "status") {
      if (ev.status === "exited") {
        set((s) => {
          const latest = s.sessions[key];
          if (!latest) return s;
          return {
            sessions: {
              ...s.sessions,
              [key]: {
                ...latest,
                status: "exited",
                streaming: false,
                error: ev.error || latest.error,
                dialogs: [],
              },
            },
          };
        });
      } else if (ev.status === "ready") {
        set((s) => {
          const latest = s.sessions[key];
          if (!latest) return s;
          return { sessions: { ...s.sessions, [key]: { ...latest, status: "ready" } } };
        });
      } else if (ev.status === "spend-cap") {
        set((s) => {
          const latest = s.sessions[key];
          if (!latest) return s;
          return {
            sessions: {
              ...s.sessions,
              [key]: { ...latest, streaming: false, error: ev.error || "spend cap reached" },
            },
          };
        });
      } else if (ev.status === "role-error" && ev.error) {
        set((s) => {
          const latest = s.sessions[key];
          if (!latest) return s;
          return { sessions: { ...s.sessions, [key]: { ...latest, error: ev.error } } };
        });
      }
      return;
    }
    if (ev.kind === "text" || ev.kind === "thinking") {
      const kind = ev.kind;
      set((s) => {
        const latest = s.sessions[key];
        if (!latest) return s;
        const live = updateLive(latest, kind, ev.contentIndex ?? 0, ev.delta ?? "");
        return { sessions: { ...s.sessions, [key]: { ...latest, live, streaming: true } } };
      });
      return;
    }
    if (ev.kind === "extension-ui") {
      const req = ev.raw as ExtensionUIRequest | undefined;
      if (!req || !req.id || !req.method) return;
      applyExtensionUI(key, cur, req);
      return;
    }
    if (ev.kind === "error") {
      set((s) => {
        const latest = s.sessions[key];
        if (!latest) return s;
        return { sessions: { ...s.sessions, [key]: { ...latest, error: ev.error || "pi error" } } };
      });
      return;
    }
    if (ev.kind !== "event" || !ev.raw) return;
    const event = ev.raw as PiEvent;
    set((s) => {
      const latest = s.sessions[key];
      if (!latest) return s;
      return { sessions: { ...s.sessions, [key]: reduceEvent(latest, event) } };
    });
    if (event.type === "agent_settled" && cur.appId) {
      refreshStats(set, key, cur.appId);
    }
  },

  activeSession() {
    const { activeKey, sessions } = get();
    return activeKey ? (sessions[activeKey] ?? null) : null;
  },
}));

function updateLive(
  cur: ChatSession,
  kind: "text" | "thinking",
  index: number,
  delta: string,
): LiveAssistant {
  const live: LiveAssistant = cur.live
    ? { ...cur.live, blocks: [...cur.live.blocks] }
    : { blocks: [], startedAt: now(), model: cur.model?.id, provider: cur.model?.provider };
  const block = live.blocks[index];
  if (kind === "thinking") {
    if (!block || block.kind !== "thinking") {
      live.blocks[index] = { kind: "thinking", text: delta };
    } else {
      live.blocks[index] = { ...block, text: block.text + delta };
    }
  } else {
    if (!block || block.kind !== "text") {
      live.blocks[index] = { kind: "text", text: delta };
    } else {
      live.blocks[index] = { ...block, text: block.text + delta };
    }
  }
  return live;
}

function ensureLive(cur: ChatSession): LiveAssistant {
  return (
    cur.live ?? {
      blocks: [],
      startedAt: now(),
      model: cur.model?.id,
      provider: cur.model?.provider,
    }
  );
}

function reduceEvent(cur: ChatSession, event: PiEvent): ChatSession {
  switch (event.type) {
    case "agent_start":
    case "turn_start":
      return { ...cur, streaming: true, error: undefined };
    case "agent_settled":
      return { ...cur, streaming: false, retry: undefined };
    case "message_start": {
      const msg = event.message;
      if (msg.role === "assistant") {
        const live = ensureLive(cur);
        return {
          ...cur,
          live: {
            ...live,
            model: msg.model ?? live.model,
            provider: msg.provider ?? live.provider,
            usage: msg.usage ?? live.usage,
          },
        };
      }
      return cur;
    }
    case "message_end": {
      const msg = event.message;
      const normalized =
        msg.role === "assistant" ? { ...msg, usage: normalizeUsage(msg.usage) } : msg;
      const entry: Entry = {
        id: `live-${msg.timestamp ?? now()}-${cur.entries.length}`,
        type: "message",
        message: normalized,
        role: msg.role,
        timestamp:
          typeof msg.timestamp === "number" && Number.isFinite(msg.timestamp)
            ? new Date(msg.timestamp).toISOString()
            : new Date(now()).toISOString(),
      };
      if (msg.role === "assistant") {
        const usage = normalizeUsage(msg.usage);
        return {
          ...cur,
          entries: [...cur.entries, entry],
          live: null,
          streaming:
            msg.stopReason === "stop" || msg.stopReason === "toolUse" ? cur.streaming : false,
          stats: usage
            ? {
                ...cur.stats,
                tokens: usage,
                cost: usage.cost?.total ?? 0,
              }
            : cur.stats,
          error: msg.stopReason === "error" ? (msg.errorMessage ?? "model error") : cur.error,
        };
      }
      if (msg.role === "user") {
        return { ...cur, entries: [...cur.entries, entry], streaming: true };
      }
      return { ...cur, entries: [...cur.entries, entry] };
    }
    case "message_update": {
      const chunk = event.assistantMessageEvent;
      const live = ensureLive(cur);
      const next: LiveAssistant = {
        ...live,
        blocks: [...live.blocks],
        usage: normalizeUsage(event.usage) ?? live.usage,
      };
      const index = chunk.contentIndex ?? 0;
      switch (chunk.type) {
        case "text_start":
          next.blocks[index] = { kind: "text", text: "" };
          break;
        case "thinking_start":
          next.blocks[index] = { kind: "thinking", text: "" };
          break;
        case "text_end":
          next.blocks[index] = { kind: "text", text: chunk.content ?? textOf(next.blocks[index]) };
          break;
        case "thinking_end":
          next.blocks[index] = {
            kind: "thinking",
            text: chunk.content ?? textOf(next.blocks[index]),
          };
          break;
        case "toolcall_start": {
          if (chunk.id && chunk.toolName) {
            next.blocks[index] = {
              kind: "tool",
              id: chunk.id,
              name: chunk.toolName,
              args: {},
              run: cur.runs[chunk.id],
            };
          }
          break;
        }
        case "toolcall_end": {
          if (chunk.toolCall) {
            next.blocks[index] = {
              kind: "tool",
              id: chunk.toolCall.id,
              name: chunk.toolCall.name,
              args: chunk.toolCall.arguments,
              run: cur.runs[chunk.toolCall.id],
            };
          }
          break;
        }
        default:
          break;
      }
      return { ...cur, live: next };
    }
    case "tool_execution_start": {
      const runs = {
        ...cur.runs,
        [event.toolCallId]: {
          id: event.toolCallId,
          name: event.toolName,
          args: event.args ?? {},
          text: "",
          running: true,
        },
      };
      return { ...cur, runs, streaming: true };
    }
    case "tool_execution_update": {
      const prev = cur.runs[event.toolCallId];
      const text = partialText(event.partialResult);
      return {
        ...cur,
        runs: {
          ...cur.runs,
          [event.toolCallId]: {
            id: event.toolCallId,
            name: event.toolName,
            args: event.args ?? prev?.args ?? {},
            text: text || prev?.text || "",
            running: true,
          },
        },
      };
    }
    case "tool_execution_end": {
      const prev = cur.runs[event.toolCallId];
      const text = partialText(event.result) || prev?.text || "";
      return {
        ...cur,
        runs: {
          ...cur.runs,
          [event.toolCallId]: {
            id: event.toolCallId,
            name: event.toolName,
            args: prev?.args ?? {},
            text,
            isError: event.isError,
            running: false,
            durationMs: event.durationMs,
          },
        },
      };
    }
    case "entry_appended": {
      const entry = event.entry;
      if (!entry || entry.type !== "custom_message") return cur;
      const extra = entry as Entry & { content?: unknown; details?: unknown; display?: boolean };
      if (extra.display === false) return cur;
      if (cur.entries.some((item) => item.id === entry.id)) return cur;
      return {
        ...cur,
        entries: [
          ...cur.entries,
          { ...entry, message: entry.message ?? extra.content, data: entry.data ?? extra.details },
        ],
      };
    }
    case "queue_update":
      return { ...cur, queues: { steering: event.steering ?? [], followUp: event.followUp ?? [] } };
    case "session_info_changed":
      return { ...cur, name: event.name || cur.name };
    case "thinking_level_changed":
      return { ...cur, thinking: event.level };
    case "compaction_start":
      return { ...cur, compacting: true };
    case "compaction_end": {
      if (event.result) {
        const entry: Entry = {
          id: `compaction-${now()}`,
          type: "compaction",
          summary: event.result.summary,
          tokensBefore: event.result.tokensBefore,
          firstKeptEntryId: event.result.firstKeptEntryId,
        };
        return { ...cur, compacting: false, entries: [...cur.entries, entry] };
      }
      return {
        ...cur,
        compacting: false,
        error: event.errorMessage || (event.aborted ? "compaction aborted" : cur.error),
      };
    }
    case "auto_retry_start":
      return {
        ...cur,
        retry: {
          attempt: event.attempt,
          maxAttempts: event.maxAttempts,
          message: event.errorMessage,
        },
      };
    case "auto_retry_end":
      return {
        ...cur,
        retry: undefined,
        error: event.success ? undefined : (event.finalError ?? cur.error),
      };
    case "model_select":
      return event.model ? { ...cur, model: event.model } : cur;
    case "error":
      return { ...cur, error: event.error || cur.error };
    case "extension_error":
      return {
        ...cur,
        error: `${event.extensionPath ?? "extension"}: ${event.error ?? "error"}`,
      };
    default:
      return cur;
  }
}

function textOf(block: import("../lib/transcript").AssistantBlock | undefined): string {
  if (!block) return "";
  if (block.kind === "text" || block.kind === "thinking") return block.text;
  return "";
}

function partialText(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (block && typeof block === "object" && (block as { type?: string }).type === "text") {
        return String((block as { text?: string }).text ?? "");
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function applyExtensionUI(key: string, cur: ChatSession, req: ExtensionUIRequest) {
  if (req.method === "notify") {
    const text = req.message ?? "";
    if (req.notifyType === "error") toast.error(text);
    else if (req.notifyType === "warning") toast.warning(text);
    else toast(text);
    return;
  }
  if (req.method === "setStatus") {
    useChat.setState((state) => {
      const latest = state.sessions[key];
      if (!latest) return state;
      const statuses = { ...latest.statuses };
      if (req.statusKey) {
        if (req.statusText) statuses[req.statusKey] = req.statusText;
        else delete statuses[req.statusKey];
      }
      return { sessions: { ...state.sessions, [key]: { ...latest, statuses } } };
    });
    return;
  }
  if (req.method === "setWidget") {
    useChat.setState((state) => {
      const latest = state.sessions[key];
      if (!latest) return state;
      const widgets = { ...latest.widgets };
      if (req.widgetKey) {
        if (req.widgetLines && req.widgetLines.length) widgets[req.widgetKey] = req.widgetLines;
        else delete widgets[req.widgetKey];
      }
      return { sessions: { ...state.sessions, [key]: { ...latest, widgets } } };
    });
    return;
  }
  if (req.method === "setTitle") {
    useChat.setState((state) => {
      const latest = state.sessions[key];
      if (!latest) return state;
      return { sessions: { ...state.sessions, [key]: { ...latest, extensionTitle: req.title } } };
    });
    return;
  }
  if (req.method === "set_editor_text") {
    useChat.setState((state) => {
      const latest = state.sessions[key];
      if (!latest) return state;
      return { sessions: { ...state.sessions, [key]: { ...latest, draft: req.text ?? "" } } };
    });
    return;
  }
  if (
    req.method === "select" ||
    req.method === "confirm" ||
    req.method === "input" ||
    req.method === "editor" ||
    req.method === "custom"
  ) {
    const dialog = req as ExtensionDialog;
    if (cur.dialogs.some((d) => d.id === dialog.id)) return;
    useChat.setState((state) => {
      const latest = state.sessions[key];
      if (!latest) return state;
      return {
        sessions: {
          ...state.sessions,
          [key]: { ...latest, dialogs: [...latest.dialogs, dialog] },
        },
      };
    });
    return;
  }
  // Custom extension components have no RPC renderer. Map any request that
  // carries text, options, or input into the dock as an explicit fallback.
  if (req.title || req.message || req.options?.length || req.placeholder || req.prefill) {
    const dialog: ExtensionDialog = {
      ...req,
      method: "custom",
      fallbackMethod: req.method,
    };
    if (cur.dialogs.some((d) => d.id === dialog.id)) return;
    useChat.setState((state) => {
      const latest = state.sessions[key];
      if (!latest) return state;
      return {
        sessions: {
          ...state.sessions,
          [key]: { ...latest, dialogs: [...latest.dialogs, dialog] },
        },
      };
    });
  }
}

// A start that finishes after the user closed the tab must not leave an
// invisible pi process or a growing orphan queue.
function closeLateStart(appId: string) {
  const inUse = Object.values(useChat.getState().sessions).some((s) => s.appId === appId);
  if (inUse) return;
  markClosed(appId);
  useChat.setState((state) => {
    const orphan = { ...state.orphan };
    delete orphan[appId];
    return { orphan };
  });
  void api.closeSession(appId).catch(() => {});
}

function rememberSessionPath(path: string) {
  try {
    if (path) localStorage.setItem(LAST_SESSION_KEY, path);
  } catch {
    // Ignore storage failures.
  }
}

function refreshStats(
  set: (fn: (state: Store) => Partial<Store>) => void,
  key: string,
  appId: string,
) {
  void api
    .getStats(appId)
    .then((raw) => {
      const stats = raw as SessionStats | null;
      if (!stats) return;
      set((state) => {
        const latest = state.sessions[key];
        if (!latest) return state;
        return { sessions: { ...state.sessions, [key]: { ...latest, stats } } };
      });
    })
    .catch(() => {});
}

async function loadModelData(
  set: (fn: (state: Store) => Partial<Store>) => void,
  appId: string,
  key = appId,
) {
  const [models, levels] = await Promise.all([
    api.getModels(appId).catch(() => []),
    api.getThinkingLevels(appId).catch(() => []),
  ]);
  set((state) => {
    const cur = state.sessions[key];
    if (!cur) return state;
    return { sessions: { ...state.sessions, [key]: { ...cur, models, thinkingLevels: levels } } };
  });
}

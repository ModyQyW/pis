import { toast } from "../lib/toast";
import { create } from "zustand";

import type { Event, Model, SessionInfo } from "../mygo";
import { api } from "../lib/api";
import type {
  Attachment,
  CommandInfo,
  ExtensionUIRequest,
  ExtensionUIResponse,
  PiEvent,
  SessionStats,
} from "../lib/pi-types";
import {
  clearSavedDraft,
  draftKey,
  flushDraft,
  LAST_SESSION_KEY,
  loadDraft,
  migrateDraft,
  rememberSessionPath,
  saveDraft,
} from "./chat-drafts";
import {
  applyExtensionUI,
  emptySession,
  reduceEvent,
  settleSession,
  updateLive,
  type ChatSession,
  type SessionStatus,
} from "./chat-events";
import { useDiffComments } from "./diff-comments";

export { LAST_SESSION_KEY };
export type { ChatSession, SessionStatus };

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

// Session ids are unique per pi process. Once a session is closed, late
// events are dropped instead of piling up in `orphan`.
const closedSessions = new Set<string>();
const respondingDialogs = new Set<string>();
const inFlightStarts = new Map<string, { promise: Promise<SessionInfo>; trusted: boolean }>();
const refreshSequences = new Map<string, number>();
const MAX_CLOSED_SESSIONS = 200;

function markClosed(id: string) {
  closedSessions.add(id);
  if (closedSessions.size <= MAX_CLOSED_SESSIONS) return;
  const oldest = closedSessions.values().next().value;
  if (oldest) closedSessions.delete(oldest);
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
    let readError: unknown = null;
    const readPromise = api.readSession(path).catch((err) => {
      readError = err;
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
              transcriptLoaded: true,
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
      if (!transcript) {
        transcript = await api.readSession(info.file || path).catch((err) => {
          readError = err;
          return null;
        });
      }
      const readFailure =
        readError instanceof Error
          ? readError.message
          : typeof readError === "string" && readError
            ? readError
            : "Could not read the saved transcript";
      let kept = false;
      let replayed: Event[] = [];
      set((state) => {
        const s = state.sessions[tempKey];
        if (!s) return state;
        kept = true;
        const next: Record<string, ChatSession> = { ...state.sessions };
        delete next[tempKey];
        const session: ChatSession = {
          ...s,
          entries: s.entries.length > 0 ? s.entries : (transcript?.entries ?? []),
          transcriptLoaded: true,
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
          status: transcript ? "ready" : "error",
          error: transcript ? s.error : readFailure,
        };
        migrateDraft(s, session, session.draft);
        next[info.id] = session;
        if (session.path) rememberSessionPath(session.path);
        const orphan = state.orphan[info.id];
        if (orphan && orphan.length) {
          replayed = orphan;
          const nextOrphan = { ...state.orphan };
          delete nextOrphan[info.id];
          return {
            sessions: next,
            orphan: nextOrphan,
            activeKey: state.activeKey === tempKey ? info.id : state.activeKey,
          };
        }
        return {
          sessions: next,
          activeKey: state.activeKey === tempKey ? info.id : state.activeKey,
        };
      });
      // Replay events emitted before the app id was known.
      for (const ev of replayed) queueMicrotask(() => get().applyEvent(ev));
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
      let replayed: Event[] = [];
      set((state) => {
        const s = state.sessions[tempKey];
        if (!s) return state;
        kept = true;
        const next = { ...state.sessions };
        delete next[tempKey];
        const session: ChatSession = {
          ...s,
          key: info.id,
          appId: info.id,
          path: info.file,
          transcriptLoaded: true,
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
        migrateDraft(s, session, session.draft);
        next[info.id] = session;
        const orphan = state.orphan[info.id];
        if (orphan && orphan.length) {
          replayed = orphan;
          const nextOrphan = { ...state.orphan };
          delete nextOrphan[info.id];
          return {
            sessions: next,
            orphan: nextOrphan,
            activeKey: state.activeKey === tempKey ? info.id : state.activeKey,
          };
        }
        return {
          sessions: next,
          activeKey: state.activeKey === tempKey ? info.id : state.activeKey,
        };
      });
      for (const ev of replayed) queueMicrotask(() => get().applyEvent(ev));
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
            transcriptLoaded: true,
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
      const next: ChatSession = {
        ...cur,
        path: info.file || cur.path,
        transcriptLoaded: true,
        name: info.name || "Forked chat",
        model: info.model,
        entries: tr.entries,
        truncated: tr.truncated,
        context: tr.context,
        live: null,
        streaming: info.streaming,
      };
      migrateDraft(cur, next, next.draft);
      return { sessions: { ...state.sessions, [key]: next } };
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
      const next: ChatSession = {
        ...cur,
        path: info.file || cur.path,
        transcriptLoaded: true,
        name: info.name || cur.name,
        model: info.model,
        entries: tr.entries,
        truncated: tr.truncated,
        context: tr.context,
        live: null,
        streaming: info.streaming,
      };
      migrateDraft(cur, next, next.draft);
      return { sessions: { ...state.sessions, [key]: next } };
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
      const next: ChatSession = {
        ...cur,
        path: info.file || cur.path,
        transcriptLoaded: true,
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
      };
      migrateDraft(cur, next, next.draft);
      return { sessions: { ...state.sessions, [key]: next } };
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
    const key = Object.keys(state.sessions).find((k) => state.sessions[k]?.appId === ev.sessionId);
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
              [key]: settleSession(latest, {
                status: "exited",
                streaming: false,
                error: ev.error || latest.error,
                dialogs: [],
              }),
            },
          };
        });
      } else if (ev.status === "ready") {
        set((s) => {
          const latest = s.sessions[key];
          if (!latest || latest.status === "error") return s;
          return { sessions: { ...s.sessions, [key]: { ...latest, status: "ready" } } };
        });
      } else if (ev.status === "spend-cap") {
        set((s) => {
          const latest = s.sessions[key];
          if (!latest) return s;
          return {
            sessions: {
              ...s.sessions,
              [key]: settleSession(latest, {
                streaming: false,
                error: ev.error || "spend cap reached",
              }),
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
      set((s) => {
        const latest = s.sessions[key];
        if (!latest) return s;
        const next = applyExtensionUI(latest, req);
        if (next === latest) return s;
        return { sessions: { ...s.sessions, [key]: next } };
      });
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

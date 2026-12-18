import { create } from "zustand";

import { formatDiffComments, type DiffComment, type DiffCommentSide } from "../lib/diff";

export type DiffCommentEntry = DiffComment & {
  id: string;
  sessionKey: string;
};

/** Stable key for one comment position in one session. */
export function diffCommentKey(
  sessionKey: string,
  filePath: string,
  side: DiffCommentSide,
  lineNumber: number,
): string {
  return `${sessionKey}\u0000${filePath}\u0000${side}\u0000${lineNumber}`;
}

/** All comments for one session, sorted by file, line, and side. */
export function sessionComments(
  comments: Record<string, DiffCommentEntry>,
  sessionKey: string | undefined,
): DiffCommentEntry[] {
  if (!sessionKey) return [];
  return Object.values(comments)
    .filter((comment) => comment.sessionKey === sessionKey)
    .sort(
      (a, b) =>
        a.filePath.localeCompare(b.filePath) ||
        a.lineNumber - b.lineNumber ||
        a.side.localeCompare(b.side),
    );
}

/** Comments whose formatted block is not already present in the draft. */
export function commentsNotInDraft(
  comments: DiffCommentEntry[],
  draft: string,
): DiffCommentEntry[] {
  return comments.filter((comment) => !draft.includes(formatDiffComments([comment])));
}

type DiffCommentsState = {
  comments: Record<string, DiffCommentEntry>;
  /** Comment ids appended to a session draft and not yet cleared by a send. */
  queued: Record<string, string[]>;
  setComment: (entry: Omit<DiffCommentEntry, "id">) => void;
  deleteComment: (id: string) => void;
  queueComments: (sessionKey: string, ids: string[]) => void;
  /** Moves comments and queued ids when a session key changes. */
  renameSession: (from: string, to: string) => void;
  /** Drops all comments and queued ids for a closed session. */
  clearSession: (sessionKey: string) => void;
  /** Removes queued comments whose formatted block appears in the sent text. */
  clearSent: (sessionKey: string, text: string) => void;
};

export const useDiffComments = create<DiffCommentsState>((set) => ({
  comments: {},
  queued: {},
  setComment(entry) {
    const id = diffCommentKey(entry.sessionKey, entry.filePath, entry.side, entry.lineNumber);
    set((state) => ({
      comments: { ...state.comments, [id]: { ...entry, id } },
    }));
  },
  deleteComment(id) {
    set((state) => {
      if (!(id in state.comments)) return state;
      const comments = { ...state.comments };
      delete comments[id];
      const queued: Record<string, string[]> = {};
      for (const [sessionKey, ids] of Object.entries(state.queued)) {
        const next = ids.filter((entry) => entry !== id);
        if (next.length > 0) queued[sessionKey] = next;
      }
      return { comments, queued };
    });
  },
  queueComments(sessionKey, ids) {
    if (ids.length === 0) return;
    set((state) => {
      const current = state.queued[sessionKey] ?? [];
      const next = [...new Set([...current, ...ids])];
      return { queued: { ...state.queued, [sessionKey]: next } };
    });
  },
  renameSession(from, to) {
    if (from === to) return;
    set((state) => {
      let changed = false;
      const comments: Record<string, DiffCommentEntry> = {};
      const remapped = new Map<string, string>();
      for (const [id, entry] of Object.entries(state.comments)) {
        if (entry.sessionKey === from) {
          changed = true;
          const nextId = diffCommentKey(to, entry.filePath, entry.side, entry.lineNumber);
          remapped.set(id, nextId);
          comments[nextId] = { ...entry, id: nextId, sessionKey: to };
        } else {
          comments[id] = entry;
        }
      }
      const queued = { ...state.queued };
      const oldQueue = queued[from];
      if (oldQueue?.length) {
        changed = true;
        delete queued[from];
        const next = oldQueue.map((id) => remapped.get(id) ?? id);
        queued[to] = [...new Set([...(queued[to] ?? []), ...next])];
      }
      return changed ? { comments, queued } : state;
    });
  },
  clearSession(sessionKey) {
    set((state) => {
      let changed = false;
      const comments: Record<string, DiffCommentEntry> = {};
      for (const [id, entry] of Object.entries(state.comments)) {
        if (entry.sessionKey === sessionKey) changed = true;
        else comments[id] = entry;
      }
      const queued = { ...state.queued };
      if (queued[sessionKey]) {
        changed = true;
        delete queued[sessionKey];
      }
      return changed ? { comments, queued } : state;
    });
  },
  clearSent(sessionKey, text) {
    set((state) => {
      const ids = state.queued[sessionKey];
      if (!ids || ids.length === 0) return state;
      const sent = new Set(
        ids.filter((id) => {
          const comment = state.comments[id];
          return comment !== undefined && text.includes(formatDiffComments([comment]));
        }),
      );
      if (sent.size === 0) return state;
      const comments = { ...state.comments };
      for (const id of sent) delete comments[id];
      const remaining = ids.filter((id) => !sent.has(id));
      const queued = { ...state.queued };
      if (remaining.length === 0) delete queued[sessionKey];
      else queued[sessionKey] = remaining;
      return { comments, queued };
    });
  },
}));

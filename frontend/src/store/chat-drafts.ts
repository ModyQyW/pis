import type { ChatSession } from "./chat-events";

const DRAFT_PREFIX = "pis:draft:";
const DRAFT_SAVE_DELAY_MS = 300;
const MAX_DRAFT_CHARS = 200_000;

/** LAST_SESSION_KEY stores the session path to reopen at the next launch. */
export const LAST_SESSION_KEY = "pis:last-session";

const draftTimers = new Map<string, number>();
const pendingDrafts = new Map<string, string>();

type DraftIdentity = Pick<ChatSession, "path" | "appId" | "key">;

/** draftKey builds the localStorage key for a session draft. */
export function draftKey(session: DraftIdentity): string {
  return DRAFT_PREFIX + (session.path || session.appId || session.key);
}

/** loadDraft returns the pending or persisted draft for a session. */
export function loadDraft(session: DraftIdentity): string {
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
    if (text.trim()) localStorage.setItem(storageKey, text.slice(0, MAX_DRAFT_CHARS));
    else localStorage.removeItem(storageKey);
  } catch {
    // Drafts are a convenience; a full quota must not break sending.
  }
}

/** flushDraft writes one queued draft immediately and clears its timer. */
export function flushDraft(storageKey: string) {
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

/** flushAllDrafts writes all queued drafts immediately. */
export function flushAllDrafts() {
  for (const storageKey of draftTimers.keys()) {
    flushDraft(storageKey);
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", flushAllDrafts);
}

/** saveDraft queues a debounced draft write for a session. */
export function saveDraft(session: DraftIdentity, text: string) {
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

/** clearSavedDraft cancels any queued write and removes the stored draft. */
export function clearSavedDraft(session: DraftIdentity) {
  const storageKey = draftKey(session);
  clearTimeout(draftTimers.get(storageKey));
  draftTimers.delete(storageKey);
  pendingDrafts.delete(storageKey);
  writeDraftNow(storageKey, "");
}

/**
 * migrateDraft moves a session draft to its new storage key after the path
 * changes. It cancels the old debounce timer and removes the old key first so
 * a late write cannot resurrect the draft under the previous path.
 */
export function migrateDraft(previous: DraftIdentity, next: DraftIdentity, text: string) {
  const previousKey = draftKey(previous);
  const nextKey = draftKey(next);
  if (previousKey === nextKey) return;
  clearSavedDraft(previous);
  clearTimeout(draftTimers.get(nextKey));
  draftTimers.delete(nextKey);
  pendingDrafts.delete(nextKey);
  writeDraftNow(nextKey, text);
}

/** rememberSessionPath saves the active session path for the next launch. */
export function rememberSessionPath(path: string) {
  try {
    if (path) localStorage.setItem(LAST_SESSION_KEY, path);
  } catch {
    // Ignore storage failures.
  }
}

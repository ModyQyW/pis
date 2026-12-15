export type VimMode = "insert" | "normal";

export type VimKey = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">;

export type VimResult = {
  /** True when the editor handled the key and must not insert it. */
  handled: boolean;
  mode: VimMode;
  draft: string;
  cursor: number;
  /** True when Escape should not reach the global run-stop handler. */
  stopPropagation?: boolean;
};

function lineBounds(text: string, cursor: number): { start: number; end: number } {
  const start = text.lastIndexOf("\n", Math.max(0, cursor - 1)) + 1;
  const next = text.indexOf("\n", cursor);
  const end = next === -1 ? text.length : next;
  return { start, end };
}

function moveVertical(text: string, cursor: number, dir: -1 | 1): number {
  const { start } = lineBounds(text, cursor);
  const column = cursor - start;
  if (dir === -1) {
    if (start === 0) return cursor;
    const prevEnd = start - 1;
    const prevStart = text.lastIndexOf("\n", Math.max(0, prevEnd - 1)) + 1;
    return Math.min(prevStart + column, prevEnd);
  }
  const { end } = lineBounds(text, cursor);
  if (end >= text.length) return cursor;
  const nextStart = end + 1;
  const nextEndIdx = text.indexOf("\n", nextStart);
  const nextEnd = nextEndIdx === -1 ? text.length : nextEndIdx;
  return Math.min(nextStart + column, nextEnd);
}

/** Applies one normal-mode Vim key to the controlled prompt draft. */
export function handleVimNormal(
  event: VimKey,
  draft: string,
  selectionStart: number,
  selectionEnd: number,
): VimResult {
  const pressed = event.key;
  const cursor = Math.min(Math.max(selectionStart, 0), draft.length);
  const clamp = (value: number) => Math.min(Math.max(value, 0), draft.length);
  if (event.metaKey || event.ctrlKey || event.altKey) {
    return { handled: false, mode: "normal", draft, cursor };
  }
  if (pressed === "i") return { handled: true, mode: "insert", draft, cursor };
  if (pressed === "a") {
    return {
      handled: true,
      mode: "insert",
      draft,
      cursor: clamp(cursor + (draft.length > 0 ? 1 : 0)),
    };
  }
  if (pressed === "I") {
    const { start } = lineBounds(draft, cursor);
    return { handled: true, mode: "insert", draft, cursor: start };
  }
  if (pressed === "A") {
    const { end } = lineBounds(draft, cursor);
    return { handled: true, mode: "insert", draft, cursor: end };
  }
  if (pressed === "o") {
    const { end } = lineBounds(draft, cursor);
    const next = `${draft.slice(0, end)}\n${draft.slice(end)}`;
    return { handled: true, mode: "insert", draft: next, cursor: end + 1 };
  }
  if (pressed === "O") {
    const { start } = lineBounds(draft, cursor);
    const next = `${draft.slice(0, start)}\n${draft.slice(start)}`;
    return { handled: true, mode: "insert", draft: next, cursor: start };
  }
  if (pressed === "h" || pressed === "ArrowLeft") {
    return { handled: true, mode: "normal", draft, cursor: clamp(cursor - 1) };
  }
  if (pressed === "l" || pressed === "ArrowRight") {
    const max = draft.length > 0 ? draft.length - 1 : 0;
    return { handled: true, mode: "normal", draft, cursor: Math.min(cursor + 1, max) };
  }
  if (pressed === "j" || pressed === "ArrowDown") {
    return { handled: true, mode: "normal", draft, cursor: moveVertical(draft, cursor, 1) };
  }
  if (pressed === "k" || pressed === "ArrowUp") {
    return { handled: true, mode: "normal", draft, cursor: moveVertical(draft, cursor, -1) };
  }
  if (pressed === "0") {
    return { handled: true, mode: "normal", draft, cursor: lineBounds(draft, cursor).start };
  }
  if (pressed === "$") {
    const { start, end } = lineBounds(draft, cursor);
    const max = end > start ? Math.min(end - 1, draft.length - 1) : start;
    return { handled: true, mode: "normal", draft, cursor: max };
  }
  if (pressed === "x") {
    if (cursor >= draft.length) return { handled: true, mode: "normal", draft, cursor };
    const next = draft.slice(0, cursor) + draft.slice(cursor + 1);
    return { handled: true, mode: "normal", draft: next, cursor: clamp(cursor) };
  }
  if (pressed === "D") {
    const { end } = lineBounds(draft, cursor);
    const next = draft.slice(0, cursor) + draft.slice(end);
    return { handled: true, mode: "normal", draft: next, cursor };
  }
  if (pressed === "d" && selectionEnd === selectionStart) {
    // The Composer tracks a pending "d" itself; leave the key handled.
    return { handled: true, mode: "normal", draft, cursor };
  }
  if (pressed === "w" || pressed === "b") {
    if (pressed === "w") {
      let next = cursor;
      if (next < draft.length && !/\s/.test(draft[next]!)) {
        while (next < draft.length && !/\s/.test(draft[next]!)) next += 1;
      }
      while (next < draft.length && /\s/.test(draft[next]!)) next += 1;
      return { handled: true, mode: "normal", draft, cursor: clamp(next) };
    }
    const before = draft.slice(0, cursor).replace(/\s+$/, "");
    const prevSpace = before.lastIndexOf(" ");
    const prevNewline = before.lastIndexOf("\n");
    const idx = Math.max(0, prevSpace, prevNewline) + 1;
    return { handled: true, mode: "normal", draft, cursor: idx };
  }
  if (pressed === "Escape") {
    return { handled: true, mode: "normal", draft, cursor, stopPropagation: true };
  }
  if (pressed.length === 1) {
    return { handled: true, mode: "normal", draft, cursor };
  }
  return { handled: false, mode: "normal", draft, cursor };
}

/** Deletes the current line, used for the "dd" normal-mode shortcut. */
export function deleteVimLine(draft: string, cursor: number): { draft: string; cursor: number } {
  const { start, end } = lineBounds(draft, cursor);
  if (end === draft.length && start > 0) {
    const next = draft.slice(0, start - 1);
    return { draft: next, cursor: Math.min(start - 1, next.length) };
  }
  const nextStart = end < draft.length ? end + 1 : end;
  const next = draft.slice(0, start) + draft.slice(nextStart);
  return { draft: next, cursor: Math.min(start, next.length) };
}

/** Named page actions that users can bind to keyboard shortcuts. */
export type BindingAction =
  | "commandPalette"
  | "newChat"
  | "openProject"
  | "settings"
  | "toggleSidebar"
  | "toggleRight"
  | "sessionTree"
  | "compact"
  | "modelPicker";

export const DEFAULT_BINDINGS: Record<BindingAction, string> = {
  commandPalette: "Mod+K",
  newChat: "Mod+N",
  openProject: "Mod+O",
  settings: "Mod+,",
  toggleSidebar: "Mod+B",
  toggleRight: "Mod+Shift+G",
  sessionTree: "Mod+Shift+T",
  compact: "Mod+Shift+C",
  modelPicker: "Mod+Shift+M",
};

export const BINDING_LABELS: Record<BindingAction, string> = {
  commandPalette: "Command palette",
  newChat: "New chat",
  openProject: "Open project",
  settings: "Settings",
  toggleSidebar: "Toggle sidebar",
  toggleRight: "Toggle changes panel",
  sessionTree: "Session tree",
  compact: "Compact context",
  modelPicker: "Model and thinking",
};

type KeyLike = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

type ParsedCombo = {
  mod: boolean;
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  keyName: string;
};

/** Parses combos such as "Mod+Shift+K" or "Ctrl+,". */
export function parseCombo(combo: string): ParsedCombo | null {
  const parts = combo
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const parsed: ParsedCombo = {
    mod: false,
    meta: false,
    ctrl: false,
    alt: false,
    shift: false,
    keyName: "",
  };
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "mod") parsed.mod = true;
    else if (lower === "meta" || lower === "cmd" || lower === "command") parsed.meta = true;
    else if (lower === "ctrl" || lower === "control") parsed.ctrl = true;
    else if (lower === "alt" || lower === "option") parsed.alt = true;
    else if (lower === "shift") parsed.shift = true;
    else parsed.keyName = lower;
  }
  return parsed.keyName ? parsed : null;
}

function hasPrimaryModifier(parsed: ParsedCombo): boolean {
  return parsed.mod || parsed.meta || parsed.ctrl || parsed.alt;
}

/** Returns true when a combo has a modifier that prevents typing interception. */
export function isValidCombo(combo: string): boolean {
  const parsed = parseCombo(combo);
  return Boolean(parsed && hasPrimaryModifier(parsed));
}

/** Returns the effective binding map, with overrides on top of defaults. */
export function effectiveBindings(custom?: Record<string, string>): Record<BindingAction, string> {
  const out = { ...DEFAULT_BINDINGS };
  if (!custom) return out;
  for (const action of Object.keys(DEFAULT_BINDINGS) as BindingAction[]) {
    const value = custom[action]?.trim();
    if (value && isValidCombo(value)) out[action] = value;
  }
  return out;
}

/** Matches a key event against a combo. Mod accepts Meta or Ctrl. */
export function matchesBinding(event: KeyLike, combo: string): boolean {
  const parsed = parseCombo(combo);
  if (!parsed || !hasPrimaryModifier(parsed)) return false;
  const mod = event.metaKey || event.ctrlKey;
  const modOk =
    parsed.mod || parsed.meta || parsed.ctrl
      ? (parsed.mod && mod) || (parsed.meta && event.metaKey) || (parsed.ctrl && event.ctrlKey)
      : !mod;
  if (!modOk) return false;
  if (parsed.alt !== event.altKey) return false;
  if (parsed.shift !== event.shiftKey) return false;
  return event.key.toLowerCase() === parsed.keyName;
}

/** Finds the action bound to a key event. */
export function actionForEvent(
  event: KeyLike,
  bindings: Record<BindingAction, string>,
): BindingAction | null {
  for (const action of Object.keys(bindings) as BindingAction[]) {
    if (matchesBinding(event, bindings[action])) return action;
  }
  return null;
}

/** Formats a combo for display, using the command symbol only on Apple platforms. */
export function formatCombo(combo: string, apple = isApplePlatform()): string {
  return combo
    .split("+")
    .map((part) => {
      const lower = part.trim().toLowerCase();
      if (lower === "mod" || lower === "meta" || lower === "cmd" || lower === "command")
        return apple ? "⌘" : "Ctrl";
      if (lower === "ctrl" || lower === "control") return apple ? "⌃" : "Ctrl";
      if (lower === "alt" || lower === "option") return apple ? "⌥" : "Alt";
      if (lower === "shift") return apple ? "⇧" : "Shift";
      return part.trim().length === 1 ? part.trim().toUpperCase() : part.trim();
    })
    .join(apple ? "" : "+");
}

function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform = navigator.platform || navigator.userAgent || "";
  return /Mac|iPhone|iPad|iPod/i.test(platform);
}

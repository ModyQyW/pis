import { describe, expect, it } from "vitest";
import {
  DEFAULT_BINDINGS,
  actionForEvent,
  effectiveBindings,
  formatCombo,
  matchesBinding,
  parseCombo,
} from "./keybindings";

function keyEvent(partial: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: "",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...partial,
  } as KeyboardEvent;
}

describe("keybindings", () => {
  it("parses modifier aliases", () => {
    expect(parseCombo("Mod+Shift+K")).toEqual({
      mod: true,
      meta: false,
      ctrl: false,
      alt: false,
      shift: true,
      keyName: "k",
    });
    expect(parseCombo("Cmd+,")).toMatchObject({ meta: true, keyName: "," });
    expect(parseCombo("")).toBeNull();
  });

  it("uses overrides and ignores malformed combos", () => {
    const bindings = effectiveBindings({ newChat: "Alt+N", compact: "++" });
    expect(bindings.newChat).toBe("Alt+N");
    expect(bindings.compact).toBe(DEFAULT_BINDINGS.compact);
  });

  it("rejects plain keys and shift-only bindings", () => {
    const bindings = effectiveBindings({ newChat: "K", compact: "Shift+C" });
    expect(bindings.newChat).toBe(DEFAULT_BINDINGS.newChat);
    expect(bindings.compact).toBe(DEFAULT_BINDINGS.compact);
    expect(matchesBinding(keyEvent({ key: "k" }), "K")).toBe(false);
  });

  it("matches Mod with Meta or Ctrl", () => {
    expect(matchesBinding(keyEvent({ key: "k", metaKey: true }), "Mod+K")).toBe(true);
    expect(matchesBinding(keyEvent({ key: "k", ctrlKey: true }), "Mod+K")).toBe(true);
    expect(matchesBinding(keyEvent({ key: "k" }), "Mod+K")).toBe(false);
  });

  it("requires exact Shift and Alt state", () => {
    expect(
      matchesBinding(keyEvent({ key: "K", metaKey: true, shiftKey: true }), "Mod+Shift+K"),
    ).toBe(true);
    expect(matchesBinding(keyEvent({ key: "k", metaKey: true }), "Mod+Shift+K")).toBe(false);
    expect(matchesBinding(keyEvent({ key: "k", metaKey: true, altKey: true }), "Mod+K")).toBe(
      false,
    );
  });

  it("finds the action for an event", () => {
    const bindings = effectiveBindings({ compact: "Alt+C" });
    expect(actionForEvent(keyEvent({ key: "c", altKey: true }), bindings)).toBe("compact");
    expect(actionForEvent(keyEvent({ key: "j" }), bindings)).toBeNull();
  });

  it("formats combos for Apple and other platforms", () => {
    expect(formatCombo("Mod+Shift+K", true)).toBe("⌘⇧K");
    expect(formatCombo("Mod+Shift+K", false)).toBe("Ctrl+Shift+K");
  });
});

import { describe, expect, it } from "vitest";
import { deleteVimLine, handleVimNormal } from "./vim";

function key(k: string, extra: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return { key: k, metaKey: false, ctrlKey: false, altKey: false, ...extra } as KeyboardEvent;
}

describe("handleVimNormal", () => {
  it("switches to insert with i, a, I, A", () => {
    expect(handleVimNormal(key("i"), "hello", 2, 2)).toMatchObject({ mode: "insert", cursor: 2 });
    expect(handleVimNormal(key("a"), "hello", 2, 2)).toMatchObject({ mode: "insert", cursor: 3 });
    expect(handleVimNormal(key("I"), "one\ntwo", 5, 5)).toMatchObject({
      mode: "insert",
      cursor: 4,
    });
    expect(handleVimNormal(key("A"), "one\ntwo", 5, 5)).toMatchObject({
      mode: "insert",
      cursor: 7,
    });
  });

  it("moves with h, l, j, k, 0, $, w, b", () => {
    const draft = "abc\ndef";
    expect(handleVimNormal(key("l"), draft, 0, 0).cursor).toBe(1);
    expect(handleVimNormal(key("$"), draft, 0, 0).cursor).toBe(2);
    expect(handleVimNormal(key("j"), draft, 1, 1).cursor).toBe(5);
    expect(handleVimNormal(key("k"), draft, 5, 5).cursor).toBe(1);
    expect(handleVimNormal(key("0"), draft, 5, 5).cursor).toBe(4);
    expect(handleVimNormal(key("w"), "one two three", 0, 0).cursor).toBe(4);
    expect(handleVimNormal(key("w"), "one two three", 2, 2).cursor).toBe(4);
    expect(handleVimNormal(key("w"), "one two three", 3, 3).cursor).toBe(4);
    expect(handleVimNormal(key("w"), "one   two", 0, 0).cursor).toBe(6);
    expect(handleVimNormal(key("b"), "one two three", 8, 8).cursor).toBe(4);
    expect(handleVimNormal(key("b"), "one two three", 4, 4).cursor).toBe(0);
    expect(handleVimNormal(key("b"), "one two", 0, 0).cursor).toBe(0);
    expect(handleVimNormal(key("b"), "   hello", 6, 6).cursor).toBe(3);
  });

  it("deletes with x and D and ignores plain characters without changing text", () => {
    expect(handleVimNormal(key("x"), "abc", 1, 1)).toMatchObject({ draft: "ac", cursor: 1 });
    expect(handleVimNormal(key("D"), "abc\ndef", 1, 1)).toMatchObject({
      draft: "a\ndef",
      cursor: 1,
    });
    const ignored = handleVimNormal(key("q"), "abc", 1, 1);
    expect(ignored).toMatchObject({ handled: true, draft: "abc", cursor: 1 });
  });

  it("does not consume modified keys or Enter", () => {
    expect(handleVimNormal(key("c", { metaKey: true }), "abc", 0, 0).handled).toBe(false);
    expect(handleVimNormal(key("Enter"), "abc", 0, 0).handled).toBe(false);
  });

  it("stops Escape propagation in normal mode", () => {
    const result = handleVimNormal(key("Escape"), "abc", 1, 1);
    expect(result.handled).toBe(true);
    expect(result.stopPropagation).toBe(true);
  });

  it("inserts a line with o and O", () => {
    expect(handleVimNormal(key("o"), "abc", 1, 1)).toMatchObject({
      mode: "insert",
      draft: "abc\n",
      cursor: 4,
    });
    expect(handleVimNormal(key("O"), "abc", 1, 1)).toMatchObject({
      mode: "insert",
      draft: "\nabc",
      cursor: 0,
    });
  });
});

describe("deleteVimLine", () => {
  it("removes the current line and its newline", () => {
    expect(deleteVimLine("one\ntwo\nthree", 5)).toEqual({ draft: "one\nthree", cursor: 4 });
    expect(deleteVimLine("one\ntwo", 5)).toEqual({ draft: "one", cursor: 3 });
    expect(deleteVimLine("only", 2)).toEqual({ draft: "", cursor: 0 });
  });
});

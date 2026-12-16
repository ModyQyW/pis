/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { capText } from "./tools_web";

describe("capText", () => {
  it("keeps long output within the limit including the suffix", () => {
    const capped = capText("a".repeat(20_001), false);
    expect(capped.length).toBeLessThanOrEqual(20_000);
    expect(capped.endsWith("\n[output truncated]")).toBe(true);
  });

  it("keeps truncated content within the limit including the suffix", () => {
    const capped = capText("a".repeat(20_000), true);
    expect(capped.length).toBe(20_000);
    expect(capped.endsWith("\n[content truncated]")).toBe(true);
  });

  it("adds the content suffix when the text fits", () => {
    expect(capText("hello", true)).toBe("hello\n[content truncated]");
    expect(capText("hello", false)).toBe("hello");
  });
});

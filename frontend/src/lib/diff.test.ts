import { describe, expect, it } from "vitest";

import {
  formatDiffComments,
  hunkLabel,
  hunkStats,
  parseDiffLines,
  removeDiffCommentBlock,
  replaceDiffCommentBlock,
  selectHunks,
  splitDiff,
} from "./diff";

const DIFF = `diff --git a/src/cache.ts b/src/cache.ts
index 1111111..2222222 100644
--- a/src/cache.ts
+++ b/src/cache.ts
@@ -1,3 +1,4 @@
 const cache = new Map()
+const seen = new Set()
 
 export function get(key: string) {
@@ -20,3 +21,3 @@ export function set(key: string) {
 export function set(key: string) {
-  cache.set(key, 1)
+  cache.set(key, 2)
 }
`;

describe("diff hunks", () => {
  it("splits the header from both hunks", () => {
    const parts = splitDiff(DIFF);
    expect(parts.header).toContain("+++ b/src/cache.ts");
    expect(parts.hunks).toHaveLength(2);
    expect(hunkLabel(parts.hunks[0]!)).toBe("@@ -1,3 +1,4 @@");
    expect(hunkStats(parts.hunks)).toEqual({ additions: 2, deletions: 1 });
  });

  it("selects only the second hunk and keeps the header", () => {
    const patch = selectHunks(DIFF, [1]);
    expect(patch).toContain("diff --git a/src/cache.ts b/src/cache.ts");
    expect(patch).toContain("@@ -20,3 +21,3 @@");
    expect(patch).not.toContain("+const seen");
    expect(patch.endsWith("\n")).toBe(true);
  });

  it("returns an empty patch when no hunk is selected", () => {
    expect(selectHunks(DIFF, [])).toBe("");
    expect(selectHunks(DIFF, [9])).toBe("");
  });
});

describe("diff lines", () => {
  it("tracks old and new line numbers across hunks", () => {
    const lines = parseDiffLines(DIFF);
    expect(lines.filter((line) => line.kind === "hunk")).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      kind: "meta",
      text: "diff --git a/src/cache.ts b/src/cache.ts",
    });
    expect(lines[0]?.oldLine).toBeUndefined();

    const firstHunk = lines.findIndex((line) => line.kind === "hunk");
    expect(lines[firstHunk + 1]).toMatchObject({
      kind: "ctx",
      text: "const cache = new Map()",
      oldLine: 1,
      newLine: 1,
    });
    expect(lines[firstHunk + 2]).toMatchObject({
      kind: "add",
      text: "const seen = new Set()",
      newLine: 2,
    });
    expect(lines[firstHunk + 2]?.oldLine).toBeUndefined();
    expect(lines[firstHunk + 3]).toMatchObject({ kind: "ctx", text: "", oldLine: 2, newLine: 3 });
    expect(lines[firstHunk + 4]).toMatchObject({
      kind: "ctx",
      text: "export function get(key: string) {",
      oldLine: 3,
      newLine: 4,
    });

    const secondHunk = lines.findIndex((line, index) => index > firstHunk && line.kind === "hunk");
    expect(lines[secondHunk + 1]).toMatchObject({
      kind: "ctx",
      text: "export function set(key: string) {",
      oldLine: 20,
      newLine: 21,
    });
    expect(lines[secondHunk + 2]).toMatchObject({
      kind: "del",
      text: "  cache.set(key, 1)",
      oldLine: 21,
    });
    expect(lines[secondHunk + 2]?.newLine).toBeUndefined();
    expect(lines[secondHunk + 3]).toMatchObject({
      kind: "add",
      text: "  cache.set(key, 2)",
      newLine: 22,
    });
    expect(lines[secondHunk + 4]).toMatchObject({
      kind: "ctx",
      text: "}",
      oldLine: 22,
      newLine: 23,
    });
  });

  it("omits counts in a hunk header and drops a trailing newline", () => {
    const lines = parseDiffLines("@@ -4 +4 @@\n-a\n+b\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatchObject({ kind: "hunk" });
    expect(lines[1]).toMatchObject({ kind: "del", text: "a", oldLine: 4 });
    expect(lines[2]).toMatchObject({ kind: "add", text: "b", newLine: 4 });
  });

  it("treats a second file header in a plain unified diff as metadata", () => {
    const diff = [
      "--- a/a.txt",
      "+++ b/a.txt",
      "@@ -1 +1 @@",
      "-one",
      "+two",
      "--- a/b.txt",
      "+++ b/b.txt",
    ].join("\n");
    const lines = parseDiffLines(diff);
    expect(lines).toEqual([
      { kind: "meta", text: "--- a/a.txt" },
      { kind: "meta", text: "+++ b/a.txt" },
      { kind: "hunk", text: "@@ -1 +1 @@" },
      { kind: "del", text: "one", oldLine: 1 },
      { kind: "add", text: "two", newLine: 1 },
      { kind: "meta", text: "--- a/b.txt" },
      { kind: "meta", text: "+++ b/b.txt" },
    ]);
  });
});

describe("diff comment formatting", () => {
  it("formats each comment with path, line, quoted code, and text", () => {
    const block = formatDiffComments([
      {
        filePath: "src/cache.ts",
        side: "new",
        lineNumber: 12,
        snippet: "  const seen = new Set()",
        text: "Reuse the existing set.",
      },
      {
        filePath: "src/cache.ts",
        side: "old",
        lineNumber: 17,
        snippet: "",
        text: "First line\nSecond line",
      },
    ]);
    expect(block).toBe(
      "- `src/cache.ts:12` (new)\n  >   const seen = new Set()\n  Reuse the existing set.\n\n- `src/cache.ts:17` (old)\n  First line\n  Second line",
    );
  });

  it("replaces and removes one comment block without changing other draft text", () => {
    const oldBlock = "- `src/a.ts:1` (new)\n  > a\n  old";
    const newBlock = "- `src/a.ts:1` (new)\n  > a\n  new";
    const draft = `Check this first.\n\n${oldBlock}`;
    expect(replaceDiffCommentBlock(draft, oldBlock, newBlock)).toBe(
      `Check this first.\n\n${newBlock}`,
    );
    expect(removeDiffCommentBlock(draft, oldBlock)).toBe("Check this first.");
    expect(removeDiffCommentBlock(`${oldBlock}\n\nKeep me.`, oldBlock)).toBe("Keep me.");
    expect(removeDiffCommentBlock(`Keep\n\n${oldBlock}`, oldBlock)).toBe("Keep");
  });

  it("keeps replacement patterns in the new comment text literal", () => {
    const oldBlock = "- `src/a.ts:1` (new)\n  > a\n  old";
    const newBlock = "- `src/a.ts:1` (new)\n  > a\n  Use $&, $1, $$, and $' literally";
    const draft = `Before\n\n${oldBlock}\n\nAfter`;
    expect(replaceDiffCommentBlock(draft, oldBlock, newBlock)).toBe(
      `Before\n\n${newBlock}\n\nAfter`,
    );
  });
});

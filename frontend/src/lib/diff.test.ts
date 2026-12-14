import { describe, expect, it } from "vitest";

import { hunkLabel, hunkStats, selectHunks, splitDiff } from "./diff";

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

/** A unified diff split into its file header and hunks. */
export type DiffParts = {
  header: string;
  hunks: string[];
};

/**
 * Splits one file's git diff at hunk boundaries. Text before the first `@@`
 * is the header (`diff --git`, `index`, `---`, `+++`, binary notice).
 */
export function splitDiff(diff: string): DiffParts {
  const lines = diff.split("\n");
  const header: string[] = [];
  const hunks: string[][] = [];
  let current: string[] | null = null;
  for (const line of lines) {
    if (line.startsWith("@@")) {
      current = [line];
      hunks.push(current);
      continue;
    }
    if (current) current.push(line);
    else header.push(line);
  }
  return {
    header: header.join("\n").replace(/\n+$/, ""),
    hunks: hunks.map((hunk) => hunk.join("\n").replace(/\n+$/, "")),
  };
}

/**
 * Builds a patch for the selected hunks. Indices refer to `splitDiff().hunks`
 * and are ignored when out of range. The result keeps the original order.
 */
export function selectHunks(diff: string, indices: Iterable<number>): string {
  const { header, hunks } = splitDiff(diff);
  const wanted = new Set(indices);
  const picked = hunks.filter((_, index) => wanted.has(index));
  if (picked.length === 0) return "";
  return [header, ...picked].filter(Boolean).join("\n") + "\n";
}

/** The first line of a hunk, such as `@@ -1,4 +1,6 @@`. */
export function hunkLabel(hunk: string): string {
  return hunk.split("\n", 1)[0] ?? "";
}

/** Counts added and removed lines in the selected hunks. */
export function hunkStats(hunks: string[]): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const hunk of hunks) {
    for (const line of hunk.split("\n").slice(1)) {
      if (line.startsWith("+")) additions++;
      else if (line.startsWith("-")) deletions++;
    }
  }
  return { additions, deletions };
}

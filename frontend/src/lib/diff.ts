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

export type DiffLineKind = "add" | "del" | "ctx" | "hunk" | "meta";

export type DiffLine = {
  kind: DiffLineKind;
  text: string;
  oldLine?: number;
  newLine?: number;
};

export type DiffCommentSide = "old" | "new";

/** The content needed to quote one diff line in a review comment. */
export type DiffComment = {
  filePath: string;
  side: DiffCommentSide;
  lineNumber: number;
  snippet: string;
  text: string;
};

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * Parses a unified diff and tracks the old and new line numbers of each row.
 * Hunk headers reset both counters from `@@ -oldStart,oldCount +newStart,newCount @@`.
 * Metadata before a hunk, a new file header, and `\ No newline` lines carry no
 * line number. A diff without hunk headers counts context, add, and remove
 * lines from line 1.
 */
export function parseDiffLines(diff: string): DiffLine[] {
  const source = diff.endsWith("\n") ? diff.slice(0, -1) : diff;
  const rawLines = source.length === 0 ? [] : source.split("\n");
  const hasHunk = rawLines.some((line) => line.startsWith("@@"));
  const lines: DiffLine[] = [];
  let oldLine = 1;
  let newLine = 1;
  let oldRemaining: number | null = null;
  let newRemaining: number | null = null;
  let inHunk = !hasHunk;
  const finishLine = () => {
    if (oldRemaining !== null && newRemaining !== null) {
      if (oldRemaining <= 0 && newRemaining <= 0) inHunk = false;
    }
  };

  for (const text of rawLines) {
    if (text.startsWith("@@")) {
      const match = HUNK_HEADER.exec(text);
      inHunk = match !== null;
      if (match) {
        oldLine = Number(match[1]);
        newLine = Number(match[3]);
        oldRemaining = match[2] === undefined ? 1 : Number(match[2]);
        newRemaining = match[4] === undefined ? 1 : Number(match[4]);
      } else {
        oldRemaining = null;
        newRemaining = null;
      }
      lines.push({ kind: "hunk", text });
      continue;
    }
    if (!inHunk) {
      lines.push({ kind: "meta", text });
      continue;
    }
    if (text.startsWith("diff --git ")) {
      inHunk = false;
      lines.push({ kind: "meta", text });
      continue;
    }
    if (text.startsWith("\\")) {
      lines.push({ kind: "meta", text });
      continue;
    }
    if (text.startsWith("+")) {
      lines.push({ kind: "add", text: text.slice(1), newLine: newLine++ });
      if (newRemaining !== null) newRemaining--;
      finishLine();
      continue;
    }
    if (text.startsWith("-")) {
      lines.push({ kind: "del", text: text.slice(1), oldLine: oldLine++ });
      if (oldRemaining !== null) oldRemaining--;
      finishLine();
      continue;
    }
    lines.push({
      kind: "ctx",
      text: text.startsWith(" ") ? text.slice(1) : text,
      oldLine: oldLine++,
      newLine: newLine++,
    });
    if (oldRemaining !== null) oldRemaining--;
    if (newRemaining !== null) newRemaining--;
    finishLine();
  }
  return lines;
}

/**
 * Formats diff comment drafts as a compact Markdown block for the next prompt.
 * Each entry has the file and line, the quoted source line, and the comment.
 */
export function formatDiffComments(comments: DiffComment[]): string {
  return comments
    .map((comment) => {
      const snippet = comment.snippet.replace(/\r?\n/g, " ").trimEnd();
      return [
        `- \`${comment.filePath}:${comment.lineNumber}\` (${comment.side})`,
        ...(snippet ? [`  > ${snippet}`] : []),
        ...comment.text.split(/\r?\n/).map((line) => `  ${line}`),
      ].join("\n");
    })
    .join("\n\n");
}

/** Replaces one formatted comment block in the draft. */
export function replaceDiffCommentBlock(draft: string, oldBlock: string, newBlock: string): string {
  const at = oldBlock ? draft.indexOf(oldBlock) : -1;
  if (at < 0) return draft;
  return draft.slice(0, at) + newBlock + draft.slice(at + oldBlock.length);
}

/** Removes one formatted comment block from the draft without changing other text. */
export function removeDiffCommentBlock(draft: string, block: string): string {
  const at = block ? draft.indexOf(block) : -1;
  if (at < 0) return draft;
  const before = draft.slice(0, at).replace(/\n+$/, "");
  const after = draft.slice(at + block.length).replace(/^\n+/, "");
  if (!before) return after;
  if (!after) return before;
  return `${before}\n\n${after}`;
}

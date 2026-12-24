/**
 * Extra tools for the bridge: conflict blocks, notebook cells, structural
 * edits through ast-grep, archive reads, and read-only SQLite reads.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function flag(value: unknown): boolean {
  return value === true;
}

function within(root: string, target: string): boolean {
  const rel = relative(root, target);
  if (rel === "") return true;
  if (isAbsolute(rel)) return false;
  return rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\");
}

function realWorkspace(workspace: string): string {
  return realpathSync(resolve(workspace));
}

function protectedSegments(path: string): boolean {
  const segments = path.split(/[\\/]/);
  return segments.includes(".git") || segments.includes(".pi") || segments.includes(".pis");
}

function workspacePath(workspace: string, rel: string): string {
  if (!rel || isAbsolute(rel)) throw new Error("path must be relative to the workspace");
  const root = realWorkspace(workspace);
  const full = resolve(root, rel);
  if (!within(root, full)) throw new Error("path escapes the workspace");
  let real: string;
  try {
    real = realpathSync(full);
  } catch {
    throw new Error(`file not found: ${rel}`);
  }
  if (!within(root, real)) throw new Error("path escapes the workspace");
  let stat;
  try {
    stat = statSync(real);
  } catch {
    throw new Error(`file not found: ${rel}`);
  }
  if (!stat.isFile()) throw new Error(`not a regular file: ${rel}`);
  if (protectedSegments(rel) || protectedSegments(relative(root, real))) {
    throw new Error("path is in a protected folder");
  }
  return real;
}

function toolResult(text: string, details?: unknown) {
  return { content: [{ type: "text", text }], details };
}

function hasMultipleStatements(sql: string): boolean {
  let semicolon = -1;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < sql.length) {
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === "[") {
      while (i < sql.length && sql[i] !== "]") i += 1;
      i += 1;
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      i += 2;
      while (i < sql.length && sql[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && sql[i + 1] === "*") {
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (ch === ";") {
      if (semicolon >= 0) return true;
      semicolon = i;
    } else if (semicolon >= 0 && !/\s/.test(ch)) {
      return true;
    }
    i += 1;
  }
  return false;
}

interface ConflictBlock {
  start: number;
  end: number;
  ours: string;
  base: string;
  theirs: string;
  signature: string;
}

interface LineSlice {
  start: number;
  text: string;
}

function splitLines(text: string): LineSlice[] {
  const lines: LineSlice[] = [];
  let offset = 0;
  for (const raw of text.split(/(?<=\n)/)) {
    if (raw === "") continue;
    lines.push({ start: offset, text: raw });
    offset += raw.length;
  }
  return lines;
}

function parseConflicts(text: string): ConflictBlock[] {
  const lines = splitLines(text);
  const blocks: ConflictBlock[] = [];
  let i = 0;
  const marker = (value: string) => value.replace(/\r?\n$/, "");
  while (i < lines.length) {
    const line = lines[i];
    if (!line || !/^<{7}(?: |$)/.test(marker(line.text))) {
      i++;
      continue;
    }
    const start = line.start;
    const oursLines: string[] = [];
    const baseLines: string[] = [];
    const theirsLines: string[] = [];
    let state: "ours" | "base" | "theirs" = "ours";
    let j = i + 1;
    let closed: LineSlice | null = null;
    for (; j < lines.length; j++) {
      const cur = lines[j]!;
      const text = marker(cur.text);
      if (/^\|\|\|\|\|\|\|(?: |$)/.test(text)) {
        if (state !== "ours") break;
        state = "base";
        continue;
      }
      if (/^={7}(?: |$)/.test(text)) {
        if (state === "theirs") break;
        state = "theirs";
        continue;
      }
      if (/^>{7}(?: |$)/.test(text)) {
        if (state !== "theirs") break;
        closed = cur;
        break;
      }
      if (state === "ours") oursLines.push(cur.text);
      else if (state === "base") baseLines.push(cur.text);
      else theirsLines.push(cur.text);
    }
    if (!closed) {
      i++;
      continue;
    }
    const end = closed.start + closed.text.length;
    const body = text.slice(start, end);
    blocks.push({
      start,
      end,
      ours: oursLines.join(""),
      base: baseLines.join(""),
      theirs: theirsLines.join(""),
      signature: createHash("sha256").update(body).digest("hex").slice(0, 16),
    });
    i = j + 1;
  }
  return blocks;
}

function withTrailingNewline(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

function writeAtomic(path: string, content: string | Buffer): void {
  const temp = `${path}.pis-tmp-${randomUUID()}`;
  let existingMode: number | null = null;
  try {
    existingMode = statSync(path).mode & 0o777;
  } catch {
    // A new file uses the default restrictive mode.
  }
  try {
    writeFileSync(temp, content, { mode: existingMode ?? 0o600 });
    if (existingMode !== null) chmodSync(temp, existingMode);
    renameSync(temp, path);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // The temporary file may not exist.
    }
    throw error;
  }
}

export type ExtraPathGuard = (path: string, mode: "read" | "write") => string | null;

export function registerExtraTools(
  pi: ExtensionAPI,
  workspace: string,
  guard?: ExtraPathGuard,
): void {
  const seenConflicts = new Map<string, string[]>();

  pi.registerTool({
    name: "pis_conflicts",
    label: "Resolve merge conflicts",
    description:
      "List, read, or resolve numbered merge-conflict blocks in a file. Use conflict://N numbers from the latest list or read.",
    promptSnippet: "List and resolve numbered merge-conflict blocks",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path relative to the workspace" },
        action: { type: "string", enum: ["list", "read", "resolve"] },
        block: { type: "number", description: "1-based block number for read or resolve" },
        side: { type: "string", enum: ["ours", "theirs", "base", "both", "text"] },
        text: { type: "string", description: "Custom replacement when side is text" },
      },
      required: ["path"],
    },
    execute: async (_id, params) => {
      const rel = str(params.path);
      const full = workspacePath(workspace, rel);
      const action = str(params.action, "list");
      const text = readFileSync(full, "utf8");
      const blocks = parseConflicts(text);
      if (action === "list") {
        seenConflicts.set(
          full,
          blocks.map((b) => b.signature),
        );
        if (blocks.length === 0) return toolResult("No conflict blocks in this file.");
        const lines = blocks.map((b, index) => {
          const summary = b.ours
            .split("\n")
            .find((line) => line.trim())
            ?.trim()
            .slice(0, 60);
          return `conflict://${index + 1}: ours ${b.ours.split("\n").length - 1} lines, theirs ${
            b.theirs.split("\n").length - 1
          } lines${summary ? ` — ${summary}` : ""}`;
        });
        return toolResult(lines.join("\n"), { count: blocks.length });
      }
      const index = Math.floor(num(params.block, 0)) - 1;
      if (index < 0 || index >= blocks.length) {
        throw new Error(`conflict://${index + 1} does not exist (${blocks.length} blocks)`);
      }
      const block = blocks[index]!;
      if (action === "read") {
        seenConflicts.set(
          full,
          blocks.map((b) => b.signature),
        );
        return toolResult(
          [
            `conflict://${index + 1}`,
            "<<<<<<< ours",
            block.ours.trimEnd(),
            block.base ? `||||||| base\n${block.base.trimEnd()}` : "",
            "=======",
            block.theirs.trimEnd(),
            ">>>>>>> theirs",
          ]
            .filter(Boolean)
            .join("\n"),
          { index: index + 1, signature: block.signature },
        );
      }
      if (action !== "resolve") throw new Error(`unknown conflict action: ${action}`);
      const seen = seenConflicts.get(full);
      if (!seen || seen[index] !== block.signature) {
        throw new Error("The conflict block changed. List conflicts again before resolving.");
      }
      const side = str(params.side, "ours");
      let replacement: string;
      if (side === "ours") replacement = block.ours;
      else if (side === "theirs") replacement = block.theirs;
      else if (side === "base") replacement = block.base;
      else if (side === "both") {
        replacement = withTrailingNewline(block.ours) + block.theirs;
      } else if (side === "text") {
        replacement = str(params.text);
      } else {
        throw new Error(`unknown side: ${side}`);
      }
      const next =
        text.slice(0, block.start) +
        (replacement && !replacement.endsWith("\n")
          ? withTrailingNewline(replacement)
          : replacement) +
        text.slice(block.end);
      writeAtomic(full, next);
      const remaining = parseConflicts(next);
      seenConflicts.set(
        full,
        remaining.map((b) => b.signature),
      );
      return toolResult(
        `Resolved conflict://${index + 1} with ${side}. ${remaining.length} blocks remain.`,
        { remaining: remaining.length },
      );
    },
  });

  pi.registerTool({
    name: "pis_notebook",
    label: "Read or edit notebook cells",
    description:
      "List, read, edit, or insert cells in a Jupyter notebook (.ipynb) without editing raw JSON.",
    promptSnippet: "Edit Jupyter notebook cells",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        action: { type: "string", enum: ["list", "read", "edit", "insert"] },
        index: { type: "number", description: "0-based cell index for read or edit" },
        after: { type: "number", description: "Insert after this 0-based cell; omit to append" },
        cellType: { type: "string", enum: ["code", "markdown", "raw"] },
        source: { type: "string" },
      },
      required: ["path"],
    },
    execute: async (_id, params) => {
      const rel = str(params.path);
      if (!rel.endsWith(".ipynb")) throw new Error("path must end in .ipynb");
      const full = workspacePath(workspace, rel);
      const raw = readFileSync(full, "utf8");
      let doc: Obj;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (!isObj(parsed) || !Array.isArray(parsed.cells)) throw new Error("no cells");
        doc = parsed;
      } catch {
        throw new Error("not a valid Jupyter notebook");
      }
      const cells = doc.cells as unknown[];
      const cellSource = (cell: unknown): string => {
        if (!isObj(cell)) return "";
        const source = cell.source;
        if (typeof source === "string") return source;
        if (Array.isArray(source)) return source.map((part) => str(part)).join("");
        return "";
      };
      const action = str(params.action, "list");
      if (action === "list") {
        const lines = cells.map((cell, index) => {
          const type = isObj(cell) ? str(cell.cell_type, "code") : "code";
          const first =
            cellSource(cell)
              .split("\n")
              .find((l) => l.trim())
              ?.trim()
              .slice(0, 70) ?? "";
          return `[${index}] ${type}: ${first}`;
        });
        return toolResult(lines.join("\n") || "No cells.");
      }
      const requireIndex = (): number => {
        const raw = params.index;
        if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) {
          throw new Error("index must be a non-negative integer");
        }
        return raw;
      };
      if (action === "read") {
        const index = requireIndex();
        const cell = cells[index];
        if (cell === undefined) throw new Error(`cell ${index} does not exist`);
        return toolResult(cellSource(cell));
      }
      if (action === "edit") {
        const index = requireIndex();
        const cell = cells[index];
        if (!isObj(cell)) throw new Error(`cell ${index} does not exist`);
        if (params.source !== undefined) {
          cell.source = Array.isArray(cell.source)
            ? (str(params.source).match(/[^\n]*\n|[^\n]+/g) ?? [])
            : str(params.source);
        }
        const type = str(params.cellType);
        if (type) {
          if (!["code", "markdown", "raw"].includes(type))
            throw new Error(`unknown cell type ${type}`);
          cell.cell_type = type;
          if (type === "code") {
            if (!Array.isArray(cell.outputs)) cell.outputs = [];
            if (cell.execution_count === undefined || cell.execution_count === null) {
              cell.execution_count = null;
            }
          } else {
            delete cell.outputs;
            delete cell.execution_count;
          }
        }
      } else if (action === "insert") {
        const type = str(params.cellType, "code");
        if (!["code", "markdown", "raw"].includes(type))
          throw new Error(`unknown cell type ${type}`);
        const source = str(params.source);
        const cell: Obj = {
          cell_type: type,
          metadata: {},
          source: source.match(/[^\n]*\n|[^\n]+/g) ?? [],
        };
        if (type === "code") {
          cell.outputs = [];
          cell.execution_count = null;
        }
        const after =
          params.after === undefined ? cells.length - 1 : Math.floor(num(params.after, -1));
        const at = Math.max(0, Math.min(cells.length, after + 1));
        cells.splice(at, 0, cell);
      } else {
        throw new Error(`unknown notebook action: ${action}`);
      }
      writeAtomic(full, `${JSON.stringify(doc, null, 2)}\n`);
      return toolResult(`${action} applied. Notebook now has ${cells.length} cells.`);
    },
  });

  pi.registerTool({
    name: "pis_ast_edit",
    label: "Structural search and replace",
    description:
      "Search or replace code by AST shape with ast-grep. Preview first, then apply. Requires the ast-grep command.",
    promptSnippet: "Replace code by syntax shape with ast-grep",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "AST pattern such as legacyWrap($$$ARGS)" },
        rewrite: { type: "string", description: "Replacement pattern; omit for search only" },
        lang: { type: "string", description: "ast-grep language id, for example ts or go" },
        paths: { type: "array", items: { type: "string" } },
        apply: { type: "boolean", description: "Write changes. Default is preview only" },
      },
      required: ["pattern", "lang"],
    },
    execute: async (_id, params) => {
      const pattern = str(params.pattern);
      const rewrite = str(params.rewrite);
      const lang = str(params.lang);
      if (!pattern || !lang) throw new Error("pattern and lang are required");
      const apply = flag(params.apply);
      const rawPaths = Array.isArray(params.paths)
        ? params.paths.map((p) => str(p)).filter(Boolean)
        : [];
      const paths = rawPaths.length > 0 ? rawPaths : ["."];
      const root = realWorkspace(workspace);
      const requestedReal = new Set<string>();
      for (const p of paths) {
        const full = resolve(root, p);
        if (!within(root, full)) throw new Error(`path escapes the workspace: ${p}`);
        let real: string;
        try {
          real = realpathSync(full);
        } catch {
          throw new Error(`file not found: ${p}`);
        }
        if (!within(root, real)) throw new Error(`path escapes the workspace: ${p}`);
        if (protectedSegments(relative(root, real))) {
          throw new Error("path is in a protected folder");
        }
        requestedReal.add(real);
      }
      const args = ["run", "--pattern", pattern, "--lang", lang, "--json=compact"];
      if (rewrite) args.push("--rewrite", rewrite);
      args.push("--", ...paths);
      const bin = process.env.PIS_AST_GREP || "ast-grep";
      const result = spawnSync(bin, args, {
        cwd: root,
        encoding: "utf8",
        timeout: 60_000,
        maxBuffer: 16 << 20,
      });
      const error = result.error as NodeJS.ErrnoException | undefined;
      if (error?.code === "ENOENT") {
        throw new Error("ast-grep is not installed. Install it to use structural edits.");
      }
      if (result.status !== 0 && result.status !== 1) {
        throw new Error(`ast-grep failed: ${(result.stderr || error?.message || "").trim()}`);
      }
      let matches: unknown[];
      try {
        const parsed: unknown = JSON.parse(result.stdout || "[]");
        matches = Array.isArray(parsed) ? parsed : [];
      } catch {
        throw new Error("ast-grep returned invalid JSON");
      }
      interface Change {
        file: string;
        start: number;
        end: number;
        text: string;
        replacement: string;
      }
      const changes: Change[] = [];
      const found: string[] = [];
      for (const raw of matches) {
        if (!isObj(raw) || !isObj(raw.range)) continue;
        const file = str(raw.file);
        const range = raw.range;
        if (!file || !isObj(range.byteOffset)) continue;
        const start = num(range.byteOffset.start, -1);
        const end = num(range.byteOffset.end, -1);
        const full = resolve(root, file);
        if (!within(root, full) || start < 0 || end < start) continue;
        let real: string;
        try {
          real = realpathSync(full);
        } catch {
          continue;
        }
        if (!within(root, real) || protectedSegments(relative(root, real))) continue;
        if (!requestedReal.has(real)) {
          const risk = guard?.(real, rewrite && apply ? "write" : "read");
          if (risk) {
            throw new Error(
              `Refusing to access ${relative(root, real)}: ${risk}. Add this path to paths to request approval.`,
            );
          }
        }
        const line = isObj(range.start) ? num(range.start.line, 0) + 1 : 0;
        if (!rewrite) {
          if (found.length < 100)
            found.push(`${relative(root, full)}:${line}: ${str(raw.text).slice(0, 120)}`);
          continue;
        }
        if (typeof raw.replacement !== "string") continue;
        changes.push({ file: full, start, end, text: str(raw.text), replacement: raw.replacement });
      }
      if (!rewrite) {
        if (found.length === 0) return toolResult("No matches.", { count: 0 });
        const extra =
          matches.length > found.length
            ? `\n... ${matches.length - found.length} more matches`
            : "";
        return toolResult(
          `${found.length} match${found.length === 1 ? "" : "es"}:\n${found.join("\n")}${extra}`,
          {
            count: matches.length,
          },
        );
      }
      if (changes.length === 0) {
        return toolResult("No replacements matched.", { count: 0 });
      }
      const byFile = new Map<string, Change[]>();
      for (const change of changes) {
        const list = byFile.get(change.file) ?? [];
        list.push(change);
        byFile.set(change.file, list);
      }
      const summary: string[] = [];
      let applied = 0;
      for (const [file, list] of byFile) {
        const rel = relative(root, file);
        const before = readFileSync(file);
        const ascending = [...list].sort((a, b) => a.start - b.start);
        const overlaps = ascending.some(
          (change, index) => index > 0 && change.start < ascending[index - 1]!.end,
        );
        if (overlaps) {
          summary.push(`${rel}: overlapping matches, skipped`);
          continue;
        }
        let valid = true;
        for (const change of ascending) {
          if (before.subarray(change.start, change.end).toString("utf8") !== change.text) {
            valid = false;
            break;
          }
        }
        if (!valid) {
          summary.push(`${rel}: stale preview, skipped`);
          continue;
        }
        summary.push(`${rel}: ${list.length} match${list.length === 1 ? "" : "es"}`);
        if (!apply) {
          const sample = ascending[0];
          if (sample) {
            summary.push(
              `  ${JSON.stringify(sample.text)} -> ${JSON.stringify(sample.replacement)}`.slice(
                0,
                240,
              ),
            );
          }
          continue;
        }
        const sorted = [...ascending].reverse();
        let output = before;
        for (const change of sorted) {
          output = Buffer.concat([
            output.subarray(0, change.start),
            Buffer.from(change.replacement, "utf8"),
            output.subarray(change.end),
          ]);
        }
        writeAtomic(file, output);
        applied += list.length;
      }
      return toolResult(
        `${apply ? `Applied ${applied} replacement${applied === 1 ? "" : "s"}.` : "Preview only; set apply=true to write."}\n${summary.join("\n")}`,
        { count: changes.length, applied, preview: !apply },
      );
    },
  });

  pi.registerTool({
    name: "pis_archive",
    label: "Read archive contents",
    description: "List entries in a zip or tar archive, or read one member as text.",
    promptSnippet: "List or read files inside a zip or tar archive",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        action: { type: "string", enum: ["list", "read"] },
        member: { type: "string" },
      },
      required: ["path"],
    },
    execute: async (_id, params) => {
      const rel = str(params.path);
      const full = workspacePath(workspace, rel);
      const action = str(params.action, "list");
      const lower = rel.toLowerCase();
      const isZip = /\.(zip|jar|war|ear|whl|apk|asar)$/.test(lower);
      const isTar = /\.(tar|tar\.gz|tgz|tar\.bz2|tbz2)$/.test(lower);
      if (!isZip && !isTar)
        throw new Error("supported archives are zip and tar (.tar, .tar.gz, .tgz)");
      const listArchive = () => {
        const cmd = isZip ? "unzip" : "tar";
        const args = isZip ? ["-Z1", full] : ["-tf", full];
        const result = spawnSync(cmd, args, {
          encoding: "utf8",
          timeout: 30_000,
          maxBuffer: 8 << 20,
        });
        const error = result.error as NodeJS.ErrnoException | undefined;
        const truncated = error?.code === "ENOBUFS";
        if (error && !truncated) {
          throw new Error(`archive reader unavailable: ${error.message}`);
        }
        if (!truncated && result.status !== 0) {
          throw new Error((result.stderr || "archive list failed").trim());
        }
        return {
          entries: (result.stdout || "").split("\n").filter(Boolean),
          truncated,
        };
      };
      if (action === "list") {
        const listed = listArchive();
        const entries = listed.entries.slice(0, 500);
        return toolResult(entries.join("\n") || "Archive is empty.", {
          count: entries.length,
          truncated: listed.truncated,
        });
      }
      if (action !== "read") throw new Error(`unknown archive action: ${action}`);
      const member = str(params.member);
      if (!member) throw new Error("member is required");
      if (
        member.startsWith("-") ||
        member.startsWith("/") ||
        member.split(/[\\/]/).includes("..")
      ) {
        throw new Error("invalid archive member");
      }
      if (/[*?[\]]/.test(member)) {
        throw new Error("archive member must be an exact name");
      }
      const listed = listArchive();
      if (listed.truncated) {
        throw new Error("archive is too large to verify the member list");
      }
      if (!listed.entries.includes(member)) {
        throw new Error(`archive member not found: ${member}`);
      }
      const cmd = isZip ? "unzip" : "tar";
      const args = isZip ? ["-p", full, member] : ["-xOf", full, member];
      const result = spawnSync(cmd, args, {
        encoding: "buffer",
        timeout: 30_000,
        maxBuffer: (64 << 10) + 4096,
      });
      const error = result.error as NodeJS.ErrnoException | undefined;
      const truncated = error?.code === "ENOBUFS";
      if (error && !truncated) {
        throw new Error(`archive reader unavailable: ${error.message}`);
      }
      if (!truncated && result.status !== 0) {
        throw new Error((result.stderr?.toString() || "archive read failed").trim());
      }
      const buffer = Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from("");
      const limited = buffer.subarray(0, 64 << 10);
      return toolResult(limited.toString("utf8"), {
        truncated: truncated || buffer.length > limited.length,
      });
    },
  });

  pi.registerTool({
    name: "pis_sqlite",
    label: "Read SQLite data",
    description: "List tables, show schema, or run a read-only SELECT query on a SQLite database.",
    promptSnippet: "Read tables and rows from a SQLite database",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        action: { type: "string", enum: ["tables", "schema", "query"] },
        table: { type: "string" },
        query: { type: "string" },
      },
      required: ["path"],
    },
    execute: async (_id, params) => {
      const rel = str(params.path);
      const full = workspacePath(workspace, rel);
      const action = str(params.action, "tables");
      const quoteText = (value: string) => `'${value.replaceAll("'", "''")}'`;
      let sql = "";
      if (action === "tables") {
        sql = "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') ORDER BY name;";
      } else if (action === "schema") {
        const table = str(params.table);
        sql = table
          ? `SELECT sql FROM sqlite_master WHERE name = ${quoteText(table)};`
          : "SELECT name, sql FROM sqlite_master WHERE type IN ('table','view') AND sql IS NOT NULL ORDER BY name;";
      } else if (action === "query") {
        const query = str(params.query).trim();
        if (!/^(select|with|pragma|explain)\b/i.test(query)) {
          throw new Error("only read-only queries are allowed");
        }
        if (hasMultipleStatements(query)) {
          throw new Error("multiple statements are not allowed");
        }
        sql = query;
      } else {
        throw new Error(`unknown database action: ${action}`);
      }
      const result = spawnSync("sqlite3", ["-safe", "-readonly", "-json", full, sql], {
        encoding: "utf8",
        timeout: 30_000,
        maxBuffer: (64 << 10) + 4096,
      });
      const error = result.error as NodeJS.ErrnoException | undefined;
      if (error?.code === "ENOENT") throw new Error("sqlite3 is not installed");
      const truncated = error?.code === "ENOBUFS";
      if (error && !truncated)
        throw new Error((result.stderr || error.message || "query failed").trim());
      if (!truncated && result.status !== 0) {
        throw new Error((result.stderr || error?.message || "query failed").trim());
      }
      const output = (result.stdout || "").trim();
      if (truncated || output.length > 64 << 10) {
        return toolResult(output.slice(0, 64 << 10), { truncated: true });
      }
      return toolResult(output || "No rows.");
    },
  });
}

/** Exposed for tests that do not load the full bridge. */
export const conflictHelpers = { parseConflicts };

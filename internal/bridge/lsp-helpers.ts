import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DEFAULT_SERVERS,
  MAX_SOURCE_LINE,
  NAME_PATTERN,
  type Diagnostic,
  type ExtensionMapping,
  type FileTarget,
  type LspLocation,
  type Position,
  type Range,
  type ServerConfig,
  type TextEdit,
} from "./lsp-types";

export let tempCounter = 0;

export function prepareTarget(root: string, pathParam: unknown): FileTarget | string {
  if (typeof pathParam !== "string" || pathParam.trim() === "") {
    return "The path parameter is required.";
  }
  const absolutePath = resolve(root, pathParam);
  if (!insideRoot(root, absolutePath)) {
    return `Path is outside the workspace: ${pathParam}`;
  }
  const language = matchLanguage(readServerConfigs(), absolutePath);
  if (!language) {
    return `No LSP server is configured for ${extname(absolutePath) || absolutePath}. Set PIS_LSP_SERVERS to add one.`;
  }
  const { config, languageId } = language;
  const text = readTextFile(absolutePath);
  if (text === null) return `Cannot read ${displayPath(root, absolutePath)}.`;
  if (text.includes("\u0000"))
    return `Cannot open a binary file: ${displayPath(root, absolutePath)}.`;
  const languageRoot = findRoot(root, dirname(absolutePath), config.rootMarkers);
  return {
    absolutePath,
    uri: pathToFileURL(absolutePath).href,
    text,
    languageId,
    config,
    root: languageRoot,
  };
}

export function readServerConfigs(): ServerConfig[] {
  const configs = [...DEFAULT_SERVERS];
  const raw = process.env.PIS_LSP_SERVERS;
  if (!raw) return configs;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return configs;
  }
  const record = asRecord(parsed);
  if (!record) return configs;
  for (const [id, value] of Object.entries(record)) {
    const entry = parseServerEntry(id, value);
    if (!entry) continue;
    const index = configs.findIndex((config) => config.id === id);
    if (index >= 0) configs[index] = entry;
    else configs.push(entry);
  }
  return configs;
}

export function parseServerEntry(id: string, value: unknown): ServerConfig | null {
  const entry = asRecord(value);
  if (!entry) return null;
  const command = asArray(entry.command).filter(
    (part): part is string => typeof part === "string" && part.length > 0,
  );
  if (command.length === 0) return null;
  const topLanguageId = asString(entry.languageId);
  const extensions: ExtensionMapping[] = [];
  for (const item of asArray(entry.extensions)) {
    if (typeof item === "string" && item.length > 0) {
      if (!topLanguageId) continue;
      extensions.push({
        extension: normalizeExtension(item),
        languageId: topLanguageId,
      });
      continue;
    }
    const mapping = asRecord(item);
    if (!mapping) continue;
    const extension = asString(mapping.extension);
    const languageId = asString(mapping.languageId) ?? topLanguageId;
    if (!extension || !languageId) continue;
    extensions.push({
      extension: normalizeExtension(extension),
      languageId,
    });
  }
  if (extensions.length === 0) return null;
  const rootMarkers = asArray(entry.rootMarkers).filter(
    (marker): marker is string => typeof marker === "string" && marker.length > 0,
  );
  return { id, command, rootMarkers, extensions };
}

export function normalizeExtension(extension: string): string {
  return (extension.startsWith(".") ? extension : `.${extension}`).toLowerCase();
}

export function matchLanguage(
  configs: ServerConfig[],
  path: string,
): { config: ServerConfig; languageId: string } | null {
  const lower = path.toLowerCase();
  let match: { config: ServerConfig; languageId: string; length: number } | null = null;
  for (const config of configs) {
    for (const mapping of config.extensions) {
      if (!lower.endsWith(mapping.extension)) continue;
      if (match && mapping.extension.length <= match.length) continue;
      match = { config, languageId: mapping.languageId, length: mapping.extension.length };
    }
  }
  return match ? { config: match.config, languageId: match.languageId } : null;
}

export function findRoot(workspace: string, start: string, markers: string[]): string {
  if (markers.length === 0) return workspace;
  let directory = start;
  for (;;) {
    if (markers.some((marker) => existsSync(join(directory, marker)))) return directory;
    if (directory === workspace) return workspace;
    const parent = dirname(directory);
    if (parent === directory || !insideRoot(workspace, parent)) return workspace;
    directory = parent;
  }
}

export function realPath(path: string): string {
  let current = path;
  const tail: string[] = [];
  for (;;) {
    try {
      const real = realpathSync(current);
      return tail.length > 0 ? resolve(real, ...tail.reverse()) : real;
    } catch {
      const parent = dirname(current);
      if (parent === current) return path;
      tail.push(basename(current));
      current = parent;
    }
  }
}

function escapesRoot(path: string): boolean {
  if (isAbsolute(path)) return true;
  return path === ".." || path.startsWith("../") || path.startsWith("..\\");
}

export function insideRoot(workspace: string, absolutePath: string): boolean {
  const path = relative(workspace, absolutePath);
  if (path !== "" && escapesRoot(path)) return false;
  const real = relative(realPath(workspace), realPath(absolutePath));
  return real === "" || !escapesRoot(real);
}

export function displayPath(root: string, absolutePath: string): string {
  const path = relative(root, absolutePath);
  return path === "" || escapesRoot(path) ? absolutePath : path;
}

export function readPosition(
  params: Record<string, unknown>,
): { line: number; column: number } | string {
  const line = positiveInteger(params.line);
  if (line === null) return "The line parameter must be a positive integer.";
  const column = params.column === undefined ? 1 : positiveInteger(params.column);
  if (column === null) return "The column parameter must be a positive integer.";
  return { line, column };
}

export function positiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : null;
}

export function toLspPosition(position: { line: number; column: number }): Position {
  return { line: position.line - 1, character: position.column - 1 };
}

export function validateName(value: unknown): string | null {
  if (typeof value !== "string" || value === "") return "The newName parameter is required.";
  if (value.length > 255) return "The newName parameter is longer than 255 characters.";
  if (value.trim() !== value) {
    return "The newName parameter must not start or end with whitespace.";
  }
  if (!NAME_PATTERN.test(value)) return `Invalid identifier: ${value}`;
  return null;
}

export function toLocations(value: unknown): LspLocation[] {
  const items = Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
  const locations: LspLocation[] = [];
  for (const item of items) {
    const record = asRecord(item);
    if (!record) continue;
    const uri = asString(record.uri) ?? asString(record.targetUri);
    const range =
      asRange(record.targetSelectionRange) ?? asRange(record.range) ?? asRange(record.targetRange);
    if (!uri || !range) continue;
    locations.push({ uri, range });
  }
  return locations;
}

export function dedupeLocations(locations: LspLocation[]): LspLocation[] {
  const seen = new Set<string>();
  const unique: LspLocation[] = [];
  for (const location of locations) {
    const key = `${location.uri}:${location.range.start.line}:${location.range.start.character}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(location);
  }
  return unique;
}

export function formatDefinition(
  root: string,
  location: LspLocation,
  sourceCache: Map<string, string[] | null>,
): string {
  const absolutePath = uriToPath(location.uri);
  const path = absolutePath ? displayPath(root, absolutePath) : location.uri;
  const line = location.range.start.line + 1;
  const column = location.range.start.character + 1;
  const source = absolutePath
    ? sourceLine(absolutePath, location.range.start.line, sourceCache)
    : null;
  return source === null ? `${path}:${line}:${column}` : `${path}:${line}:${column}: ${source}`;
}

export function formatLocation(root: string, location: LspLocation): string {
  const absolutePath = uriToPath(location.uri);
  const path = absolutePath ? displayPath(root, absolutePath) : location.uri;
  return `${path}:${location.range.start.line + 1}:${location.range.start.character + 1}`;
}

export function sourceLine(
  absolutePath: string,
  line: number,
  cache: Map<string, string[] | null>,
): string | null {
  let lines = cache.get(absolutePath);
  if (lines === undefined) {
    const text = readTextFile(absolutePath);
    lines = text === null ? null : text.split(/\r?\n/);
    cache.set(absolutePath, lines);
  }
  if (!lines || line < 0 || line >= lines.length) return null;
  return lines[line]?.trim().slice(0, MAX_SOURCE_LINE) ?? null;
}

export function collectWorkspaceEdits(value: unknown): Map<string, TextEdit[]> {
  const result = new Map<string, TextEdit[]>();
  const record = asRecord(value);
  if (!record) return result;
  const changes = asRecord(record.changes);
  if (changes) {
    for (const [uri, valueEdits] of Object.entries(changes)) {
      const edits = parseTextEdits(valueEdits);
      if (edits.length === 0) continue;
      result.set(uri, [...(result.get(uri) ?? []), ...edits]);
    }
  }
  for (const change of asArray(record.documentChanges)) {
    const entry = asRecord(change);
    if (!entry) continue;
    const document = asRecord(entry.textDocument);
    const uri = document ? asString(document.uri) : null;
    if (!uri) continue;
    const edits = parseTextEdits(entry.edits);
    if (edits.length === 0) continue;
    result.set(uri, [...(result.get(uri) ?? []), ...edits]);
  }
  return result;
}

export function parseTextEdits(value: unknown): TextEdit[] {
  const edits: TextEdit[] = [];
  for (const item of asArray(value)) {
    const record = asRecord(item);
    if (!record) continue;
    const range = asRange(record.range);
    const newText = asString(record.newText);
    if (!range || newText === null) continue;
    edits.push({ range, newText });
  }
  return edits;
}

export function applyTextEdits(text: string, edits: TextEdit[]): string {
  const starts = lineStarts(text);
  const ordered = edits
    .map((edit, index) => ({ edit, index }))
    .sort(
      (left, right) =>
        right.edit.range.start.line - left.edit.range.start.line ||
        right.edit.range.start.character - left.edit.range.start.character ||
        right.edit.range.end.line - left.edit.range.end.line ||
        right.edit.range.end.character - left.edit.range.end.character ||
        right.index - left.index,
    );
  let result = text;
  let previousStart = Number.POSITIVE_INFINITY;
  for (const { edit } of ordered) {
    const start = offsetAt(starts, text.length, edit.range.start);
    const end = offsetAt(starts, text.length, edit.range.end);
    if (end < start) throw new Error("edit end is before its start");
    if (end > previousStart) throw new Error("text edits overlap");
    previousStart = start;
    result = result.slice(0, start) + edit.newText + result.slice(end);
  }
  return result;
}

export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index++) {
    if (text.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return starts;
}

export function offsetAt(starts: number[], length: number, position: Position): number {
  if (position.line >= starts.length) {
    if (position.line === starts.length && position.character === 0) return length;
    throw new Error("line is outside the file");
  }
  const start = starts[position.line];
  if (start === undefined) throw new Error("line is outside the file");
  const nextLineStart = position.line + 1 < starts.length ? starts[position.line + 1] : undefined;
  const next = nextLineStart ?? length + 1;
  const end = Math.min(next - 1, length);
  const offset = start + position.character;
  if (offset > end) throw new Error("column is outside the line");
  return offset;
}

export function writeAtomic(absolutePath: string, text: string): void {
  const directory = dirname(absolutePath);
  mkdirSync(directory, { recursive: true });
  const temp = join(
    directory,
    `.${basename(absolutePath)}.pis-lsp-${process.pid}-${tempCounter++}.tmp`,
  );
  const mode = statSync(absolutePath).mode & 0o777;
  try {
    writeFileSync(temp, text, { encoding: "utf8", mode });
    chmodSync(temp, mode);
    renameSync(temp, absolutePath);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // The temp file may never have been created.
    }
    throw error;
  }
}

export function uriToPath(uri: string): string | null {
  try {
    const url = new URL(uri);
    return url.protocol === "file:" ? fileURLToPath(url) : null;
  } catch {
    return null;
  }
}

export function readTextFile(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

export function serverUnavailable(config: ServerConfig, error: unknown): string {
  const command = config.command.join(" ");
  const code = asRecord(error);
  if (code && code.code === "ENOENT") {
    return `No ${config.id} language server is installed: "${command}" was not found. Install it or point PIS_LSP_SERVERS at another command.`;
  }
  return `Could not start the ${config.id} language server "${command}": ${errorMessage(error)}. Check that it starts, or point PIS_LSP_SERVERS at another command.`;
}

export function severityLabel(severity: number | undefined): string {
  switch (severity) {
    case 2:
      return "warning";
    case 3:
      return "info";
    case 4:
      return "hint";
    default:
      return "error";
  }
}

export function asDiagnostic(value: unknown): Diagnostic | null {
  const record = asRecord(value);
  if (!record) return null;
  const range = asRange(record.range);
  const message = asString(record.message);
  if (!range || message === null) return null;
  const severity = asNumber(record.severity);
  return {
    range,
    message,
    severity: severity === null ? undefined : severity,
    source: asString(record.source) ?? undefined,
  };
}

export function asRange(value: unknown): Range | null {
  const record = asRecord(value);
  if (!record) return null;
  const start = asPosition(record.start);
  const end = asPosition(record.end);
  if (!start || !end) return null;
  return { start, end };
}

export function asPosition(value: unknown): Position | null {
  const record = asRecord(value);
  if (!record) return null;
  const line = asNumber(record.line);
  const character = asNumber(record.character);
  if (
    line === null ||
    character === null ||
    !Number.isInteger(line) ||
    !Number.isInteger(character) ||
    line < 0 ||
    character < 0
  ) {
    return null;
  }
  return { line, character };
}

export function parseRenameProvider(value: unknown): boolean | Record<string, unknown> | undefined {
  if (typeof value === "boolean") return value;
  return asRecord(value) ?? undefined;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

export function errorMessage(value: unknown): string {
  return toError(value).message;
}

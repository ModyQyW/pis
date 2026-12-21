/// <reference types="bun" />
/**
 * Language-server tools for pi: definition, references, rename, and diagnostics.
 *
 * One server starts per language root on first use and stays alive for later
 * calls; `disposeLsp` stops every server. Servers come from the defaults below
 * or from `PIS_LSP_SERVERS`, a JSON object keyed by server id:
 *
 *   {"go":{"extensions":[".go"],"command":["gopls"],"languageId":"go",
 *          "rootMarkers":["go.mod"]}}
 *
 * An entry that reuses a default id replaces that default. The server process
 * runs with the workspace as its working directory, and its stderr is discarded.
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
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

const REQUEST_TIMEOUT_MS = 20_000;
const RENAME_TIMEOUT_MS = 30_000;
const DIAGNOSTIC_WAIT_MS = 2_000;
const MAX_ITEMS = 100;
const MAX_SOURCE_LINE = 200;
const NAME_PATTERN = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;

interface ExtensionMapping {
  extension: string;
  languageId: string;
}

interface ServerConfig {
  id: string;
  command: string[];
  rootMarkers: string[];
  extensions: ExtensionMapping[];
}

interface Position {
  line: number;
  character: number;
}

interface Range {
  start: Position;
  end: Position;
}

interface LspLocation {
  uri: string;
  range: Range;
}

interface TextEdit {
  range: Range;
  newText: string;
}

interface Diagnostic {
  range: Range;
  severity?: number;
  message: string;
  source?: string;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface ServerCapabilities {
  renameProvider?: boolean | Record<string, unknown>;
  diagnosticProvider?: unknown;
}

const DEFAULT_SERVERS: ServerConfig[] = [
  {
    id: "go",
    command: ["gopls"],
    rootMarkers: ["go.mod"],
    extensions: [{ extension: ".go", languageId: "go" }],
  },
  {
    id: "typescript",
    command: ["typescript-language-server", "--stdio"],
    rootMarkers: ["package.json"],
    extensions: [
      { extension: ".ts", languageId: "typescript" },
      { extension: ".tsx", languageId: "typescriptreact" },
      { extension: ".mts", languageId: "typescript" },
      { extension: ".cts", languageId: "typescript" },
      { extension: ".js", languageId: "javascript" },
      { extension: ".jsx", languageId: "javascriptreact" },
      { extension: ".mjs", languageId: "javascript" },
      { extension: ".cjs", languageId: "javascript" },
    ],
  },
  {
    id: "python",
    command: ["pyright-langserver", "--stdio"],
    rootMarkers: ["pyproject.toml", "setup.py"],
    extensions: [
      { extension: ".py", languageId: "python" },
      { extension: ".pyi", languageId: "python" },
    ],
  },
  {
    id: "rust",
    command: ["rust-analyzer"],
    rootMarkers: ["Cargo.toml"],
    extensions: [{ extension: ".rs", languageId: "rust" }],
  },
  {
    id: "c",
    command: ["clangd"],
    rootMarkers: ["compile_commands.json", "CMakeLists.txt"],
    extensions: [
      { extension: ".c", languageId: "c" },
      { extension: ".h", languageId: "c" },
    ],
  },
  {
    id: "cpp",
    command: ["clangd"],
    rootMarkers: ["compile_commands.json", "CMakeLists.txt"],
    extensions: [
      { extension: ".cc", languageId: "cpp" },
      { extension: ".cpp", languageId: "cpp" },
      { extension: ".cxx", languageId: "cpp" },
      { extension: ".hpp", languageId: "cpp" },
      { extension: ".hh", languageId: "cpp" },
      { extension: ".hxx", languageId: "cpp" },
    ],
  },
];

/** The part of pi's extension API this module uses. */
interface ToolRegistrar {
  registerTool(tool: {
    name: string;
    label: string;
    description: string;
    promptSnippet?: string;
    parameters: Record<string, unknown>;
    execute: (
      toolCallId: string,
      params: Record<string, unknown>,
      signal?: AbortSignal,
    ) => Promise<{ content: { type: "text"; text: string }[] }>;
  }): void;
}

interface FileTarget {
  absolutePath: string;
  uri: string;
  text: string;
  languageId: string;
  config: ServerConfig;
  root: string;
}

const clients = new Map<string, LspClient>();
let tempCounter = 0;

class LspClient {
  private child: ChildProcess | null = null;
  private readonly config: ServerConfig;
  private readonly root: string;
  private readonly cwd: string;
  private buffer = Buffer.alloc(0);
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly diagnosticsByUri = new Map<string, Diagnostic[]>();
  private readonly diagnosticWaiters = new Map<string, Set<() => void>>();
  private readonly opened = new Set<string>();
  private readonly versions = new Map<string, number>();
  private capabilities: ServerCapabilities = {};
  private startError: Error | null = null;
  private starting: Promise<void> | null = null;
  private ready = false;
  private closed = false;
  private readonly onExit?: () => void;

  constructor(config: ServerConfig, root: string, cwd: string, onExit?: () => void) {
    this.config = config;
    this.root = root;
    this.cwd = cwd;
    this.onExit = onExit;
  }

  async start(): Promise<void> {
    if (this.ready) return;
    if (this.startError) throw this.startError;
    if (!this.starting) {
      this.starting = this.initialize();
    }
    try {
      await this.starting;
    } catch (error) {
      this.starting = null;
      throw error;
    }
  }

  get supportsRename(): boolean {
    return Boolean(this.capabilities.renameProvider);
  }

  get supportsPullDiagnostics(): boolean {
    return Boolean(this.capabilities.diagnosticProvider);
  }

  openDocument(absolutePath: string, languageId: string, text: string): void {
    const uri = pathToFileURL(absolutePath).href;
    const version = (this.versions.get(uri) ?? 0) + 1;
    this.versions.set(uri, version);
    if (this.opened.has(uri)) {
      this.notify("textDocument/didChange", {
        textDocument: { uri, version },
        contentChanges: [{ text }],
      });
      return;
    }
    this.opened.add(uri);
    this.notify("textDocument/didOpen", {
      textDocument: { uri, languageId, version, text },
    });
  }

  cachedDiagnostics(uri: string): Diagnostic[] {
    return this.diagnosticsByUri.get(uri) ?? [];
  }

  pullDiagnostics(result: unknown, uri: string): Diagnostic[] {
    const record = asRecord(result);
    if (!record) return this.cachedDiagnostics(uri);
    if (asString(record.kind) === "unchanged") return this.cachedDiagnostics(uri);
    const diagnostics = asArray(record.items)
      .map(asDiagnostic)
      .filter((item): item is Diagnostic => item !== null);
    this.diagnosticsByUri.set(uri, diagnostics);
    return diagnostics;
  }

  /** Resolves on the next publish for `uri`, or after `timeoutMs` with the cache. */
  expectDiagnostics(uri: string, timeoutMs: number): Promise<void> {
    if (this.closed) return Promise.resolve();
    return new Promise<void>((done) => {
      let waiters = this.diagnosticWaiters.get(uri);
      if (!waiters) {
        waiters = new Set();
        this.diagnosticWaiters.set(uri, waiters);
      }
      const current = waiters;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        current.delete(finish);
        if (current.size === 0) this.diagnosticWaiters.delete(uri);
        done();
      };
      const timer = setTimeout(finish, timeoutMs);
      current.add(finish);
    });
  }

  clearDiagnostics(uri: string): void {
    this.diagnosticsByUri.delete(uri);
  }

  request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    if (this.startError) return Promise.reject(this.startError);
    return new Promise<unknown>((resolveRequest, rejectRequest) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectRequest(new Error(`${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolveRequest, reject: rejectRequest, timer });
      try {
        this.send({ jsonrpc: "2.0", id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectRequest(toError(error));
      }
    });
  }

  async dispose(): Promise<void> {
    if (this.closed) return;
    const child = this.child;
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        await this.request("shutdown", null, 500);
      } catch {
        // The server may already be gone; the exit notification and kill below
        // still close the process.
      }
      try {
        this.notify("exit", null);
      } catch {
        // Same: a dead server cannot accept the notification.
      }
    }
    this.closed = true;
    this.startError = new Error("The language server was stopped.");
    this.rejectPending(this.startError);
    if (!child) return;
    if (child.exitCode !== null || child.signalCode !== null) {
      this.child = null;
      return;
    }
    await new Promise<void>((done) => {
      const term = setTimeout(() => child.kill(), 500);
      const force = setTimeout(() => {
        child.kill("SIGKILL");
        done();
      }, 1_500);
      child.once("exit", () => {
        clearTimeout(term);
        clearTimeout(force);
        done();
      });
    });
    this.child = null;
  }

  private async initialize(): Promise<void> {
    const [command, ...args] = this.config.command;
    if (!command) {
      throw new Error("The language server command must not be empty.");
    }
    const child = spawn(command, args, {
      cwd: this.cwd,
      stdio: ["pipe", "pipe", "ignore"],
      env: process.env,
    });
    this.child = child;
    child.on("error", (error) => {
      this.fail(toError(error));
    });
    child.on("exit", (code, signal) => {
      const detail = signal ? `signal ${signal}` : `code ${code ?? "unknown"}`;
      this.child = null;
      this.fail(new Error(`The language server exited with ${detail}.`));
    });
    child.stdout?.on("data", (chunk: Buffer) => this.onData(chunk));
    child.stdout?.on("error", (error) => {
      this.fail(toError(error));
    });

    // A missing command fails before any frame can be written, so wait for
    // spawn to succeed before sending initialize.
    await new Promise<void>((resolveSpawn, rejectSpawn) => {
      const onSpawn = () => {
        child.off("error", onSpawnError);
        resolveSpawn();
      };
      const onSpawnError = (error: Error) => {
        child.off("spawn", onSpawn);
        const failure = toError(error);
        if (!this.startError) this.startError = failure;
        // A process that never spawned has nothing left to kill.
        this.child = null;
        rejectSpawn(failure);
      };
      child.once("spawn", onSpawn);
      child.once("error", onSpawnError);
    });

    const rootUri = pathToFileURL(this.root).href;
    const response = await this.request(
      "initialize",
      {
        processId: process.pid,
        rootUri,
        workspaceFolders: [{ uri: rootUri, name: basename(this.root) }],
        capabilities: {
          textDocument: {
            definition: {},
            references: {},
            rename: { prepareSupport: false },
            publishDiagnostics: {},
            diagnostic: {},
            synchronization: { dynamicRegistration: false, didSave: false },
          },
          workspace: {
            workspaceEdit: { documentChanges: true },
            configuration: true,
            workspaceFolders: true,
          },
        },
        initializationOptions: {},
      },
      REQUEST_TIMEOUT_MS,
    );
    const result = asRecord(response);
    const capabilities = result ? asRecord(result.capabilities) : null;
    if (capabilities) {
      this.capabilities = {
        renameProvider: parseRenameProvider(capabilities.renameProvider),
        diagnosticProvider: capabilities.diagnosticProvider,
      };
    }
    this.notify("initialized", {});
    this.ready = true;
  }

  private notify(method: string, params: unknown): void {
    this.send({ jsonrpc: "2.0", method, params });
  }

  private send(message: unknown): void {
    const stdin = this.child?.stdin;
    if (!this.child || !stdin || stdin.destroyed) {
      throw new Error("The language server is not running.");
    }
    const body = Buffer.from(JSON.stringify(message), "utf8");
    stdin.write(`Content-Length: ${body.length}\r\n\r\n`, "utf8");
    stdin.write(body);
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const header = this.buffer.subarray(0, headerEnd).toString("ascii");
      const match = /content-length:\s*(\d+)/i.exec(header);
      if (!match) {
        this.buffer = this.buffer.subarray(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      const bodyEnd = headerEnd + 4 + length;
      if (this.buffer.length < bodyEnd) return;
      const body = this.buffer.subarray(headerEnd + 4, bodyEnd).toString("utf8");
      this.buffer = this.buffer.subarray(bodyEnd);
      this.handleMessage(body);
    }
  }

  private handleMessage(body: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return;
    }
    const message = asRecord(parsed);
    if (!message) return;
    const method = asString(message.method);
    const id = message.id;
    if (method) {
      if (typeof id === "number" || typeof id === "string") {
        this.answerServerRequest(id, method, message.params);
      } else if (method === "textDocument/publishDiagnostics") {
        this.cacheDiagnostics(message.params);
      }
      return;
    }
    if (typeof id !== "number") return;
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    const error = asRecord(message.error);
    if (error) {
      pending.reject(
        new Error(asString(error.message) ?? "The language server returned an error."),
      );
      return;
    }
    pending.resolve(message.result);
  }

  private answerServerRequest(id: number | string, method: string, params: unknown): void {
    let result: unknown = null;
    if (method === "workspace/configuration") {
      const record = asRecord(params);
      result = (record ? asArray(record.items) : []).map(() => null);
    }
    try {
      this.send({ jsonrpc: "2.0", id, result });
    } catch {
      // A closed stream means the server is shutting down anyway.
    }
  }

  private cacheDiagnostics(params: unknown): void {
    const record = asRecord(params);
    const uri = record ? asString(record.uri) : null;
    if (!uri) return;
    const diagnostics = asArray(record?.diagnostics)
      .map(asDiagnostic)
      .filter((item): item is Diagnostic => item !== null);
    this.diagnosticsByUri.set(uri, diagnostics);
    const waiters = this.diagnosticWaiters.get(uri);
    if (!waiters) return;
    for (const finish of waiters) finish();
  }

  private fail(error: Error): void {
    if (!this.startError) this.startError = error;
    this.ready = false;
    this.rejectPending(error);
    this.onExit?.();
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}

/**
 * Register the four `pis_lsp_*` tools on a pi extension API. Servers are
 * started lazily and shared by every registration in this process.
 */
export function registerLspTools(
  pi: any,
  workspace: string,
  canWrite?: (absolutePath: string) => boolean,
): void {
  const root = resolve(workspace);
  // The published extension API declares only the methods PiS calls; the
  // registrar type narrows the tool spec used here.
  // The host extension API is untyped in this bundle; this module uses only
  // registerTool and checks the shape by construction.
  const registrar = pi as ToolRegistrar;

  registrar.registerTool({
    name: "pis_lsp_definition",
    label: "LSP definition",
    description:
      "Find where a symbol is defined through the language server. Prints path:line:column with the source line.",
    promptSnippet: "Find a symbol definition",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["path", "line"],
      properties: {
        path: { type: "string", description: "File path, relative to the workspace or absolute." },
        line: { type: "number", description: "1-based line of the symbol." },
        column: { type: "number", description: "1-based column of the symbol. Defaults to 1." },
      },
    },
    execute: async (_toolCallId, params) => ({
      content: [{ type: "text", text: await runDefinition(root, params) }],
    }),
  });

  registrar.registerTool({
    name: "pis_lsp_references",
    label: "LSP references",
    description:
      "List where a symbol is used through the language server. Prints path:line:column, up to 100 entries.",
    promptSnippet: "Find symbol references",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["path", "line"],
      properties: {
        path: { type: "string", description: "File path, relative to the workspace or absolute." },
        line: { type: "number", description: "1-based line of the symbol." },
        column: { type: "number", description: "1-based column of the symbol. Defaults to 1." },
        includeDeclaration: {
          type: "boolean",
          description: "Include the declaration itself. Defaults to true.",
        },
      },
    },
    execute: async (_toolCallId, params) => ({
      content: [{ type: "text", text: await runReferences(root, params) }],
    }),
  });

  registrar.registerTool({
    name: "pis_lsp_rename",
    label: "LSP rename",
    description:
      "Rename a symbol across the workspace through the language server. Returns each changed file with its edit count.",
    promptSnippet: "Rename a symbol across the workspace",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["path", "line", "newName"],
      properties: {
        path: { type: "string", description: "File path, relative to the workspace or absolute." },
        line: { type: "number", description: "1-based line of the symbol." },
        column: { type: "number", description: "1-based column of the symbol. Defaults to 1." },
        newName: { type: "string", description: "New identifier." },
      },
    },
    execute: async (_toolCallId, params) => ({
      content: [{ type: "text", text: await runRename(root, params, canWrite) }],
    }),
  });

  registrar.registerTool({
    name: "pis_lsp_diagnostics",
    label: "LSP diagnostics",
    description:
      "Read the language server's diagnostics for one file. Prints path:line:column severity message (source), up to 100 entries.",
    promptSnippet: "Read language server diagnostics",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["path"],
      properties: {
        path: { type: "string", description: "File path, relative to the workspace or absolute." },
        severity: {
          type: "string",
          enum: ["error", "warning", "all"],
          description: "Only this severity. Defaults to all.",
        },
      },
    },
    execute: async (_toolCallId, params) => ({
      content: [{ type: "text", text: await runDiagnostics(root, params) }],
    }),
  });
}

/** Stop every language server this process started. Safe to call repeatedly. */
export async function disposeLsp(): Promise<void> {
  const all = [...clients.values()];
  clients.clear();
  await Promise.all(all.map((client) => client.dispose()));
}

async function runDefinition(root: string, params: Record<string, unknown>): Promise<string> {
  const target = prepareTarget(root, params.path);
  if (typeof target === "string") return target;
  const position = readPosition(params);
  if (typeof position === "string") return position;
  return withLanguageClient(root, target, async (client) => {
    client.openDocument(target.absolutePath, target.languageId, target.text);
    const result = await client.request(
      "textDocument/definition",
      { textDocument: { uri: target.uri }, position: toLspPosition(position) },
      REQUEST_TIMEOUT_MS,
    );
    const locations = dedupeLocations(toLocations(result));
    if (locations.length === 0) {
      return `No definition found at ${displayPath(root, target.absolutePath)}:${position.line}:${position.column}.`;
    }
    const sourceCache = new Map<string, string[] | null>();
    return locations.map((location) => formatDefinition(root, location, sourceCache)).join("\n");
  });
}

async function runReferences(root: string, params: Record<string, unknown>): Promise<string> {
  const target = prepareTarget(root, params.path);
  if (typeof target === "string") return target;
  const position = readPosition(params);
  if (typeof position === "string") return position;
  const includeDeclaration =
    params.includeDeclaration === undefined ? true : params.includeDeclaration;
  if (typeof includeDeclaration !== "boolean") {
    return "The includeDeclaration parameter must be a boolean.";
  }
  return withLanguageClient(root, target, async (client) => {
    client.openDocument(target.absolutePath, target.languageId, target.text);
    const result = await client.request(
      "textDocument/references",
      {
        textDocument: { uri: target.uri },
        position: toLspPosition(position),
        context: { includeDeclaration },
      },
      REQUEST_TIMEOUT_MS,
    );
    const locations = dedupeLocations(toLocations(result));
    if (locations.length === 0) {
      return `No references found at ${displayPath(root, target.absolutePath)}:${position.line}:${position.column}.`;
    }
    const lines = locations.slice(0, MAX_ITEMS).map((location) => formatLocation(root, location));
    if (locations.length > MAX_ITEMS) {
      lines.push(`(${locations.length - MAX_ITEMS} more references not shown)`);
    }
    return lines.join("\n");
  });
}

async function runRename(
  root: string,
  params: Record<string, unknown>,
  canWrite?: (absolutePath: string) => boolean,
): Promise<string> {
  const target = prepareTarget(root, params.path);
  if (typeof target === "string") return target;
  const position = readPosition(params);
  if (typeof position === "string") return position;
  const nameError = validateName(params.newName);
  if (nameError) return nameError;
  const newName = params.newName as string;

  return withLanguageClient(root, target, async (client) => {
    if (!client.supportsRename) {
      return `The ${target.config.id} language server does not support rename.`;
    }
    client.openDocument(target.absolutePath, target.languageId, target.text);
    const result = await client.request(
      "textDocument/rename",
      {
        textDocument: { uri: target.uri },
        position: toLspPosition(position),
        newName,
      },
      RENAME_TIMEOUT_MS,
    );
    const files = collectWorkspaceEdits(result);
    if (files.size === 0) return "The language server returned no rename edits.";

    const targets: { absolutePath: string; uri: string; edits: TextEdit[] }[] = [];
    for (const [uri, edits] of files) {
      const absolutePath = uriToPath(uri);
      if (!absolutePath || !insideRoot(root, absolutePath)) {
        const shown = absolutePath ?? uri;
        return `Rename would edit ${shown}, which is outside the workspace. No files were changed.`;
      }
      if (canWrite && !canWrite(absolutePath)) {
        return `Rename would edit ${displayPath(root, absolutePath)}, which is protected or outside the approved roots. No files were changed.`;
      }
      targets.push({ absolutePath, uri, edits });
    }

    const prepared: { absolutePath: string; uri: string; next: string; count: number }[] = [];
    let skipped = 0;
    for (const entry of targets) {
      const text = readTextFile(entry.absolutePath);
      if (text === null || text.includes("\u0000")) {
        skipped++;
        continue;
      }
      let next: string;
      try {
        next = applyTextEdits(text, entry.edits);
      } catch (error) {
        return `The language server returned an invalid edit for ${displayPath(root, entry.absolutePath)}: ${errorMessage(error)}. No files were changed.`;
      }
      if (next === text) continue;
      prepared.push({
        absolutePath: entry.absolutePath,
        uri: entry.uri,
        next,
        count: entry.edits.length,
      });
    }

    const skippedText = skipped > 0 ? ` Skipped ${skipped} unreadable or binary file(s).` : "";
    if (prepared.length === 0) {
      return `No files changed by renaming to ${newName}.${skippedText}`;
    }

    for (const entry of prepared) {
      writeAtomic(entry.absolutePath, entry.next);
      client.clearDiagnostics(entry.uri);
    }

    const total = prepared.reduce((sum, entry) => sum + entry.count, 0);
    const lines = prepared.map((entry) => {
      const suffix = entry.count === 1 ? "edit" : "edits";
      return `${displayPath(root, entry.absolutePath)}: ${entry.count} ${suffix}`;
    });
    return [
      `Renamed to ${newName} in ${prepared.length} file(s) (${total} edits).${skippedText}`,
      ...lines,
    ].join("\n");
  });
}

async function runDiagnostics(root: string, params: Record<string, unknown>): Promise<string> {
  const target = prepareTarget(root, params.path);
  if (typeof target === "string") return target;
  const severity = params.severity === undefined ? "all" : params.severity;
  if (severity !== "error" && severity !== "warning" && severity !== "all") {
    return 'The severity parameter must be "error", "warning", or "all".';
  }

  return withLanguageClient(root, target, async (client) => {
    let diagnostics: Diagnostic[];
    if (client.supportsPullDiagnostics) {
      client.openDocument(target.absolutePath, target.languageId, target.text);
      const result = await client.request(
        "textDocument/diagnostic",
        { textDocument: { uri: target.uri } },
        REQUEST_TIMEOUT_MS,
      );
      diagnostics = client.pullDiagnostics(result, target.uri);
    } else {
      const waiting = client.expectDiagnostics(target.uri, DIAGNOSTIC_WAIT_MS);
      client.openDocument(target.absolutePath, target.languageId, target.text);
      await waiting;
      diagnostics = client.cachedDiagnostics(target.uri);
    }

    const filtered = diagnostics
      .filter((diagnostic) => {
        if (severity === "all") return true;
        if (severity === "error") return (diagnostic.severity ?? 1) === 1;
        return diagnostic.severity === 2;
      })
      .sort(
        (left, right) =>
          left.range.start.line - right.range.start.line ||
          left.range.start.character - right.range.start.character ||
          (left.severity ?? 1) - (right.severity ?? 1),
      );

    if (filtered.length === 0) return "No diagnostics";
    const shownPath = displayPath(root, target.absolutePath);
    const lines = filtered.slice(0, MAX_ITEMS).map((diagnostic) => {
      const line = diagnostic.range.start.line + 1;
      const column = diagnostic.range.start.character + 1;
      const message = diagnostic.message.replace(/\s+/g, " ").trim();
      const source = diagnostic.source ? ` (${diagnostic.source})` : "";
      return `${shownPath}:${line}:${column} ${severityLabel(diagnostic.severity)} ${message}${source}`;
    });
    if (filtered.length > MAX_ITEMS) {
      lines.push(`(${filtered.length - MAX_ITEMS} more diagnostics not shown)`);
    }
    return lines.join("\n");
  });
}

async function withLanguageClient(
  root: string,
  target: FileTarget,
  run: (client: LspClient) => Promise<string>,
): Promise<string> {
  let client: LspClient;
  try {
    client = await clientFor(root, target);
  } catch (error) {
    return serverUnavailable(target.config, error);
  }
  try {
    return await run(client);
  } catch (error) {
    return `LSP request failed: ${errorMessage(error)}`;
  }
}

async function clientFor(root: string, target: FileTarget): Promise<LspClient> {
  const key = `${target.config.id}\u0000${target.root}`;
  const existing = clients.get(key);
  if (existing) {
    try {
      await existing.start();
      return existing;
    } catch (error) {
      if (clients.get(key) === existing) clients.delete(key);
      await existing.dispose();
      throw error;
    }
  }
  let client: LspClient;
  client = new LspClient(target.config, target.root, root, () => {
    if (clients.get(key) === client) clients.delete(key);
  });
  clients.set(key, client);
  try {
    await client.start();
  } catch (error) {
    if (clients.get(key) === client) clients.delete(key);
    await client.dispose();
    throw error;
  }
  return client;
}

function prepareTarget(root: string, pathParam: unknown): FileTarget | string {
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

function readServerConfigs(): ServerConfig[] {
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

function parseServerEntry(id: string, value: unknown): ServerConfig | null {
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

function normalizeExtension(extension: string): string {
  return (extension.startsWith(".") ? extension : `.${extension}`).toLowerCase();
}

function matchLanguage(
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

function findRoot(workspace: string, start: string, markers: string[]): string {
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

function realPath(path: string): string {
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

function insideRoot(workspace: string, absolutePath: string): boolean {
  const path = relative(workspace, absolutePath);
  if (!(path === "" || (!path.startsWith("..") && !isAbsolute(path)))) return false;
  const real = relative(realPath(workspace), realPath(absolutePath));
  return real === "" || (!real.startsWith("..") && !isAbsolute(real));
}

function displayPath(root: string, absolutePath: string): string {
  const path = relative(root, absolutePath);
  return path === "" || path.startsWith("..") || isAbsolute(path) ? absolutePath : path;
}

function readPosition(params: Record<string, unknown>): { line: number; column: number } | string {
  const line = positiveInteger(params.line);
  if (line === null) return "The line parameter must be a positive integer.";
  const column = params.column === undefined ? 1 : positiveInteger(params.column);
  if (column === null) return "The column parameter must be a positive integer.";
  return { line, column };
}

function positiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : null;
}

function toLspPosition(position: { line: number; column: number }): Position {
  return { line: position.line - 1, character: position.column - 1 };
}

function validateName(value: unknown): string | null {
  if (typeof value !== "string" || value === "") return "The newName parameter is required.";
  if (value.length > 255) return "The newName parameter is longer than 255 characters.";
  if (value.trim() !== value) {
    return "The newName parameter must not start or end with whitespace.";
  }
  if (!NAME_PATTERN.test(value)) return `Invalid identifier: ${value}`;
  return null;
}

function toLocations(value: unknown): LspLocation[] {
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

function dedupeLocations(locations: LspLocation[]): LspLocation[] {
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

function formatDefinition(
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

function formatLocation(root: string, location: LspLocation): string {
  const absolutePath = uriToPath(location.uri);
  const path = absolutePath ? displayPath(root, absolutePath) : location.uri;
  return `${path}:${location.range.start.line + 1}:${location.range.start.character + 1}`;
}

function sourceLine(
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

function collectWorkspaceEdits(value: unknown): Map<string, TextEdit[]> {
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

function parseTextEdits(value: unknown): TextEdit[] {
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

function applyTextEdits(text: string, edits: TextEdit[]): string {
  const starts = lineStarts(text);
  const ordered = [...edits].sort(
    (left, right) =>
      right.range.start.line - left.range.start.line ||
      right.range.start.character - left.range.start.character,
  );
  let result = text;
  for (const edit of ordered) {
    const start = offsetAt(starts, text.length, edit.range.start);
    const end = offsetAt(starts, text.length, edit.range.end);
    if (end < start) throw new Error("edit end is before its start");
    result = result.slice(0, start) + edit.newText + result.slice(end);
  }
  return result;
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index++) {
    if (text.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return starts;
}

function offsetAt(starts: number[], length: number, position: Position): number {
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

function writeAtomic(absolutePath: string, text: string): void {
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

function uriToPath(uri: string): string | null {
  try {
    const url = new URL(uri);
    return url.protocol === "file:" ? fileURLToPath(url) : null;
  } catch {
    return null;
  }
}

function readTextFile(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function serverUnavailable(config: ServerConfig, error: unknown): string {
  const command = config.command.join(" ");
  const code = asRecord(error);
  if (code && code.code === "ENOENT") {
    return `No ${config.id} language server is installed: "${command}" was not found. Install it or point PIS_LSP_SERVERS at another command.`;
  }
  return `Could not start the ${config.id} language server "${command}": ${errorMessage(error)}. Check that it starts, or point PIS_LSP_SERVERS at another command.`;
}

function severityLabel(severity: number | undefined): string {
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

function asDiagnostic(value: unknown): Diagnostic | null {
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

function asRange(value: unknown): Range | null {
  const record = asRecord(value);
  if (!record) return null;
  const start = asPosition(record.start);
  const end = asPosition(record.end);
  if (!start || !end) return null;
  return { start, end };
}

function asPosition(value: unknown): Position | null {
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

function parseRenameProvider(value: unknown): boolean | Record<string, unknown> | undefined {
  if (typeof value === "boolean") return value;
  return asRecord(value) ?? undefined;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function errorMessage(value: unknown): string {
  return toError(value).message;
}

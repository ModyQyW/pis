import { spawn, type ChildProcess } from "node:child_process";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import {
  asArray,
  asDiagnostic,
  asRecord,
  asString,
  parseRenameProvider,
  toError,
} from "./lsp-helpers";
import {
  REQUEST_TIMEOUT_MS,
  type Diagnostic,
  type PendingRequest,
  type ServerCapabilities,
  type ServerConfig,
} from "./lsp-types";

export const clients = new Map<string, LspClient>();

export class LspClient {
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
    child.stdin?.on("error", (error) => {
      this.fail(toError(error));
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
      if (headerEnd < 0) {
        if (this.buffer.length > 65_536) {
          this.protocolFail("The language server sent an oversized header.");
        }
        return;
      }
      const header = this.buffer.subarray(0, headerEnd).toString("ascii");
      const match = /content-length:\s*(\d+)/i.exec(header);
      if (!match) {
        this.buffer = this.buffer.subarray(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      if (!Number.isFinite(length) || length < 0 || length > 16 * 1024 * 1024) {
        this.protocolFail("The language server sent an invalid content length.");
        return;
      }
      const bodyEnd = headerEnd + 4 + length;
      if (this.buffer.length < bodyEnd) return;
      const body = this.buffer.subarray(headerEnd + 4, bodyEnd).toString("utf8");
      this.buffer = this.buffer.subarray(bodyEnd);
      this.handleMessage(body);
      if (this.closed) return;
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

  private protocolFail(message: string): void {
    this.buffer = Buffer.alloc(0);
    this.closed = true;
    this.fail(new Error(message));
    const child = this.child;
    this.child = null;
    child?.kill();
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

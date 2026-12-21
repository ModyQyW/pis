/// <reference types="bun" />
/**
 * Minimal Debug Adapter Protocol (DAP) client for the PiS bridge.
 *
 * The bridge registers one namespaced tool, `pis_debug`, that starts a debug
 * adapter for the open workspace and exposes the common debugging steps. A
 * workspace keeps one session; starting again replaces the old one.
 *
 * Configuration comes from `PIS_DAP` (JSON) or `<workspace>/.pis/dap.json`:
 *
 *   {
 *     "command": ["dlv", "dap", "--listen=127.0.0.1:0"],
 *     "transport": "stdio" | "tcp",
 *     "port": 0,
 *     "program": "...",
 *     "args": [],
 *     "cwd": "..."
 *   }
 *
 * Without configuration, PiS looks for `dlv` and uses `dlv dap`. Adapter output
 * is untrusted data: it is parsed, never executed.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { basename, isAbsolute, resolve } from "node:path";
import process from "node:process";

const TOOL_NAME = "pis_debug";
const MAX_TEXT = 20_000;
const REQUEST_TIMEOUT = 15_000;
const LAUNCH_TIMEOUT = 30_000;
const STOP_WAIT = 5_000;
const CONTINUE_WAIT = 10_000;
const ADDRESS_WAIT = 10_000;
const CONNECT_WAIT = 10_000;
const DETECT_WAIT = 2_000;

/** A breakpoint requested by the caller. */
interface BreakpointSpec {
  path: string;
  line: number;
}

/** The params accepted by the `start` action. */
interface StartParams {
  program?: string;
  args?: string[];
  cwd?: string;
  breakpoints?: BreakpointSpec[];
}

/** A normalized adapter configuration. */
interface ResolvedConfig {
  command: string[];
  transport: "stdio" | "tcp";
  port: number;
  program?: string;
  args?: string[];
  cwd?: string;
}

/** A frame in a DAP stack trace. */
interface DapFrame {
  id: number;
  name: string;
  path: string;
  line: number;
}

/** A stopped or terminated notification taken from the event stream. */
interface StopEvent {
  kind: "stopped" | "terminated";
  reason?: string;
  threadId?: number;
}

interface DapMessage {
  type?: string;
  command?: string;
  request_seq?: number;
  success?: boolean;
  message?: string;
  event?: string;
  body?: unknown;
}

interface PendingRequest {
  command: string;
  resolve: (body: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface EventWaiter {
  event: string;
  resolve: (body: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface StopWaiter {
  resolve: (event: StopEvent) => void;
  timer: ReturnType<typeof setTimeout>;
}

const sessions = new Map<string, DapSession>();

/** Cap a message before it reaches the model. */
function capText(text: string, max = MAX_TEXT): string {
  if (text.length <= max) return text;
  const marker = "\n[output truncated]";
  return text.slice(0, Math.max(0, max - marker.length)) + marker;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "unknown error";
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function stringList(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`${field} must be an array of strings.`);
  }
  return value as string[];
}

/** Guess the DAP adapter id from the command name. */
function adapterIdFor(command: string[]): string {
  const name = basename(command[0] ?? "")
    .replace(/\.exe$/i, "")
    .toLowerCase();
  if (name === "dlv") return "go";
  if (name === "debugpy") return "python";
  if (name === "lldb-dap") return "lldb";
  if (name === "node" || name === "nodejs") return "node";
  return name || "unknown";
}

/** Normalize a parsed config object. Throws on malformed fields. */
function normalizeConfig(raw: Record<string, unknown>, root: string): ResolvedConfig {
  const command = stringList(raw.command, "command") ?? [];
  if (raw.command !== undefined && command.length === 0) {
    throw new Error("command must not be empty.");
  }
  if (command.length > 0 && (command[0]?.trim() ?? "") === "") {
    throw new Error("command[0] must not be empty.");
  }
  const transport =
    raw.transport === "stdio" || raw.transport === "tcp"
      ? raw.transport
      : command.some((part) => part.startsWith("--listen"))
        ? "tcp"
        : "stdio";
  const port = Math.max(0, Math.floor(numberOr(raw.port, 0)));
  const program = typeof raw.program === "string" && raw.program.trim() ? raw.program : undefined;
  const args = stringList(raw.args, "args");
  const cwdValue = typeof raw.cwd === "string" && raw.cwd.trim() ? raw.cwd : undefined;
  const cwd = cwdValue ? (isAbsolute(cwdValue) ? cwdValue : resolve(root, cwdValue)) : undefined;
  return { command, transport, port, program, args, cwd };
}

function defaultConfig(): ResolvedConfig {
  return {
    command: ["dlv", "dap", "--listen=127.0.0.1:0"],
    transport: "tcp",
    port: 0,
  };
}

/** Check for dlv without a shell. */
function hasDlv(): Promise<boolean> {
  return new Promise((resolvePromise) => {
    let settled = false;
    let child: ChildProcess | null = null;
    const finish = (found: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child?.kill();
      } catch {
        // The process already exited.
      }
      resolvePromise(found);
    };
    const timer = setTimeout(() => finish(false), DETECT_WAIT);
    try {
      child = spawn("dlv", ["version"], { stdio: "ignore" });
    } catch {
      finish(false);
      return;
    }
    child.once("error", () => finish(false));
    child.once("spawn", () => finish(true));
  });
}

function parseConfigText(text: string, root: string, source: string): ResolvedConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${source} is not valid JSON: ${errorMessage(error)}`);
  }
  const raw = asRecord(parsed);
  if (Object.keys(raw).length === 0) {
    throw new Error(`${source} must be a JSON object.`);
  }
  return normalizeConfig(raw, root);
}

/** Return the adapter command shown in an approval prompt without launching it. */
export function debugAdapterCommand(root: string, trusted: boolean): string {
  const env = process.env.PIS_DAP;
  if (env && env.trim()) {
    try {
      return parseConfigText(env, root, "PIS_DAP").command.join(" ");
    } catch {
      return "invalid PIS_DAP configuration";
    }
  }
  const file = resolve(root, ".pis", "dap.json");
  if (!trusted) {
    return existsSync(file)
      ? ".pis/dap.json requires project trust"
      : "dlv dap --listen=127.0.0.1:0";
  }
  if (existsSync(file)) {
    try {
      return parseConfigText(readFileSync(file, "utf8"), root, file).command.join(" ");
    } catch {
      return "invalid .pis/dap.json configuration";
    }
  }
  return "dlv dap --listen=127.0.0.1:0";
}

/** Resolve the adapter configuration for a workspace. */
async function resolveConfig(
  root: string,
  trusted: boolean,
): Promise<{ config?: ResolvedConfig; error?: string }> {
  const env = process.env.PIS_DAP;
  if (env && env.trim()) {
    try {
      return { config: parseConfigText(env, root, "PIS_DAP") };
    } catch (error) {
      return { error: errorMessage(error) };
    }
  }
  const file = resolve(root, ".pis", "dap.json");
  if (!trusted) {
    if (existsSync(file)) {
      return {
        error: `Project debug configuration ${file} requires project trust. Trust the project or set PIS_DAP.`,
      };
    }
    if (await hasDlv()) return { config: defaultConfig() };
    return { error: "No debug adapter configured. Install dlv or set PIS_DAP." };
  }
  let text: string | null = null;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as { code?: string }).code !== "ENOENT") {
      return { error: `Cannot read ${file}: ${errorMessage(error)}` };
    }
  }
  if (text !== null) {
    try {
      return { config: parseConfigText(text, root, file) };
    } catch (error) {
      return { error: errorMessage(error) };
    }
  }
  if (await hasDlv()) return { config: defaultConfig() };
  return {
    error: `No debug adapter configured. Install dlv or set PIS_DAP or ${file}.`,
  };
}

function waitForSpawn(child: ChildProcess): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out starting the debug adapter."));
    }, ADDRESS_WAIT);
    const cleanup = () => {
      clearTimeout(timer);
      child.off("spawn", onSpawn);
      child.off("error", onError);
    };
    const onSpawn = () => {
      cleanup();
      resolvePromise();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    child.once("spawn", onSpawn);
    child.once("error", onError);
  });
}

/** Read the adapter's announced TCP address from its output. */
function waitForAddress(child: ChildProcess, timeoutMs: number): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    let text = "";
    let settled = false;
    const finish = (error?: Error, port?: number) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolvePromise(port as number);
    };
    const onData = (chunk: Buffer) => {
      text = capText(text + chunk.toString("utf8"), MAX_TEXT);
      const match = /127\.0\.0\.1:(\d+)/.exec(text);
      if (match) finish(undefined, Number(match[1]));
    };
    const onError = (error: Error) => finish(error);
    const onExit = () => finish(new Error("The debug adapter exited before reporting an address."));
    const timer = setTimeout(
      () => finish(new Error("Timed out waiting 10s for the debug adapter address.")),
      timeoutMs,
    );
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout?.off("data", onData);
      child.stderr?.off("data", onData);
      child.off("error", onError);
      child.off("exit", onExit);
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("error", onError);
    child.once("exit", onExit);
  });
}

/** Connect to a TCP DAP endpoint, retrying while the server starts. */
function connectTcp(port: number, timeoutMs: number): Promise<Socket> {
  return new Promise((resolvePromise, reject) => {
    const deadline = Date.now() + timeoutMs;
    const attempt = () => {
      const socket = connect({ host: "127.0.0.1", port });
      let settled = false;
      socket.once("connect", () => {
        settled = true;
        socket.off("error", onError);
        resolvePromise(socket);
      });
      const onError = (error: Error) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (Date.now() >= deadline) {
          reject(
            new Error(`Cannot connect to the debug adapter at 127.0.0.1:${port}: ${error.message}`),
          );
          return;
        }
        setTimeout(attempt, 100);
      };
      socket.once("error", onError);
    };
    attempt();
  });
}

/**
 * A DAP message channel. It owns framing, request correlation, event queues,
 * and timeouts; it never interprets payloads beyond JSON parsing.
 */
class DapChannel {
  private buffer = Buffer.alloc(0);
  private nextSeq = 0;
  private sink: ((data: string) => void) | null = null;
  private closed = false;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly eventQueue = new Map<string, Record<string, unknown>[]>();
  private readonly eventWaiters: EventWaiter[] = [];
  private readonly stopQueue: StopEvent[] = [];
  private readonly stopWaiters: StopWaiter[] = [];

  setSink(sink: (data: string) => void): void {
    this.sink = sink;
  }

  isClosed(): boolean {
    return this.closed;
  }

  /** Send a request and resolve with its response body. */
  request(
    command: string,
    args?: Record<string, unknown>,
    timeoutMs = REQUEST_TIMEOUT,
  ): Promise<Record<string, unknown>> {
    if (this.closed || !this.sink) {
      return Promise.reject(new Error("The debug adapter is not connected."));
    }
    const seq = ++this.nextSeq;
    const message = JSON.stringify({
      seq,
      type: "request",
      command,
      ...(args ? { arguments: args } : {}),
    });
    const frame = `Content-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`;
    try {
      this.sink(frame);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(errorMessage(error)));
    }
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        reject(
          new Error(`DAP request timed out after ${Math.round(timeoutMs / 1000)}s: ${command}`),
        );
      }, timeoutMs);
      this.pending.set(seq, { command, resolve: resolvePromise, reject, timer });
    });
  }

  /** Wait for a named event. Queued events are returned first. */
  waitEvent(event: string, timeoutMs = REQUEST_TIMEOUT): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error("The debug adapter is closed."));
    const queued = this.eventQueue.get(event);
    if (queued && queued.length > 0) {
      return Promise.resolve(queued.shift() as Record<string, unknown>);
    }
    return new Promise((resolvePromise, reject) => {
      const waiter: EventWaiter = {
        event,
        resolve: resolvePromise,
        reject,
        timer: setTimeout(() => {
          const index = this.eventWaiters.indexOf(waiter);
          if (index >= 0) this.eventWaiters.splice(index, 1);
          reject(new Error(`Timed out waiting for the ${event} event.`));
        }, timeoutMs),
      };
      this.eventWaiters.push(waiter);
    });
  }

  /** Wait for the next stopped or terminated event. Resolves null on timeout. */
  waitStop(timeoutMs: number): Promise<StopEvent | null> {
    const queued = this.stopQueue.shift();
    if (queued) return Promise.resolve(queued);
    if (this.closed) return Promise.resolve({ kind: "terminated" });
    return new Promise((resolvePromise) => {
      const waiter: StopWaiter = {
        resolve: resolvePromise,
        timer: setTimeout(() => {
          const index = this.stopWaiters.indexOf(waiter);
          if (index >= 0) this.stopWaiters.splice(index, 1);
          resolvePromise(null);
        }, timeoutMs),
      };
      this.stopWaiters.push(waiter);
    });
  }

  /** Drop stop events that belong to an earlier continue. */
  clearStops(): void {
    this.stopQueue.length = 0;
  }

  /** Consume bytes from the adapter. */
  feed(chunk: Buffer): void {
    if (this.closed) return;
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      let separator = this.buffer.indexOf("\r\n\r\n");
      let separatorLength = 4;
      if (separator < 0) {
        separator = this.buffer.indexOf("\n\n");
        separatorLength = 2;
      }
      if (separator < 0) {
        if (this.buffer.length > 65_536)
          this.fail(new Error("The debug adapter sent an oversized header."));
        return;
      }
      const header = this.buffer.subarray(0, separator).toString("utf8");
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match) {
        this.buffer = this.buffer.subarray(separator + separatorLength);
        continue;
      }
      const length = Number(match[1]);
      if (!Number.isFinite(length) || length < 0 || length > 16 * 1024 * 1024) {
        this.fail(new Error("The debug adapter sent an invalid content length."));
        return;
      }
      const start = separator + separatorLength;
      if (this.buffer.length < start + length) return;
      const payload = this.buffer.subarray(start, start + length).toString("utf8");
      this.buffer = this.buffer.subarray(start + length);
      let message: DapMessage;
      try {
        message = asRecord(JSON.parse(payload)) as DapMessage;
      } catch (error) {
        this.fail(new Error(`The debug adapter sent invalid JSON: ${errorMessage(error)}`));
        return;
      }
      this.dispatch(message);
      if (this.closed) return;
    }
  }

  close(reason?: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.sink = null;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(
        reason ?? new Error(`The debug adapter closed before ${pending.command} responded.`),
      );
    }
    this.pending.clear();
    for (const waiter of this.eventWaiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(reason ?? new Error("The debug adapter closed."));
    }
    for (const waiter of this.stopWaiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.resolve({ kind: "terminated" });
    }
  }

  private fail(error: Error): void {
    this.close(error);
  }

  private dispatch(message: DapMessage): void {
    if (message.type === "response") {
      const seq = numberOr(message.request_seq, -1);
      const pending = this.pending.get(seq);
      if (!pending) return;
      this.pending.delete(seq);
      clearTimeout(pending.timer);
      if (message.success === false) {
        const text = stringOr(message.message, `DAP request failed: ${pending.command}`);
        pending.reject(new Error(text));
      } else {
        pending.resolve(asRecord(message.body));
      }
      return;
    }
    if (message.type !== "event") return;
    const event = stringOr(message.event, "");
    const body = asRecord(message.body);
    if (event === "stopped") {
      const stop: StopEvent = {
        kind: "stopped",
        reason: stringOr(body.reason, "stopped"),
        threadId:
          typeof body.threadId === "number" && Number.isFinite(body.threadId)
            ? body.threadId
            : undefined,
      };
      const waiter = this.stopWaiters.shift();
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(stop);
      } else if (this.stopQueue.length < 32) {
        this.stopQueue.push(stop);
      }
      return;
    }
    if (event === "terminated" || event === "exited") {
      const stop: StopEvent = { kind: "terminated" };
      const waiter = this.stopWaiters.shift();
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(stop);
      } else if (this.stopQueue.length < 32) {
        this.stopQueue.push(stop);
      }
      return;
    }
    const index = this.eventWaiters.findIndex((waiter) => waiter.event === event);
    if (index >= 0) {
      const waiter = this.eventWaiters.splice(index, 1)[0];
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(body);
      }
      return;
    }
    const queue = this.eventQueue.get(event) ?? [];
    if (queue.length < 32) queue.push(body);
    this.eventQueue.set(event, queue);
  }
}

/** One debug session bound to one workspace. */
class DapSession {
  private readonly root: string;
  private readonly config: ResolvedConfig;
  private child: ChildProcess | null = null;
  private socket: Socket | null = null;
  private channel: DapChannel | null = null;
  private stoppedThreadId: number | null = null;
  private lastFrames: DapFrame[] = [];
  private closed = false;

  constructor(root: string, config: ResolvedConfig) {
    this.root = root;
    this.config = config;
  }

  get adapterId(): string {
    return adapterIdFor(this.config.command);
  }

  private activeChannel(): DapChannel {
    if (!this.channel || this.channel.isClosed()) {
      throw new Error("No debug session. Run start first.");
    }
    return this.channel;
  }

  private async connect(): Promise<void> {
    const config = this.config;
    const [command, ...args] = config.command;
    if (command) {
      const child = spawn(command, args, {
        cwd: config.cwd ?? this.root,
        env: process.env,
        stdio: config.transport === "stdio" ? "pipe" : ["ignore", "pipe", "pipe"],
      });
      this.child = child;
      await waitForSpawn(child);
      if (config.transport === "stdio") {
        if (!child.stdin || !child.stdout) {
          throw new Error("The debug adapter did not provide stdio pipes.");
        }
        const channel = new DapChannel();
        this.channel = channel;
        channel.setSink((data) => {
          child.stdin?.write(data);
        });
        child.stdout.on("data", (chunk: Buffer) => channel.feed(chunk));
        child.stderr?.on("data", () => {
          // Adapter diagnostics are not shown to the model.
        });
      } else {
        const port = config.port > 0 ? config.port : await waitForAddress(child, ADDRESS_WAIT);
        const socket = await connectTcp(port, CONNECT_WAIT);
        this.attachSocket(socket);
      }
      child.once("error", (error) => this.channel?.close(error));
      child.once("exit", (code, signal) =>
        this.channel?.close(
          new Error(`The debug adapter exited (${code ?? signal ?? "unknown"}).`),
        ),
      );
      return;
    }
    if (config.transport !== "tcp" || config.port <= 0) {
      throw new Error("The debug adapter needs a command or a TCP port.");
    }
    const socket = await connectTcp(config.port, CONNECT_WAIT);
    this.attachSocket(socket);
  }

  private attachSocket(socket: Socket): void {
    this.socket = socket;
    const channel = new DapChannel();
    this.channel = channel;
    channel.setSink((data) => socket.write(data));
    socket.on("data", (chunk: Buffer) => channel.feed(chunk));
    socket.once("error", (error) => channel.close(error));
    socket.once("close", () => channel.close(new Error("The debug adapter connection closed.")));
  }

  /** Start the adapter and run to the first stop. */
  async start(params: StartParams): Promise<string> {
    if (this.closed) throw new Error("The debug session is closed.");
    const program = params.program ?? this.config.program;
    if (!program) {
      throw new Error("start needs a program: pass program or set it in the DAP config.");
    }
    const args = params.args ?? this.config.args ?? [];
    const cwd = params.cwd ?? this.config.cwd ?? this.root;
    await this.connect();
    const channel = this.activeChannel();
    await channel.request(
      "initialize",
      {
        adapterID: this.adapterId,
        clientID: "pis",
        clientName: "PiS",
        locale: "en",
        linesStartAt1: true,
        columnsStartAt1: true,
        pathFormat: "path",
      },
      REQUEST_TIMEOUT,
    );
    const launch = channel.request(
      "launch",
      { program, args, cwd, noDebug: false },
      LAUNCH_TIMEOUT,
    );
    launch.catch(() => {
      // The await below reports the failure; this avoids an early rejection.
    });
    const grace = Promise.withResolvers<void>();
    const graceTimer = setTimeout(grace.resolve, 500);
    try {
      await Promise.race([
        channel.waitEvent("initialized", REQUEST_TIMEOUT),
        launch.then(() => grace.promise),
      ]);
    } catch {
      // Some adapters omit the event; breakpoints still work after launch.
    } finally {
      clearTimeout(graceTimer);
    }
    const lines = [`Started ${this.adapterId} debug session.`];
    if (params.breakpoints && params.breakpoints.length > 0) {
      lines.push(await this.setBreakpoints(params.breakpoints));
    }
    await channel.request("configurationDone", {}, REQUEST_TIMEOUT);
    await launch;
    const stop = await channel.waitStop(STOP_WAIT);
    if (stop?.kind === "stopped") {
      const threadId = stop.threadId ?? (await this.firstThreadId());
      if (threadId !== null) this.stoppedThreadId = threadId;
      const location = threadId !== null ? await this.locationOf(threadId) : null;
      lines.push(
        `Stopped: ${stop.reason ?? "stopped"}${location ? ` at ${location}` : ""}` +
          (threadId !== null ? ` (thread ${threadId})` : ""),
      );
      return capText(lines.join("\n"));
    }
    if (stop?.kind === "terminated") {
      lines.push("The program terminated before reporting a stop.");
      return capText(lines.join("\n"));
    }
    const threadId = await this.firstThreadId();
    if (threadId !== null) {
      this.stoppedThreadId = threadId;
      lines.push(`Program started; thread ${threadId}.`);
    } else {
      lines.push("Program started; no stop event within 5s.");
    }
    return capText(lines.join("\n"));
  }

  /** Set breakpoints, grouped per file, and report verification. */
  async setBreakpoints(specs: BreakpointSpec[]): Promise<string> {
    const channel = this.activeChannel();
    if (specs.length === 0) return "No breakpoints set.";
    const groups = new Map<string, number[]>();
    for (const spec of specs) {
      const lines = groups.get(spec.path) ?? [];
      lines.push(spec.line);
      groups.set(spec.path, lines);
    }
    const output: string[] = [];
    for (const [path, lines] of groups) {
      const body = await channel.request(
        "setBreakpoints",
        {
          source: { path },
          breakpoints: lines.map((line) => ({ line })),
          lines,
        },
        REQUEST_TIMEOUT,
      );
      const results = asArray(body.breakpoints).map(asRecord);
      lines.forEach((requested, index) => {
        const result = results[index] ?? {};
        const line = numberOr(result.line, requested);
        const verified = result.verified === true;
        const message = typeof result.message === "string" ? ` (${result.message})` : "";
        output.push(`${path}:${line} ${verified ? "verified" : "unverified"}${message}`);
      });
    }
    return capText(output.join("\n"));
  }

  /** Continue a thread and report the next stop. */
  async continue(threadId?: number): Promise<string> {
    const channel = this.activeChannel();
    const thread = threadId ?? this.stoppedThreadId ?? (await this.firstThreadId());
    if (thread === null) return "No thread id available. Run start first.";
    channel.clearStops();
    this.stoppedThreadId = null;
    await channel.request("continue", { threadId: thread, singleThread: false }, REQUEST_TIMEOUT);
    const stop = await channel.waitStop(CONTINUE_WAIT);
    if (!stop) return `Continued thread ${thread}; no stop event within 10s.`;
    if (stop.kind === "terminated") return `Thread ${thread} continued; the program terminated.`;
    const nextThread = stop.threadId ?? thread;
    this.stoppedThreadId = nextThread;
    const location = await this.locationOf(nextThread);
    return capText(
      `Stopped: ${stop.reason ?? "stopped"}${location ? ` at ${location}` : ""}` +
        ` (thread ${nextThread})`,
    );
  }

  /** Return up to 30 stack frames. */
  async stack(threadId?: number): Promise<string> {
    const channel = this.activeChannel();
    const thread = threadId ?? this.stoppedThreadId ?? (await this.firstThreadId());
    if (thread === null) return "No thread id available. Run start first.";
    const body = await channel.request(
      "stackTrace",
      { threadId: thread, startFrame: 0, levels: 30 },
      REQUEST_TIMEOUT,
    );
    const frames = parseFrames(body).slice(0, 30);
    this.stoppedThreadId = thread;
    this.lastFrames = frames;
    if (frames.length === 0) return `Thread ${thread} has no stack frames.`;
    return capText(
      frames
        .map((frame, index) => `#${index} ${frame.name} (${frame.path}:${frame.line})`)
        .join("\n"),
    );
  }

  /** Return up to 200 variables across the frame's scopes. */
  async variables(frameId?: number): Promise<string> {
    const channel = this.activeChannel();
    const frame = frameId ?? this.lastFrames[0]?.id;
    if (frame === undefined) return "No stack frame available. Run stack first.";
    const scopeBody = await channel.request("scopes", { frameId: frame }, REQUEST_TIMEOUT);
    const scopes = asArray(scopeBody.scopes).map(asRecord);
    const lines: string[] = [];
    for (const scope of scopes) {
      const name = stringOr(scope.name, "scope");
      const reference = numberOr(scope.variablesReference, 0);
      if (reference <= 0) continue;
      const body = await channel.request(
        "variables",
        { variablesReference: reference },
        REQUEST_TIMEOUT,
      );
      for (const item of asArray(body.variables).map(asRecord)) {
        const variableName = stringOr(item.name, "?");
        const value = stringOr(item.value, "?");
        const type = typeof item.type === "string" && item.type ? ` (${item.type})` : "";
        lines.push(`${name}: ${variableName} = ${value}${type}`);
        if (lines.length >= 200) break;
      }
      if (lines.length >= 200) break;
    }
    if (lines.length === 0) return "No variables.";
    return capText(lines.join("\n"));
  }

  /** Close the adapter and clear all state. Safe to call twice. */
  async stop(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const channel = this.channel;
    if (channel && !channel.isClosed()) {
      try {
        await channel.request("disconnect", { terminateDebuggee: false }, 5_000);
      } catch {
        // The adapter may already be gone.
      }
      channel.close();
    }
    this.channel = null;
    const socket = this.socket;
    this.socket = null;
    socket?.destroy();
    const child = this.child;
    this.child = null;
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGTERM");
      } catch {
        // The process already exited.
      }
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // The process already exited.
        }
      }, 2_000);
      (timer as { unref?: () => void }).unref?.();
    }
    this.stoppedThreadId = null;
    this.lastFrames = [];
  }

  private async firstThreadId(): Promise<number | null> {
    try {
      const body = await this.activeChannel().request("threads", {}, REQUEST_TIMEOUT);
      const thread = asArray(body.threads)
        .map(asRecord)
        .find((item) => typeof item.id === "number");
      return thread ? (thread.id as number) : null;
    } catch {
      return null;
    }
  }

  private async locationOf(threadId: number): Promise<string | null> {
    try {
      const body = await this.activeChannel().request(
        "stackTrace",
        { threadId, startFrame: 0, levels: 1 },
        REQUEST_TIMEOUT,
      );
      const frames = parseFrames(body);
      this.lastFrames = frames;
      const top = frames[0];
      return top ? `${top.path}:${top.line}` : null;
    } catch {
      return null;
    }
  }
}

function parseFrames(body: Record<string, unknown>): DapFrame[] {
  return asArray(body.stackFrames).map((item) => {
    const frame = asRecord(item);
    const source = asRecord(frame.source);
    return {
      id: numberOr(frame.id, 0),
      name: stringOr(frame.name, "(anonymous)"),
      path:
        typeof source.path === "string"
          ? source.path
          : typeof source.name === "string"
            ? source.name
            : "?",
      line: numberOr(frame.line, 0),
    };
  });
}

function parseBreakpoints(value: unknown): BreakpointSpec[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const specs: BreakpointSpec[] = [];
  for (const item of value) {
    const raw = asRecord(item);
    if (typeof raw.path !== "string" || raw.path.trim() === "") return null;
    if (typeof raw.line !== "number" || !Number.isInteger(raw.line) || raw.line < 1) {
      return null;
    }
    specs.push({ path: raw.path, line: raw.line });
  }
  return specs;
}

function parseStartParams(raw: Record<string, unknown>): StartParams | null {
  let args: string[] | undefined;
  try {
    args = stringList(raw.args, "args");
  } catch {
    return null;
  }
  const breakpoints = parseBreakpoints(raw.breakpoints);
  if (breakpoints === null) return null;
  return {
    program: typeof raw.program === "string" && raw.program.trim() ? raw.program : undefined,
    args,
    cwd: typeof raw.cwd === "string" && raw.cwd.trim() ? raw.cwd : undefined,
    breakpoints,
  };
}

const NO_SESSION = "No debug session. Run start first.";

/** Handle one `pis_debug` call without throwing. */
async function handleDebug(
  root: string,
  raw: Record<string, unknown>,
  trusted = false,
): Promise<string> {
  try {
    const action = stringOr(raw.action, "");
    const existing = sessions.get(root);
    switch (action) {
      case "start": {
        const params = parseStartParams(raw);
        if (!params) {
          return "Invalid start params: expected program, args, cwd, and breakpoints with path and line.";
        }
        const resolved = await resolveConfig(root, trusted);
        if (!resolved.config) return resolved.error ?? "No debug adapter configured.";
        if (!params.program && !resolved.config.program) {
          return "start needs a program: pass program or set it in the DAP config.";
        }
        if (existing) {
          sessions.delete(root);
          await existing.stop();
        }
        const session = new DapSession(root, resolved.config);
        try {
          const text = await session.start(params);
          sessions.set(root, session);
          return capText(text);
        } catch (error) {
          await session.stop();
          const detail = errorMessage(error);
          const command = resolved.config.command[0] ?? "";
          if (/ENOENT|not found/i.test(detail)) {
            return `Debug adapter command not found: ${command}. Set PIS_DAP or .pis/dap.json.`;
          }
          return capText(
            `Cannot start the debug adapter${command ? ` ${command}` : ""}: ${detail}`,
          );
        }
      }
      case "breakpoints": {
        if (!existing) return NO_SESSION;
        const specs = parseBreakpoints(raw.breakpoints);
        if (specs === null) {
          return "breakpoints must be an array of {path,line} with a path and a positive line.";
        }
        return capText(await existing.setBreakpoints(specs));
      }
      case "continue": {
        if (!existing) return NO_SESSION;
        return capText(await existing.continue(optionalThreadId(raw.threadId)));
      }
      case "stack": {
        if (!existing) return NO_SESSION;
        return capText(await existing.stack(optionalThreadId(raw.threadId)));
      }
      case "variables": {
        if (!existing) return NO_SESSION;
        return capText(await existing.variables(optionalFrameId(raw.frameId)));
      }
      case "stop": {
        if (!existing) return "No debug session to stop.";
        sessions.delete(root);
        await existing.stop();
        return "Debug session stopped.";
      }
      default:
        return "Unknown action. Use start, breakpoints, continue, stack, variables, or stop.";
    }
  } catch (error) {
    return capText(`Debug error: ${errorMessage(error)}`);
  }
}

function optionalThreadId(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function optionalFrameId(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

const PARAMETERS = {
  type: "object",
  additionalProperties: false,
  properties: {
    action: {
      type: "string",
      enum: ["start", "breakpoints", "continue", "stack", "variables", "stop"],
      description: "Debug action to run.",
    },
    program: {
      type: "string",
      description: "Program or package to launch; overrides the DAP config.",
    },
    args: {
      type: "array",
      items: { type: "string" },
      description: "Program arguments.",
    },
    cwd: { type: "string", description: "Working directory for the debuggee." },
    breakpoints: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          path: { type: "string", description: "Absolute source file path." },
          line: { type: "number", description: "One-based line number." },
        },
        required: ["path", "line"],
      },
      description: "Breakpoints to set during start or with the breakpoints action.",
    },
    threadId: {
      type: "number",
      description: "DAP thread id; defaults to the last stopped thread.",
    },
    frameId: {
      type: "number",
      description: "DAP frame id; defaults to the top frame of the last stack.",
    },
  },
  required: ["action"],
} as const;

/**
 * Register the `pis_debug` tool with pi.
 *
 * @param pi pi's extension API.
 * @param workspace absolute workspace directory that owns the session.
 */
interface ToolRegistrar {
  registerTool(tool: {
    name: string;
    label: string;
    description: string;
    promptSnippet?: string;
    parameters: unknown;
    execute: (
      toolCallId: string,
      params: Record<string, unknown>,
      signal?: AbortSignal,
      onUpdate?: unknown,
      ctx?: { isProjectTrusted?: () => boolean },
    ) => Promise<{ content: { type: "text"; text: string }[] }>;
  }): void;
}

export function registerDapTools(pi: unknown, workspace: string): void {
  const registrar = pi as ToolRegistrar;
  const root = resolve(workspace || process.cwd());
  registrar.registerTool({
    name: TOOL_NAME,
    label: "Debug (DAP)",
    description:
      "Start and drive a Debug Adapter Protocol session. Actions: start, breakpoints, continue, stack, variables, stop.",
    promptSnippet: "Debug with a DAP adapter",
    parameters: PARAMETERS,
    execute: async (
      _toolCallId: string,
      params: Record<string, unknown>,
      _signal?: AbortSignal,
      _onUpdate?: unknown,
      ctx?: { isProjectTrusted?: () => boolean },
    ) => {
      const trusted = ctx?.isProjectTrusted?.() === true;
      const text = await handleDebug(root, params, trusted);
      return { content: [{ type: "text", text: capText(text) }] };
    },
  });
}

/** Stop every workspace session. Safe to call more than once. */
export async function disposeDap(): Promise<void> {
  const active = [...sessions.values()];
  sessions.clear();
  await Promise.all(active.map((session) => session.stop()));
}

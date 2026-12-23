import { spawn, type ChildProcess } from "node:child_process";
import type { Socket } from "node:net";
import process from "node:process";
import { DapChannel } from "./dap-channel";
import {
  ADDRESS_WAIT,
  CONNECT_WAIT,
  CONTINUE_WAIT,
  LAUNCH_TIMEOUT,
  REQUEST_TIMEOUT,
  STOP_WAIT,
  asArray,
  asRecord,
  capText,
  numberOr,
  parseFrames,
  stringOr,
  type BreakpointSpec,
  type DapFrame,
  type ResolvedConfig,
  type StartParams,
} from "./dap-protocol";
import { adapterIdFor, connectTcp, waitForAddress, waitForSpawn } from "./dap-config";

export class DapSession {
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
          if (child.stdin && !child.stdin.destroyed) {
            child.stdin.write(data);
          }
        });
        child.stdin.on("error", (error) => channel.close(error));
        child.stdout.on("error", (error) => channel.close(error));
        child.stderr?.on("error", () => {
          // Adapter stderr errors are ignored once the channel tracks exit.
        });
        child.stdout.on("data", (chunk: Buffer) => channel.feed(chunk));
        child.stderr?.on("data", () => {
          // Adapter diagnostics are not shown to the model.
        });
      } else {
        const port = config.port > 0 ? config.port : await waitForAddress(child, ADDRESS_WAIT);
        // Drain stdout/stderr after startup so adapter logs cannot fill the pipe buffer.
        child.stdout?.on("error", () => {});
        child.stderr?.on("error", () => {});
        child.stdout?.resume();
        child.stderr?.resume();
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

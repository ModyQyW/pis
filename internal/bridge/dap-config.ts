import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { basename, isAbsolute, resolve } from "node:path";
import process from "node:process";
import {
  ADDRESS_WAIT,
  DETECT_WAIT,
  MAX_TEXT,
  asRecord,
  capText,
  errorMessage,
  numberOr,
  stringList,
  type ResolvedConfig,
} from "./dap-protocol";

export function adapterIdFor(command: string[]): string {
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
export function normalizeConfig(raw: Record<string, unknown>, root: string): ResolvedConfig {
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

export function defaultConfig(): ResolvedConfig {
  return {
    command: ["dlv", "dap", "--listen=127.0.0.1:0"],
    transport: "tcp",
    port: 0,
  };
}

/** Check for dlv without a shell. */
export function hasDlv(): Promise<boolean> {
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

export function parseConfigText(text: string, root: string, source: string): ResolvedConfig {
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
export async function resolveConfig(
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

export function waitForSpawn(child: ChildProcess): Promise<void> {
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
export function waitForAddress(child: ChildProcess, timeoutMs: number): Promise<number> {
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
export function connectTcp(port: number, timeoutMs: number): Promise<Socket> {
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

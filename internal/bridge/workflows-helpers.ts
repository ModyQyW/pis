import { closeSync, openSync, readSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

export type Obj = Record<string, unknown>;

export function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null;
}

export function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function num(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export function flag(value: unknown): boolean {
  return value === true;
}

export function readCappedText(path: string, max: number): string {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const buffer = Buffer.alloc(max);
    const count = readSync(fd, buffer, 0, max, 0);
    return buffer.subarray(0, count).toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function realEdit(name: string, input: Obj): boolean {
  if (["edit", "write", "multi_edit"].includes(name)) return true;
  if (name === "pis_conflicts") return str(input.action) === "resolve";
  if (name === "pis_notebook") {
    const action = str(input.action);
    return action === "edit" || action === "insert";
  }
  if (name === "pis_ast_edit") return input.apply === true;
  return false;
}

export function isPlanFileInput(input: Obj, workspace: string, planFile: string): boolean {
  const candidate = str(input.path) || str(input.file_path);
  if (!candidate) return false;
  return resolve(workspace, candidate) === resolve(planFile);
}

export interface UiContext {
  ui?: {
    setStatus?(key: string, value?: string): void;
    notify?(message: string, level?: string): void;
  };
  sessionManager?: { getBranch?: () => unknown[] };
  modelRegistry?: {
    find(provider: string, model: string): unknown;
    complete(model: unknown, context: unknown, options?: unknown): Promise<unknown>;
  };
  model?: unknown;
  getContextUsage?: () => { tokens?: number | null } | undefined;
  compact?: (options: unknown) => void;
  abort?: () => void;
  waitForIdle?: () => Promise<void>;
}

export interface ModelRef {
  provider: string;
  model: string;
  thinking?: string;
}

export interface ModelLike {
  provider?: unknown;
  id?: unknown;
  model?: unknown;
}

export interface MessageLike {
  role?: unknown;
  content?: unknown;
  usage?: unknown;
}

export interface EntryLike {
  type?: unknown;
  customType?: unknown;
  data?: unknown;
  message?: unknown;
  role?: unknown;
}

export function parseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function modelLabel(ref: ModelRef): string {
  return `${ref.provider}/${ref.model}`;
}

export function parseModelRef(raw: string): ModelRef | null {
  let text = raw.trim();
  let thinking = "";
  const colon = text.lastIndexOf(":");
  if (colon > 0) {
    const level = text.slice(colon + 1);
    if (["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(level)) {
      thinking = level;
      text = text.slice(0, colon);
    }
  }
  const slash = text.indexOf("/");
  if (slash <= 0 || slash === text.length - 1) return null;
  return { provider: text.slice(0, slash), model: text.slice(slash + 1), thinking };
}

export function messageText(message: unknown): string {
  if (!isObj(message)) return "";
  const content = message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (!isObj(block) || block.type !== "text") return "";
      return str(block.text);
    })
    .join("");
}

export function runShell(
  command: string,
  cwd: string,
  timeout = 120_000,
): { status: number | null; stdout: string; stderr: string; timedOut: boolean } {
  const options = {
    cwd,
    timeout,
    encoding: "utf8" as const,
    maxBuffer: 2 << 20,
  };
  const result =
    process.platform === "win32"
      ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command], options)
      : spawnSync("sh", ["-c", command], options);
  const error = result.error as NodeJS.ErrnoException | undefined;
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? error?.message ?? "",
    timedOut: error?.code === "ETIMEDOUT" || result.signal === "SIGTERM",
  };
}

export function tokenize(input: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i] ?? "";
    if (quote) {
      if (c === quote) quote = "";
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      quoted = true;
      continue;
    }
    if (/\s/.test(c)) {
      if (cur || quoted) {
        out.push(cur);
        cur = "";
        quoted = false;
      }
      continue;
    }
    cur += c;
  }
  if (cur || quoted) out.push(cur);
  return out;
}

export interface GoalState {
  objective: string;
  budget: number;
  tokens: number;
  check: string;
  paused: boolean;
  wrapped: boolean;
  completed: boolean;
}

export interface LoopState {
  mode: "loop" | "ratchet" | "autoresearch";
  prompt: string;
  remaining: number;
  deadline: number;
  until: string;
  whileCmd: string;
  iterations: number;
  maxIterations: number;
  failures: number;
  best: number | null;
  stalled: number;
  armed: boolean;
  gate: string;
}

export interface AdvisorConfig {
  model?: ModelRef | null;
  mode?: string;
  interval?: number;
  watch?: string;
}

export interface StreamRule {
  name: string;
  pattern: string;
  scope: string;
  action: string;
  message: string;
}

export interface CompiledRule extends StreamRule {
  re: RegExp;
}

export function parseNumberFromOutput(text: string): number | null {
  const metric = /(?:metric|score|value)\s*[=:]\s*(-?\d+(?:\.\d+)?)/i.exec(text);
  if (metric?.[1]) return Number(metric[1]);
  const numbers = text.match(/-?\d+(?:\.\d+)?/g);
  if (!numbers || numbers.length === 0) return null;
  const last = numbers[numbers.length - 1];
  return last === undefined ? null : Number(last);
}

export function parseDuration(input: string): number {
  let total = 0;
  const re = /(\d+)(d|h|m|s)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(input))) {
    const n = Number(match[1]);
    const unit = (match[2] ?? "").toLowerCase();
    total +=
      n * (unit === "d" ? 86_400_000 : unit === "h" ? 3_600_000 : unit === "m" ? 60_000 : 1000);
  }
  return total;
}

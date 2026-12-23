export const TOOL_NAME = "pis_debug";
export const MAX_TEXT = 20_000;
export const REQUEST_TIMEOUT = 15_000;
export const LAUNCH_TIMEOUT = 30_000;
export const STOP_WAIT = 5_000;
export const CONTINUE_WAIT = 10_000;
export const ADDRESS_WAIT = 10_000;
export const CONNECT_WAIT = 10_000;
export const DETECT_WAIT = 2_000;

/** A breakpoint requested by the caller. */
export interface BreakpointSpec {
  path: string;
  line: number;
}

/** The params accepted by the `start` action. */
export interface StartParams {
  program?: string;
  args?: string[];
  cwd?: string;
  breakpoints?: BreakpointSpec[];
}

/** A normalized adapter configuration. */
export interface ResolvedConfig {
  command: string[];
  transport: "stdio" | "tcp";
  port: number;
  program?: string;
  args?: string[];
  cwd?: string;
}

/** A frame in a DAP stack trace. */
export interface DapFrame {
  id: number;
  name: string;
  path: string;
  line: number;
}

/** A stopped or terminated notification taken from the event stream. */
export interface StopEvent {
  kind: "stopped" | "terminated";
  reason?: string;
  threadId?: number;
}

export interface DapMessage {
  type?: string;
  command?: string;
  request_seq?: number;
  success?: boolean;
  message?: string;
  event?: string;
  body?: unknown;
}

export interface PendingRequest {
  command: string;
  resolve: (body: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface EventWaiter {
  event: string;
  resolve: (body: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface StopWaiter {
  resolve: (event: StopEvent) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function capText(text: string, max = MAX_TEXT): string {
  if (text.length <= max) return text;
  const marker = "\n[output truncated]";
  return text.slice(0, Math.max(0, max - marker.length)) + marker;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "unknown error";
}

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function stringOr(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

export function stringList(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`${field} must be an array of strings.`);
  }
  return value as string[];
}

/** Guess the DAP adapter id from the command name. */

export function parseFrames(body: Record<string, unknown>): DapFrame[] {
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

export function parseBreakpoints(value: unknown): BreakpointSpec[] | null {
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

export function parseStartParams(raw: Record<string, unknown>): StartParams | null {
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

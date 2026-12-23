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
import { resolve } from "node:path";
import process from "node:process";
import { resolveConfig } from "./dap-config";
import {
  capText,
  errorMessage,
  parseBreakpoints,
  parseStartParams,
  stringOr,
  TOOL_NAME,
} from "./dap-protocol";
import { DapSession } from "./dap-session";

const sessions = new Map<string, DapSession>();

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

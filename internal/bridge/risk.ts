import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { debugAdapterCommand } from "./dap-config";
import {
  EVAL_COMMAND,
  FD_ACTION,
  FIND_ACTION,
  INTERPRETER_INLINE,
  PIPED_INTERPRETER,
  PROTECTED_READ,
  PROTECTED_WRITE,
  PYTHON_MODULE,
  REDIRECT_TARGET,
  SCRIPT_INTERPRETER,
  SCRIPT_RUNTIME,
  SENSITIVE,
  SENSITIVE_NAME,
  TEE_TARGET,
  dangerousShellRisk,
  isMutatingExtra,
  isReadOnlySurfaceTool,
  isSurfaceTool,
  shellFlagRisk,
} from "./policy";
import {
  hasAnsiCQuoting,
  hasBraceExpansion,
  shellPatternText,
  shellWordTokens,
} from "./shell-parse";
import { toolCommand, toolPath } from "./rules";
import type { WorkspaceScope } from "./workspace";

const DOT_ENV = "." + "env";

/** Representative sensitive file paths tested against shell globs. */
export const SENSITIVE_GLOB_TARGETS = [
  DOT_ENV,
  `${DOT_ENV}.local`,
  ".git/config",
  ".ssh/config",
  ".ssh/id_rsa",
  ".ssh/id_ed25519",
  ".aws/" + "cred" + "entials",
  ".pi/settings.json",
  ".pi/models.json",
  ".pis/settings.json",
  "id_rsa",
  "id_ed25519",
  ".npmrc",
  ".pypirc",
  "cred" + "entials",
  "sec" + "rets",
  "auth.json",
];

/** Expands simple brace alternatives so each glob pattern is tested alone. */
export function expandGlobBraces(pattern: string, depth = 0): string[] {
  if (depth > 4) return [pattern];
  const open = pattern.indexOf("{");
  if (open < 0) return [pattern];
  const close = pattern.indexOf("}", open + 1);
  if (close < 0) return [pattern];
  const options = pattern.slice(open + 1, close).split(",");
  if (options.length < 2) return [pattern];
  const prefix = pattern.slice(0, open);
  const suffix = pattern.slice(close + 1);
  return options.flatMap((option) => expandGlobBraces(prefix + option + suffix, depth + 1));
}

/** Matches a shell glob where `*` and `?` do not cross path slashes. */
export function globMatches(pattern: string, value: string): boolean {
  let p = 0;
  let v = 0;
  let star = -1;
  let mark = 0;
  while (v < value.length) {
    const ch = pattern[p];
    const current = value[v]!;
    if (ch === "*") {
      star = p;
      mark = v;
      p += 1;
      continue;
    }
    let matched = false;
    let next = p + 1;
    if (ch === "?") {
      matched = current !== "/";
    } else if (ch === "[") {
      const close = pattern.indexOf("]", p + 1);
      if (close > p + 1) {
        let body = pattern.slice(p + 1, close);
        const negate = body.startsWith("!") || body.startsWith("^");
        if (negate) body = body.slice(1);
        let hit = false;
        for (let i = 0; i < body.length; i += 1) {
          if (i + 2 < body.length && body[i + 1] === "-") {
            if (current >= body[i]! && current <= body[i + 2]!) hit = true;
            i += 2;
          } else if (current === body[i]) {
            hit = true;
          }
        }
        matched = current !== "/" && hit !== negate;
        next = close + 1;
      } else {
        matched = current === "[";
      }
    } else if (ch === "\\" && p + 1 < pattern.length) {
      matched = pattern[p + 1] === current;
      next = p + 2;
    } else {
      matched = ch === current;
    }
    if (matched) {
      p = next;
      v += 1;
      continue;
    }
    if (star >= 0 && mark < value.length && value[mark] !== "/") {
      mark += 1;
      v = mark;
      p = star + 1;
      continue;
    }
    return false;
  }
  while (pattern[p] === "*") p += 1;
  return p === pattern.length;
}

export type RiskEvaluatorOptions = {
  workspace: string;
  planFile: string;
  scope: WorkspaceScope;
  enforceRules: boolean;
};

export type RiskEvaluator = {
  isPlanFile: (path: string) => boolean;
  pathRisk: (path: string, mode: "read" | "write" | "search") => string | null;
  shellWriteRisk: (target: string) => string | null;
  globTouchesSensitive: (token: string) => boolean;
  bashRisk: (command: string) => string | null;
  toolRisk: (
    name: string,
    input: Record<string, unknown>,
    webSearchApproval: boolean,
    projectTrusted?: boolean,
  ) => string | null;
};

/**
 * Creates risk checks for paths, shell commands, and tool calls in one bridge
 * session.
 */
export function createRiskEvaluator({
  workspace,
  planFile,
  scope,
  enforceRules,
}: RiskEvaluatorOptions): RiskEvaluator {
  const { expandPath, realPath, withinPath, workspaceRoots, insideWorkspace, insideAgentDir } =
    scope;

  /** Reports whether a path points to the session plan file. */
  const isPlanFile = (p: string) => {
    if (!p) return false;
    const full = resolve(workspace, expandPath(p));
    return full === planFile && realPath(p) === realPath(planFile);
  };

  /** Returns an approval reason for a file operation, or null when safe. */
  const pathRisk = (p: string, mode: "read" | "write" | "search") => {
    if (!p) return null;
    const full = resolve(workspace, expandPath(p));
    const real = realPath(p);
    const fullNorm = full.replace(/\\/g, "/");
    const realNorm = real.replace(/\\/g, "/");
    const insideRoot = workspaceRoots().some(
      (root) => withinPath(root.full, full) && withinPath(root.real, real),
    );
    if (SENSITIVE.test(fullNorm) || SENSITIVE.test(realNorm)) {
      return "path looks sensitive (credentials or secrets)";
    }
    // PiS controls the session plan file. On Linux it lives under
    // ~/.config/pis, which protected-path rules otherwise reject.
    if (isPlanFile(p)) return null;
    if (mode === "read" || mode === "search") {
      if (
        PROTECTED_READ.test(fullNorm) ||
        PROTECTED_READ.test(realNorm) ||
        insideAgentDir(fullNorm) ||
        insideAgentDir(realNorm)
      ) {
        return "path is protected (credentials or agent configuration)";
      }
      if (mode === "search" && !insideWorkspace(p)) return "search reaches outside the workspace";
      return null;
    }
    if (PROTECTED_WRITE.test(fullNorm) || PROTECTED_WRITE.test(realNorm)) {
      return "path is protected (repository or agent configuration)";
    }
    if (!insideRoot) {
      return "path is outside the workspace";
    }
    return null;
  };

  /** Evaluates write risk for a shell redirection or tee target. */
  const shellWriteRisk = (target: string) => {
    const clean = target.replace(/^['"]|['"]$/g, "");
    if (!clean || clean.startsWith("&") || clean.startsWith("/dev/")) return null;
    return pathRisk(clean, "write");
  };

  /** Reports whether a shell glob token can match a sensitive or protected path. */
  const globTouchesSensitive = (token: string) => {
    if (!/[*?[{]/.test(token)) return false;
    if (PROTECTED_READ.test(token) || PROTECTED_WRITE.test(token)) return true;
    for (const pattern of expandGlobBraces(token.replace(/\\/g, "/"))) {
      if (SENSITIVE.test(pattern)) return true;
      const base = pattern.slice(pattern.lastIndexOf("/") + 1);
      for (const target of SENSITIVE_GLOB_TARGETS) {
        if (globMatches(base, target) || globMatches(pattern, target)) return true;
      }
    }
    return false;
  };

  /** Returns an approval reason for a shell command, or null when safe. */
  const bashRisk = (command: string) => {
    if (!command.trim()) return null;
    if (hasAnsiCQuoting(command)) return "ANSI-C quoting can hide commands or paths";
    if (hasBraceExpansion(command)) {
      return "shell brace expansion can run hidden commands or paths";
    }
    const pattern = shellPatternText(command);
    if (INTERPRETER_INLINE.test(pattern)) return "inline interpreter code can do anything";
    if (PYTHON_MODULE.test(pattern)) return "python module invocation can do anything";
    if (SCRIPT_INTERPRETER.test(pattern) || SCRIPT_RUNTIME.test(pattern)) {
      return "script interpreter runs arbitrary code";
    }
    if (PIPED_INTERPRETER.test(pattern)) return "piped interpreter runs arbitrary code";
    if (EVAL_COMMAND.test(pattern)) return "eval runs a constructed command";
    if (/\$\(|`/.test(pattern)) return "shell command substitution can run hidden commands";
    if (/[<>]\(/.test(pattern)) return "shell process substitution can run hidden commands";
    if (FIND_ACTION.test(pattern)) return "find can delete or execute";
    if (FD_ACTION.test(pattern)) return "fd can execute a command";
    if (/\bgit\s+(?:-c|--config-env(?:\b|=))/.test(pattern)) {
      return "git config override can run a program";
    }
    const flagRisk = shellFlagRisk(command);
    if (flagRisk) return flagRisk;
    const tokens = shellWordTokens(command);
    for (let i = 0; i < tokens.length; i += 1) {
      if (tokens[i] !== "git") continue;
      let j = i + 1;
      while (j < tokens.length && tokens[j]!.startsWith("-")) {
        const flag = tokens[j]!;
        j += 1;
        if (
          (flag === "-C" || flag === "-c" || flag === "--git-dir" || flag === "--work-tree") &&
          j < tokens.length
        ) {
          j += 1;
        }
      }
      if (tokens[j] !== "checkout") continue;
      for (let k = j + 1; k < tokens.length; k += 1) {
        const arg = tokens[k]!;
        if (arg === "-b" || arg === "-B" || arg === "--orphan") {
          k += 1;
          continue;
        }
        if (arg.startsWith("-")) continue;
        if (arg === "." || /[*?[{]/.test(arg) || existsSync(resolve(workspace, expandPath(arg)))) {
          return "git checkout discards uncommitted changes";
        }
      }
    }
    const dangerous = dangerousShellRisk(command);
    if (dangerous) return `destructive shell command: ${dangerous}`;
    if (/\bdd\b[^\n]*\bof=/.test(pattern)) return "raw disk write";
    const tee = TEE_TARGET.exec(pattern);
    if (tee) {
      const risk = shellWriteRisk(tee[1] ?? "");
      if (risk) return `tee writes a file: ${risk}`;
    }
    for (const match of pattern.matchAll(REDIRECT_TARGET)) {
      const risk = shellWriteRisk(match[1] ?? "");
      if (risk) return `redirect writes a file: ${risk}`;
    }
    for (const rawToken of tokens) {
      let token = rawToken;
      if (!token || token.includes("://")) continue;
      if (token.startsWith("-")) {
        const equals = token.indexOf("=");
        if (equals < 0) continue;
        token = token.slice(equals + 1);
      } else {
        const equals = token.indexOf("=");
        if (equals > 0 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(token.slice(0, equals))) {
          token = token.slice(equals + 1);
        }
      }
      if (!token) continue;
      const full = resolve(workspace, expandPath(token));
      const looksLikePath = token.includes("/") || token.startsWith(".") || token.startsWith("~");
      if (globTouchesSensitive(token)) return `command touches a sensitive file: ${token}`;
      if (!looksLikePath) {
        // Treat a bare word as prose unless it names a sensitive file or an
        // existing symlink. For example, `cat id_rsa` triggers approval, while
        // a commit message that contains "secrets" does not.
        if (SENSITIVE_NAME.test(token)) return `command touches a sensitive file: ${token}`;
        if (existsSync(full)) {
          const real = realPath(token);
          const fullNorm = full.replace(/\\/g, "/");
          const realNorm = real.replace(/\\/g, "/");
          if (SENSITIVE.test(fullNorm) || SENSITIVE.test(realNorm)) {
            return `command touches a sensitive file: ${token}`;
          }
          if (PROTECTED_READ.test(fullNorm) || PROTECTED_READ.test(realNorm)) {
            return `command touches a protected path: ${token}`;
          }
          const insideRoot = workspaceRoots().some(
            (root) => withinPath(root.full, full) && withinPath(root.real, real),
          );
          if (!insideRoot) return `command reaches outside the workspace: ${token}`;
        }
        continue;
      }
      const real = realPath(token);
      const fullNorm = full.replace(/\\/g, "/");
      const realNorm = real.replace(/\\/g, "/");
      if (SENSITIVE.test(fullNorm) || SENSITIVE.test(realNorm)) {
        return `command touches a sensitive file: ${token}`;
      }
      if (
        PROTECTED_WRITE.test(fullNorm) ||
        PROTECTED_WRITE.test(realNorm) ||
        PROTECTED_READ.test(fullNorm) ||
        PROTECTED_READ.test(realNorm)
      ) {
        return `command touches a protected path: ${token}`;
      }
      if (!insideWorkspace(token)) return `command reaches outside the workspace: ${token}`;
    }
    return null;
  };

  /**
   * Returns the approval reason for one tool call, or null when the call needs
   * no review. When `webSearchApproval` is true, `pis_web_search` requires
   * approval because it sends the query outside the workspace.
   */
  const toolRisk = (
    name: string,
    input: Record<string, unknown>,
    webSearchApproval: boolean,
    projectTrusted = false,
  ): string | null => {
    if (name === "bash" || name === "powershell") return bashRisk(toolCommand(name, input));
    if (name === "edit" || name === "write" || name === "multi_edit") {
      return pathRisk(toolPath(input), "write");
    }
    if (name === "pis_lsp_rename") return pathRisk(toolPath(input), "write");
    if (name === "pis_ast_edit") {
      const mode = input.apply === true ? "write" : "read";
      const requested = Array.isArray(input.paths)
        ? input.paths.filter((p): p is string => typeof p === "string" && p.trim() !== "")
        : [];
      const paths = requested.length > 0 ? requested : ["."];
      for (const p of paths) {
        const risk = pathRisk(p, mode);
        if (risk) return risk;
      }
      return null;
    }
    if (name === "pis_archive") {
      const archiveRisk = pathRisk(toolPath(input), "read");
      if (archiveRisk) return archiveRisk;
      if (input.action === "read" && typeof input.member === "string" && input.member) {
        const memberRisk = pathRisk(input.member, "read");
        if (memberRisk) return memberRisk;
      }
      return null;
    }
    if (["pis_conflicts", "pis_notebook", "pis_sqlite", "pis_read_document"].includes(name)) {
      return pathRisk(toolPath(input), isMutatingExtra(name, input) ? "write" : "read");
    }
    if (name === "pis_web_search") {
      return webSearchApproval ? "web search sends the query to an external search engine" : null;
    }
    if (name === "pis_web_fetch") return null;
    if (name === "read" || name === "ls" || name.startsWith("pis_memory_search")) {
      return pathRisk(toolPath(input), "read");
    }
    if (name === "grep" || name === "find" || name === "glob") {
      return pathRisk(toolPath(input), "search");
    }
    if (name === "pis_lsp_diagnostics" || name === "pis_lsp_definition") {
      return pathRisk(toolPath(input), "read");
    }
    if (name === "pis_lsp_references") return pathRisk(toolPath(input), "search");
    if (name === "pis_debug") {
      const action = typeof input.action === "string" ? input.action : "";
      if (["stack", "variables"].includes(action)) return null;
      const base = "the debugger may launch or change state";
      if (action !== "start") return base;
      const program = typeof input.program === "string" ? input.program.slice(0, 120) : "";
      const cwd = typeof input.cwd === "string" ? input.cwd.slice(0, 120) : "";
      const args = Array.isArray(input.args)
        ? input.args
            .filter((item): item is string => typeof item === "string")
            .join(" ")
            .slice(0, 120)
        : "";
      const extra = [
        `adapter: ${debugAdapterCommand(workspace, projectTrusted)}`,
        program && `program: ${program}`,
        args && `args: ${args}`,
        cwd && `cwd: ${cwd}`,
      ]
        .filter(Boolean)
        .join("; ");
      return `${base}; ${extra}`;
    }
    if (enforceRules && (name === "pis_memory_save" || name === "pis_memory_forget")) {
      return "memory writes are outside the workspace";
    }
    if (isSurfaceTool(name)) {
      return isReadOnlySurfaceTool(name) ? null : "tool can change the desktop or a browser";
    }
    if (/delete|remove|write|edit|exec|deploy|publish|shell|bash/i.test(name)) {
      return "tool may modify the environment";
    }
    return null;
  };

  return {
    isPlanFile,
    pathRisk,
    shellWriteRisk,
    globTouchesSensitive,
    bashRisk,
    toolRisk,
  };
}

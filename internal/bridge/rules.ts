import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";

import type { WorkspaceScope } from "./workspace";

export type RuleAction = "allow" | "ask" | "deny";

export type Rule = {
  action: RuleAction;
  tool: string;
  match: string;
  commandRe?: RegExp;
  pathFullRe?: RegExp;
  pathBaseRe?: RegExp;
};

const MATCH_TOOLS: Record<string, true> = {
  bash: true,
  powershell: true,
  read: true,
  write: true,
  edit: true,
  multi_edit: true,
  grep: true,
  find: true,
  glob: true,
  ls: true,
};
const MAX_RULES = 200;

export const toolCommand = (name: string, input: Record<string, unknown>) =>
  (name === "bash" || name === "powershell") && typeof input.command === "string"
    ? input.command
    : "";

export const toolPath = (input: Record<string, unknown>) => {
  if (typeof input.path === "string") return input.path;
  if (typeof input.file_path === "string") return input.file_path;
  return "";
};

export const ruleString = (rule: Rule) =>
  rule.match ? `${rule.action} ${rule.tool}(${rule.match})` : `${rule.action} ${rule.tool}`;

/** Turn a rule pattern into an anchored regular expression. */
function globToRegExp(glob: string, pathMode: boolean): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]!;
    if (ch === "*") {
      if (pathMode && glob[i + 1] === "*") {
        i += 1;
        if (glob[i + 1] === "/") {
          i += 1;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += pathMode ? "[^/]*" : ".*";
      }
    } else if (ch === "?") {
      out += pathMode ? "[^/]" : ".";
    } else {
      out += ch.replace(/[\\^$+?.()|{}[\]]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`, pathMode ? "is" : "s");
}

/** A path rule without a slash matches a basename; other rules match a path. */
function pathRegexes(
  match: string,
  expandPath: (p: string) => string,
  resolvePath: (p: string) => string,
): { full?: RegExp; base?: RegExp } {
  const pattern = match.replace(/\\/g, "/");
  if (!pattern.includes("/")) {
    const base = globToRegExp(pattern, true);
    return { base };
  }
  let full = pattern;
  if (full.startsWith("~")) {
    full = homedir().replace(/\\/g, "/") + full.slice(1);
  } else if (!full.startsWith("/")) {
    full = resolvePath(expandPath(full));
  }
  return { full: globToRegExp(full, true) };
}

function parseRules(text: string, scope: WorkspaceScope): Rule[] {
  const out: Rule[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parsed = /^(allow|ask|deny)[ \t]+([A-Za-z0-9_.:-]+|\*)(?:\((.*)\))?$/i.exec(line);
    if (!parsed) continue;
    const action = parsed[1]!.toLowerCase() as RuleAction;
    const tool = parsed[2]!.toLowerCase();
    const match = (parsed[3] ?? "").trim();
    if (line.includes("(") && !match) continue;
    if (tool === "*" && match) continue;
    if (match && !Object.hasOwn(MATCH_TOOLS, tool)) continue;
    const rule: Rule = { action, tool, match };
    if (match) {
      if (tool === "bash" || tool === "powershell") {
        rule.commandRe = globToRegExp(match.replace(/\\/g, "/"), false);
      } else {
        const { full, base } = pathRegexes(match, scope.expandPath, scope.resolvePath);
        rule.pathFullRe = full;
        rule.pathBaseRe = base;
      }
    }
    out.push(rule);
    if (out.length >= MAX_RULES) break;
  }
  return out;
}

function pathMatchesRule(rule: Rule, path: string, scope: WorkspaceScope): boolean {
  const full = scope.resolvePath(path);
  if (rule.pathBaseRe) {
    const base = full.slice(full.lastIndexOf("/") + 1);
    return rule.pathBaseRe.test(base);
  }
  return rule.pathFullRe?.test(full) ?? false;
}

/**
 * Creates the rule parser and persistent grant store for one bridge load.
 * Edits to rules apply to new sessions; saved grants share the same grammar
 * and keys as session grants.
 */
export function createRules({
  rulesText,
  grantsFile,
  scope,
}: {
  rulesText: string;
  grantsFile: string;
  scope: WorkspaceScope;
}) {
  const rules = parseRules(rulesText, scope);

  const grantKey = (toolName: string, input: Record<string, unknown>) => {
    const command = toolCommand(toolName, input);
    if (command) return `${toolName}\u0000${command}`;
    const path = toolPath(input);
    if (path) return `${toolName}\u0000${scope.resolvePath(path)}`;
    return `${toolName}\u0000${JSON.stringify(input)}`;
  };

  function readGrantKeys(path: string): Set<string> {
    const out = new Set<string>();
    if (!path) return out;
    try {
      const text = readFileSync(path, "utf8");
      // Read newest grants first so the cap drops the oldest entries.
      for (const line of text.split("\n").reverse()) {
        if (!line.trim()) continue;
        try {
          const grant = JSON.parse(line) as {
            tool?: unknown;
            command?: unknown;
            path?: unknown;
          };
          if (typeof grant.tool !== "string" || !grant.tool) continue;
          const input: Record<string, unknown> = {};
          if (typeof grant.command === "string") input.command = grant.command;
          if (typeof grant.path === "string") input.path = grant.path;
          if (!input.command && !input.path) continue;
          out.add(grantKey(grant.tool, input));
          if (out.size >= MAX_RULES) break;
        } catch {
          // One partial line must not hide the other grants.
        }
      }
    } catch {
      // A missing file means no saved grants.
    }
    return out;
  }

  function saveGrant(name: string, input: Record<string, unknown>): boolean {
    if (!grantsFile) return false;
    const command = toolCommand(name, input);
    const path = toolPath(input);
    if (!command && !path) return false;
    const record = command
      ? { tool: name, command }
      : { tool: name, path: scope.resolvePath(path) };
    mkdirSync(dirname(grantsFile), { recursive: true });
    appendFileSync(grantsFile, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
    return true;
  }

  function ruleDecision(
    name: string,
    input: Record<string, unknown>,
  ): { action: RuleAction; rule: Rule } | null {
    const command = toolCommand(name, input);
    const path = toolPath(input);
    for (const action of ["deny", "ask", "allow"] as const) {
      for (const rule of rules) {
        if (rule.action !== action) continue;
        if (rule.tool !== "*" && rule.tool !== name) continue;
        if (rule.match) {
          if (rule.commandRe) {
            if (!command || !rule.commandRe.test(command)) continue;
          } else if (!path || !pathMatchesRule(rule, path, scope)) {
            continue;
          }
        }
        return { action, rule };
      }
    }
    return null;
  }

  const persistentGrants = readGrantKeys(grantsFile);

  return { grantKey, saveGrant, ruleDecision, persistentGrants };
}

/**
 * PiS's bridge into pi's RPC mode.
 *
 * Loaded with `-e` for every session. It only fills gaps in the RPC protocol:
 * session-tree navigation, plan mode, goals, and optional smart approvals. It never
 * registers a generic tool or command name that can collide with a user
 * extension. All commands are namespaced `pis-*`.
 *
 * Env:
 *   PIS_GUARD      off | smart | ask | allow   (default off)
 *   PIS_WORKSPACE  absolute project directory
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { homedir } from "node:os";

const POLICY = (process.env.PIS_GUARD || "off") as "off" | "smart" | "ask" | "allow";
const WORKSPACE = process.env.PIS_WORKSPACE || process.cwd();
const RULES_TEXT = process.env.PIS_RULES || "";
const GRANTS_FILE = process.env.PIS_GRANTS_FILE || "";
const PLAN_STATUS = "pis:plan";
const GOAL_STATUS = "pis:goal";
const GUARD_STATUS = "pis:guard";
const COMPLETE_TOOL = "plan_mode_complete";

// Desktop and browser control come from installed packages, not from PiS.
// The names below are the tool surfaces of the known packages; PiS gates
// their mutating calls so plan mode stays read-only and smart approvals ask
// before a screen or browser changes.
const SURFACE_TOOL =
  /^(computer_use_|browser_|chrome_)|^(find_roots|observe_ui|search_ui|expand_ui|inspect_ui|read_text|wait_for|act_ui|desktop_screenshot|desktop_input|launch_browser|navigate_browser|evaluate_browser)$/;
const SURFACE_READ_ONLY =
  /^(find_roots|observe_ui|search_ui|expand_ui|inspect_ui|read_text|wait_for|chrome_see|chrome_vision|computer_use_verify_state|computer_use_check_for_update)$|^(computer_use_(list|get)_|browser_(list|get)_|browser_(status|doctor|take_snapshot|take_screenshot|wait_for|analyze_screenshot)$)/;

const isSurfaceTool = (name: string) => SURFACE_TOOL.test(name);

const isReadOnlySurfaceTool = (name: string) => SURFACE_READ_ONLY.test(name);

// Plan mode keeps the tools that can explore, plus the plan file writer. The
// tool_call hook still limits write/edit/multi_edit to PLAN_FILE.
const PLAN_TOOLS = new Set([
  COMPLETE_TOOL,
  "read",
  "grep",
  "find",
  "ls",
  "todo",
  "ask_user_question",
  "bash",
  "powershell",
  "write",
  "edit",
  "multi_edit",
]);

const PLAN_INSTRUCTIONS = `Plan mode is active.

- Do not modify files, run mutating commands, or change repository state.
- Inspect the code with read/grep/find/ls and read-only shell commands.
- Keep a Markdown plan in the plan file; edit it as the plan develops.
- Withhold plan_mode_complete until the plan is decision-ready.
- After plan_mode_complete, stop. The user approves the plan before any implementation.

Plan file: {PLAN_FILE}`;

const GOAL_INSTRUCTIONS = `A standing goal is set for this session.

- Keep the objective in mind and keep the work pointed at it across turns.
- The user still drives each turn; do not treat the goal as permission to run unattended.
- When the work meets the goal, say so and stop.

Goal: {GOAL}`;
const GOAL_MAX_CHARS = 4_000;

/** The subset of pi's command/session context the goal command needs. */
type UiContext = {
  ui: {
    setStatus(key: string, value: string | undefined): void;
    notify(message: string, level: string): void;
  };
};

// PLAN_FILE is the only path plan mode may write. It lives beside the session
// so a plan never lands in the project.
const PLAN_FILE = process.env.PIS_PLAN_FILE || resolve(WORKSPACE, ".pis-plan.md");
const PLAN_MAX_CHARS = 50_000;

// Plan-mode shell is an allowlist: a command runs only when every segment
// starts with a known read-only binary. Wrapping work in an interpreter,
// a downloader, or an editor fails closed instead of needing a new rule.
const READ_ONLY_COMMANDS: Record<string, true> = {
  bat: true,
  cat: true,
  date: true,
  df: true,
  diff: true,
  du: true,
  echo: true,
  fd: true,
  file: true,
  find: true,
  git: true,
  go: true,
  grep: true,
  head: true,
  hostname: true,
  id: true,
  jq: true,
  ls: true,
  node: true,
  npm: true,
  pnpm: true,
  bun: true,
  printf: true,
  ps: true,
  pwd: true,
  rg: true,
  sort: true,
  stat: true,
  tail: true,
  tree: true,
  uname: true,
  uniq: true,
  wc: true,
  which: true,
  whoami: true,
};

// Read-only git subcommands. Anything else (commit, push, checkout, stash,
// config) changes the repository or reads untrusted config. Flags that write
// (`--output`, `branch -d`, `--ext-diff`) are rejected below.
const READ_ONLY_GIT: Record<string, true> = {
  blame: true,
  branch: true,
  "cat-file": true,
  describe: true,
  diff: true,
  grep: true,
  log: true,
  "ls-files": true,
  "ls-tree": true,
  "merge-base": true,
  remote: true,
  "rev-parse": true,
  show: true,
  status: true,
};

/** Flags that write a file or run a program even under a read-only command. */
const WRITING_FLAGS: Record<string, true> = {
  "--output": true,
  "--in-place": true,
  "--pre": true,
  "--ext-diff": true,
  "--textconv": true,
  "--upload-pack": true,
  "--open-files-in-pager": true,
};

/** A short flag whose meaning depends on the binary. */
const SHORT_WRITING_FLAGS: Record<string, Record<string, true>> = {
  // grep -o prints only the match; sort -o and tree -o write a file.
  sort: { "-o": true },
  tree: { "-o": true },
};

// Package runners may start a build, test, or typecheck; they may also write
// caches. They are accepted because a plan needs their output, and documented
// as a limit rather than a guarantee.
const READ_ONLY_RUNNERS: Record<string, true> = {
  test: true,
  run: true,
  exec: true,
  check: true,
  typecheck: true,
  lint: true,
  build: true,
};

// PowerShell has its own grammar: no `|` in the bash sense, cmdlets are verbs.
// This is a small allowlist of canonical inspection cmdlets, not a parser.
const READ_ONLY_POWERSHELL: Record<string, true> = {
  "get-childitem": true,
  "get-content": true,
  "get-item": true,
  "get-location": true,
  "get-process": true,
  "get-service": true,
  "measure-object": true,
  "out-string": true,
  "resolve-path": true,
  "select-string": true,
  "sort-object": true,
  "test-path": true,
  "write-output": true,
};

const POWERSHELL_SEPARATORS = /[;&|\n]/;

/** Why a PowerShell command may not run in plan mode, or null. */
function planPowerShellRisk(command: string): string | null {
  const trimmed = command.trim();
  if (!trimmed) return null;
  if (/[`$(){}<>@#]/.test(trimmed)) return "PowerShell syntax can substitute or redirect";
  for (const segment of trimmed.split(POWERSHELL_SEPARATORS)) {
    const words = segment.trim().split(/\s+/).filter(Boolean);
    const name = (words[0] ?? "").toLowerCase();
    if (!name) continue;
    if (name === "git") {
      const sub = gitSubcommand(words);
      if (!READ_ONLY_GIT[sub]) return `git ${sub || "(none)"} is not read-only`;
      continue;
    }
    if (name === "gh") {
      const sub = words.slice(1).find((w) => !w.startsWith("-")) ?? "";
      if (!["pr", "issue", "status"].includes(sub)) return `gh ${sub || "(none)"} is not read-only`;
      continue;
    }
    if (!READ_ONLY_POWERSHELL[name]) {
      return `${words[0]} is not a read-only cmdlet in plan mode`;
    }
  }
  return null;
}

const SHELL_SEPARATORS = /[;&|\n]/;
/** Unquoted characters that run code, redirect output, or build subshells. */
const SHELL_OPERATORS = /[<>(){}]/;

/**
 * Splits a shell command into segments. Returns null when the command
 * contains syntax that can write files, substitute commands, or that this
 * scanner cannot read. Quoted text is data and is left alone, so
 * `grep "a > b"` stays readable while `cmd > out` does not.
 */
function shellSegments(command: string): string[] | null {
  const out: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (quote === "'") {
      current += ch;
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      current += ch;
      if (ch === '"') quote = null;
      else if (ch === "$" || ch === "`") return null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "`" || ch === "$") return null;
    if (SHELL_OPERATORS.test(ch)) return null;
    if (ch === "\\" && i + 1 < command.length) {
      current += ch + command[i + 1]!;
      i += 1;
      continue;
    }
    if (SHELL_SEPARATORS.test(ch)) {
      out.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (quote) return null;
  out.push(current);
  return out.map((part) => part.trim()).filter(Boolean);
}

/** The git subcommand, skipping global options and their values. */
function gitSubcommand(argv: string[]): string {
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "-C" || arg === "-c" || arg === "--git-dir" || arg === "--work-tree") {
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) continue;
    return arg;
  }
  return "";
}

/** Words of one unquoted segment; null means the quoting is malformed. */
function segmentWords(segment: string): string[] | null {
  const words: string[] = [];
  let word = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else word += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (word) words.push(word);
      word = "";
      continue;
    }
    word += ch;
  }
  if (quote) return null;
  if (word) words.push(word);
  return words;
}

/**
 * Why a plan-mode shell command may not run, or null when every segment is a
 * known read-only command. Fails closed: an interpreter, a redirect, a
 * substitution, or an unknown binary is rejected, not guessed at.
 */
function planShellRisk(command: string): string | null {
  const trimmed = command.trim();
  if (!trimmed) return null;
  const segments = shellSegments(trimmed);
  if (!segments) return "unbalanced quotes";
  if (segments.length === 0) return null;
  for (const segment of segments) {
    const words = segmentWords(segment);
    if (!words || words.length === 0) return `cannot parse: ${segment}`;
    const argv = words[0] === "env" ? words.slice(1) : words;
    const name = (argv[0] ?? "").replace(/^.*\//, "");
    if (!READ_ONLY_COMMANDS[name]) {
      return `${name || "command"} is not a read-only command in plan mode`;
    }
    if (name === "date" && argv.some((arg) => arg === "-s" || arg === "--set")) {
      return "date -s sets the clock";
    }
    const writing = argv.find(
      (arg) =>
        WRITING_FLAGS[arg.split("=")[0] ?? ""] ||
        SHORT_WRITING_FLAGS[name]?.[arg.split("=")[0] ?? ""],
    );
    if (writing) return `${name} ${writing} writes a file or runs a program`;
    if (
      name === "find" &&
      argv.some((arg) => /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/.test(arg))
    ) {
      return "find can delete, write, or execute in plan mode";
    }
    if (name === "fd" && argv.some((arg) => /^(-x|--exec|-X|--exec-batch)$/.test(arg))) {
      return "fd can execute a command in plan mode";
    }
    if (name === "git") {
      if (argv.some((arg) => arg === "-c" || arg.startsWith("--config-env"))) {
        return "git -c can run a configured program";
      }
      const sub = gitSubcommand(argv);
      if (!READ_ONLY_GIT[sub]) return `git ${sub || "(none)"} is not read-only`;
      if (sub === "branch") {
        const rest = argv.slice(argv.indexOf(sub) + 1);
        if (rest.some((arg) => /^-[a-zA-Z]*(dDmMcCf)/.test(arg) || arg === "--delete")) {
          return "git branch can delete, rename, or create branches";
        }
        if (rest.some((arg) => /^--(set|unset)-upstream|^--edit-description/.test(arg))) {
          return "git branch can change the repository configuration";
        }
        if (rest.some((arg) => !arg.startsWith("-"))) {
          return "git branch with a name changes the repository";
        }
      }
      if (sub === "grep" && argv.some((arg) => arg.startsWith("-O"))) {
        return "git grep -O runs a program";
      }
      if (sub === "remote") {
        const rest = argv.slice(argv.indexOf(sub) + 1);
        const action = rest.find((arg) => !arg.startsWith("-")) ?? "";
        if (action && action !== "show" && action !== "get-url") {
          return `git remote ${action} changes the repository config`;
        }
      }
    }
    if (name === "npm" || name === "pnpm" || name === "bun") {
      const sub = argv.find((arg, index) => index > 0 && !arg.startsWith("-")) ?? "";
      if (!READ_ONLY_RUNNERS[sub]) return `${name} ${sub || "(none)"} can change the project`;
    }
    if (name === "go") {
      const sub = argv.find((arg, index) => index > 0 && !arg.startsWith("-")) ?? "";
      if (!["test", "vet", "list", "doc", "version", "env", "build"].includes(sub)) {
        return `go ${sub || "(none)"} is not read-only`;
      }
    }
    if (name === "node") {
      const rest = argv.slice(1);
      if (!rest.some((arg) => arg === "--test" || arg === "-t")) {
        return "node runs arbitrary code; use node --test";
      }
    }
  }
  return null;
}

const DANGEROUS_BASH = [
  { re: /(^|\s)(sudo|doas|su)\b/, label: "privilege escalation" },
  // Both `-r` and `-R` recurse; `--recursive` spells it out.
  { re: /\brm\s+(-[^\s]*\s+)*-{1,2}(?:[^\s]*[rfR]|recursive)\b/, label: "recursive file removal" },
  // `-f` may come after another flag, as in `git clean -x -f`.
  { re: /\bgit\s+clean\b[^\n]*(--force\b|-[a-zA-Z]*f\b)/, label: "forced git clean" },
  { re: /\bgit\s+(reset\s+--hard|checkout\s+--|restore\s+--)/, label: "destructive git command" },
  {
    // `--mirror` and `--delete` remove remote refs, a `+refspec` forces an
    // update, and a `:refspec` deletes a remote branch.
    re: /\bgit\s+push\b[^\n]*(--(force|force-with-lease|mirror|delete)\b|\s-[a-zA-Z]*f\b|\s\+[^\s]*|\s:[^\s]+)/,
    label: "forced or deleting git push",
  },
  // `git restore .` and `git checkout .` discard every uncommitted change.
  {
    re: /\bgit\s+(checkout|restore)\s+(--\s+)?\.(\s|$)/,
    label: "discarding uncommitted changes",
  },
  { re: /\bgit\s+branch\b[^\n]*\s-[a-zA-Z]*D\b/, label: "deleting a git branch" },
  { re: /\bgit\s+stash\s+(drop|clear)\b/, label: "deleting stashed changes" },
  { re: /\b(mkfs|shutdown|reboot|halt|poweroff)\b/, label: "system power or filesystem command" },
  { re: /\bdd\s+if=/, label: "raw disk write" },
  { re: /\bchmod\s+-R|\bchown\s+-R/, label: "recursive permission change" },
  { re: /\b(curl|wget)\b[^|]*\|\s*(sh|bash|zsh)\b/, label: "remote script execution" },
  // Short forms are the common spellings: `npm i`, `npm ci`, `pnpm rm`.
  {
    re: /\b(npm|pnpm|yarn|bun)\s+(i|ci|install|add|remove|rm|uninstall|un|link|dlx|create|publish)\b/,
    label: "package installation or publish",
  },
  // A bare `yarn` installs the project dependencies.
  { re: /(^|[;&|]\s*)yarn(\s|$)/, label: "package installation" },
  // A package runner downloads and runs a package that is not installed.
  { re: /\b(npx|pnpx|bunx)\s/, label: "package execution" },
  {
    re: /\b(pip|pip3)\s+install|\bbrew\s+(install|upgrade)|\bcargo\s+(install|add)/,
    label: "package installation",
  },
  { re: /:\s*\(\s*\)\s*\{/, label: "shell fork bomb" },
];

const SENSITIVE =
  /(^|\/)(\.env(\..*)?|id_rsa|id_ed25519|\.npmrc|\.pypirc|credentials|secrets|auth\.json|\.git\/config)$/i;

// SENSITIVE without the words that are also ordinary prose. A bare token must
// match one of these names to count as a sensitive file.
const SENSITIVE_NAME = /^(\.env(\..*)?|id_rsa|id_ed25519|\.npmrc|\.pypirc|auth\.json)$/i;

// Paths whose writes change what a tool, a shell, or the agent loads later.
const PROTECTED_WRITE =
  /(^|\/)(\.git|\.pi|\.agents|\.claude|\.codex|\.ssh|\.aws)(\/|$)|(^|\/)\.config\/(pis|fish)(\/|$)|(^|\/)(\.bashrc|\.bash_profile|\.zshrc|\.profile)(\/|$)/i;
// Paths that hold credentials or agent configuration. Reads ask; ordinary
// files outside the workspace do not, so a skill or a log stays readable.
const PROTECTED_READ = /(^|\/)(\.ssh|\.aws)(\/|$)|(^|\/)\.config\/pis(\/|$)/i;

type ApprovalContext = {
  hasUI: boolean;
  ui: {
    select(title: string, options: string[]): Promise<string | undefined>;
    notify(message: string, level: string): void;
  };
};

type RuleAction = "allow" | "ask" | "deny";

type Rule = {
  action: RuleAction;
  tool: string;
  match: string;
  commandRe?: RegExp;
  pathFullRe?: RegExp;
  pathBaseRe?: RegExp;
};

const MATCH_TOOLS = new Set([
  "bash",
  "powershell",
  "read",
  "write",
  "edit",
  "multi_edit",
  "grep",
  "find",
  "glob",
  "ls",
]);
const MAX_RULES = 200;

const expandPath = (p: string) =>
  p
    .replace(/^\$\{HOME\}/, homedir())
    .replace(/^\$HOME/, homedir())
    .replace(/^~(?=$|\/)/, homedir());

const resolvePath = (p: string) => resolve(WORKSPACE, expandPath(p)).replace(/\\/g, "/");

const insideWorkspace = (p: string) => {
  const full = resolve(WORKSPACE, expandPath(p));
  const rel = relative(WORKSPACE, full);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/** Turn a rule pattern into an anchored regular expression. */
function globToRegExp(glob: string, pathMode: boolean): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]!;
    if (ch === "*") {
      if (pathMode && glob[i + 1] === "*") {
        out += ".*";
        i += 1;
      } else {
        out += pathMode ? "[^/]*" : ".*";
      }
    } else if (ch === "?") {
      out += pathMode ? "[^/]" : ".";
    } else {
      out += ch.replace(/[\\^$+?.()|{}[\]]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

/** A path rule without a slash matches a basename; other rules match a path. */
function pathRegexes(match: string): { full?: RegExp; base?: RegExp } {
  const pattern = match.replace(/\\/g, "/");
  if (!pattern.includes("/")) {
    const base = globToRegExp(pattern, true);
    return { base };
  }
  let full = pattern;
  if (full.startsWith("~")) {
    full = homedir().replace(/\\/g, "/") + full.slice(1);
  } else if (!full.startsWith("/") && !full.startsWith("**")) {
    full = resolvePath(full);
  }
  return { full: globToRegExp(full, true) };
}

function parseRules(text: string): Rule[] {
  const out: Rule[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parsed = /^(allow|ask|deny)[ \t]+([A-Za-z0-9_.:-]+|\*)(?:\((.*)\))?$/.exec(line);
    if (!parsed) continue;
    const action = parsed[1] as RuleAction;
    const tool = parsed[2]!;
    const match = (parsed[3] ?? "").trim();
    if (line.includes("(") && !match) continue;
    if (tool === "*" && match) continue;
    if (match && !MATCH_TOOLS.has(tool)) continue;
    const rule: Rule = { action, tool, match };
    if (match) {
      if (tool === "bash" || tool === "powershell") {
        rule.commandRe = globToRegExp(match.replace(/\\/g, "/"), false);
      } else {
        const { full, base } = pathRegexes(match);
        rule.pathFullRe = full;
        rule.pathBaseRe = base;
      }
    }
    out.push(rule);
    if (out.length >= MAX_RULES) break;
  }
  return out;
}

const ruleString = (rule: Rule) =>
  rule.match ? `${rule.action} ${rule.tool}(${rule.match})` : `${rule.action} ${rule.tool}`;

const toolCommand = (name: string, input: Record<string, unknown>) =>
  (name === "bash" || name === "powershell") && typeof input.command === "string"
    ? input.command
    : "";

const toolPath = (input: Record<string, unknown>) => {
  if (typeof input.path === "string") return input.path;
  if (typeof input.file_path === "string") return input.file_path;
  return "";
};

const grantKey = (toolName: string, input: Record<string, unknown>) => {
  const command = toolCommand(toolName, input);
  if (command) return `${toolName}\u0000${command}`;
  const path = toolPath(input);
  if (path) return `${toolName}\u0000${resolvePath(path)}`;
  return `${toolName}\u0000${JSON.stringify(input)}`;
};

function pathMatchesRule(rule: Rule, path: string): boolean {
  const full = resolvePath(path);
  if (rule.pathBaseRe) {
    const base = full.slice(full.lastIndexOf("/") + 1);
    return rule.pathBaseRe.test(base);
  }
  return rule.pathFullRe?.test(full) ?? false;
}

function ruleDecision(
  name: string,
  input: Record<string, unknown>,
): { action: RuleAction; rule: Rule } | null {
  const command = toolCommand(name, input);
  const path = toolPath(input);
  for (const action of ["deny", "ask", "allow"] as const) {
    for (const rule of RULES) {
      if (rule.action !== action) continue;
      if (rule.tool !== "*" && rule.tool !== name) continue;
      if (rule.match) {
        if (rule.commandRe) {
          if (!command || !rule.commandRe.test(command)) continue;
        } else if (!path || !pathMatchesRule(rule, path)) {
          continue;
        }
      }
      return { action, rule };
    }
  }
  return null;
}

function readGrantKeys(path: string): Set<string> {
  const out = new Set<string>();
  if (!path) return out;
  try {
    const text = readFileSync(path, "utf8");
    for (const line of text.split("\n")) {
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
  if (!GRANTS_FILE) return false;
  const command = toolCommand(name, input);
  const path = toolPath(input);
  if (!command && !path) return false;
  const record = command ? { tool: name, command } : { tool: name, path: resolvePath(path) };
  mkdirSync(dirname(GRANTS_FILE), { recursive: true });
  appendFileSync(GRANTS_FILE, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
  return true;
}

const RULES = parseRules(RULES_TEXT);
const persistentGrants = readGrantKeys(GRANTS_FILE);

// Inline code and script files can do anything. PiS asks before it runs them.
const INTERPRETER_INLINE =
  /\b(python[0-9.]*|node|deno|bun|ruby|perl|php|sh|bash|zsh|fish|pwsh|powershell)\b[^\n]*\s(?:-c|-e|--eval|-Command|-EncodedCommand)\b/i;
const SCRIPT_INTERPRETER = /\b(sh|bash|zsh|fish)\s+(?!--)[^\s-][^\n]*/;
const SCRIPT_RUNTIME = /\b(python[0-9.]*|node|deno|ruby|perl|php)\s+(?!--)[^\s-][^\n]*/;
const EVAL_COMMAND = /(^|[;&|]\s*)eval\s/;
const FIND_ACTION = /\bfind\b[^\n]*\s-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)\b/;
const FD_ACTION = /\bfd\b[^\n]*\s(-x|--exec|-X|--exec-batch)\b/;
const REDIRECT_TARGET = /(?:^|\s)(?:\d?>>?|&>)\s*([^\s;|&]+)/g;
const TEE_TARGET = /\btee\b(?:\s+-\S+)*\s+([^\s;|&]+)/;
export default function (pi: ExtensionAPI) {
  let plan = false;
  let goal = "";
  let savedTools: string[] | null = null;
  const grants = new Set<string>();

  const pathRisk = (p: string, mode: "read" | "write" | "search") => {
    if (!p) return null;
    const full = resolve(WORKSPACE, expandPath(p));
    if (SENSITIVE.test(full)) return "path looks sensitive (credentials or secrets)";
    if (mode === "read" || mode === "search") {
      if (PROTECTED_READ.test(full))
        return "path is protected (credentials or agent configuration)";
      if (mode === "search" && !insideWorkspace(p)) return "search reaches outside the workspace";
      return null;
    }
    if (PROTECTED_WRITE.test(full)) return "path is protected (repository or agent configuration)";
    if (!insideWorkspace(p)) return "path is outside the workspace";
    return null;
  };

  const shellWriteRisk = (target: string) => {
    const clean = target.replace(/^['"]|['"]$/g, "");
    if (!clean || clean.startsWith("&") || clean.startsWith("/dev/")) return null;
    return pathRisk(clean, "write");
  };

  const bashRisk = (command: string) => {
    if (!command.trim()) return null;
    if (INTERPRETER_INLINE.test(command)) return "inline interpreter code can do anything";
    if (SCRIPT_INTERPRETER.test(command) || SCRIPT_RUNTIME.test(command)) {
      return "script interpreter runs arbitrary code";
    }
    if (EVAL_COMMAND.test(command)) return "eval runs a constructed command";
    if (/\$\(|`/.test(command)) return "shell command substitution can run hidden commands";
    if (FIND_ACTION.test(command)) return "find can delete or execute";
    if (FD_ACTION.test(command)) return "fd can execute a command";
    if (/\bgit\s+(-c|--config-env)\b/.test(command)) {
      return "git config override can run a program";
    }
    for (const rule of DANGEROUS_BASH) {
      if (rule.re.test(command)) return `destructive shell command: ${rule.label}`;
    }
    if (/\bdd\b[^\n]*\bof=/.test(command)) return "raw disk write";
    const tee = TEE_TARGET.exec(command);
    if (tee) {
      const risk = shellWriteRisk(tee[1] ?? "");
      if (risk) return `tee writes a file: ${risk}`;
    }
    for (const match of command.matchAll(REDIRECT_TARGET)) {
      const risk = shellWriteRisk(match[1] ?? "");
      if (risk) return `redirect writes a file: ${risk}`;
    }
    for (const raw of command.match(/(?:^|\s)([^\s;|&()<>]+)/g) ?? []) {
      let token = raw.trim().replace(/^['"]|['"]$/g, "");
      if (!token || token.includes("://")) continue;
      if (token.startsWith("-")) {
        const equals = token.indexOf("=");
        if (equals < 0) continue;
        token = token.slice(equals + 1);
      }
      if (!token) continue;
      const full = resolve(WORKSPACE, expandPath(token));
      const looksLikePath = token.includes("/") || token.startsWith(".") || token.startsWith("~");
      if (!looksLikePath) {
        // A bare word is prose until it names a sensitive file: `cat id_rsa`
        // asks, while a commit message that says "secrets" does not.
        if (SENSITIVE_NAME.test(token)) return `command touches a sensitive file: ${token}`;
        continue;
      }
      if (SENSITIVE.test(full)) return `command touches a sensitive file: ${token}`;
      if (PROTECTED_WRITE.test(full) || PROTECTED_READ.test(full)) {
        return `command touches a protected path: ${token}`;
      }
      if (!insideWorkspace(token)) return `command reaches outside the workspace: ${token}`;
    }
    return null;
  };

  const promptApproval = async (
    ctx: ApprovalContext,
    name: string,
    input: Record<string, unknown>,
    reason: string,
    grant: boolean,
    persist: boolean,
  ) => {
    if (!ctx.hasUI) {
      return { block: true, reason: `Approval required (${reason}), but no UI is available.` };
    }
    const command = toolCommand(name, input);
    const path = toolPath(input);
    const detail = [command && `$ ${command}`, path && `path: ${path}`, `risk: ${reason}`]
      .filter(Boolean)
      .join("\n");
    const title = [`Allow ${name}?`, detail].filter(Boolean).join("\n\n");
    const options = ["Allow once"];
    if (grant) options.push("Allow for this session");
    const canPersist = persist && Boolean(GRANTS_FILE) && Boolean(command || path);
    if (canPersist) options.push("Always allow");
    options.push("Deny");
    const choice = await ctx.ui.select(title, options);
    if (choice === "Allow once") return;
    if (choice === "Allow for this session" && grant) {
      grants.add(grantKey(name, input));
      return;
    }
    if (choice === "Always allow" && canPersist) {
      try {
        if (saveGrant(name, input)) {
          persistentGrants.add(grantKey(name, input));
          return;
        }
      } catch {
        // Fall through to a session grant and tell the user.
      }
      ctx.ui.notify("Could not save the rule. The call is allowed for this session.", "warning");
      grants.add(grantKey(name, input));
      return;
    }
    return { block: true, reason: "Denied by the user." };
  };

  const isPlanFile = (p: string) => {
    if (!p) return false;
    return resolve(WORKSPACE, expandPath(p)) === PLAN_FILE;
  };

  const planInstructions = () => PLAN_INSTRUCTIONS.replace("{PLAN_FILE}", PLAN_FILE);

  // record is false when the value comes from an existing entry: writing it
  // again would add a duplicate entry on every resume.
  const setGoal = (objective: string, ctx: UiContext, record = true) => {
    goal = objective.trim().slice(0, GOAL_MAX_CHARS);
    ctx.ui.setStatus(GOAL_STATUS, goal || undefined);
    if (record) pi.appendEntry("pis-goal", { goal });
    if (record && goal) ctx.ui.notify("Goal set.", "info");
  };

  const goalInstructions = () => GOAL_INSTRUCTIONS.replace("{GOAL}", goal);

  const setPlan = (on: boolean, ctx: any, record = true) => {
    if (on === plan) {
      ctx.ui.setStatus(PLAN_STATUS, on ? "plan" : undefined);
      return;
    }
    if (on) {
      savedTools = pi.getActiveTools() ?? [];
      const next = savedTools.filter(
        (name) => PLAN_TOOLS.has(name) || (isSurfaceTool(name) && isReadOnlySurfaceTool(name)),
      );
      pi.setActiveTools(next);
      plan = true;
      ctx.ui.setStatus(PLAN_STATUS, "plan");
      if (record) ctx.ui.notify("Plan mode on. Mutating tools are blocked.", "info");
    } else {
      if (savedTools) pi.setActiveTools(savedTools);
      savedTools = null;
      plan = false;
      ctx.ui.setStatus(PLAN_STATUS, undefined);
      if (record) ctx.ui.notify("Plan mode off.", "info");
    }
    if (record) pi.appendEntry("pis-plan", { plan });
  };

  pi.registerTool({
    name: COMPLETE_TOOL,
    label: "Complete plan",
    description:
      "Record the decision-ready plan. Call alone, as the last action, when the plan is complete. Never call it for exploration or a partial draft.",
    promptSnippet: "Complete the plan once it is decision-ready",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        plan: {
          type: "string",
          description: "The complete Markdown plan. Omit when the plan file already holds it.",
        },
      },
    },
    execute: async (_toolCallId: string, params: Record<string, unknown>) => {
      if (!plan) {
        return {
          content: [
            { type: "text", text: "Plan mode is not active. Turn it on to complete a plan." },
          ],
        };
      }
      const raw = typeof params?.plan === "string" ? params.plan : "";
      const body = raw.trim();
      if (!body) {
        return {
          content: [{ type: "text", text: `Write the complete plan to ${PLAN_FILE} first.` }],
        };
      }
      if (body.length > PLAN_MAX_CHARS) {
        return {
          content: [{ type: "text", text: `The plan exceeds ${PLAN_MAX_CHARS} characters.` }],
        };
      }
      pi.appendEntry("pis-plan-ready", { plan: body });
      return {
        content: [{ type: "text", text: "Plan recorded. PiS asks the user to approve it." }],
        details: { plan: body },
        terminate: true,
      };
    },
  });

  pi.registerCommand("pis-navigate", {
    description: "Internal: move within the session tree (used by PiS)",
    handler: async (args: string, ctx: any) => {
      const [targetId, mode] = args.trim().split(/\s+/);
      if (!targetId) {
        ctx.ui.notify("pis-navigate: missing entry id", "error");
        return;
      }
      await ctx.waitForIdle?.();
      const result = await ctx.navigateTree(targetId, { summarize: mode === "summarize" });
      if (result?.cancelled) ctx.ui.notify("Tree navigation was cancelled", "warning");
    },
  });

  pi.registerCommand("pis-plan", {
    description: "Turn read-only plan mode on or off (used by PiS)",
    handler: async (args: string, ctx: any) => {
      const next = args.trim().toLowerCase();
      await ctx.waitForIdle?.();
      if (next === "on") setPlan(true, ctx);
      else if (next === "off") setPlan(false, ctx);
      else ctx.ui.notify("Usage: /pis-plan on|off", "error");
    },
  });

  pi.registerCommand("pis-goal", {
    description: "Set or clear the session goal (used by PiS)",
    handler: async (args: string, ctx: unknown) => {
      const context = ctx as UiContext & { waitForIdle?: () => Promise<void> };
      await context.waitForIdle?.();
      const text = args.trim();
      if (!text || text === "status") {
        context.ui.notify(goal ? `Goal: ${goal}` : "No goal is set.", "info");
        return;
      }
      if (text === "clear") {
        setGoal("", context);
        context.ui.notify("Goal cleared.", "info");
        return;
      }
      setGoal(text.startsWith("set ") ? text.slice(4) : text, context);
    },
  });

  pi.on("session_start", (_event: any, ctx: any) => {
    ctx.ui.setStatus(GUARD_STATUS, POLICY === "off" ? undefined : POLICY);
    const entries = ctx.sessionManager?.getBranch?.() ?? [];
    const last = [...entries]
      .reverse()
      .find((entry: any) => entry?.type === "custom" && entry?.customType === "pis-plan");
    if (last?.data?.plan) setPlan(true, ctx, false);
    const lastGoal = [...entries]
      .reverse()
      .find((entry: any) => entry?.type === "custom" && entry?.customType === "pis-goal");
    if (lastGoal?.data?.goal) setGoal(lastGoal.data.goal, ctx, false);
  });

  pi.on("before_agent_start", (event: any) => {
    if (!plan && !goal) return;
    const sections: Record<string, string> = {};
    if (plan) sections["pis-plan"] = planInstructions();
    if (goal) sections["pis-goal"] = goalInstructions();
    const options = event.systemPromptOptions;
    if (options?.sections && typeof options.sections === "object") {
      options.sections = { ...options.sections, ...sections };
      return;
    }
    const block = Object.entries(sections)
      .map(([key, text]) => `<${key}>\n${text}\n</${key}>`)
      .join("\n\n");
    return {
      systemPrompt: `${event.systemPrompt}\n\n${block}`,
    };
  });

  pi.on("tool_call", async (event: any, ctx: any) => {
    const name = String(event.toolName ?? "");
    const input = (event.input ?? {}) as Record<string, unknown>;
    if (plan) {
      if (name === "bash" || name === "powershell") {
        const command = typeof input.command === "string" ? input.command : "";
        const risk = name === "powershell" ? planPowerShellRisk(command) : planShellRisk(command);
        if (risk) {
          return {
            block: true,
            reason: `Plan mode: ${risk}. Explore with read-only commands, or turn plan mode off.`,
          };
        }
      } else if (name === "edit" || name === "write" || name === "multi_edit") {
        const path = toolPath(input);
        if (!isPlanFile(path)) {
          return {
            block: true,
            reason: `Plan mode: the only writable file is ${PLAN_FILE}. Keep the plan there, or turn plan mode off.`,
          };
        }
      } else if (name === COMPLETE_TOOL) {
        return;
      } else if (isSurfaceTool(name) && !isReadOnlySurfaceTool(name)) {
        return {
          block: true,
          reason: `Plan mode: ${name} can change the desktop or a browser. Observe only, or turn plan mode off.`,
        };
      }
    }

    if (POLICY === "off") return;
    const key = grantKey(name, input);
    const decision = ruleDecision(name, input);
    if (decision?.action === "deny") {
      return {
        block: true,
        reason: `Denied by a permission rule: ${ruleString(decision.rule)}.`,
      };
    }
    if (decision?.action === "ask") {
      return promptApproval(
        ctx,
        name,
        input,
        `permission rule ${ruleString(decision.rule)} requires approval`,
        false,
        false,
      );
    }
    if (decision?.action === "allow") return;
    if (grants.has(key) || persistentGrants.has(key)) return;
    if (POLICY === "allow") return;

    let reason: string | null = null;
    if (POLICY === "ask") {
      reason = "approval policy asks for every tool call";
    } else if (name === "bash" || name === "powershell") {
      reason = bashRisk(toolCommand(name, input));
    } else if (name === "edit" || name === "write" || name === "multi_edit") {
      reason = pathRisk(toolPath(input), "write");
    } else if (name === "read" || name === "ls") {
      reason = pathRisk(toolPath(input), "read");
    } else if (name === "grep" || name === "find" || name === "glob") {
      reason = pathRisk(toolPath(input), "search");
    } else if (isSurfaceTool(name)) {
      if (!isReadOnlySurfaceTool(name)) reason = "tool can change the desktop or a browser";
    } else if (!["read", "grep", "find", "ls", "todo", "ask_user_question"].includes(name)) {
      if (/delete|remove|write|edit|exec|deploy|publish|shell|bash/i.test(name)) {
        reason = "tool may modify the environment";
      }
    }
    if (!reason) return;
    return promptApproval(ctx, name, input, reason, true, true);
  });
}

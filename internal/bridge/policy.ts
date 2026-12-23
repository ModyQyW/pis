// Desktop and browser control come from installed packages, not from PiS.
// The names below are the tool surfaces of the known packages; PiS gates
// their mutating calls so plan mode stays read-only and smart approvals ask
// before a screen or browser changes.
const SURFACE_COMPUTER_PREFIX = /^computer_/;
const SURFACE_BROWSER_PREFIX = /^(?:browser_|chrome_)/;
const SURFACE_COMPUTER_NAMES =
  /^(?:find_roots|observe_ui|search_ui|expand_ui|inspect_ui|read_text|wait_for|act_ui|desktop_screenshot|desktop_input)$/;
const SURFACE_BROWSER_NAMES = /^(?:launch_browser|navigate_browser|evaluate_browser)$/;
const SURFACE_READ_ONLY =
  /^(find_roots|observe_ui|search_ui|expand_ui|inspect_ui|read_text|wait_for|chrome_see|chrome_vision|computer_use_verify_state|computer_use_check_for_update)$|^(computer_use_(list|get)_|browser_(list|get)_|browser_(status|doctor|take_snapshot|take_screenshot|wait_for|analyze_screenshot)$)/;

/** Reports whether a tool drives the desktop or a browser. */
export function surfaceKind(name: string): "computer" | "browser" | null {
  if (SURFACE_BROWSER_PREFIX.test(name) || SURFACE_BROWSER_NAMES.test(name)) {
    return "browser";
  }
  if (SURFACE_COMPUTER_PREFIX.test(name) || SURFACE_COMPUTER_NAMES.test(name)) {
    return "computer";
  }
  return null;
}

export const isSurfaceTool = (name: string) => surfaceKind(name) !== null;

export const isReadOnlySurfaceTool = (name: string) => SURFACE_READ_ONLY.test(name);

export const PLAN_STATUS = "pis:plan";
export const GUARD_STATUS = "pis:guard";
export const REVIEW_STATUS = "pis:review";
export const COMPLETE_TOOL = "plan_mode_complete";
export const REVIEW_TOOL = "review_complete";

// Plan mode keeps the tools that can explore, plus the plan file writer. The
// tool_call hook still limits write/edit/multi_edit to PLAN_FILE.
const PLAN_TOOLS: Record<string, true> = {
  [COMPLETE_TOOL]: true,
  read: true,
  grep: true,
  find: true,
  ls: true,
  todo: true,
  ask_user_question: true,
  bash: true,
  powershell: true,
  write: true,
  edit: true,
  multi_edit: true,
  pis_conflicts: true,
  pis_notebook: true,
  pis_ast_edit: true,
  pis_archive: true,
  pis_sqlite: true,
  pis_web_fetch: true,
  pis_web_search: true,
  pis_read_document: true,
  pis_lsp_definition: true,
  pis_lsp_references: true,
  pis_lsp_diagnostics: true,
  pis_memory_search: true,
  pis_debug: true,
};

export const isPlanTool = (name: string) => Object.hasOwn(PLAN_TOOLS, name);

// Review mode is stricter than plan mode: the plan file is not writable and
// the only new tool is the verdict writer.
const REVIEW_TOOLS: Record<string, true> = {
  [REVIEW_TOOL]: true,
  read: true,
  grep: true,
  find: true,
  ls: true,
  todo: true,
  ask_user_question: true,
  bash: true,
  powershell: true,
  pis_lsp_definition: true,
  pis_lsp_references: true,
  pis_lsp_diagnostics: true,
  pis_memory_search: true,
  pis_debug: true,
  pis_conflicts: true,
  pis_notebook: true,
  pis_ast_edit: true,
  pis_archive: true,
  pis_sqlite: true,
  pis_web_fetch: true,
  pis_web_search: true,
  pis_read_document: true,
};

export const isReviewTool = (name: string) => Object.hasOwn(REVIEW_TOOLS, name);

export const PLAN_INSTRUCTIONS = `Plan mode is active.

- Do not modify files, run mutating commands, or change repository state.
- Inspect the code with read/grep/find/ls and read-only shell commands.
- Keep a Markdown plan in the plan file; edit it as the plan develops.
- Withhold plan_mode_complete until the plan is decision-ready.
- After plan_mode_complete, stop. The user approves the plan before any implementation.

Plan file: {PLAN_FILE}`;

export const REVIEW_INSTRUCTIONS = `Review mode is active.

- Review the change under discussion; do not edit files, run mutating commands, or change repository state.
- Report only bugs this change introduces or leaves in the changed lines. Do not list pre-existing problems, style preferences, or speculative hardening.
- Ignore generated, vendored, lock, snapshot, and minified files unless the change is hand-written source with a security bug. Skip paths such as package-lock.json, yarn.lock, pnpm-lock.yaml, go.sum, Cargo.lock, *.min.js, dist/, build/, vendor/, node_modules/, and snapshots.
- Tie every finding to a path and a line in the change. If a line is unchanged, omit the finding.
- Give every finding a priority: P0 for a critical outage or data loss, P1 for a serious bug, P2 for a normal bug, and P3 for a minor issue. Give a confidence: high, medium, or low.
- Use read, grep, find, ls, and read-only shell commands to verify a claim before reporting it.
- When the review is complete, call review_complete once with a verdict, a short summary, and the findings. Then stop.

Verdicts: approve means no blocking bug; comment means a fix is optional; request_changes means the change has a bug or a missing test that must be fixed.`;

export function isNoisePath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/").toLowerCase();
  if (
    /(^|\/)(node_modules|vendor|dist|build|coverage|snapshots?|__snapshots__)(\/|$)/.test(
      normalized,
    )
  ) {
    return true;
  }
  const base = normalized.slice(normalized.lastIndexOf("/") + 1);
  return (
    /^(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|go\.sum|cargo\.lock|poetry\.lock|composer\.lock|gemfile\.lock)$/.test(
      base,
    ) ||
    /\.min\.(js|css)$/.test(base) ||
    /\.(snap|map)$/.test(base)
  );
}

export function isMutatingExtra(name: string, input: Record<string, unknown>): boolean {
  const action = typeof input.action === "string" ? input.action : "list";
  if (name === "pis_conflicts") return action === "resolve";
  if (name === "pis_notebook") return action === "edit" || action === "insert";
  if (name === "pis_ast_edit") return input.apply === true;
  return false;
}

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
  // grep -o prints only the match; go -o, sort -o, and tree -o write a file.
  go: { "-o": true },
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

/** Reports whether a git global option sets config for the command. */
function gitConfigOverride(argv: string[]): boolean {
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--") return false;
    if (arg.startsWith("-c") || arg === "--config-env" || arg.startsWith("--config-env=")) {
      return true;
    }
    if (arg === "-C" || arg === "--git-dir" || arg === "--work-tree" || arg === "--namespace") {
      i += 1;
      continue;
    }
    if (!arg.startsWith("-")) return false;
  }
  return false;
}

/** Why a git command may not run in plan mode, or null. */
function planGitRisk(argv: string[]): string | null {
  if (gitConfigOverride(argv)) {
    return "git -c can run a configured program";
  }
  const { index: subIndex, name: sub } = gitSubcommandAt(argv);
  if (!READ_ONLY_GIT[sub]) return `git ${sub || "(none)"} is not read-only`;
  if (sub === "branch") {
    const rest = argv.slice(subIndex + 1);
    if (
      rest.some(
        (arg) => /^-[a-zA-Z]*[dDmMcCf]/.test(arg) || /^--(delete|move|copy|force)$/.test(arg),
      )
    ) {
      return "git branch can delete, rename, or create branches";
    }
    if (
      rest.some(
        (arg) =>
          /^-[a-zA-Z]*u/.test(arg) || /^--(set|unset)-upstream|^--edit-description/.test(arg),
      )
    ) {
      return "git branch can change the repository configuration";
    }
    const listQuery = rest.includes("--list");
    const valueOptions = new Set([
      "--contains",
      "--merged",
      "--no-merged",
      "--points-at",
      "--format",
      "--sort",
    ]);
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i]!;
      if (valueOptions.has(arg)) {
        i += 1;
        continue;
      }
      if (arg.startsWith("-")) continue;
      if (listQuery) continue;
      return "git branch with a name changes the repository";
    }
  }
  if (sub === "grep" && argv.some((arg) => arg.startsWith("-O"))) {
    return "git grep -O runs a program";
  }
  if (sub === "remote") {
    const rest = argv.slice(subIndex + 1);
    const action = rest.find((arg) => !arg.startsWith("-")) ?? "";
    if (action && action !== "show" && action !== "get-url") {
      return `git remote ${action} changes the repository config`;
    }
  }
  return null;
}

/** Why a PowerShell command may not run in plan mode, or null. */
export function planPowerShellRisk(command: string): string | null {
  const trimmed = command.trim();
  if (!trimmed) return null;
  if (/[`$(){}<>@#]/.test(trimmed)) return "PowerShell syntax can substitute or redirect";
  for (const segment of trimmed.split(POWERSHELL_SEPARATORS)) {
    const words = segment.trim().split(/\s+/).filter(Boolean);
    const name = (words[0] ?? "").toLowerCase();
    if (!name) continue;
    if (!READ_ONLY_POWERSHELL[name] && name !== "git") {
      return `${words[0]} is not a read-only command in plan mode`;
    }
    const writing = words.slice(1).find((arg) => {
      const flag = arg.split("=")[0] ?? "";
      return WRITING_FLAGS[flag] || SHORT_WRITING_FLAGS[name]?.[flag];
    });
    if (writing) return `${name} ${writing} writes a file or runs a program`;
    if (name === "git") {
      const risk = planGitRisk(words);
      if (risk) return risk;
    }
  }
  return null;
}

const SHELL_SEPARATORS = /[;&|\n]/;
/** Unquoted characters that run code, redirect output, or build subshells. */
const SHELL_OPERATORS = /[<>(){}]/;

/**
 * Splits a shell command into segments. Returns a rejection reason when the
 * command contains shell substitution, redirects, subshells, or unbalanced
 * quotes. Quoted text stays data, so `grep "a > b"` stays allowed while
 * `cmd > out` does not.
 */
function shellSegments(command: string): { segments: string[] } | { reason: string } {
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
      else if (ch === "$" || ch === "`") {
        return { reason: "shell substitution is not allowed in plan mode" };
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "`" || ch === "$") {
      return { reason: "shell substitution is not allowed in plan mode" };
    }
    if (SHELL_OPERATORS.test(ch)) {
      return { reason: "shell redirects and subshells are not allowed in plan mode" };
    }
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
  if (quote) return { reason: "unbalanced quotes" };
  out.push(current);
  return { segments: out.map((part) => part.trim()).filter(Boolean) };
}

/** Splits a shell command into top-level segments separated by ;, &, |, or newlines. */
export function splitShellSegments(command: string): string[] {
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
      if (ch === "\\" && i + 1 < command.length) {
        current += command[i + 1]!;
        i += 1;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < command.length) {
      current += ch + command[i + 1]!;
      i += 1;
      continue;
    }
    if (SHELL_SEPARATORS.test(ch)) {
      const prev = command[i - 1] ?? "";
      const next = command[i + 1] ?? "";
      // Keep file-descriptor and combined redirections (2>&1, <&0, &>file) in one segment.
      if (ch === "&" && (prev === ">" || prev === "<" || next === ">")) {
        current += ch;
        continue;
      }
      if (current.trim()) out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** Reports whether the command uses unquoted ANSI-C quoting ($'...'). */
export function hasAnsiCQuoting(command: string): boolean {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < command.length) {
        i += 1;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === "\\" && i + 1 < command.length) {
      i += 1;
      continue;
    }
    if (ch === "$" && command[i + 1] === "'") return true;
    if (ch === "'" || ch === '"') quote = ch;
  }
  return false;
}

/** Returns the index and name of the git subcommand, skipping global options. */
function gitSubcommandAt(argv: string[]): { index: number; name: string } {
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (
      arg === "-C" ||
      arg === "-c" ||
      arg === "--git-dir" ||
      arg === "--work-tree" ||
      arg === "--namespace" ||
      arg === "--config-env"
    ) {
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) continue;
    return { index: i, name: arg };
  }
  return { index: -1, name: "" };
}

/** Removes shell redirection tokens from a segment's word list before command parsing. */
function stripRedirectionWords(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    if (/^(?:\d*(?:>>?|<>|<|>&|<&)|&>>?)$/.test(word)) {
      i += 1;
      continue;
    }
    if (/^(?:\d*(?:>>?|<>|<|>&|<&)|&>>?)/.test(word)) {
      continue;
    }
    out.push(word);
  }
  return out;
}

/** Checks parsed git invocations so global options like -C or --no-pager cannot bypass destructive rules. */
function gitDangerousRisk(command: string): string | null {
  for (const segment of splitShellSegments(command)) {
    const rawWords = segmentWords(segment);
    if (!rawWords || rawWords.length === 0) continue;
    const words = stripRedirectionWords(rawWords);
    if (words.length === 0) continue;
    let start = 0;
    while (start < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[start]!)) start += 1;
    if (words[start] === "env") start += 1;
    while (start < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[start]!)) start += 1;
    const argv = words.slice(start);
    const bin = (argv[0] ?? "").replace(/^.*\//, "");
    if (bin !== "git") continue;
    const { index, name: sub } = gitSubcommandAt(argv);
    if (index < 0) continue;
    const rest = argv.slice(index + 1);
    if (sub === "clean") {
      if (rest.some((arg) => arg === "--force" || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(arg))) {
        return "forced git clean";
      }
    }
    if (sub === "reset" && rest.includes("--hard")) {
      return "destructive git command";
    }
    if (sub === "restore") {
      return "destructive git command";
    }
    if (sub === "checkout") {
      if (rest.includes("--")) return "destructive git command";
      if (rest.some((arg) => arg === "--force" || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(arg))) {
        return "discarding uncommitted changes";
      }
      if (rest.includes(".")) return "discarding uncommitted changes";
    }
    if (sub === "push") {
      if (
        rest.some(
          (arg) =>
            /^--(force|force-with-lease|mirror|delete)(=|$)/.test(arg) ||
            /^-[a-zA-Z]*f[a-zA-Z]*$/.test(arg) ||
            arg.startsWith("+") ||
            (arg.startsWith(":") && arg.length > 1),
        )
      ) {
        return "forced or deleting git push";
      }
    }
    if (sub === "branch") {
      if (rest.some((arg) => arg === "--delete" || /^-[a-zA-Z]*[dD][a-zA-Z]*$/.test(arg))) {
        return "deleting a git branch";
      }
    }
    if (sub === "stash" && (rest[0] === "drop" || rest[0] === "clear")) {
      return "deleting stashed changes";
    }
  }
  return null;
}

/** Words of one unquoted segment; null means the quoting is malformed. */
function segmentWords(segment: string): string[] | null {
  const words: string[] = [];
  let word = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!;
    if (quote === "'") {
      if (ch === "'") quote = null;
      else word += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = null;
        continue;
      }
      if (ch === "\\" && i + 1 < segment.length) {
        i += 1;
        if (segment[i] !== "\n") word += segment[i];
        continue;
      }
      word += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "\\" && i + 1 < segment.length) {
      i += 1;
      if (segment[i] !== "\n") word += segment[i];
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

/** Text the shell executes with quotes and escapes resolved for pattern checks. */
export function shellPatternText(command: string): string {
  let out = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (quote === "'") {
      if (ch === "'") quote = null;
      else out += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = null;
        continue;
      }
      if (ch === "\\" && i + 1 < command.length) {
        i += 1;
        if (command[i] !== "\n") out += command[i];
        continue;
      }
      out += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "\\" && i + 1 < command.length) {
      i += 1;
      if (command[i] !== "\n") out += command[i];
      continue;
    }
    out += ch;
  }
  return out;
}

/** The go subcommand, skipping the global -C option and its value. */
function goSubcommand(argv: string[]): { name: string; index: number } {
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "-C") {
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) continue;
    return { name: arg, index: i };
  }
  return { name: "", index: -1 };
}

/** Flags that write a file, run a program, or change user configuration. */
function writingFlagRisk(name: string, argv: string[]): string | null {
  const shortWriting = SHORT_WRITING_FLAGS[name] ?? {};
  const shortWritingLetters = Object.keys(shortWriting).map((flag) => flag.slice(1));
  for (const arg of argv) {
    if (name === "date" && (/^--set(?:=|$)/.test(arg) || /^-(?:[uR]+)?s/.test(arg))) {
      return "date -s sets the clock";
    }
    const flag = arg.split("=")[0] ?? "";
    const attachedShort =
      !arg.startsWith("--") &&
      arg.startsWith("-") &&
      shortWritingLetters.some((letter) => arg.slice(1).includes(letter));
    if (WRITING_FLAGS[flag] || shortWriting[flag] || attachedShort) {
      return `${name} ${arg} writes a file or runs a program`;
    }
  }
  if (name === "go") {
    const sub = goSubcommand(argv);
    if (
      sub.name === "env" &&
      argv
        .slice(sub.index + 1)
        .some((arg) => /^-[a-zA-Z]*[wu]/.test(arg) || arg === "--write" || arg === "--unset")
    ) {
      return "go env -w/-u changes user configuration";
    }
  }
  return null;
}

/** Splits shell text for flag checks without rejecting redirects or groups. */
function flagSegments(command: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < command.length) {
      current += ch + command[i + 1]!;
      i += 1;
      continue;
    }
    if (";|&\n(){}".includes(ch)) {
      out.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  out.push(current);
  return out.map((part) => part.trim()).filter(Boolean);
}

/**
 * Smart-policy shell checks for writing flags, clock changes, git config
 * overrides, and user configuration writes. Returns a reason or null.
 */
export function shellFlagRisk(command: string): string | null {
  for (const segment of flagSegments(command)) {
    const words = segmentWords(segment);
    if (!words || words.length === 0) continue;
    let argv = words[0] === "env" ? words.slice(1) : words;
    while (argv.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[0]!)) argv = argv.slice(1);
    const name = (argv[0] ?? "").replace(/^.*\//, "");
    if (!name) continue;
    if (name === "git" && gitConfigOverride(argv)) {
      return "git config override can run a program";
    }
    const flagRisk = writingFlagRisk(name, argv);
    if (flagRisk) return flagRisk;
  }
  return null;
}

/**
 * Why a plan-mode shell command may not run, or null when every segment is a
 * known read-only command. Fails closed: an interpreter, a redirect, a
 * substitution, or an unknown binary is rejected, not guessed at.
 */
export function planShellRisk(command: string): string | null {
  const trimmed = command.trim();
  if (!trimmed) return null;
  const parsed = shellSegments(trimmed);
  if ("reason" in parsed) return parsed.reason;
  const { segments } = parsed;
  if (segments.length === 0) return null;
  for (const segment of segments) {
    const words = segmentWords(segment);
    if (!words || words.length === 0) return `cannot parse: ${segment}`;
    const argv = words[0] === "env" ? words.slice(1) : words;
    const name = (argv[0] ?? "").replace(/^.*\//, "");
    if (!READ_ONLY_COMMANDS[name]) {
      return `${name || "command"} is not a read-only command in plan mode`;
    }
    const flagRisk = writingFlagRisk(name, argv);
    if (flagRisk) return flagRisk;
    if (
      name === "find" &&
      argv.some((arg) => /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/.test(arg))
    ) {
      return "find can delete, write, or execute in plan mode";
    }
    if (
      name === "fd" &&
      argv.some((arg) => {
        const flag = arg.split("=")[0] ?? "";
        return /^(-x|--exec|-X|--exec-batch)$/.test(flag);
      })
    ) {
      return "fd can execute a command in plan mode";
    }
    if (name === "git") {
      const risk = planGitRisk(argv);
      if (risk) return risk;
    }
    if (name === "npm" || name === "pnpm" || name === "bun") {
      const sub = argv.find((arg, index) => index > 0 && !arg.startsWith("-")) ?? "";
      if (!READ_ONLY_RUNNERS[sub]) return `${name} ${sub || "(none)"} can change the project`;
    }
    if (name === "go") {
      const sub = goSubcommand(argv);
      if (!["test", "vet", "list", "doc", "version", "env", "build"].includes(sub.name)) {
        return `go ${sub.name || "(none)"} is not read-only`;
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

export const DANGEROUS_BASH = [
  { re: /(^|\s)(sudo|doas|su)\b/, label: "privilege escalation" },
  // Both `-r` and `-R` recurse; `--recursive` spells it out. Options may
  // follow operands, as in `rm build -rf`.
  {
    re: /\brm\b[^\n;|&]*\s-{1,2}(?:[^\s]*[rfR]|recursive)\b/,
    label: "recursive file removal",
  },
  // `-f` may come after another flag, as in `git clean -fd` or `git clean -x -f`.
  { re: /\bgit\s+clean\b[^\n]*(--force\b|-[a-zA-Z]*f[a-zA-Z]*\b)/, label: "forced git clean" },
  { re: /\bgit\s+(reset\s+--hard|checkout\s+--|restore\b)/, label: "destructive git command" },
  {
    re: /\bgit\s+checkout\b[^\n]*(--force\b|-[a-zA-Z]*f[a-zA-Z]*\b)/,
    label: "discarding uncommitted changes",
  },
  {
    // `--mirror` and `--delete` remove remote refs, a `+refspec` forces an
    // update, and a `:refspec` deletes a remote branch.
    re: /\bgit\s+push\b[^\n]*(--(force|force-with-lease|mirror|delete)\b|\s-[a-zA-Z]*f[a-zA-Z]*\b|\s\+[^\s]*|\s:[^\s]+)/,
    label: "forced or deleting git push",
  },
  // `git restore .` and `git checkout .` discard every uncommitted change.
  {
    re: /\bgit\s+(?:checkout|restore)\b(?:\s+(?!--?(?:staged|cached)\b)-[^\s]+)*\s+(?:--\s+)?\.(?:\s|$)/,
    label: "discarding uncommitted changes",
  },
  {
    re: /\bgit\s+branch\b[^\n]*(?:\s-[a-zA-Z]*[dD]\b|\s--delete\b)/,
    label: "deleting a git branch",
  },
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
  { re: /\b(?:npx|pnpx|bunx|bun\s+x)\s/, label: "package execution" },
  {
    re: /\b(pip|pip3)\s+install|\bbrew\s+(install|upgrade)|\bcargo\s+(install|add)/,
    label: "package installation",
  },
  { re: /:\s*\(\s*\)\s*\{/, label: "shell fork bomb" },
];

/** Returns the label of the first destructive shell rule matched by command. */
export function dangerousShellRisk(command: string): string | null {
  const gitRisk = gitDangerousRisk(command);
  if (gitRisk) return gitRisk;
  const pattern = shellPatternText(command);
  for (const rule of DANGEROUS_BASH) {
    if (rule.re.test(pattern)) return rule.label;
  }
  return null;
}

export const SENSITIVE =
  /(^|\/)(\.env(\..*)?|id_rsa|id_ed25519|\.npmrc|\.pypirc|credentials|secrets|auth\.json|\.git\/config)$/i;

// SENSITIVE without the words that are also ordinary prose. A bare token must
// match one of these names to count as a sensitive file.
export const SENSITIVE_NAME = /^(\.env(\..*)?|id_rsa|id_ed25519|\.npmrc|\.pypirc|auth\.json)$/i;

// Paths whose writes change what a tool, a shell, or the agent loads later.
export const PROTECTED_WRITE =
  /(^|\/)(\.git|\.pi|\.agents|\.claude|\.codex|\.ssh|\.aws)(\/|$)|(^|\/)\.config\/(pis|fish)(\/|$)|(^|\/)(\.bashrc|\.bash_profile|\.zshrc|\.profile)(\/|$)/i;
// Paths that hold credentials or agent configuration. Reads ask; ordinary
// files outside the workspace do not, so a skill or a log stays readable.
// The pi agent directory holds provider API keys in models.json.
export const PROTECTED_READ = /(^|\/)(\.ssh|\.aws|\.pi)(\/|$)|(^|\/)\.config\/pis(\/|$)/i;

// Inline code and script files can do anything. PiS asks before it runs them.
export const INTERPRETER_INLINE =
  /\b(python[0-9.]*|node|deno|bun|ruby|perl|php|sh|bash|zsh|fish|dash|ksh|pwsh|powershell)\b[^\n]*(?:\s-[a-zA-Z]*[cepr]\b|\s--(?:eval|print)(?:=|\b)|-Command\b|-EncodedCommand\b)/i;
export const PYTHON_MODULE = /\bpython[0-9.]*\b[^\n]*\s-[a-zA-Z]*m\b/;
export const SCRIPT_INTERPRETER = /\b(sh|bash|zsh|fish|dash|ksh)\s+(?:-[a-zA-Z]+\s+)*[^\s-][^\n]*/;
export const SCRIPT_RUNTIME =
  /\b(?:(?:python[0-9.]*|node|deno|ruby|perl|php)\s+(?:-[a-zA-Z]+\s+)*[^\s-][^\n]*|bun\s+(?:-[a-zA-Z]+\s+)*(?!(?:test|run|build|pm|info|outdated|why|help|completions|i|ci|install|add|remove|rm|uninstall|un|link|dlx|create|publish|x)\b)[^\s-][^\n]*)/;
export const EVAL_COMMAND = /(^|[;&|]\s*)eval\s/;
export const FIND_ACTION =
  /\bfind\b[^\n]*\s-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)\b/;
export const FD_ACTION = /\bfd\b[^\n]*\s(?:-x|-X|--exec(?:-batch)?)(?:=|\b)/;
export const REDIRECT_TARGET = /(?:\d?>>?|&>)\s*([^\s;|&]+)/g;
export const TEE_TARGET = /\btee\b(?:\s+-\S+)*\s+([^\s;|&]+)/;

/** Splits shell text into words and removes quotes and escapes so path checks
 * see the path the shell will use. */
export function shellWordTokens(command: string): string[] {
  const out: string[] = [];
  let current = "";
  let inWord = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
        inWord = true;
        continue;
      }
      if (quote === '"' && ch === "\\" && i + 1 < command.length) {
        i += 1;
        if (command[i] !== "\n") {
          current += command[i];
          inWord = true;
        }
        continue;
      }
      current += ch;
      inWord = true;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      inWord = true;
      continue;
    }
    if (ch === "\\" && i + 1 < command.length) {
      i += 1;
      if (command[i] !== "\n") {
        current += command[i];
        inWord = true;
      }
      continue;
    }
    if (/\s/.test(ch) || ";|&()<>".includes(ch)) {
      if (inWord) {
        out.push(current);
        current = "";
        inWord = false;
      }
      continue;
    }
    current += ch;
    inWord = true;
  }
  if (inWord) out.push(current);
  return out;
}

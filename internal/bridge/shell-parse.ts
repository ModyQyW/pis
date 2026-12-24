// Shell lexical, segment, and command parsers for bridge policy and risk checks.

const SHELL_SEPARATORS = /[;&|\n]/;
/** Unquoted characters that run code, redirect output, or build subshells. */
const SHELL_OPERATORS = /[<>(){}]/;

/**
 * Splits a shell command into segments. Returns a rejection reason when the
 * command contains shell substitution, redirects, subshells, or unbalanced
 * quotes. Quoted text stays data, so `grep "a > b"` stays allowed while
 * `cmd > out` does not.
 */
export function shellSegments(command: string): { segments: string[] } | { reason: string } {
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

/** Splits shell text for flag checks without rejecting redirects or groups. */
export function flagSegments(command: string): string[] {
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

/**
 * Reports whether the command contains an unquoted brace alternation such as
 * `{sh,-c,id}`. Quoted braces, escapes, parameter expansions, and empty brace
 * pairs such as `find -exec echo {} +` do not count.
 */
export function hasBraceExpansion(command: string): boolean {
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
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "$" && command[i + 1] === "{") {
      let depth = 1;
      let j = i + 2;
      for (; j < command.length && depth > 0; j += 1) {
        if (command[j] === "{") depth += 1;
        else if (command[j] === "}") depth -= 1;
      }
      i = j - 1;
      continue;
    }
    if (ch !== "{") continue;
    let depth = 1;
    let innerQuote: '"' | "'" | null = null;
    let comma = false;
    let j = i + 1;
    for (; j < command.length; j += 1) {
      const current = command[j]!;
      if (innerQuote === "'") {
        if (current === "'") innerQuote = null;
        continue;
      }
      if (innerQuote === '"') {
        if (current === "\\" && j + 1 < command.length) {
          j += 1;
          continue;
        }
        if (current === '"') innerQuote = null;
        continue;
      }
      if (current === "\\" && j + 1 < command.length) {
        j += 1;
        continue;
      }
      if (current === "'" || current === '"') {
        innerQuote = current;
        continue;
      }
      if (current === "{") depth += 1;
      else if (current === "}") {
        depth -= 1;
        if (depth === 0) break;
      } else if (current === ",") {
        comma = true;
      }
    }
    if (depth === 0) {
      if (comma) return true;
      i = j;
    }
  }
  return false;
}

/** Words of one unquoted segment; null means the quoting is malformed. */
export function segmentWords(segment: string): string[] | null {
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
    if (ch === "#" && !word) {
      // Unquoted '#' at the start of a word comments out the rest of the line.
      while (i < segment.length && segment[i] !== "\n") i += 1;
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

/** Removes shell redirection tokens from a segment's word list before command parsing. */
export function stripRedirectionWords(words: string[]): string[] {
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

/**
 * Splits shell text into words and removes quotes and escapes so path checks
 * see the path the shell will use.
 */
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

/** Reports whether a git global option sets config for the command. */
export function gitConfigOverride(argv: string[]): boolean {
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

/** Returns the index and name of the git subcommand, skipping global options. */
export function gitSubcommandAt(argv: string[]): { index: number; name: string } {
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

/** Returns the go subcommand, skipping the global -C option and its value. */
export function goSubcommand(argv: string[]): { name: string; index: number } {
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

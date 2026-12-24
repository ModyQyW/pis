import { describe, expect, it } from "bun:test";
import { dangerousShellRisk, planShellRisk, shellFlagRisk } from "./policy";
import {
  flagSegments,
  gitSubcommandAt,
  hasAnsiCQuoting,
  segmentWords,
  shellWordTokens,
  splitShellSegments,
  stripRedirectionWords,
} from "./shell-parse";

/** Deterministic xorshift32 PRNG for reproducible property tests. */
function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!;
}

describe("shell-parse property tests", () => {
  it("never splits redirections into fake segments across random command combinations", () => {
    const rng = makeRng(0x51a7f00d);
    const cmds = ["git status", "ls -la", "cat README.md", "go test ./...", "echo ok"];
    const redirs = ["2>&1", "&>out.log", "1>&2", "2>/dev/null", ">/tmp/a"];
    const seps = ["&&", "||", ";", "|", "\n"];

    for (let i = 0; i < 200; i++) {
      const count = 1 + Math.floor(rng() * 4);
      const parts: string[] = [];
      for (let j = 0; j < count; j++) {
        const base = pick(rng, cmds);
        const withRedir = rng() < 0.7 ? `${base} ${pick(rng, redirs)}` : base;
        parts.push(withRedir);
      }
      let full = parts[0]!;
      for (let j = 1; j < parts.length; j++) {
        full += ` ${pick(rng, seps)} ${parts[j]!}`;
      }
      const segments = splitShellSegments(full);
      expect(segments.length).toBe(count);
    }
  });

  it("keeps quoted separators inside a single segment", () => {
    const rng = makeRng(0xc0ffee01);
    const payloads = ["a && b", "x | y", "one; two", "left || right", "line1\nline2", "k=v & bg"];

    for (let i = 0; i < 100; i++) {
      const payload = pick(rng, payloads);
      const single = `printf '%s' '${payload}'`;
      expect(splitShellSegments(single)).toHaveLength(1);
      const dbl = `printf "%s" "${payload}"`;
      expect(splitShellSegments(dbl)).toHaveLength(1);
    }
  });

  it("always detects destructive git commands despite arbitrary global flags and redirections", () => {
    const rng = makeRng(0xdeadbeef);
    const globalFlags = [
      "-C /tmp/repo",
      "-C ../other",
      "--no-pager",
      "--paginate",
      "--git-dir=/tmp/.git",
      "--work-tree /tmp/wt",
      "-c color.ui=false",
      "-c core.autocrlf=false",
    ];
    const destructive = [
      "reset --hard HEAD",
      "clean -fd",
      "push --force origin main",
      "push -fu origin main",
      "branch -D feature",
      "checkout -- .",
      "restore --worktree .",
      "stash drop",
    ];
    const suffixes = ["", " 2>&1", " 2>/dev/null", " >/dev/null 2>&1"];

    for (let i = 0; i < 200; i++) {
      const prefixCount = Math.floor(rng() * 4);
      const flags: string[] = [];
      for (let j = 0; j < prefixCount; j++) {
        flags.push(pick(rng, globalFlags));
      }
      const sub = pick(rng, destructive);
      const cmd = `git ${flags.join(" ")} ${sub}${pick(rng, suffixes)}`.replace(/\s+/g, " ");
      expect(dangerousShellRisk(cmd)).not.toBeNull();
      expect(planShellRisk(cmd)).not.toBeNull();
    }
  });

  it("resolves git subcommand index past global options and redirection stripping", () => {
    const words = stripRedirectionWords(
      segmentWords("git -C /repo --no-pager -c user.name=a status 2>&1 >/tmp/log") ?? [],
    );
    const sub = gitSubcommandAt(words);
    expect(sub.name).toBe("status");
    expect(words[sub.index]).toBe("status");
  });

  it("recognizes ANSI-C quoting outside single quotes and ignores literal single-quoted strings", () => {
    expect(hasAnsiCQuoting("echo $'rm\\x20-rf'")).toBe(true);
    expect(hasAnsiCQuoting(`echo "$'safe'"`)).toBe(false);
    expect(hasAnsiCQuoting("echo '$\\'safe\\''")).toBe(false);
    expect(shellWordTokens("git 'hello world' \"a b\"")).toEqual(["git", "hello world", "a b"]);
  });

  it("handles escaped quotes inside double quotes without allowing plan or flag-risk bypasses", () => {
    expect(planShellRisk(`echo "a\\""; echo hack > src/main.go #"`)).not.toBeNull();
    expect(planShellRisk(`echo "a\\""; touch pwned #"`)).not.toBeNull();
    expect(planShellRisk(`rg "foo\\"bar" src`)).toBeNull();

    const fsmonitorCmd = `echo "a\\""; git -C . -c core.fsmonitor=evil status #"`;
    expect(flagSegments(fsmonitorCmd).length).toBeGreaterThanOrEqual(2);
    expect(shellFlagRisk(fsmonitorCmd)).not.toBeNull();
  });
});

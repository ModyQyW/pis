/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { applyTextEdits } from "./lsp-helpers";
import { createRules } from "./rules";
import { createWorkspaceScope } from "./workspace";
import type { TextEdit } from "./lsp-types";
import {
  INTERPRETER_INLINE,
  SCRIPT_INTERPRETER,
  SCRIPT_RUNTIME,
  dangerousShellRisk,
  planShellRisk,
  shellFlagRisk,
} from "./policy";
import { hasAnsiCQuoting } from "./shell-parse";

describe("shell policy", () => {
  it("resolves shell escapes before checking plan-mode commands", () => {
    expect(planShellRisk("find .")).toBeNull();
    expect(planShellRisk("find . \\-delete")).not.toBeNull();
    expect(planShellRisk("find . -del\\ete")).not.toBeNull();
    expect(planShellRisk("sort \\-o out file")).toContain("writes");
  });

  it("resolves shell escapes before smart flag checks", () => {
    expect(shellFlagRisk("git status")).toBeNull();
    expect(shellFlagRisk("git \\-c core.pager=cat log")).toContain("config override");
    expect(shellFlagRisk("sort \\-o out file")).toContain("writes");
  });

  it("detects recursive rm regardless of flag position or escapes", () => {
    expect(dangerousShellRisk("rm build -rf")).toBe("recursive file removal");
    expect(dangerousShellRisk("rm \\-rf build")).toBe("recursive file removal");
    expect(dangerousShellRisk("rm build --recursive")).toBe("recursive file removal");
    expect(dangerousShellRisk("rm build")).toBeNull();
  });

  it("detects destructive git commands with global options and combined flags", () => {
    expect(dangerousShellRisk("git --no-pager clean -fd")).toBe("forced git clean");
    expect(dangerousShellRisk("git -C . reset --hard")).toBe("destructive git command");
    expect(dangerousShellRisk("git -C . 2>&1 reset --hard")).toBe("destructive git command");
    expect(dangerousShellRisk("git push -fu origin main")).toBe("forced or deleting git push");
    expect(dangerousShellRisk("git -C . branch -D old")).toBe("deleting a git branch");
    expect(dangerousShellRisk("git --no-pager stash clear")).toBe("deleting stashed changes");
    expect(dangerousShellRisk("bun x malicious-pkg")).toBe("package execution");
    expect(dangerousShellRisk("git --no-pager status")).toBeNull();
  });

  it("rejects plan-mode writes via go -o and git branch -u", () => {
    expect(planShellRisk("go build -o /tmp/out .")).toContain("writes");
    expect(planShellRisk("git -C branch branch")).toBeNull();
    expect(planShellRisk("git -C remote remote -v")).toBeNull();
    expect(planShellRisk("git branch -uorigin/main")).toContain("configuration");
  });

  it("detects bun scripts, node --print, dash/ksh scripts, and ANSI-C quoting", () => {
    expect(SCRIPT_RUNTIME.test("bun deploy.ts")).toBe(true);
    expect(SCRIPT_RUNTIME.test("bun test")).toBe(false);
    expect(SCRIPT_RUNTIME.test("bun run check")).toBe(false);
    expect(INTERPRETER_INLINE.test("node --print 'process.env'")).toBe(true);
    expect(SCRIPT_INTERPRETER.test("dash script.sh")).toBe(true);
    expect(hasAnsiCQuoting("cat .e$'\\x6e'v")).toBe(true);
    expect(hasAnsiCQuoting("echo '$\\'literal'")).toBe(false);
  });

  it("enforces path rules across symlinks and command rules across segments", () => {
    const dir = mkdtempSync(join(tmpdir(), "pis-rules-"));
    try {
      mkdirSync(join(dir, "secrets"), { recursive: true });
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "secrets", "token.txt"), "top-secret");
      writeFileSync(join(dir, "src", "app.ts"), "export {};");
      symlinkSync(join(dir, "secrets"), join(dir, "link"));
      symlinkSync(join(dir, "secrets", "token.txt"), join(dir, "src", "escape.txt"));
      const scope = createWorkspaceScope({ workspace: dir, rootsFile: "", agentDir: "" });
      const rules = createRules({
        rulesText: [
          "deny write(secrets/**)",
          "allow write(src/**)",
          "deny bash(rm *)",
          "allow bash(git status*)",
        ].join("\n"),
        grantsFile: "",
        scope,
      });
      expect(rules.ruleDecision("write", { path: "link/token.txt" })?.action).toBe("deny");
      expect(rules.ruleDecision("write", { path: "src/escape.txt" })?.action).toBe("deny");
      expect(rules.ruleDecision("write", { path: "src/app.ts" })?.action).toBe("allow");
      const allowOnly = createRules({
        rulesText: "allow write(src/**)",
        grantsFile: "",
        scope,
      });
      expect(allowOnly.ruleDecision("write", { path: "src/escape.txt" })).toBeNull();
      expect(allowOnly.ruleDecision("write", { path: "src/app.ts" })?.action).toBe("allow");
      expect(rules.ruleDecision("bash", { command: "true && rm notes.txt" })?.action).toBe("deny");
      expect(rules.ruleDecision("bash", { command: "git status && rm notes.txt" })?.action).toBe(
        "deny",
      );
      expect(rules.ruleDecision("bash", { command: "git status && echo ok" })).toBeNull();
      expect(rules.ruleDecision("bash", { command: "git status -s" })?.action).toBe("allow");
      expect(rules.ruleDecision("bash", { command: "git status 2>&1" })?.action).toBe("allow");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function edit(
  startLine: number,
  startCharacter: number,
  endLine: number,
  endCharacter: number,
  newText: string,
): TextEdit {
  return {
    range: {
      start: { line: startLine, character: startCharacter },
      end: { line: endLine, character: endCharacter },
    },
    newText,
  };
}

describe("applyTextEdits", () => {
  it("keeps the array order of inserts at the same position", () => {
    expect(applyTextEdits("abc", [edit(0, 0, 0, 0, "A"), edit(0, 0, 0, 0, "B")])).toBe("ABabc");
  });

  it("applies a replace before an insert at the same start", () => {
    const edits = [edit(0, 0, 0, 0, "X"), edit(0, 0, 0, 3, "Y")];
    expect(applyTextEdits("abc", edits)).toBe("XY");
  });

  it("rejects overlapping edits", () => {
    const edits = [edit(0, 0, 0, 2, "X"), edit(0, 1, 0, 3, "Y")];
    expect(() => applyTextEdits("abc", edits)).toThrow("overlap");
  });
});

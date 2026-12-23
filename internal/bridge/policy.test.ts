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
  hasAnsiCQuoting,
  planShellRisk,
  shellFlagRisk,
} from "./policy";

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

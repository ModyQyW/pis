/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createWorkspaceScope } from "./workspace";

describe("workspace scope", () => {
  it("accepts extra roots, rejects symlink escapes, and reads live roots updates", () => {
    const root = mkdtempSync(join(tmpdir(), "pis-scope-"));
    const workspace = join(root, "ws");
    const extra = join(root, "extra");
    const outside = join(root, "outside");
    mkdirSync(workspace);
    mkdirSync(extra);
    mkdirSync(outside);
    writeFileSync(join(outside, "secret.txt"), "x");
    symlinkSync(join(outside, "secret.txt"), join(workspace, "escape"));
    const rootsFile = join(root, "roots.json");
    writeFileSync(rootsFile, JSON.stringify([extra]));
    const scope = createWorkspaceScope({
      workspace,
      rootsFile,
      agentDir: join(root, "agent"),
    });

    expect(scope.extraRoots()).toEqual([extra]);
    expect(scope.insideWorkspace(join(extra, "file.txt"))).toBe(true);
    expect(scope.insideWorkspace("escape")).toBe(false);

    const second = join(root, "second");
    mkdirSync(second);
    writeFileSync(rootsFile, JSON.stringify([second]));
    const future = new Date(Date.now() + 2000);
    utimesSync(rootsFile, future, future);
    expect(scope.extraRoots()).toEqual([second]);
    expect(scope.insideWorkspace(join(extra, "file.txt"))).toBe(false);
    expect(scope.insideWorkspace(join(second, "file.txt"))).toBe(true);
  });

  it("detects a same-size roots rewrite with an unchanged mtime", () => {
    const root = mkdtempSync(join(tmpdir(), "pis-scope-same-size-"));
    const workspace = join(root, "ws");
    const first = join(root, "one");
    const second = join(root, "two");
    mkdirSync(workspace);
    mkdirSync(first);
    mkdirSync(second);
    const rootsFile = join(root, "roots.json");
    writeFileSync(rootsFile, JSON.stringify([first]));
    const stamp = new Date(Date.now() + 2000);
    utimesSync(rootsFile, stamp, stamp);
    const scope = createWorkspaceScope({
      workspace,
      rootsFile,
      agentDir: join(root, "agent"),
    });

    expect(scope.extraRoots()).toEqual([first]);
    writeFileSync(rootsFile, JSON.stringify([second]));
    utimesSync(rootsFile, stamp, stamp);
    expect(scope.extraRoots()).toEqual([second]);
    expect(scope.insideWorkspace(join(first, "file.txt"))).toBe(false);
    expect(scope.insideWorkspace(join(second, "file.txt"))).toBe(true);
  });

  it("keeps dot-prefixed names inside the workspace", () => {
    const root = mkdtempSync(join(tmpdir(), "pis-scope-dots-"));
    const workspace = join(root, "ws");
    mkdirSync(workspace);
    const scope = createWorkspaceScope({ workspace, rootsFile: "", agentDir: "" });
    expect(scope.insideWorkspace(join(workspace, "..."))).toBe(true);
    expect(scope.insideWorkspace(join(workspace, "..foo"))).toBe(true);
    expect(scope.insideWorkspace(join(workspace, ".."))).toBe(false);
    expect(scope.insideWorkspace(join(root, "outside.txt"))).toBe(false);
  });

  it("falls back to the main workspace for an empty or corrupt roots file", () => {
    const root = mkdtempSync(join(tmpdir(), "pis-scope-bad-"));
    const workspace = join(root, "ws");
    mkdirSync(workspace);
    const rootsFile = join(root, "roots.json");
    writeFileSync(rootsFile, "{broken");
    const scope = createWorkspaceScope({
      workspace,
      rootsFile,
      agentDir: join(root, "agent"),
    });
    expect(scope.extraRoots()).toEqual([]);
    expect(scope.insideWorkspace(join(workspace, "file.txt"))).toBe(true);
    expect(scope.insideWorkspace(join(root, "file.txt"))).toBe(false);
  });
});

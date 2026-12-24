import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";

export type RootPair = { full: string; real: string };

export type WorkspaceScope = {
  workspace: string;
  expandPath: (p: string) => string;
  resolvePath: (p: string) => string;
  realPath: (p: string) => string;
  withinPath: (root: string, target: string) => boolean;
  workspaceRoots: () => RootPair[];
  extraRoots: () => string[];
  insideWorkspace: (p: string) => boolean;
  insideAgentDir: (full: string) => boolean;
};

/**
 * Creates the workspace path boundary for one bridge load. Each scope reads
 * the roots file again when its content changes, and resolves existing
 * symlinks through the longest existing ancestor.
 */
export function createWorkspaceScope({
  workspace,
  rootsFile,
  agentDir,
}: {
  workspace: string;
  rootsFile: string;
  agentDir: string;
}): WorkspaceScope {
  const expandPath = (p: string) =>
    p
      .replace(/^\$\{HOME\}/, homedir())
      .replace(/^\$HOME/, homedir())
      .replace(/^~(?=$|\/)/, homedir());

  const resolvePath = (p: string) => resolve(workspace, expandPath(p)).replace(/\\/g, "/");

  const workspaceReal = (() => {
    try {
      return realpathSync(workspace);
    } catch {
      return resolve(workspace);
    }
  })();

  const withinPath = (root: string, target: string) => {
    const rel = relative(root, target);
    if (rel === "") return true;
    if (isAbsolute(rel)) return false;
    return rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\");
  };

  // rootsCache keeps parsed roots while the small roots file content is
  // unchanged, so a same-size rewrite is still detected on the next check.
  let rootsCache: { raw: string; roots: RootPair[] } | null = null;

  function workspaceRoots(): RootPair[] {
    let raw = "";
    if (rootsFile) {
      try {
        raw = readFileSync(rootsFile, "utf8");
      } catch {
        raw = "";
      }
    }
    if (rootsCache && rootsCache.raw === raw) return rootsCache.roots;
    const roots: RootPair[] = [{ full: resolve(workspace), real: workspaceReal }];
    const seen = new Set(roots.map((root) => root.full));
    if (raw) {
      try {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
          for (const item of list) {
            if (typeof item !== "string" || !item.trim()) continue;
            const full = resolve(item);
            if (seen.has(full)) continue;
            seen.add(full);
            let real = full;
            try {
              real = realpathSync(full);
            } catch {
              // A missing root keeps its cleaned path and fails naturally later.
            }
            roots.push({ full, real });
          }
        }
      } catch {
        // A partial or corrupt roots file leaves the main workspace active.
      }
    }
    rootsCache = { raw, roots };
    return roots;
  }

  /** Additional workspace roots from the session roots file. */
  function extraRoots(): string[] {
    return workspaceRoots()
      .slice(1)
      .map((root) => root.full);
  }

  /** Resolves existing symlinks through the longest existing ancestor. */
  const realPath = (p: string): string => {
    const full = resolve(workspace, expandPath(p));
    let current = full;
    const tail: string[] = [];
    for (;;) {
      try {
        const real = realpathSync(current);
        return tail.length > 0 ? resolve(real, ...tail.reverse()) : real;
      } catch {
        const parent = dirname(current);
        if (parent === current) return full;
        tail.push(basename(current));
        current = parent;
      }
    }
  };

  const insideWorkspace = (p: string) => {
    const full = resolve(workspace, expandPath(p));
    const real = realPath(p);
    return workspaceRoots().some(
      (root) => withinPath(root.full, full) && withinPath(root.real, real),
    );
  };

  const insideAgentDir = (full: string) => {
    if (!agentDir) return false;
    const root = agentDir.replace(/\/+$/, "");
    return full === root || full.startsWith(root + "/");
  };

  return {
    workspace,
    expandPath,
    resolvePath,
    realPath,
    withinPath,
    workspaceRoots,
    extraRoots,
    insideWorkspace,
    insideAgentDir,
  };
}

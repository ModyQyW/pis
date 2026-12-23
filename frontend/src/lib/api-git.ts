import {
  Desktop,
  Files,
  Git,
  type Checkpoint,
  type CommitRequest,
  type FileView,
  type Hit,
  type ReviewDiff,
  type Status,
  type Worktree,
} from "../mygo";
import { MOCK, insideShell, loadMock } from "./api-env";

const mockCheckpoints: Checkpoint[] = [];

export const gitApi = {
  async gitStatus(workspace: string): Promise<Status> {
    if (!insideShell && MOCK) return (await loadMock()).mockGitStatus();
    return Git.status(workspace);
  },
  async gitDiff(workspace: string, path: string): Promise<string> {
    if (!insideShell && MOCK) return (await loadMock()).mockDiff(path);
    return Git.diff(workspace, path);
  },
  async revertFile(workspace: string, path: string): Promise<void> {
    if (!insideShell) return;
    await Git.revert(workspace, path);
  },
  async gitUnstagedDiff(workspace: string, path: string): Promise<string> {
    if (!insideShell) return (await loadMock()).mockDiff(path);
    return Git.unstagedDiff(workspace, path);
  },
  async gitStage(workspace: string, paths: string[]): Promise<void> {
    if (!insideShell) return;
    await Git.stage(workspace, paths);
  },
  async gitUnstage(workspace: string, paths: string[]): Promise<void> {
    if (!insideShell) return;
    await Git.unstage(workspace, paths);
  },
  async gitStagePatch(workspace: string, patch: string): Promise<void> {
    if (!insideShell) return;
    await Git.stagePatch(workspace, patch);
  },
  async gitDiscardPatch(workspace: string, patch: string): Promise<void> {
    if (!insideShell) return;
    await Git.discardPatch(workspace, patch);
  },
  async gitReviewDiff(
    workspace: string,
    kind: string,
    value: string,
    head: string,
  ): Promise<ReviewDiff> {
    if (!insideShell) {
      return {
        label: "Working tree",
        diff: (await loadMock()).mockDiff("src/cache/watch.ts"),
        truncated: false,
        files: 1,
      };
    }
    return Git.reviewDiff(workspace, kind, value, head);
  },
  async gitCommit(
    workspace: string,
    req: CommitRequest,
  ): Promise<{ hash: string; summary: string }> {
    if (!insideShell) return { hash: "0000000", summary: "Mock commit" };
    return Git.commit(workspace, req);
  },
  async generateCommitMessage(workspace: string): Promise<string> {
    if (!insideShell) return "feat: describe the change";
    return Desktop.generateCommitMessage(workspace);
  },
  async worktrees(workspace: string): Promise<Worktree[]> {
    if (!insideShell) {
      return [
        { path: "/Users/you/Projects/atlas", branch: "main", head: "9f3c2a1" },
        { path: "/Users/you/Projects/atlas-feature", branch: "feature/cache", head: "2b7d9e0" },
      ];
    }
    return Git.worktrees(workspace);
  },
  async addWorktree(
    workspace: string,
    path: string,
    branch: string,
    createBranch: boolean,
  ): Promise<void> {
    if (!insideShell) return;
    await Git.addWorktree(workspace, path, branch, createBranch);
  },
  async removeWorktree(workspace: string, path: string, force: boolean): Promise<void> {
    if (!insideShell) return;
    await Git.removeWorktree(workspace, path, force);
  },
  async createCheckpoint(workspace: string, sessionID: string, label: string): Promise<Checkpoint> {
    if (!insideShell) {
      const checkpoint = {
        id: String(Date.now()),
        sessionId: sessionID,
        workspace,
        commit: "0000000000000000000000000000000000000000",
        label,
        createdAt: new Date().toISOString(),
      };
      mockCheckpoints.unshift(checkpoint);
      return checkpoint;
    }
    return Git.createCheckpoint(workspace, sessionID, label);
  },
  async listCheckpoints(workspace: string, sessionID: string): Promise<Checkpoint[]> {
    if (!insideShell) {
      return mockCheckpoints.filter(
        (checkpoint) => checkpoint.workspace === workspace && checkpoint.sessionId === sessionID,
      );
    }
    return Git.listCheckpoints(workspace, sessionID);
  },
  async diffCheckpoint(workspace: string, commit: string): Promise<string> {
    if (!insideShell) return "";
    return Git.diffCheckpoint(workspace, commit);
  },
  async restoreCheckpoint(workspace: string, commit: string): Promise<void> {
    if (!insideShell) return;
    await Git.restoreCheckpoint(workspace, commit);
  },
  async listFiles(workspace: string, limit = 300): Promise<Hit[]> {
    if (!insideShell) {
      return [
        "src/cache/watch.ts",
        "src/cache/index.ts",
        "src/api/client.ts",
        "tests/cache.test.ts",
        "README.md",
      ].map((path) => ({ path, name: path.split("/").pop() ?? path }));
    }
    return Files.list(workspace, limit);
  },
  async readFile(workspace: string, path: string): Promise<FileView> {
    if (!insideShell) {
      return {
        path,
        text: `// ${path}\n\nexport const demo = true;\n`,
        size: 42,
        truncated: false,
        binary: false,
        kind: "text",
      };
    }
    return Files.read(workspace, path, 512 * 1024);
  },
  async previewFile(workspace: string, path: string): Promise<FileView> {
    if (!insideShell) return gitApi.readFile(workspace, path);
    return Files.preview(workspace, path, 512 * 1024);
  },
  async fetchURL(url: string): Promise<FileView> {
    if (!insideShell) {
      return {
        path: url,
        text: `Preview of ${url}`,
        size: 0,
        truncated: false,
        binary: false,
        kind: "text",
      };
    }
    return Files.fetchURL(url);
  },
  async searchFiles(workspace: string, query: string, limit = 12): Promise<Hit[]> {
    if (!insideShell) {
      const files = [
        "src/cache/watch.ts",
        "src/cache/index.ts",
        "src/api/client.ts",
        "tests/cache.test.ts",
        "README.md",
      ];
      return files
        .filter((f) => !query || f.toLowerCase().includes(query.toLowerCase()))
        .slice(0, limit)
        .map((path) => ({ path, name: path.split("/").pop() ?? path }));
    }
    return Files.search(workspace, query, limit);
  },
};

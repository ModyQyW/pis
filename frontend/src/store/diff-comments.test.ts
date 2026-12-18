import { beforeEach, describe, expect, it } from "vitest";

import {
  commentsNotInDraft,
  diffCommentKey,
  sessionComments,
  useDiffComments,
} from "./diff-comments";

beforeEach(() => {
  useDiffComments.setState({ comments: {}, queued: {} });
});

describe("diff comment store", () => {
  it("sorts comments for one session by file and line", () => {
    const store = useDiffComments.getState();
    store.setComment({
      sessionKey: "s1",
      filePath: "src/b.ts",
      side: "new",
      lineNumber: 2,
      snippet: "b",
      text: "second",
    });
    store.setComment({
      sessionKey: "s1",
      filePath: "src/a.ts",
      side: "new",
      lineNumber: 5,
      snippet: "a",
      text: "first",
    });
    store.setComment({
      sessionKey: "s2",
      filePath: "src/a.ts",
      side: "new",
      lineNumber: 1,
      snippet: "c",
      text: "other session",
    });

    const list = sessionComments(useDiffComments.getState().comments, "s1");
    expect(list.map((entry) => `${entry.filePath}:${entry.lineNumber}:${entry.text}`)).toEqual([
      "src/a.ts:5:first",
      "src/b.ts:2:second",
    ]);
  });

  it("updates and deletes a comment at the same position", () => {
    const store = useDiffComments.getState();
    const base = {
      sessionKey: "s1",
      filePath: "src/a.ts",
      side: "new" as const,
      lineNumber: 4,
      snippet: "line",
    };
    store.setComment({ ...base, text: "first text" });
    store.setComment({ ...base, text: "edited text" });
    const id = diffCommentKey("s1", "src/a.ts", "new", 4);
    expect(useDiffComments.getState().comments[id]?.text).toBe("edited text");

    useDiffComments.getState().deleteComment(id);
    expect(useDiffComments.getState().comments[id]).toBeUndefined();
  });

  it("clears only queued comments whose block is in the sent text", () => {
    const store = useDiffComments.getState();
    store.setComment({
      sessionKey: "s1",
      filePath: "src/a.ts",
      side: "new",
      lineNumber: 1,
      snippet: "a",
      text: "queued",
    });
    store.setComment({
      sessionKey: "s1",
      filePath: "src/a.ts",
      side: "new",
      lineNumber: 2,
      snippet: "b",
      text: "not queued",
    });
    const queuedId = diffCommentKey("s1", "src/a.ts", "new", 1);
    const otherId = diffCommentKey("s1", "src/a.ts", "new", 2);
    store.queueComments("s1", [queuedId]);
    const block =
      "- `src/a.ts:1` (new)\n  > a\n  queued\n\n- `src/a.ts:2` (new)\n  > b\n  not queued";

    useDiffComments.getState().clearSent("s1", "unrelated message");
    expect(useDiffComments.getState().comments[queuedId]?.text).toBe("queued");
    expect(useDiffComments.getState().queued.s1).toEqual([queuedId]);

    useDiffComments.getState().clearSent("s1", `draft\n\n${block}`);
    expect(useDiffComments.getState().comments[queuedId]).toBeUndefined();
    expect(useDiffComments.getState().comments[otherId]?.text).toBe("not queued");
    expect(useDiffComments.getState().queued.s1).toBeUndefined();
  });

  it("moves and clears all state for a session", () => {
    const store = useDiffComments.getState();
    store.setComment({
      sessionKey: "temp",
      filePath: "src/a.ts",
      side: "new",
      lineNumber: 1,
      snippet: "a",
      text: "comment",
    });
    const tempId = diffCommentKey("temp", "src/a.ts", "new", 1);
    store.queueComments("temp", [tempId]);

    useDiffComments.getState().renameSession("temp", "ready");
    const readyId = diffCommentKey("ready", "src/a.ts", "new", 1);
    expect(useDiffComments.getState().comments[tempId]).toBeUndefined();
    expect(useDiffComments.getState().comments[readyId]).toMatchObject({
      sessionKey: "ready",
      id: readyId,
    });
    expect(useDiffComments.getState().queued.ready).toEqual([readyId]);

    useDiffComments.getState().clearSession("ready");
    expect(useDiffComments.getState().comments[readyId]).toBeUndefined();
    expect(useDiffComments.getState().queued.ready).toBeUndefined();
  });

  it("removes deleted comments from every queue", () => {
    const store = useDiffComments.getState();
    store.setComment({
      sessionKey: "s1",
      filePath: "src/a.ts",
      side: "new",
      lineNumber: 1,
      snippet: "a",
      text: "comment",
    });
    const id = diffCommentKey("s1", "src/a.ts", "new", 1);
    store.queueComments("s1", [id]);
    store.deleteComment(id);
    expect(useDiffComments.getState().queued.s1).toBeUndefined();
  });

  it("lists only comments whose formatted block is not in the draft", () => {
    const store = useDiffComments.getState();
    store.setComment({
      sessionKey: "s1",
      filePath: "src/a.ts",
      side: "new",
      lineNumber: 1,
      snippet: "a",
      text: "first",
    });
    store.setComment({
      sessionKey: "s1",
      filePath: "src/a.ts",
      side: "new",
      lineNumber: 2,
      snippet: "b",
      text: "second",
    });
    const list = sessionComments(useDiffComments.getState().comments, "s1");
    const draft = "- `src/a.ts:1` (new)\n  > a\n  first";

    expect(commentsNotInDraft(list, draft).map((entry) => entry.text)).toEqual(["second"]);
  });
});

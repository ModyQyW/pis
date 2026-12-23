import type { Event, Exit, Output, PromptRequest, Recording, Share, VibeRun } from "../mygo";

export function mockForgeItems(kind: string) {
  return [
    {
      kind,
      number: 12,
      title:
        kind === "issue" ? "Cache invalidation misses renamed files" : "Fix rename invalidation",
      state: "OPEN",
      author: "you",
      branch: "fix/rename-cache",
      base: "main",
      url: "https://example.com/pull/12",
      body: "The watcher deletes the old path only.",
      updatedAt: new Date().toISOString(),
    },
    {
      kind,
      number: 9,
      title: "Add a watch mode",
      state: "CLOSED",
      author: "you",
      branch: "feat/watch",
      base: "main",
      url: "https://example.com/pull/9",
      body: "Adds the watcher.",
      updatedAt: new Date().toISOString(),
    },
  ];
}

export function mockMemories() {
  const now = new Date().toISOString();
  return [
    {
      id: "mem-1",
      text: "Use bun, not npm, in this repository.",
      tags: ["tooling"],
      pinned: true,
      source: "user",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "mem-2",
      text: "The cache invalidation test lives in tests/cache.test.ts.",
      tags: ["tests"],
      pinned: false,
      source: "agent",
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function mockAgentDefinitions() {
  return [
    {
      id: "scout",
      name: "Scout",
      instructions: "Explore the workspace and return a map.",
      tools: ["read", "grep", "find", "ls"],
      model: { provider: "", model: "", thinking: "" },
      enabled: true,
    },
    {
      id: "reviewer",
      name: "Reviewer",
      instructions: "Review the change for bugs only.",
      tools: ["read", "grep", "find", "ls"],
      model: { provider: "", model: "", thinking: "" },
      enabled: true,
    },
  ];
}

export const mockState = {
  authReady: false,
  vibeRuns: [] as VibeRun[],
  recordings: [] as Recording[],
  shares: [] as Share[],
  listeners: new Set<(ev: Event) => void>(),
  authOutput: new Set<(o: Output) => void>(),
  authExit: new Set<(o: Exit) => void>(),
  stream: undefined as ReturnType<typeof setInterval> | undefined,
};

export function mockEmit(ev: Event) {
  for (const listener of mockState.listeners) listener(ev);
}

export function mockAbort(id: string) {
  if (mockState.stream) clearInterval(mockState.stream);
  mockState.stream = undefined;
  mockEmit({ sessionId: id, kind: "event", raw: { type: "agent_settled", aborted: true } });
}

export function mockPrompt(req: PromptRequest, emit: (ev: Event) => void): { disposition: string } {
  if (req.message === "/pis-plan on" || req.message === "/pis-plan off") {
    emit({
      sessionId: req.sessionId,
      kind: "extension-ui",
      raw: {
        type: "extension_ui_request",
        id: `mock-plan-${Date.now()}`,
        method: "setStatus",
        statusKey: "pis:plan",
        statusText: req.message.endsWith("on") ? "plan" : undefined,
      },
    });
    return { disposition: "handled" };
  }
  if (req.message.startsWith("/pis-goal ")) {
    const args = req.message.slice("/pis-goal ".length).trim();
    const goal = args === "clear" ? undefined : args.startsWith("set ") ? args.slice(4) : args;
    emit({
      sessionId: req.sessionId,
      kind: "extension-ui",
      raw: {
        type: "extension_ui_request",
        id: `mock-goal-${Date.now()}`,
        method: "setStatus",
        statusKey: "pis:goal",
        statusText: goal,
      },
    });
    return { disposition: "handled" };
  }
  if (mockState.stream) clearInterval(mockState.stream);
  const sessionId = req.sessionId;
  const stamp = Date.now();
  emit({ sessionId, kind: "event", raw: { type: "agent_start" } });
  emit({
    sessionId,
    kind: "event",
    raw: {
      type: "message_end",
      message: { role: "user", content: req.message, timestamp: stamp },
    },
  });
  const text =
    "Here is the shape of the change I would make.\n\n```go\nfunc invalidateRename(oldPath, newPath string) {\n    cache.Delete(oldPath)\n    cache.Delete(newPath)\n}\n```\n\n```mermaid\nflowchart LR\n  A[Watcher] --> B[Cache]\n  B --> C{Rename?}\n  C -->|yes| D[Invalidate old + new]\n  C -->|no| E[Keep entry]\n```\n\n| Path | Cache result |\n| --- | --- |\n| old | invalidated |\n| new | reloaded |\n\nThe old path alone was not enough: the next read reused the stale entry under the new path. The lookup is $O(1)$ either way.";
  let i = 0;
  mockState.stream = setInterval(() => {
    if (i === 0) {
      emit({
        sessionId,
        kind: "event",
        raw: {
          type: "message_start",
          message: {
            role: "assistant",
            content: [],
            model: "claude-sonnet-4-5",
            provider: "anthropic",
          },
        },
      });
    }
    const step = Math.max(2, Math.ceil(text.length / 90));
    const next = text.slice(i, i + step);
    i += step;
    if (next) emit({ sessionId, kind: "text", contentIndex: 0, delta: next });
    if (i >= text.length) {
      if (mockState.stream) clearInterval(mockState.stream);
      mockState.stream = undefined;
      emit({
        sessionId,
        kind: "event",
        raw: {
          type: "message_end",
          message: {
            role: "assistant",
            content: [{ type: "text", text }],
            model: "claude-sonnet-4-5",
            provider: "anthropic",
            stopReason: "stop",
            timestamp: stamp + 1,
            usage: {
              input: 100,
              output: 80,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 180,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
          },
        },
      });
      emit({ sessionId, kind: "event", raw: { type: "agent_settled", aborted: false } });
    }
  }, 24);
  return { disposition: "started" };
}

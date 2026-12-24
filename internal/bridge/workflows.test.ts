/// <reference types="bun" />
import { describe, expect, it, beforeEach } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Workflows } from "./workflows";

type Cmd = (args: string, ctx: any) => Promise<unknown>;

function fakePi() {
  const commands = new Map<string, Cmd>();
  const entries: { type: string; data: unknown }[] = [];
  const sent: { message: any; options?: any }[] = [];
  const userMessages: { content: string; options?: any }[] = [];
  const switches: unknown[] = [];
  const thinking: string[] = [];
  const pi = {
    registerCommand(name: string, spec: { description?: string; handler: Cmd }) {
      commands.set(name, spec.handler);
    },
    registerTool() {},
    on() {},
    appendEntry(type: string, data: unknown) {
      entries.push({ type, data });
    },
    async setModel(model: unknown) {
      switches.push(model);
      return true;
    },
    setThinkingLevel(level: string) {
      thinking.push(level);
    },
    sendMessage(message: any, options?: any) {
      sent.push({ message, options });
    },
    sendUserMessage(content: string, options?: any) {
      userMessages.push({ content, options });
    },
  };
  return { pi, commands, entries, sent, userMessages, switches, thinking };
}

function fakeCtx(_workspace: string, overrides: Record<string, unknown> = {}) {
  const statuses = new Map<string, string | undefined>();
  const notifications: { message: string; level?: string }[] = [];
  const compactions: any[] = [];
  let aborted = 0;
  const ctx: any = {
    ui: {
      setStatus(key: string, value?: string) {
        statuses.set(key, value);
      },
      notify(message: string, level?: string) {
        notifications.push({ message, level });
      },
    },
    sessionManager: {
      getBranch: () => [
        { message: { role: "user", content: "fix the bug" } },
        {
          message: { role: "assistant", content: [{ type: "text", text: "I will read the file" }] },
        },
      ],
    },
    modelRegistry: {
      find: (provider: string, model: string) => ({ provider, id: model }),
      complete: async () => ({
        content: [
          { type: "text", text: "blocker: missing test\nnit: rename helper" },
          { type: "text", text: "ok" },
        ],
      }),
    },
    model: { provider: "main", id: "strong" },
    getContextUsage: () => ({ tokens: 150, contextWindow: 1000, percent: 15 }),
    compact: (options: any) => compactions.push(options),
    abort: () => {
      aborted += 1;
    },
    waitForIdle: async () => {},
    ...overrides,
  };
  return { ctx, statuses, notifications, compactions, aborted: () => aborted };
}

function make(workspace = mkdtempSync(join(tmpdir(), "pis-wf-"))) {
  const { pi, ...rest } = fakePi();
  const workflows = new Workflows(pi as any, {
    workspace,
    planFile: join(workspace, ".pis-plan.md"),
    planDir: join(workspace, "plans"),
  });
  workflows.registerCommands();
  pi.registerCommand("pis-goal", {
    description: "Goal command",
    handler: async (args: string, ctx: any) => {
      workflows.goalCommand(args, ctx);
    },
  });
  return { workflows, workspace, ...rest };
}

beforeEach(() => {
  delete process.env.PIS_PREWALK_TARGET;
  delete process.env.PIS_ADVISOR;
  delete process.env.PIS_COMPACT_THRESHOLD;
  delete process.env.PIS_COMPACT_MIDTURN;
  delete process.env.PIS_STREAM_RULES;
  delete process.env.PIS_ROLE_MODELS;
});

describe("workflows goal", () => {
  it("stops auto-continuation without a check or budget", async () => {
    const { workflows, commands, sent, userMessages } = make();
    const { ctx, statuses } = fakeCtx(workflows["opts"].workspace);
    await commands.get("pis-goal")!("ship the feature", ctx);
    expect(statuses.get("pis:goal")).toContain("ship the feature");
    await workflows.onAgentSettled({ aborted: false }, ctx);
    expect(sent.length).toBe(0);
    expect(userMessages.length).toBe(0);
  });

  it("continues a goal that has a token budget", async () => {
    const { workflows, commands, sent } = make();
    const { ctx } = fakeCtx(workflows["opts"].workspace);
    await commands.get("pis-goal")!("write docs", ctx);
    await commands.get("pis-goal")!("budget 100", ctx);
    workflows.onMessageEnd(
      { message: { role: "assistant", usage: { input: 10, output: 10 } } },
      ctx,
    );
    await workflows.onAgentSettled({ aborted: false }, ctx);
    expect(
      sent.some(
        (item) =>
          item.message.customType === "pis-goal" && item.message.content.includes("standing goal"),
      ),
    ).toBe(true);
  });

  it("does not count tokens while a goal is paused", async () => {
    const { workflows, commands, sent } = make();
    const { ctx, notifications } = fakeCtx(workflows["opts"].workspace);
    await commands.get("pis-goal")!("write docs", ctx);
    await commands.get("pis-goal")!("budget 100", ctx);
    await commands.get("pis-goal")!("pause", ctx);
    workflows.onMessageEnd(
      { message: { role: "assistant", usage: { input: 80, output: 20 } } },
      ctx,
    );
    expect(notifications.some((n) => n.message.includes("budget reached"))).toBe(false);
    await commands.get("pis-goal")!("resume", ctx);
    await workflows.onAgentSettled({ aborted: false }, ctx);
    expect(sent.some((item) => item.message.content.includes("standing goal"))).toBe(true);
  });

  it("wraps up when the token budget is reached", async () => {
    const { workflows, commands, sent } = make();
    const { ctx, notifications } = fakeCtx(workflows["opts"].workspace);
    await commands.get("pis-goal")!("write docs", ctx);
    await commands.get("pis-goal")!("budget 100", ctx);
    workflows.onMessageEnd(
      { message: { role: "assistant", usage: { input: 80, output: 20, cacheWrite: 0 } } },
      ctx,
    );
    expect(sent.length).toBe(1);
    expect(sent[0]?.message.customType).toBe("pis-goal");
    expect(sent[0]?.options.deliverAs).toBe("followUp");
    expect(sent[0]?.message.content).toContain("budget is used");
    expect(notifications.some((n) => n.message.includes("budget reached"))).toBe(true);
    await workflows.onAgentSettled({ aborted: false }, ctx);
    expect(notifications.some((n) => n.message.includes("Goal paused"))).toBe(false);
  });

  it("runs the finish check and completes when it exits zero", async () => {
    const { workflows, commands, sent } = make();
    const workspace = workflows["opts"].workspace;
    const marker = join(workspace, "done.txt");
    const { ctx, statuses } = fakeCtx(workspace);
    await commands.get("pis-goal")!("finish it", ctx);
    await commands.get("pis-goal")!(`check test -f ${marker}`, ctx);
    await workflows.onAgentSettled({ aborted: false }, ctx);
    expect(sent.length).toBe(1);
    expect(sent[0]?.message.content).toContain("standing goal");
    writeFileSync(marker, "ok");
    await workflows.onAgentSettled({ aborted: false }, ctx);
    expect(sent.length).toBe(1);
    expect(statuses.get("pis:goal-usage")).toContain("done");
  });

  it("marks a goal done from the command", async () => {
    const { workflows, commands } = make();
    const { ctx, statuses } = fakeCtx(workflows["opts"].workspace);
    await commands.get("pis-goal")!("finish it", ctx);
    await commands.get("pis-goal")!("done", ctx);
    expect(statuses.get("pis:goal-usage")).toContain("done");
    await workflows.onAgentSettled({ aborted: false }, ctx);
    expect(commands.has("pis-goal")).toBe(true);
  });
});

describe("workflows loops", () => {
  it("runs a prompt once for count 1 and twice for count 2", async () => {
    const { workflows, commands, userMessages } = make();
    const { ctx } = fakeCtx(workflows["opts"].workspace);
    await commands.get("pis-loop")!("1 echo hi", ctx);
    expect(userMessages.length).toBe(1);
    await workflows.onAgentSettled({ aborted: false }, ctx);
    expect(userMessages.length).toBe(1);

    await commands.get("pis-loop")!("2 echo hi", ctx);
    expect(userMessages.length).toBe(2);
    await workflows.onAgentSettled({ aborted: false }, ctx);
    expect(userMessages.length).toBe(3);
    await workflows.onAgentSettled({ aborted: false }, ctx);
    expect(userMessages.length).toBe(3);
  });

  it("runs every iteration in a count above the default cap", async () => {
    const { workflows, commands, userMessages } = make();
    const { ctx } = fakeCtx(workflows["opts"].workspace);
    await commands.get("pis-loop")!("11 echo hi", ctx);
    for (let i = 0; i < 12; i += 1) {
      await workflows.onAgentSettled({ aborted: false }, ctx);
    }
    expect(userMessages.length).toBe(11);
  });

  it("stops a ratchet loop when the gate passes", async () => {
    const { workflows, commands, userMessages } = make();
    const { ctx, notifications } = fakeCtx(workflows["opts"].workspace);
    await commands.get("pis-ratchet")!("true improve", ctx);
    expect(userMessages.length).toBe(1);
    await workflows.onAgentSettled({ aborted: false }, ctx);
    expect(userMessages.length).toBe(1);
    expect(notifications.some((n) => n.message.includes("Ratchet done"))).toBe(true);
  });
});

describe("workflows stream rules", () => {
  it("blocks matching text once per run", () => {
    process.env.PIS_STREAM_RULES = JSON.stringify([
      { name: "drift", pattern: "danger", scope: "text", action: "block", message: "stop now" },
    ]);
    const { workflows, userMessages } = make();
    const { ctx, aborted, notifications } = fakeCtx(workflows["opts"].workspace);
    const event = {
      message: { role: "assistant", content: [{ type: "text", text: "this is danger" }] },
    };
    workflows.onAgentStart();
    workflows.onMessageUpdate(event, ctx);
    workflows.onMessageUpdate(event, ctx);
    expect(aborted()).toBe(1);
    expect(userMessages[0]?.content).toBe("stop now");
    expect(notifications.length).toBe(1);
    workflows.onAgentStart();
    workflows.onMessageUpdate(event, ctx);
    expect(aborted()).toBe(2);
  });

  it("fires reminders and blocks when rules share a pattern", () => {
    process.env.PIS_STREAM_RULES = JSON.stringify([
      { name: "warn", pattern: "danger", scope: "text", action: "remind", message: "be careful" },
      { name: "stop", pattern: "danger", scope: "text", action: "block", message: "stop now" },
    ]);
    const { workflows, sent, userMessages } = make();
    const { ctx, aborted, notifications } = fakeCtx(workflows["opts"].workspace);
    const event = {
      message: { role: "assistant", content: [{ type: "text", text: "this is danger" }] },
    };
    workflows.onAgentStart();
    workflows.onMessageUpdate(event, ctx);
    expect(aborted()).toBe(1);
    expect(notifications.length).toBe(2);
    expect(sent.some((item) => item.message.content.includes("be careful"))).toBe(true);
    expect(userMessages[0]?.content).toBe("stop now");
    workflows.onMessageUpdate(event, ctx);
    expect(aborted()).toBe(1);
    expect(notifications.length).toBe(2);
  });

  it("blocks a tool call by tool name", async () => {
    process.env.PIS_STREAM_RULES = JSON.stringify([
      {
        name: "secret",
        pattern: "secret",
        scope: "tool:write",
        action: "block",
        message: "no secrets",
      },
    ]);
    const { workflows, userMessages } = make();
    const { ctx, aborted } = fakeCtx(workflows["opts"].workspace);
    const result = await workflows.onToolCall("write", { path: "secret.txt", content: "x" }, ctx);
    expect(result).toEqual({ block: true, reason: 'Stream rule "secret": no secrets' });
    expect(aborted()).toBe(1);
    expect(userMessages[0]?.content).toBe("no secrets");
    expect(await workflows.onToolCall("read", { path: "secret.txt" }, ctx)).toBeUndefined();
  });
});

describe("workflows prewalk and advisor", () => {
  it("switches model after the first edit succeeds", async () => {
    process.env.PIS_PREWALK_TARGET = JSON.stringify({
      provider: "cheap",
      model: "small",
      thinking: "low",
    });
    const { workflows, switches, thinking } = make();
    const { ctx, statuses } = fakeCtx(workflows["opts"].workspace);
    await workflows.onToolCall("edit", { path: "a" }, ctx);
    expect(switches.length).toBe(0);
    await workflows.onToolExecutionEnd({ toolName: "edit", isError: true }, ctx);
    expect(switches.length).toBe(0);
    await workflows.onToolCall("edit", { path: "a" }, ctx);
    await workflows.onToolExecutionEnd({ toolName: "edit", isError: false }, ctx);
    expect(switches.length).toBe(1);
    expect(thinking).toEqual(["low"]);
    expect(statuses.get("pis:prewalk")).toBeUndefined();
    await workflows.onToolCall("edit", { path: "b" }, ctx);
    await workflows.onToolExecutionEnd({ toolName: "edit", isError: false }, ctx);
    expect(switches.length).toBe(1);
  });

  it("does not switch after editing the plan file", async () => {
    process.env.PIS_PREWALK_TARGET = JSON.stringify({ provider: "cheap", model: "small" });
    const { workflows, switches } = make();
    const { ctx } = fakeCtx(workflows["opts"].workspace);
    await workflows.onToolCall("edit", { path: ".pis-plan.md" }, ctx);
    await workflows.onToolExecutionEnd({ toolName: "edit", isError: false }, ctx);
    expect(switches.length).toBe(0);
    await workflows.onToolCall("edit", { path: "src/a.ts" }, ctx);
    await workflows.onToolExecutionEnd({ toolName: "edit", isError: false }, ctx);
    expect(switches.length).toBe(1);
  });

  it("does not switch for a preview-only ast edit", async () => {
    process.env.PIS_PREWALK_TARGET = JSON.stringify({ provider: "cheap", model: "small" });
    const { workflows, switches } = make();
    const { ctx } = fakeCtx(workflows["opts"].workspace);
    await workflows.onToolCall("pis_ast_edit", { pattern: "x", lang: "ts" }, ctx);
    await workflows.onToolExecutionEnd({ toolName: "pis_ast_edit", isError: false }, ctx);
    expect(switches.length).toBe(0);
  });

  it("keeps the advisor interval across agent runs", async () => {
    process.env.PIS_ADVISOR = JSON.stringify({
      model: { provider: "review", model: "r1" },
      mode: "turn",
      interval: 2,
      watch: "",
    });
    const { workflows, sent } = make();
    const { ctx } = fakeCtx(workflows["opts"].workspace);
    workflows.onAgentStart();
    await workflows.onTurnEnd(ctx);
    expect(sent.filter((item) => item.message.customType === "pis-advisor")).toHaveLength(0);
    workflows.onAgentStart();
    await workflows.onTurnEnd(ctx);
    expect(sent.filter((item) => item.message.customType === "pis-advisor")).toHaveLength(2);
  });

  it("sends advisor notes on turn end", async () => {
    process.env.PIS_ADVISOR = JSON.stringify({
      model: { provider: "review", model: "r1" },
      mode: "turn",
      interval: 1,
      watch: "",
    });
    const { workflows, sent } = make();
    const { ctx } = fakeCtx(workflows["opts"].workspace);
    await workflows.onTurnEnd(ctx);
    const notes = sent.filter((item) => item.message.customType === "pis-advisor");
    expect(notes.length).toBe(2);
    expect(notes[0]?.message.content).toBe("Advisor: blocker: missing test");
    expect(notes[1]?.message.content).toBe("Advisor: nit: rename helper");
  });
});

describe("workflows context control", () => {
  it("compacts at the threshold on turn end and mid-turn", async () => {
    process.env.PIS_COMPACT_THRESHOLD = "100";
    process.env.PIS_COMPACT_MIDTURN = "1";
    const { workflows } = make();
    const { ctx, compactions } = fakeCtx(workflows["opts"].workspace);
    await workflows.onTurnEnd(ctx);
    expect(compactions.length).toBe(1);
    await workflows.onToolExecutionEnd(ctx);
    expect(compactions.length).toBe(1);
    compactions[0]?.onComplete?.();
    await workflows.onToolExecutionEnd(ctx);
    expect(compactions.length).toBe(2);
  });

  it("elides old bulk tool output without a model call", async () => {
    const { workflows, commands } = make();
    const branch = Array.from({ length: 20 }, () => ({ message: { role: "user", content: "x" } }));
    const { ctx } = fakeCtx(workflows["opts"].workspace, {
      sessionManager: { getBranch: () => branch },
    });
    await commands.get("pis-shake")!("elide", ctx);
    const messages = Array.from({ length: 8 }, (_, index) => ({
      role: index % 2 === 0 ? "toolResult" : "user",
      content: [{ type: "text", text: "x".repeat(2000) }],
    }));
    const result = workflows.onContext({ messages });
    expect(result?.messages).toBeDefined();
    const first = result!.messages[0] as any;
    expect(first.content[0].text).toContain("elided");
    const last = result!.messages[7] as any;
    expect(last.content[0].text.length).toBe(2000);
  });

  it("drops old images", async () => {
    const { workflows, commands } = make();
    const branch = Array.from({ length: 8 }, (_, index) => ({
      message: {
        role: index % 2 === 0 ? "user" : "assistant",
        content: `step ${index}`,
      },
    }));
    const { ctx } = fakeCtx(workflows["opts"].workspace, {
      sessionManager: { getBranch: () => branch },
    });
    await commands.get("pis-shake")!("images", ctx);
    const messages = Array.from({ length: 8 }, () => ({
      role: "user",
      content: [
        { type: "image", data: "x", mimeType: "image/png" },
        { type: "text", text: "hello" },
      ],
    }));
    const result = workflows.onContext({ messages });
    const first = result?.messages[0] as any;
    expect(first.content.some((block: any) => block.type === "image")).toBe(false);
    const last = result?.messages[7] as any;
    expect(last.content.some((block: any) => block.type === "image")).toBe(true);
  });

  it("saves a handoff checkpoint on compact", async () => {
    const { workflows, commands } = make();
    const { ctx, compactions, notifications } = fakeCtx(workflows["opts"].workspace);
    await commands.get("pis-handoff")!("keep the API", ctx);
    expect(compactions.length).toBe(1);
    expect(compactions[0].customInstructions).toContain("Goal, Completed, Decisions");
    expect(compactions[0].customInstructions).toContain("Focus: keep the API");
    workflows.onSessionCompact({ compactionEntry: { summary: "# Goal\nfinish" } }, ctx);
    expect(compactions[0].onError).toBeTypeOf("function");
    const dir = join(workflows["opts"].planDir, "handoffs");
    expect(existsSync(dir)).toBe(true);
    const saved = readdirSync(dir)[0] ?? "";
    expect(readFileSync(join(dir, saved), "utf8")).toContain("# Goal");
    expect(notifications.some((n) => n.message.includes("Handoff checkpoint saved"))).toBe(true);
  });

  it("keeps a restored goal paused only when it was paused", async () => {
    const { workflows, commands, entries } = make();
    const { ctx, statuses } = fakeCtx(workflows["opts"].workspace);
    await commands.get("pis-goal")!("ship it", ctx);
    entries.splice(0, entries.length);
    workflows.restore(
      [{ type: "custom", customType: "pis-goal", data: { goal: "ship it", paused: false } }],
      ctx,
    );
    expect(statuses.get("pis:goal-usage") ?? "").not.toContain("paused");
    workflows.restore(
      [{ type: "custom", customType: "pis-goal", data: { goal: "ship it", paused: true } }],
      ctx,
    );
    expect(statuses.get("pis:goal-usage")).toContain("paused");
  });

  it("counts cached prompt tokens toward the goal budget", async () => {
    const { workflows, commands, sent } = make();
    const { ctx } = fakeCtx(workflows["opts"].workspace);
    await commands.get("pis-goal")!("ship it", ctx);
    await commands.get("pis-goal")!("budget 100", ctx);
    workflows.onMessageEnd(
      {
        message: {
          role: "assistant",
          usage: { input: 10, output: 10, cacheRead: 90, cacheWrite: 0, totalTokens: 110 },
        },
      },
      ctx,
    );
    expect(
      sent.some(
        (item) =>
          item.message.customType === "pis-goal" && /budget is used/.test(item.message.content),
      ),
    ).toBe(true);
  });
});

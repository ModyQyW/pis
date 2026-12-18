/**
 * Workflow features that run inside pi's extension API: goal budgets, prompt
 * loops, prewalk handoff, the advisor reviewer, stream rules, compaction
 * checks, and handoff/shake commands.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { closeSync, mkdirSync, openSync, readSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function flag(value: unknown): boolean {
  return value === true;
}

function readCappedText(path: string, max: number): string {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const buffer = Buffer.alloc(max);
    const count = readSync(fd, buffer, 0, max, 0);
    return buffer.subarray(0, count).toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function realEdit(name: string, input: Obj): boolean {
  if (["edit", "write", "multi_edit"].includes(name)) return true;
  if (name === "pis_conflicts") return str(input.action) === "resolve";
  if (name === "pis_notebook") {
    const action = str(input.action);
    return action === "edit" || action === "insert";
  }
  if (name === "pis_ast_edit") return input.apply === true;
  return false;
}

function isPlanFileInput(input: Obj, workspace: string, planFile: string): boolean {
  const candidate = str(input.path) || str(input.file_path);
  if (!candidate) return false;
  return resolve(workspace, candidate) === resolve(planFile);
}

interface UiContext {
  ui?: {
    setStatus?(key: string, value?: string): void;
    notify?(message: string, level?: string): void;
  };
  sessionManager?: { getBranch?: () => unknown[] };
  modelRegistry?: {
    find(provider: string, model: string): unknown;
    complete(model: unknown, context: unknown, options?: unknown): Promise<unknown>;
  };
  model?: unknown;
  getContextUsage?: () => { tokens?: number | null } | undefined;
  compact?: (options: unknown) => void;
  abort?: () => void;
  waitForIdle?: () => Promise<void>;
}

interface ModelRef {
  provider: string;
  model: string;
  thinking?: string;
}

interface ModelLike {
  provider?: unknown;
  id?: unknown;
  model?: unknown;
}

interface MessageLike {
  role?: unknown;
  content?: unknown;
  usage?: unknown;
}

interface EntryLike {
  type?: unknown;
  customType?: unknown;
  data?: unknown;
  message?: unknown;
  role?: unknown;
}

function parseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function modelLabel(ref: ModelRef): string {
  return `${ref.provider}/${ref.model}`;
}

function parseModelRef(raw: string): ModelRef | null {
  let text = raw.trim();
  let thinking = "";
  const colon = text.lastIndexOf(":");
  if (colon > 0) {
    const level = text.slice(colon + 1);
    if (["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(level)) {
      thinking = level;
      text = text.slice(0, colon);
    }
  }
  const slash = text.indexOf("/");
  if (slash <= 0 || slash === text.length - 1) return null;
  return { provider: text.slice(0, slash), model: text.slice(slash + 1), thinking };
}

function messageText(message: unknown): string {
  if (!isObj(message)) return "";
  const content = message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (!isObj(block) || block.type !== "text") return "";
      return str(block.text);
    })
    .join("");
}

function runShell(
  command: string,
  cwd: string,
  timeout = 120_000,
): { status: number | null; stdout: string; stderr: string; timedOut: boolean } {
  const options = {
    cwd,
    timeout,
    encoding: "utf8" as const,
    maxBuffer: 2 << 20,
  };
  const result =
    process.platform === "win32"
      ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command], options)
      : spawnSync("sh", ["-c", command], options);
  const error = result.error as NodeJS.ErrnoException | undefined;
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? error?.message ?? "",
    timedOut: error?.code === "ETIMEDOUT" || result.signal === "SIGTERM",
  };
}

function tokenize(input: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i] ?? "";
    if (quote) {
      if (c === quote) quote = "";
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      quoted = true;
      continue;
    }
    if (/\s/.test(c)) {
      if (cur || quoted) {
        out.push(cur);
        cur = "";
        quoted = false;
      }
      continue;
    }
    cur += c;
  }
  if (cur || quoted) out.push(cur);
  return out;
}

interface GoalState {
  objective: string;
  budget: number;
  tokens: number;
  check: string;
  paused: boolean;
  wrapped: boolean;
  completed: boolean;
}

interface LoopState {
  mode: "loop" | "ratchet" | "autoresearch";
  prompt: string;
  remaining: number;
  deadline: number;
  until: string;
  whileCmd: string;
  iterations: number;
  maxIterations: number;
  failures: number;
  best: number | null;
  stalled: number;
  armed: boolean;
  gate: string;
}

interface AdvisorConfig {
  model?: ModelRef | null;
  mode?: string;
  interval?: number;
  watch?: string;
}

interface StreamRule {
  name: string;
  pattern: string;
  scope: string;
  action: string;
  message: string;
}

interface CompiledRule extends StreamRule {
  re: RegExp;
}

function parseNumberFromOutput(text: string): number | null {
  const metric = /(?:metric|score|value)\s*[=:]\s*(-?\d+(?:\.\d+)?)/i.exec(text);
  if (metric?.[1]) return Number(metric[1]);
  const numbers = text.match(/-?\d+(?:\.\d+)?/g);
  if (!numbers || numbers.length === 0) return null;
  const last = numbers[numbers.length - 1];
  return last === undefined ? null : Number(last);
}

function parseDuration(input: string): number {
  let total = 0;
  const re = /(\d+)(d|h|m|s)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(input))) {
    const n = Number(match[1]);
    const unit = (match[2] ?? "").toLowerCase();
    total +=
      n * (unit === "d" ? 86_400_000 : unit === "h" ? 3_600_000 : unit === "m" ? 60_000 : 1000);
  }
  return total;
}

export class Workflows {
  private goal: GoalState = {
    objective: "",
    budget: 0,
    tokens: 0,
    check: "",
    paused: false,
    wrapped: false,
    completed: false,
  };
  private loop: LoopState | null = null;
  private prewalkTarget: ModelRef | null;
  private prewalkArmed = false;
  private prewalkPending = "";
  private prewalkStartModel: unknown = null;
  private advisor: AdvisorConfig | null;
  private turnCount = 0;
  private advisorBusy = false;
  private streamRules: CompiledRule[];
  private ruleFired = new Set<string>();
  private threshold: number;
  private midTurn: boolean;
  private compacting = false;
  private shake: { mode: "elide" | "images" | "thinking" } | null = null;
  private handoffPending: string | null = null;

  constructor(
    private pi: ExtensionAPI,
    private opts: { workspace: string; planFile: string; planDir: string },
  ) {
    this.prewalkTarget = parseJson<ModelRef | null>(process.env.PIS_PREWALK_TARGET, null);
    this.prewalkArmed = this.prewalkTarget !== null;
    this.advisor = parseJson<AdvisorConfig | null>(process.env.PIS_ADVISOR, null);
    if (this.advisor && !this.advisor.model?.provider) this.advisor = null;
    this.threshold = num(process.env.PIS_COMPACT_THRESHOLD, 0);
    this.midTurn = process.env.PIS_COMPACT_MIDTURN === "1";
    const rawRules = parseJson<StreamRule[]>(process.env.PIS_STREAM_RULES, []);
    this.streamRules = [];
    for (const rule of rawRules) {
      try {
        let pattern = rule.pattern;
        let flags = "";
        if (pattern.startsWith("(?i)")) {
          flags = "i";
          pattern = pattern.slice(4);
        }
        this.streamRules.push({ ...rule, re: new RegExp(pattern, flags) });
      } catch {
        // Invalid patterns are rejected before launch; skip if one slips through.
      }
    }
  }

  private status(ctx: UiContext, key: string, value?: string): void {
    ctx.ui?.setStatus?.(key, value);
  }

  private notify(ctx: UiContext, message: string, level = "info"): void {
    ctx.ui?.notify?.(message, level);
  }

  private goalStatusText(): string | undefined {
    if (!this.goal.objective) return undefined;
    const parts: string[] = [];
    if (this.goal.budget > 0) parts.push(`${this.goal.tokens}/${this.goal.budget} tok`);
    else if (this.goal.tokens > 0) parts.push(`${this.goal.tokens} tok`);
    if (this.goal.completed) parts.push("done");
    else if (this.goal.paused) parts.push("paused");
    return parts.length > 0 ? `goal · ${parts.join(" · ")}` : undefined;
  }

  private syncGoal(ctx: UiContext): void {
    this.status(ctx, "pis:goal", this.goal.objective || undefined);
    this.status(ctx, "pis:goal-usage", this.goalStatusText());
  }

  private recordGoal(): void {
    this.pi.appendEntry("pis-goal", {
      goal: this.goal.objective,
      budget: this.goal.budget,
      tokens: this.goal.tokens,
      check: this.goal.check,
      paused: this.goal.paused,
      completed: this.goal.completed,
    });
  }

  private setGoal(objective: string, ctx: UiContext, record = true): void {
    this.goal = {
      objective: objective.trim().slice(0, 4000),
      budget: 0,
      tokens: 0,
      check: "",
      paused: false,
      wrapped: false,
      completed: false,
    };
    this.syncGoal(ctx);
    if (record) {
      this.recordGoal();
      if (this.goal.objective) this.notify(ctx, "Goal set.");
    }
  }

  goalCommand(args: string, ctx: UiContext): void {
    const text = args.trim();
    if (!text || text === "status") {
      if (!this.goal.objective) {
        this.notify(ctx, "No goal is set.");
        return;
      }
      const parts = [`Goal: ${this.goal.objective}`];
      if (this.goal.budget > 0)
        parts.push(`Budget: ${this.goal.tokens}/${this.goal.budget} tokens`);
      else parts.push(`Tokens used: ${this.goal.tokens}`);
      if (this.goal.check) parts.push(`Finish check: ${this.goal.check}`);
      if (this.goal.completed) parts.push("Status: completed");
      else if (this.goal.paused) parts.push("Status: paused");
      this.notify(ctx, parts.join("\n"));
      return;
    }
    if (text === "clear" || text === "drop") {
      this.setGoal("", ctx);
      this.notify(ctx, "Goal cleared.");
      return;
    }
    if (text === "done" || text === "complete") {
      if (!this.goal.objective) {
        this.notify(ctx, "No goal is set.", "error");
        return;
      }
      this.goal.completed = true;
      this.goal.paused = false;
      this.syncGoal(ctx);
      this.recordGoal();
      this.notify(ctx, "Goal completed.");
      return;
    }
    if (text === "pause" || text === "resume") {
      if (!this.goal.objective) {
        this.notify(ctx, "No goal is set.", "error");
        return;
      }
      this.goal.paused = text === "pause";
      if (!this.goal.paused) {
        this.goal.wrapped = false;
        this.goal.completed = false;
      }
      this.syncGoal(ctx);
      this.recordGoal();
      this.notify(ctx, this.goal.paused ? "Goal paused." : "Goal resumed.");
      return;
    }
    if (text.startsWith("budget ")) {
      if (!this.goal.objective) {
        this.notify(ctx, "Set a goal first.", "error");
        return;
      }
      const value = text.slice(7).trim();
      if (value === "off") {
        this.goal.budget = 0;
      } else {
        const n = Math.floor(Number(value));
        if (!Number.isFinite(n) || n <= 0) {
          this.notify(ctx, "Usage: /pis-goal budget <tokens|off>", "error");
          return;
        }
        this.goal.budget = n;
        this.goal.wrapped = false;
      }
      this.syncGoal(ctx);
      this.recordGoal();
      this.notify(
        ctx,
        this.goal.budget > 0 ? `Goal budget: ${this.goal.budget} tokens.` : "Goal budget off.",
      );
      return;
    }
    if (text.startsWith("check ")) {
      if (!this.goal.objective) {
        this.notify(ctx, "Set a goal first.", "error");
        return;
      }
      const value = text.slice(6).trim();
      this.goal.check = value === "off" ? "" : value.slice(0, 2000);
      this.syncGoal(ctx);
      this.recordGoal();
      this.notify(
        ctx,
        this.goal.check ? `Goal finish check: ${this.goal.check}` : "Goal finish check off.",
      );
      return;
    }
    const objective = text.startsWith("set ") ? text.slice(4) : text;
    this.setGoal(objective, ctx);
  }

  restore(entries: unknown[], ctx: UiContext): void {
    const list = entries.filter(isObj) as EntryLike[];
    const last = [...list]
      .reverse()
      .find((entry) => entry.type === "custom" && entry.customType === "pis-goal");
    if (last && isObj(last.data) && str(last.data.goal)) {
      this.goal = {
        objective: str(last.data.goal),
        budget: num(last.data.budget),
        tokens: num(last.data.tokens),
        check: str(last.data.check),
        paused: flag(last.data.paused),
        wrapped: false,
        completed: flag(last.data.completed),
      };
      this.syncGoal(ctx);
    }
    if (this.prewalkArmed && this.prewalkTarget) {
      this.status(ctx, "pis:prewalk", `prewalk → ${modelLabel(this.prewalkTarget)}`);
    }
    if (this.advisor?.model) {
      this.status(ctx, "pis:advisor", `advisor ${modelLabel(this.advisor.model)}`);
    }
  }

  registerCommands(): void {
    this.pi.registerCommand("pis-loop", {
      description: "Repeat a prompt by count, duration, or shell condition",
      handler: async (args: string, rawCtx: unknown) => {
        this.loopCommand("loop", args, rawCtx as UiContext);
      },
    });
    this.pi.registerCommand("pis-ratchet", {
      description: "Repeat a prompt until a gate command passes",
      handler: async (args: string, rawCtx: unknown) => {
        this.loopCommand("ratchet", args, rawCtx as UiContext);
      },
    });
    this.pi.registerCommand("pis-autoresearch", {
      description: "Repeat a prompt while a benchmark metric improves",
      handler: async (args: string, rawCtx: unknown) => {
        this.loopCommand("autoresearch", args, rawCtx as UiContext);
      },
    });
    this.pi.registerCommand("pis-prewalk", {
      description: "Arm, cancel, or restart the model handoff after the first edit",
      handler: async (args: string, rawCtx: unknown) => {
        const ctx = rawCtx as UiContext;
        const text = args.trim();
        if (text === "off") {
          this.prewalkArmed = false;
          this.status(ctx, "pis:prewalk", undefined);
          this.notify(ctx, "Prewalk off.");
          return;
        }
        if (text === "restart") {
          if (this.prewalkStartModel && ctx.modelRegistry) {
            const start = this.prewalkStartModel as ModelLike;
            const id = str(start.id) || str(start.model);
            const model = ctx.modelRegistry.find(str(start.provider), id);
            if (model && this.pi.setModel) await this.pi.setModel(model);
          }
          this.prewalkArmed = Boolean(this.prewalkTarget);
          if (this.prewalkTarget)
            this.status(ctx, "pis:prewalk", `prewalk → ${modelLabel(this.prewalkTarget)}`);
          return;
        }
        if (text) {
          const roleModels = parseJson<Record<string, ModelRef>>(process.env.PIS_ROLE_MODELS, {});
          const target = text.startsWith("@")
            ? (roleModels[text.slice(1)] ?? null)
            : (roleModels[text] ?? parseModelRef(text));
          if (!target) {
            this.notify(ctx, `Unknown prewalk target: ${text}`, "error");
            return;
          }
          this.prewalkTarget = target;
        }
        if (!this.prewalkTarget) {
          this.notify(
            ctx,
            "No prewalk target is configured. Assign the smol role or set a target.",
            "error",
          );
          return;
        }
        this.prewalkArmed = true;
        this.status(ctx, "pis:prewalk", `prewalk → ${modelLabel(this.prewalkTarget)}`);
        this.notify(ctx, `Prewalk armed: next edit switches to ${modelLabel(this.prewalkTarget)}.`);
      },
    });
    this.pi.registerCommand("pis-handoff", {
      description: "Compact the session into a structured handoff checkpoint",
      handler: async (args: string, rawCtx: unknown) => {
        const ctx = rawCtx as UiContext;
        await ctx.waitForIdle?.();
        const focus = args.trim();
        const instructions = [
          "Create a structured handoff checkpoint.",
          "Use these sections: Goal, Completed, Decisions, Constraints, Open problems, Next steps, Key files.",
          "Keep exact paths, commands, and unresolved failures.",
          focus ? `Focus: ${focus}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        if (!ctx.compact) {
          this.notify(ctx, "Compaction is not available in this session.", "error");
          return;
        }
        this.handoffPending = focus;
        ctx.compact({
          customInstructions: instructions,
          onError: (error: Error) => {
            this.handoffPending = null;
            this.notify(ctx, `Handoff failed: ${error.message}`, "error");
          },
        });
      },
    });
    this.pi.registerCommand("pis-shake", {
      description: "Drop bulk tool output, images, or thinking from the active context",
      handler: async (args: string, rawCtx: unknown) => {
        const ctx = rawCtx as UiContext;
        const mode = (args.trim() || "elide") as "elide" | "images" | "thinking";
        if (!["elide", "images", "thinking"].includes(mode)) {
          this.notify(ctx, "Usage: /pis-shake [elide|images|thinking]", "error");
          return;
        }
        this.shake = { mode };
        this.notify(ctx, `Bulk content (${mode}) will be dropped from the active context.`);
      },
    });
  }

  private loopCommand(
    mode: "loop" | "ratchet" | "autoresearch",
    rawArgs: string,
    ctx: UiContext,
  ): void {
    const args = rawArgs.trim();
    if (args === "off" || args === "stop") {
      this.loop = null;
      this.status(ctx, "pis:loop", undefined);
      this.notify(ctx, "Loop stopped.");
      return;
    }
    if (args === "status") {
      if (!this.loop) {
        this.notify(ctx, "No loop is active.");
        return;
      }
      this.notify(
        ctx,
        `${this.loop.mode}: iteration ${this.loop.iterations}/${this.loop.maxIterations} · prompt: ${this.loop.prompt}`,
      );
      return;
    }
    const tokens = tokenize(args);
    let until = "";
    let whileCmd = "";
    let count = 0;
    let durationMs = 0;
    let maxIterations = mode === "autoresearch" ? 8 : 10;
    let maxExplicit = false;
    let gate = "";
    let rest: string[] = [];
    if (mode === "ratchet" || mode === "autoresearch") {
      gate = tokens[0] ?? "";
      rest = tokens.slice(1);
    } else {
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i] ?? "";
        if (tok === "--until") {
          if (i + 1 >= tokens.length) {
            this.notify(ctx, "Usage: /pis-loop [--until <cmd>] [--while <cmd>] <prompt>", "error");
            return;
          }
          until = tokens[++i] ?? "";
          continue;
        }
        if (tok === "--while") {
          if (i + 1 >= tokens.length) {
            this.notify(ctx, "Usage: /pis-loop [--until <cmd>] [--while <cmd>] <prompt>", "error");
            return;
          }
          whileCmd = tokens[++i] ?? "";
          continue;
        }
        if (tok === "--count") {
          const value = Math.floor(Number(tokens[++i] ?? ""));
          if (!Number.isFinite(value) || value <= 0) {
            this.notify(ctx, "Usage: /pis-loop --count <positive number>", "error");
            return;
          }
          count = value;
          continue;
        }
        if (tok === "--for") {
          const value = tokens[++i] ?? "";
          const parsed = parseDuration(value);
          if (parsed <= 0) {
            this.notify(ctx, "Usage: /pis-loop --for <duration>", "error");
            return;
          }
          durationMs = parsed;
          continue;
        }
        if (tok === "--max" && i + 1 < tokens.length) {
          maxIterations = Math.max(1, Math.min(100, num(tokens[++i], maxIterations)));
          maxExplicit = true;
          continue;
        }
        if (rest.length === 0 && /^\d+$/.test(tok)) {
          count = Number(tok);
          continue;
        }
        if (rest.length === 0 && /^(?:\d+(?:d|h|m|s))+$/i.test(tok)) {
          durationMs = parseDuration(tok);
          continue;
        }
        rest.push(tok);
      }
    }
    const prompt = rest.join(" ").trim();
    if (mode === "loop" && !maxExplicit) {
      if (count > 0) maxIterations = count;
      else if (durationMs > 0 || until || whileCmd) maxIterations = 0;
    }
    if ((mode === "ratchet" || mode === "autoresearch") && !gate) {
      this.notify(
        ctx,
        mode === "ratchet"
          ? "Usage: /pis-ratchet '<gate command>' [prompt]"
          : "Usage: /pis-autoresearch '<benchmark command>' [prompt]",
        "error",
      );
      return;
    }
    this.loop = {
      mode,
      prompt,
      remaining: count > 0 ? count : 0,
      deadline: durationMs > 0 ? Date.now() + durationMs : 0,
      until,
      whileCmd,
      iterations: 0,
      maxIterations,
      failures: 0,
      best: null,
      stalled: 0,
      armed: !prompt,
      gate,
    };
    this.status(ctx, "pis:loop", this.loopStatusText());
    if (!prompt) {
      this.notify(ctx, "Loop armed. Send the prompt to repeat.");
      return;
    }
    this.notify(ctx, `Loop started (${mode}).`);
    if (prompt) this.pi.sendUserMessage?.(prompt);
  }

  private loopStatusText(): string | undefined {
    if (!this.loop) return undefined;
    const progress =
      this.loop.maxIterations > 0
        ? `${this.loop.iterations}/${this.loop.maxIterations}`
        : `${this.loop.iterations}`;
    const parts = [`${this.loop.mode} ${progress}`];
    if (this.loop.remaining > 0) parts.push(`${this.loop.remaining} left`);
    if (this.loop.deadline > 0) {
      const secs = Math.max(0, Math.round((this.loop.deadline - Date.now()) / 1000));
      parts.push(`${secs}s left`);
    }
    return parts.join(" · ");
  }

  // --- hook methods called by bridge.ts -------------------------------------

  beforeAgentStart(event: unknown, ctx: UiContext): Record<string, string> {
    if (!this.prewalkStartModel && ctx.model) this.prewalkStartModel = ctx.model;
    const sections: Record<string, string> = {};
    if (this.goal.objective && !this.goal.paused && !this.goal.completed) {
      const lines = [
        "A standing goal is set for this session.",
        `Goal: ${this.goal.objective}`,
        "Keep working toward the goal until the finish check passes or the budget ends.",
        "The user still drives the session; do not treat the goal as permission for risky actions.",
      ];
      if (this.goal.check)
        lines.push(`Finish check command (exit 0 means done): ${this.goal.check}`);
      if (this.goal.budget > 0)
        lines.push(`Token budget: ${this.goal.budget} total (used ${this.goal.tokens}).`);
      sections["pis-goal"] = lines.join("\n");
    }
    if (this.prewalkArmed && this.prewalkTarget) {
      sections["pis-prewalk"] =
        "Prewalk is armed. Plan the task, write a todo list, then start the first edit. The model switches after that edit.";
    }
    if (isObj(event) && event.messageType === "user" && typeof event.prompt === "string") {
      if (this.loop?.armed && !event.prompt.trim().startsWith("/")) {
        const prompt = event.prompt.trim();
        if (prompt) {
          this.loop.prompt = prompt;
          this.loop.armed = false;
        }
      }
    }
    return sections;
  }

  async onToolCall(name: string, input: Obj, ctx: UiContext): Promise<unknown> {
    const toolRule = this.matchRule("tool", name, JSON.stringify(input));
    if (toolRule) {
      if (toolRule.action === "block") {
        try {
          this.pi.sendUserMessage?.(toolRule.message, { deliverAs: "followUp" });
          ctx.abort?.();
        } catch {
          // Abort may fail if the run ended at the same moment.
        }
        return {
          block: true,
          reason: `Stream rule "${toolRule.name}": ${toolRule.message}`,
        };
      }
      this.pi.sendMessage?.(
        {
          customType: "pis-stream-rule",
          content: `Stream rule "${toolRule.name}" (reminder): ${toolRule.message}`,
          display: true,
        },
        { deliverAs: "nextTurn" },
      );
      this.notify(ctx, `Stream rule reminder: ${toolRule.name}`, "warning");
    }
    if (!this.prewalkArmed || !this.prewalkTarget) {
      this.prewalkPending = "";
    } else if (realEdit(name, input)) {
      this.prewalkPending = isPlanFileInput(input, this.opts.workspace, this.opts.planFile)
        ? ""
        : name;
    }
    return undefined;
  }

  onMessageUpdate(event: unknown, ctx: UiContext): void {
    if (this.streamRules.length === 0 || !isObj(event)) return;
    const text = messageText(event.message);
    if (!text) return;
    const rule = this.matchRule("text", "", text);
    const firedKey = rule ? `${rule.name}\u0000${rule.scope}\u0000${rule.pattern}` : "";
    if (!rule || this.ruleFired.has(firedKey)) return;
    this.ruleFired.add(firedKey);
    this.notify(ctx, `Stream rule fired: ${rule.name}`, "warning");
    if (rule.action === "block") {
      try {
        this.pi.sendUserMessage?.(rule.message, { deliverAs: "followUp" });
        ctx.abort?.();
      } catch {
        // Abort may fail if the run ended at the same moment.
      }
    } else {
      this.pi.sendMessage?.(
        {
          customType: "pis-stream-rule",
          content: `Stream rule "${rule.name}" (reminder): ${rule.message}`,
          display: true,
        },
        { deliverAs: "followUp", triggerTurn: false },
      );
    }
  }

  onAgentStart(): void {
    this.ruleFired.clear();
  }

  onMessageEnd(event: unknown, ctx: UiContext): void {
    if (!isObj(event) || !isObj(event.message)) return;
    const message = event.message as MessageLike;
    if (message.role !== "assistant" || !isObj(message.usage)) return;
    const usage = message.usage;
    const sum = num(usage.input) + num(usage.output) + num(usage.cacheRead) + num(usage.cacheWrite);
    const tokens = Math.max(num(usage.totalTokens), sum);
    if (tokens <= 0) return;
    if (!this.goal.objective || this.goal.completed || this.goal.paused) return;
    this.goal.tokens += tokens;
    if (this.goal.budget > 0 && this.goal.tokens >= this.goal.budget && !this.goal.wrapped) {
      this.goal.wrapped = true;
      this.notify(
        ctx,
        `Goal budget reached (${this.goal.tokens}/${this.goal.budget} tokens). Sending a wrap-up turn.`,
        "warning",
      );
      this.pi.sendMessage?.(
        {
          customType: "pis-goal",
          content:
            "The goal token budget is used. Stop the loop, summarize progress, list remaining work, and do not start new changes.",
          display: true,
        },
        { deliverAs: "followUp", triggerTurn: true },
      );
    }
    this.syncGoal(ctx);
    this.recordGoal();
  }

  async onTurnEnd(ctx: UiContext): Promise<void> {
    this.turnCount += 1;
    if (this.advisor?.model && this.advisor.mode !== "agent-end") {
      const interval = Math.max(1, this.advisor.interval || 1);
      if (this.turnCount % interval === 0) await this.runAdvisor(ctx);
    }
    this.checkCompaction(ctx);
  }

  async onToolExecutionEnd(event: unknown, ctx?: UiContext): Promise<void> {
    const context = ctx ?? (event as UiContext);
    const name = isObj(event) ? str(event.toolName) : "";
    const failed = isObj(event) && event.isError === true;
    if (
      this.prewalkArmed &&
      this.prewalkPending &&
      !failed &&
      (!name || name === this.prewalkPending) &&
      this.prewalkTarget
    ) {
      const model = context.modelRegistry?.find(
        this.prewalkTarget.provider,
        this.prewalkTarget.model,
      );
      if (model && this.pi.setModel) {
        const ok = await this.pi.setModel(model);
        if (ok !== false) {
          if (this.prewalkTarget.thinking) this.pi.setThinkingLevel?.(this.prewalkTarget.thinking);
          this.prewalkArmed = false;
          this.prewalkPending = "";
          this.status(context, "pis:prewalk", undefined);
          this.notify(
            context,
            `Prewalk: switched to ${modelLabel(this.prewalkTarget)} after the first edit.`,
          );
        } else {
          this.notify(context, "Prewalk could not switch: the model has no login.", "error");
        }
      }
    }
    if (!name || name === this.prewalkPending) this.prewalkPending = "";
    if (this.midTurn) this.checkCompaction(context);
  }

  private checkCompaction(ctx: UiContext): void {
    if (this.threshold <= 0 || this.compacting || !ctx.compact) return;
    const tokens = ctx.getContextUsage?.()?.tokens ?? 0;
    if (tokens < this.threshold) return;
    this.compacting = true;
    this.notify(ctx, `Context reached ${tokens} tokens; compacting at the configured threshold.`);
    ctx.compact({
      onComplete: () => {
        this.compacting = false;
      },
      onError: () => {
        this.compacting = false;
      },
    });
  }

  private matchRule(kind: "text" | "tool", toolName: string, text: string): CompiledRule | null {
    for (const rule of this.streamRules) {
      const scope = rule.scope || "text";
      if (kind === "tool") {
        if (scope !== "tool" && scope !== `tool:${toolName}`) continue;
      } else if (scope !== "text") {
        continue;
      }
      let matched = false;
      try {
        matched = rule.re.test(text);
      } catch {
        matched = false;
      }
      if (matched) return rule;
    }
    return null;
  }

  private async runAdvisor(ctx: UiContext): Promise<void> {
    if (this.advisorBusy || !this.advisor?.model) return;
    const registry = ctx.modelRegistry;
    if (!registry) return;
    this.advisorBusy = true;
    try {
      const model = registry.find(this.advisor.model.provider, this.advisor.model.model);
      if (!model) return;
      const entries = ctx.sessionManager?.getBranch?.() ?? [];
      const recent: { role: string; text: string }[] = [];
      for (const raw of entries) {
        if (!isObj(raw)) continue;
        const entry = raw as EntryLike;
        const msg = isObj(entry.message) ? entry.message : raw;
        if (!isObj(msg) || typeof msg.role !== "string") continue;
        const text = messageText(msg);
        if (!text) continue;
        recent.push({ role: msg.role, text });
        if (recent.length > 20) recent.shift();
      }
      const lines = recent.map(({ role, text }) => `${role}: ${text.slice(0, 1200)}`);
      let watch = this.advisor.watch || "";
      const watcher = readCappedText(join(this.opts.workspace, "WATCHDOG.md"), 4000);
      if (watcher) watch = `${watch}\n${watcher}`.trim();
      const result = await registry.complete(model, {
        systemPrompt: [
          "You are an advisor reviewing a coding session as it runs.",
          "Find missed requirements, wrong assumptions, and unverified claims.",
          "Return at most 2 lines. Start each line with nit:, concern:, or blocker:.",
          "If nothing matters, return ok.",
          watch ? `Review priorities:\n${watch}` : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
        messages: [
          {
            role: "user",
            content: [{ type: "text", text: `Recent session:\n${lines.join("\n")}` }],
          },
        ],
      });
      const content = isObj(result) && Array.isArray(result.content) ? result.content : [];
      const text = content
        .map((block) => (isObj(block) && block.type === "text" ? str(block.text) : ""))
        .join("\n")
        .trim();
      if (!text || /^ok\.?$/i.test(text)) return;
      const notes = text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => /^(nit|concern|blocker):/i.test(line))
        .slice(0, 2);
      for (const note of notes) {
        this.pi.sendMessage?.(
          { customType: "pis-advisor", content: `Advisor: ${note}`, display: true },
          { deliverAs: "steer", triggerTurn: true },
        );
      }
    } catch {
      // Advisor errors must not stop the main run.
    } finally {
      this.advisorBusy = false;
    }
  }

  async onAgentSettled(event: unknown, ctx: UiContext): Promise<void> {
    if (isObj(event) && event.aborted === true) {
      if (this.goal.objective && !this.goal.completed) {
        this.goal.paused = true;
        this.syncGoal(ctx);
        this.recordGoal();
      }
      if (this.loop) {
        this.loop = null;
        this.status(ctx, "pis:loop", undefined);
        this.notify(ctx, "Loop stopped: run aborted.");
      }
      return;
    }
    if (this.advisor?.model && this.advisor.mode === "agent-end") {
      await this.runAdvisor(ctx);
    }
    if (this.goal.objective && !this.goal.completed && !this.goal.paused) {
      if (this.goal.check) {
        const result = runShell(this.goal.check, this.opts.workspace, 60_000);
        if (result.status === 0) {
          this.goal.completed = true;
          this.notify(ctx, "Goal finish check passed. Goal completed.");
          this.syncGoal(ctx);
          this.recordGoal();
        } else if (result.status !== 1) {
          this.goal.paused = true;
          const label = result.timedOut ? "timeout" : (result.status ?? "error");
          this.notify(ctx, `Goal finish check failed (exit ${label}). Goal paused.`, "error");
          this.syncGoal(ctx);
          this.recordGoal();
        }
      }
      if (this.goal.objective && !this.goal.completed && !this.goal.paused) {
        if (this.goal.budget > 0 && this.goal.tokens >= this.goal.budget) {
          this.goal.paused = true;
          this.syncGoal(ctx);
          this.recordGoal();
        } else if ((this.goal.check || this.goal.budget > 0) && !this.goal.wrapped) {
          // Auto-continuation needs a stop condition. A goal without a check
          // or budget stays as prompt guidance until the user marks it done.
          this.pi.sendMessage?.(
            {
              customType: "pis-goal",
              content:
                "Continue working toward the standing goal. Verify the deliverables and stop when they pass.",
              display: false,
            },
            { deliverAs: "followUp", triggerTurn: true },
          );
        }
      }
    }
    this.continueLoop(ctx);
  }

  private continueLoop(ctx: UiContext): void {
    const loop = this.loop;
    if (!loop || !loop.prompt) return;
    if (loop.deadline > 0 && Date.now() >= loop.deadline) {
      this.loop = null;
      this.status(ctx, "pis:loop", undefined);
      this.notify(ctx, "Loop stopped: duration ended.");
      return;
    }
    const testCondition = (command: string): boolean | null => {
      const result = runShell(command, this.opts.workspace, 60_000);
      if (result.status === 0) return true;
      if (result.status === 1) return false;
      this.loop = null;
      this.status(ctx, "pis:loop", undefined);
      const label = result.timedOut ? "timeout" : (result.status ?? "error");
      this.notify(ctx, `Loop stopped: condition command failed (exit ${label}).`, "error");
      return null;
    };
    if (loop.until) {
      const passed = testCondition(loop.until);
      if (passed === null) return;
      if (passed) {
        this.loop = null;
        this.status(ctx, "pis:loop", undefined);
        this.notify(ctx, "Loop stopped: --until condition passed.");
        return;
      }
    }
    if (loop.whileCmd) {
      const active = testCondition(loop.whileCmd);
      if (active === null) return;
      if (!active) {
        this.loop = null;
        this.status(ctx, "pis:loop", undefined);
        this.notify(ctx, "Loop stopped: --while condition ended.");
        return;
      }
    }
    if (loop.mode === "ratchet") {
      const result = runShell(loop.gate, this.opts.workspace, 300_000);
      if (result.status === 0) {
        this.loop = null;
        this.status(ctx, "pis:loop", undefined);
        this.notify(ctx, "Ratchet done: gate passed.");
        return;
      }
      if (result.status !== 1) {
        this.loop = null;
        this.status(ctx, "pis:loop", undefined);
        this.notify(ctx, `Ratchet stopped: gate command failed (exit ${result.status}).`, "error");
        return;
      }
      loop.failures += 1;
      if (loop.failures >= 4) {
        this.loop = null;
        this.status(ctx, "pis:loop", undefined);
        this.notify(ctx, "Ratchet stopped: the gate plateaued after 4 tries.", "warning");
        return;
      }
    }
    if (loop.mode === "autoresearch") {
      const result = runShell(loop.gate, this.opts.workspace, 300_000);
      const metric = parseNumberFromOutput(result.stdout);
      if (result.status !== 0 || metric === null) {
        this.loop = null;
        this.status(ctx, "pis:loop", undefined);
        this.notify(ctx, "Autoresearch stopped: the benchmark returned no metric.", "error");
        return;
      }
      if (loop.best === null) {
        loop.best = metric;
      } else if (metric > loop.best) {
        loop.best = metric;
        loop.stalled = 0;
      } else {
        loop.stalled += 1;
        if (loop.stalled >= 2) {
          this.loop = null;
          this.status(ctx, "pis:loop", undefined);
          this.notify(ctx, `Autoresearch done: best metric ${loop.best}.`);
          return;
        }
      }
    }
    if (loop.remaining > 0) {
      loop.remaining -= 1;
      if (loop.remaining === 0) {
        this.loop = null;
        this.status(ctx, "pis:loop", undefined);
        this.notify(ctx, "Loop finished: count reached.");
        return;
      }
    }
    loop.iterations += 1;
    if (loop.maxIterations > 0 && loop.iterations >= loop.maxIterations) {
      this.loop = null;
      this.status(ctx, "pis:loop", undefined);
      this.notify(ctx, "Loop finished: iteration cap reached.");
      return;
    }
    this.status(ctx, "pis:loop", this.loopStatusText());
    this.pi.sendUserMessage?.(loop.prompt);
  }

  onContext(event: unknown): { messages: unknown[] } | undefined {
    if (!this.shake || !isObj(event) || !Array.isArray(event.messages)) return undefined;
    const { mode } = this.shake;
    const cutoff = Math.max(0, event.messages.length - 4);
    let changed = false;
    const messages = event.messages.map((message, index) => {
      if (index >= cutoff || !isObj(message)) return message;
      const content = message.content;
      if (mode === "thinking" || mode === "images") {
        if (!Array.isArray(content)) return message;
        const dropType = mode === "thinking" ? "thinking" : "image";
        const next = content.filter((block) => !(isObj(block) && block.type === dropType));
        if (next.length === content.length) return message;
        changed = true;
        return { ...message, content: next };
      }
      if (message.role !== "toolResult" || !Array.isArray(content)) return message;
      const text = messageText(message);
      if (text.length < 1000) return message;
      changed = true;
      return {
        ...message,
        content: [
          {
            type: "text",
            text: `[bulk output elided by /pis-shake: ${text.length} characters]`,
          },
        ],
      };
    });
    return changed ? { messages } : undefined;
  }

  onSessionCompact(event: unknown, ctx: UiContext): void {
    if (this.handoffPending === null) return;
    const entry = isObj(event) ? event.compactionEntry : undefined;
    const summary = isObj(entry) ? str(entry.summary).trim() : "";
    this.handoffPending = null;
    if (!summary) return;
    try {
      const dir = join(this.opts.planDir, "handoffs");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `handoff-${Date.now()}.md`);
      writeFileSync(file, `${summary}\n`, "utf8");
      this.notify(ctx, `Handoff checkpoint saved: ${file}`);
    } catch (error) {
      this.notify(ctx, `Could not save handoff checkpoint: ${String(error)}`, "error");
    }
  }
}

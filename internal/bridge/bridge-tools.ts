import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { MAX_MEMORIES, type MemoryEntry } from "./memory_store";
import { COMPLETE_TOOL, REVIEW_TOOL, isNoisePath } from "./policy";

/** Subset of the pi UI context that bridge modes and commands use. */
export type UiContext = {
  ui: {
    setStatus(key: string, value: string | undefined): void;
    notify(message: string, level: string): void;
  };
};

/** Narrow memory store interface for bridge memory tools. */
export type BridgeMemoryStore = {
  readMemories: () => MemoryEntry[];
  appendMemoryOp: (op: Record<string, unknown>) => boolean;
  cleanTags: (value: unknown) => string[];
};

/** Narrow HTTP client interface for the subagent tool. */
export type BridgeAgentsClient = {
  request: (
    path: string,
    init?: { method?: string; body?: unknown; timeoutMs?: number },
  ) => Promise<Record<string, unknown>>;
};

export type RegisterBridgeToolsOptions = {
  planFile: string;
  planMaxChars: number;
  isPlanActive: () => boolean;
  isReviewActive: () => boolean;
  setReview: (on: boolean, ctx: UiContext, record?: boolean) => void;
  memory: BridgeMemoryStore | null;
  agents: BridgeAgentsClient | null;
};

/** Wraps plain text as a pi tool result payload. */
export function toolText(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

/** Reads a string from an untrusted tool parameter or JSON field. */
export function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Reads a finite number from an untrusted tool parameter or JSON field. */
export function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Registers the core bridge tools: plan completion, review verdict, optional
 * memory tools, and the optional subagent control tool.
 */
export function registerBridgeTools(pi: ExtensionAPI, options: RegisterBridgeToolsOptions): void {
  const { planFile, planMaxChars, isPlanActive, isReviewActive, setReview, memory, agents } =
    options;

  pi.registerTool({
    name: COMPLETE_TOOL,
    label: "Complete plan",
    description:
      "Record the decision-ready plan. Call alone, as the last action, when the plan is complete. Never call it for exploration or a partial draft.",
    promptSnippet: "Complete the plan once it is decision-ready",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        plan: {
          type: "string",
          description: "The complete Markdown plan. Omit when the plan file already holds it.",
        },
      },
    },
    execute: async (_toolCallId: string, params: Record<string, unknown>) => {
      if (!isPlanActive()) {
        return toolText("Plan mode is not active. Turn it on to complete a plan.");
      }
      let raw = typeof params?.plan === "string" ? params.plan : "";
      if (!raw.trim()) {
        try {
          const info = statSync(planFile);
          if (info.isFile() && info.size > 0 && info.size <= planMaxChars * 4) {
            raw = readFileSync(planFile, "utf8");
          }
        } catch {
          // Keep the empty plan so the caller receives the write-first message.
        }
      }
      const body = raw.trim();
      if (!body) {
        return toolText(`Write the complete plan to ${planFile} first.`);
      }
      if (body.length > planMaxChars) {
        return toolText(`The plan exceeds ${planMaxChars} characters.`);
      }
      pi.appendEntry("pis-plan-ready", { plan: body });
      return {
        content: [{ type: "text", text: "Plan recorded. PiS asks the user to approve it." }],
        details: { plan: body },
        terminate: true,
      };
    },
  });

  pi.registerTool({
    name: REVIEW_TOOL,
    label: "Complete review",
    description:
      "Record the review verdict. Call once, as the last action, after checking the change. Findings must name a changed line.",
    promptSnippet: "Record the review verdict and findings",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        verdict: {
          type: "string",
          enum: ["approve", "comment", "request_changes"],
          description:
            "approve: no blocking bug; comment: optional fix; request_changes: must fix.",
        },
        summary: {
          type: "string",
          description: "Two or three sentences on the change and the verdict.",
        },
        findings: {
          type: "array",
          description: "Bugs introduced or left by this change. Empty for approve.",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              path: { type: "string", description: "Repository-relative path." },
              line: { type: "number", description: "1-based line in the changed file." },
              severity: { type: "string", enum: ["error", "warning", "info"] },
              priority: { type: "string", enum: ["P0", "P1", "P2", "P3"] },
              confidence: { type: "string", enum: ["high", "medium", "low"] },
              title: { type: "string" },
              body: { type: "string", description: "Why it fails and how to fix it." },
            },
            required: ["path", "line", "severity", "priority", "confidence", "title", "body"],
          },
        },
      },
      required: ["verdict", "summary"],
    },
    execute: async (
      _toolCallId: string,
      params: Record<string, unknown>,
      _signal?: AbortSignal,
      _onUpdate?: unknown,
      context?: unknown,
    ) => {
      if (!isReviewActive()) {
        return toolText(
          "Review mode is not active. The user starts a review from the Changes panel.",
        );
      }
      const rawVerdict = asText(params?.verdict).replace(/-/g, "_");
      if (!["approve", "comment", "request_changes"].includes(rawVerdict)) {
        return toolText("verdict must be approve, comment, or request_changes.");
      }
      const summary = typeof params?.summary === "string" ? params.summary.trim() : "";
      if (!summary || summary.length > 4000) {
        return toolText("summary is required and must be at most 4000 characters.");
      }
      const rawFindings = Array.isArray(params?.findings) ? params.findings : [];
      if (rawFindings.length > 50) {
        return toolText("Report at most 50 findings.");
      }
      const findings: Array<Record<string, unknown>> = [];
      for (const value of rawFindings) {
        if (!value || typeof value !== "object") return toolText("Each finding must be an object.");
        const finding = value as Record<string, unknown>;
        const path = typeof finding.path === "string" ? finding.path.trim() : "";
        const title = typeof finding.title === "string" ? finding.title.trim() : "";
        const body = typeof finding.body === "string" ? finding.body.trim() : "";
        const severity = asText(finding.severity) || "error";
        const priority = asText(finding.priority).toUpperCase();
        const confidence = asText(finding.confidence).toLowerCase();
        const line = Number(finding.line);
        if (!path || !title || !body) return toolText("Every finding needs path, title, and body.");
        if (!["error", "warning", "info"].includes(severity)) {
          return toolText("severity must be error, warning, or info.");
        }
        if (!["P0", "P1", "P2", "P3"].includes(priority)) {
          return toolText("priority must be P0, P1, P2, or P3.");
        }
        if (!["high", "medium", "low"].includes(confidence)) {
          return toolText("confidence must be high, medium, or low.");
        }
        if (!Number.isInteger(line) || line < 1) {
          return toolText(`Finding ${title}: line must be a positive integer.`);
        }
        if (title.length > 200 || body.length > 2000 || path.length > 500) {
          return toolText(`Finding ${title} is too long.`);
        }
        if (isNoisePath(path)) continue;
        findings.push({ path, line, severity, priority, confidence, title, body });
      }
      const result = { verdict: rawVerdict, summary, findings };
      pi.appendEntry("pis-review-result", result);
      // Restore tools after the verdict so the user can act on findings without
      // running a second command.
      if (context && typeof context === "object" && "ui" in context) {
        setReview(false, context as UiContext);
      }
      const lines = [
        `## Review: ${rawVerdict.replace("_", " ")}`,
        "",
        summary,
        "",
        ...findings.map(
          (finding) =>
            `- ${asText(finding.path)}:${asNumber(finding.line)} **${asText(finding.severity)} ${asText(finding.priority)}** (${asText(finding.confidence)} confidence) ${asText(finding.title)} — ${asText(finding.body)}`,
        ),
      ];
      return {
        content: [{ type: "text", text: lines.join("\n") }],
        details: { review: result },
        terminate: true,
      };
    },
  });

  if (memory) {
    pi.registerTool({
      name: "pis_memory_save",
      label: "Save memory",
      description:
        "Save a durable fact, preference, decision, or convention to PiS memory. Use for facts that help future sessions; do not save transient task state or secrets.",
      promptSnippet: "Save a durable fact to PiS memory",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          text: { type: "string", description: "One self-contained sentence or short paragraph." },
          tags: { type: "array", items: { type: "string" }, description: "Up to 12 short tags." },
          pinned: { type: "boolean", description: "Pinned entries are injected in every session." },
        },
        required: ["text"],
      },
      execute: async (_toolCallId: string, params: Record<string, unknown>) => {
        const text = typeof params?.text === "string" ? params.text.trim() : "";
        if (!text || text.length > 4000) {
          return toolText("Memory text is required and must be at most 4000 characters.");
        }
        if (memory.readMemories().length >= MAX_MEMORIES) {
          return toolText(`Memory is full (${MAX_MEMORIES} entries). Forget an entry first.`);
        }
        const now = new Date().toISOString();
        const entry: MemoryEntry = {
          id: randomUUID(),
          text,
          tags: memory.cleanTags(params?.tags),
          pinned: params?.pinned === true,
          createdAt: now,
          updatedAt: now,
        };
        if (!memory.appendMemoryOp({ op: "add", entry })) {
          return toolText("Could not write the memory file.");
        }
        return toolText(`Saved memory ${entry.id}.`);
      },
    });

    pi.registerTool({
      name: "pis_memory_search",
      label: "Search memory",
      description:
        "Search saved PiS memories by text or tag before asking the user to repeat a decision.",
      promptSnippet: "Search saved PiS memories",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: {
            type: "string",
            description: "Words to find. Empty lists the newest and pinned entries.",
          },
          limit: { type: "number", description: "1 to 50, default 10." },
        },
      },
      execute: async (_toolCallId: string, params: Record<string, unknown>) => {
        const query = typeof params?.query === "string" ? params.query.trim().toLowerCase() : "";
        const rawLimit = Number(params?.limit ?? 10);
        const limit = Number.isFinite(rawLimit)
          ? Math.min(50, Math.max(1, Math.floor(rawLimit)))
          : 10;
        const terms = query.split(/\s+/).filter(Boolean);
        const entries = memory.readMemories();
        const scored = entries
          .map((entry) => {
            let score = entry.pinned ? 1 : 0;
            const haystack = `${entry.text} ${entry.tags.join(" ")}`.toLowerCase();
            for (const term of terms) {
              if (haystack.includes(term)) score += 2;
            }
            return { entry, score };
          })
          .filter((item) => terms.length === 0 || item.score > (item.entry.pinned ? 1 : 0))
          .sort((a, b) => b.score - a.score || b.entry.updatedAt.localeCompare(a.entry.updatedAt))
          .slice(0, limit);
        if (scored.length === 0) return toolText("No matching memory.");
        return toolText(
          scored
            .map(({ entry }) => {
              const tags = entry.tags.length ? ` [${entry.tags.join(", ")}]` : "";
              return `- ${entry.id}${entry.pinned ? " (pinned)" : ""}: ${entry.text}${tags}`;
            })
            .join("\n"),
        );
      },
    });

    pi.registerTool({
      name: "pis_memory_forget",
      label: "Forget memory",
      description: "Forget one saved PiS memory by id when it is wrong or obsolete.",
      promptSnippet: "Forget a saved PiS memory",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: { id: { type: "string" } },
        required: ["id"],
      },
      execute: async (_toolCallId: string, params: Record<string, unknown>) => {
        const id = typeof params?.id === "string" ? params.id.trim() : "";
        if (!id) return toolText("An id is required.");
        if (!memory.readMemories().some((entry) => entry.id === id)) {
          return toolText("No memory has that id.");
        }
        if (!memory.appendMemoryOp({ op: "forget", id })) {
          return toolText("Could not write the memory file.");
        }
        return toolText(`Forgot memory ${id}.`);
      },
    });
  }

  if (agents) {
    pi.registerTool({
      name: "pis_agent",
      label: "Run an agent",
      description:
        "Start and control a named PiS agent. Use it only when the user asks for a subagent. spawn waits for the result by default; set wait false for background work.",
      promptSnippet: "Run a named PiS subagent",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          action: {
            type: "string",
            enum: ["list", "spawn", "status", "steer", "stop", "output"],
          },
          agent: { type: "string", description: "Agent id or name for spawn." },
          task: { type: "string", description: "What the agent should do." },
          runId: { type: "string", description: "Run id for status, steer, stop, or output." },
          message: { type: "string", description: "Steering message." },
          wait: {
            type: "boolean",
            description: "Wait for a spawned agent to settle. Default true.",
          },
        },
        required: ["action"],
      },
      execute: async (
        _toolCallId: string,
        params: Record<string, unknown>,
        signal?: AbortSignal,
      ) => {
        const action = asText(params?.action);
        try {
          if (action === "list") {
            const data = await agents.request("/definitions");
            const defs = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
            if (defs.length === 0) return toolText("No agents are defined.");
            return toolText(
              defs
                .map(
                  (def) =>
                    `- ${asText(def.name)} (${asText(def.id)})${def.enabled === false ? " disabled" : ""}: ${asText(def.instructions).slice(0, 160)}`,
                )
                .join("\n"),
            );
          }
          if (action === "spawn") {
            const agent = typeof params?.agent === "string" ? params.agent : "";
            const task = typeof params?.task === "string" ? params.task : "";
            if (!agent || !task) return toolText("spawn needs agent and task.");
            const run = await agents.request("/spawn", {
              method: "POST",
              body: { agent, task },
              timeoutMs: 120_000,
            });
            const runId = asText(run.id);
            if (!runId) return toolText("spawn returned no run id.");
            if (params?.wait === false) {
              return toolText(
                `Started ${asText(run.name) || agent} as run ${runId}. Use status to watch it.`,
              );
            }
            for (let i = 0; i < 600; i += 1) {
              if (signal?.aborted) {
                return toolText(`Cancelled waiting for run ${runId}.`);
              }
              await delay(1000);
              const current = await agents.request(`/run?id=${encodeURIComponent(runId)}`);
              const status = asText(current.status);
              if (["settled", "stopped", "error"].includes(status)) {
                const output: Record<string, unknown> = await agents
                  .request(`/output?id=${encodeURIComponent(runId)}`)
                  .catch(() => ({}));
                const text = asText(output.output).slice(0, 64_000);
                return toolText(
                  `Run ${runId} ${status}.${current.error ? `\nError: ${asText(current.error)}` : ""}\n\n${text || "(no output)"}`,
                );
              }
            }
            return toolText(`Run ${runId} is still working. Use status to watch it.`);
          }
          if (action === "status") {
            const runId = asText(params?.runId);
            if (!runId) return toolText("status needs runId.");
            const run = await agents.request(`/run?id=${encodeURIComponent(runId)}`);
            return toolText(
              [
                `Run ${runId}: ${asText(run.status)}`,
                `Agent: ${asText(run.name)}`,
                `Task: ${asText(run.task)}`,
                run.error ? `Error: ${asText(run.error)}` : "",
                `Cost: $${asNumber(run.cost).toFixed(4)}`,
              ]
                .filter(Boolean)
                .join("\n"),
            );
          }
          if (action === "steer") {
            const runId = asText(params?.runId);
            const message = typeof params?.message === "string" ? params.message : "";
            if (!runId || !message) return toolText("steer needs runId and message.");
            await agents.request("/steer", { method: "POST", body: { id: runId, message } });
            return toolText(`Steering message sent to ${runId}.`);
          }
          if (action === "stop") {
            const runId = asText(params?.runId);
            if (!runId) return toolText("stop needs runId.");
            await agents.request("/stop", { method: "POST", body: { id: runId } });
            return toolText(`Stopped ${runId}.`);
          }
          if (action === "output") {
            const runId = asText(params?.runId);
            if (!runId) return toolText("output needs runId.");
            const data = await agents.request(`/output?id=${encodeURIComponent(runId)}`);
            return toolText(
              typeof data.output === "string" ? data.output || "(no output)" : "(no output)",
            );
          }
          return toolText("Unknown action.");
        } catch (error) {
          return toolText(
            `Agent request failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      },
    });
  }
}

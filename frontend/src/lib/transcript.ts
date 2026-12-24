import type { Entry } from "../mygo";
import {
  normalizeUsage,
  type AgentMessage,
  type ContentBlock,
  type ImageContent,
  type Usage,
} from "./pi-types";

export type ToolResultView = {
  id: string;
  name: string;
  text: string;
  images: ImageContent[];
  details?: unknown;
  isError: boolean;
  durationMs?: number;
  usage?: Usage;
};

export type ToolRunView = {
  id: string;
  name: string;
  args: Record<string, unknown>;
  text: string;
  isError?: boolean;
  running: boolean;
  durationMs?: number;
};

export type ToolBlock = {
  kind: "tool";
  id: string;
  name: string;
  args: Record<string, unknown>;
  result?: ToolResultView;
  run?: ToolRunView;
};

export type AssistantBlock =
  | { kind: "text"; text: string }
  | { kind: "thinking"; text: string; redacted?: boolean }
  | { kind: "image"; image: ImageContent }
  | ToolBlock;

export type ChatItem =
  | {
      kind: "user";
      id: string;
      text: string;
      images: ImageContent[];
      timestamp?: string;
    }
  | {
      kind: "assistant";
      id: string;
      blocks: AssistantBlock[];
      model?: string;
      provider?: string;
      usage?: Usage;
      durationMs?: number;
      error?: string;
      stopReason?: string;
      timestamp?: string;
      live?: boolean;
    }
  | {
      kind: "notification";
      id: string;
      name?: string;
      status?: string;
      error?: string;
      exitCode?: number;
    }
  | {
      kind: "tool";
      id: string;
      tool: ToolBlock;
    }
  | {
      kind: "compaction";
      id: string;
      summary: string;
      tokensBefore?: number;
    }
  | {
      kind: "branch";
      id: string;
      summary: string;
      fromId?: string;
    }
  | {
      kind: "note";
      id: string;
      text: string;
    };

export type LiveAssistant = {
  blocks: AssistantBlock[];
  startedAt: number;
  model?: string;
  provider?: string;
  usage?: Usage;
};

function messageContent(msg: AgentMessage | null): ContentBlock[] {
  if (!msg) return [];
  if (msg.role === "user" || msg.role === "custom") {
    if (typeof msg.content === "string") return [{ type: "text", text: msg.content }];
    return Array.isArray(msg.content) ? (msg.content as ContentBlock[]) : [];
  }
  if (msg.role === "assistant") return Array.isArray(msg.content) ? msg.content : [];
  if (msg.role === "toolResult") return Array.isArray(msg.content) ? msg.content : [];
  return [];
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b): b is Extract<ContentBlock, { type: "text" }> => b?.type === "text")
    .map((b) => b.text)
    .join("\n");
}

function imagesOf(content: unknown): ImageContent[] {
  if (!Array.isArray(content)) return [];
  return content.filter((b): b is ImageContent => b?.type === "image");
}

function isToolCall(block: ContentBlock): block is Extract<ContentBlock, { type: "toolCall" }> {
  return block.type === "toolCall";
}

function toolResultView(msg: AgentMessage): ToolResultView | null {
  if (msg.role !== "toolResult") return null;
  const content = msg.content;
  return {
    id: msg.toolCallId,
    name: msg.toolName,
    text: contentText(content),
    images: imagesOf(content),
    details: msg.details,
    isError: Boolean(msg.isError),
    durationMs: msg.durationMs,
    usage: normalizeUsage(msg.usage),
  };
}

function assistantBlocks(
  content: unknown,
  results: Map<string, ToolResultView>,
  runs: Record<string, ToolRunView>,
): AssistantBlock[] {
  if (!Array.isArray(content)) return [];
  const out: AssistantBlock[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "text") out.push({ kind: "text", text: block.text });
    else if (block.type === "thinking")
      out.push({ kind: "thinking", text: block.thinking, redacted: block.redacted });
    else if (block.type === "image") out.push({ kind: "image", image: block });
    else if (isToolCall(block)) {
      out.push({
        kind: "tool",
        id: block.id,
        name: block.name,
        args: block.arguments ?? {},
        result: results.get(block.id),
        run: runs[block.id],
      });
    }
  }
  return out;
}

/** Marks the note that says the transcript is a prefix of a longer session. */
export const TRUNCATED_NOTE_ID = "truncated-transcript";

/** TranscriptIndex is the compiled form of the recorded entries. */
export type TranscriptIndex = {
  items: ChatItem[];
  results: Map<string, ToolResultView>;
};

/**
 * indexEntries compiles the recorded entries. Call it when entries or runs
 * change, not when live text changes: a streaming delta must not rebuild
 * the whole transcript.
 */
export function indexEntries(
  entries: Entry[],
  runs: Record<string, ToolRunView> = {},
): TranscriptIndex {
  const results = new Map<string, ToolResultView>();
  const paired = new Set<string>();
  for (const entry of entries) {
    if (entry.type !== "message" || !entry.message) continue;
    const msg = entry.message as AgentMessage;
    if (msg.role === "toolResult") {
      const view = toolResultView(msg);
      if (view) results.set(view.id, view);
    } else if (msg.role === "assistant") {
      if (!Array.isArray(msg.content)) continue;
      for (const block of msg.content) {
        if (isToolCall(block)) paired.add(block.id);
      }
    }
  }

  const items: ChatItem[] = [];
  for (const entry of entries) {
    switch (entry.type) {
      case "message": {
        if (!entry.message) break;
        const msg = entry.message as AgentMessage;
        if (msg.role === "user") {
          const content = messageContent(msg);
          items.push({
            kind: "user",
            id: entry.id,
            text: contentText(content),
            images: imagesOf(content),
            timestamp: entry.timestamp,
          });
        } else if (msg.role === "assistant") {
          const blocks = assistantBlocks(msg.content, results, runs);
          if (blocks.length > 0) {
            items.push({
              kind: "assistant",
              id: entry.id,
              blocks,
              model: msg.model,
              provider: msg.provider,
              usage: normalizeUsage(msg.usage),
              durationMs: msg.durationMs,
              error: msg.stopReason === "error" ? msg.errorMessage : undefined,
              stopReason: msg.stopReason,
              timestamp: entry.timestamp,
            });
          }
        } else if (msg.role === "toolResult") {
          if (!paired.has(msg.toolCallId)) {
            const view = results.get(msg.toolCallId);
            if (view) {
              items.push({
                kind: "tool",
                id: entry.id,
                tool: {
                  kind: "tool",
                  id: view.id,
                  name: view.name,
                  args: {},
                  result: view,
                },
              });
            }
          }
        }
        break;
      }
      case "compaction":
        items.push({
          kind: "compaction",
          id: entry.id,
          summary: entry.summary ?? "",
          tokensBefore: entry.tokensBefore,
        });
        break;
      case "branch_summary":
        items.push({
          kind: "branch",
          id: entry.id,
          summary: entry.summary ?? "",
          fromId: entry.fromId,
        });
        break;
      case "custom_message": {
        // pi writes {customType, content, display} with no role wrapper. Older
        // files may carry a full message object instead.
        const raw = entry.message;
        const msg =
          raw && typeof raw === "object" && "role" in raw
            ? (raw as AgentMessage)
            : ({ role: "custom", content: raw ?? "" } as AgentMessage);
        const text = contentText(messageContent(msg));
        if (entry.customType === "background-task-notification") {
          items.push({
            kind: "notification",
            id: entry.id,
            ...backgroundNotification(text, entry.data),
          });
        } else if (text) {
          items.push({ kind: "note", id: entry.id, text });
        }
        break;
      }
      default:
        break;
    }
  }
  return { items, results };
}

/**
 * overlayRuns applies live tool run state to an indexed transcript without
 * reindexing recorded entries. Only affected assistant blocks are copied.
 */
export function overlayRuns(
  index: TranscriptIndex,
  runs: Record<string, ToolRunView>,
): TranscriptIndex {
  let changed = false;
  const items = index.items.map((item) => {
    if (item.kind !== "assistant") return item;
    let blocks: AssistantBlock[] | null = null;
    for (let i = 0; i < item.blocks.length; i += 1) {
      const block = item.blocks[i];
      if (!block || block.kind !== "tool") continue;
      const run = runs[block.id];
      if (block.run === run) continue;
      if (!blocks) blocks = item.blocks.slice();
      blocks[i] = { ...block, run };
      changed = true;
    }
    return blocks ? { ...item, blocks } : item;
  });
  return changed ? { ...index, items } : index;
}

/**
 * withLive appends the live assistant item and the truncation note to an
 * indexed transcript. It copies only the item array, so a streaming delta
 * costs O(items) references instead of a full rebuild.
 */
export function withLive(
  index: TranscriptIndex,
  live: LiveAssistant | null,
  runs: Record<string, ToolRunView> = {},
  truncated = false,
): ChatItem[] {
  const tail = live && live.blocks.length > 0 ? liveAssistantItem(live, index.results, runs) : null;
  if (!tail && !truncated) return index.items;
  const items = index.items.slice();
  if (tail) items.push(tail);
  if (truncated) {
    // The renderer supplies the copy so the string stays translatable.
    items.push({ kind: "note", id: TRUNCATED_NOTE_ID, text: "" });
  }
  return items;
}

function liveAssistantItem(
  live: LiveAssistant,
  results: Map<string, ToolResultView>,
  runs: Record<string, ToolRunView>,
): ChatItem {
  const blocks: AssistantBlock[] = live.blocks
    .filter((block): block is AssistantBlock => Boolean(block))
    .map((block) => {
      if (block.kind === "tool") {
        return {
          ...block,
          result: results.get(block.id) ?? block.result,
          run: runs[block.id] ?? block.run,
        };
      }
      return block;
    });
  return {
    kind: "assistant",
    id: `live-${live.startedAt}`,
    blocks,
    model: live.model,
    provider: live.provider,
    usage: live.usage,
    live: true,
  };
}

export function buildTranscript(
  entries: Entry[],
  live: LiveAssistant | null,
  runs: Record<string, ToolRunView> = {},
  truncated = false,
): ChatItem[] {
  return withLive(indexEntries(entries, runs), live, runs, truncated);
}

/** A short target for a tool row, derived from common argument shapes. */
export function toolTarget(name: string, args: Record<string, unknown>): string {
  const str = (key: string) => (typeof args[key] === "string" ? (args[key] as string) : "");
  switch (name) {
    case "bash":
    case "powershell":
      return str("command");
    case "read":
    case "write":
    case "edit":
      return str("path");
    case "grep":
    case "find":
      return [str("pattern"), str("path")].filter(Boolean).join("  ");
    case "ls":
      return str("path") || ".";
    case "todo":
      return str("action");
    case "ask_user_question": {
      const questions = Array.isArray(args.questions) ? args.questions.length : 0;
      return questions ? `${questions} question${questions === 1 ? "" : "s"}` : "";
    }
    case "subagent":
      return str("description") || str("agent") || "";
    default: {
      const first = Object.values(args).find((v) => typeof v === "string") as string | undefined;
      return first ?? "";
    }
  }
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringField(data: Record<string, unknown> | null, key: string): string {
  const value = data?.[key];
  return typeof value === "string" ? value : "";
}

function xmlTag(text: string, name: string): string {
  const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
  if (!match?.[1]) return "";
  return match[1]
    .trim()
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function backgroundNotification(
  content: string,
  details: unknown,
): {
  name?: string;
  status?: string;
  error?: string;
  exitCode?: number;
} {
  const data = recordValue(details);
  const rawExit = data?.["exitCode"];
  const exitText = xmlTag(content, "exit-code");
  const exitCode = typeof rawExit === "number" ? rawExit : exitText ? Number(exitText) : undefined;
  return {
    name: stringField(data, "name") || xmlTag(content, "task-name") || undefined,
    status: stringField(data, "status") || xmlTag(content, "status") || undefined,
    error: stringField(data, "error") || xmlTag(content, "error") || undefined,
    exitCode: exitCode != null && Number.isFinite(exitCode) ? exitCode : undefined,
  };
}

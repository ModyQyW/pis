import { toast } from "../lib/toast";
import type { ContextBreakdown, Entry, Model } from "../mygo";
import {
  normalizeUsage,
  type Attachment,
  type CommandInfo,
  type ContentBlock,
  type ExtensionDialog,
  type ExtensionUIRequest,
  type PiEvent,
  type SessionStats,
} from "../lib/pi-types";
import type { AssistantBlock, LiveAssistant, ToolRunView } from "../lib/transcript";
import { loadDraft } from "./chat-drafts";

export type SessionStatus = "loading" | "ready" | "error" | "exited";

export type ChatSession = {
  key: string;
  appId?: string;
  path?: string;
  cwd: string;
  name: string;
  entries: Entry[];
  /** The initial transcript load completed, so any recorded plan is historical. */
  transcriptLoaded: boolean;
  /** The transcript file was longer than the read limit; entries are a prefix. */
  truncated?: boolean;
  live: LiveAssistant | null;
  runs: Record<string, ToolRunView>;
  streaming: boolean;
  compacting: boolean;
  status: SessionStatus;
  error?: string;
  model?: Model | null;
  models: Model[];
  thinking?: string;
  thinkingLevels: string[];
  autoCompaction: boolean;
  draft: string;
  stats?: SessionStats;
  context?: ContextBreakdown;
  commands: CommandInfo[];
  queues: { steering: string[]; followUp: string[] };
  retry?: { attempt: number; maxAttempts: number; message?: string };
  attachments: Attachment[];
  dialogs: ExtensionDialog[];
  statuses: Record<string, string>;
  widgets: Record<string, string[]>;
  extensionTitle?: string;
  startedAt: number;
  removedAttachmentIds?: string[];
};

const now = () => Date.now();

/** emptySession creates a new loading session with any saved draft restored. */
export function emptySession(input: {
  key: string;
  cwd: string;
  name: string;
  path?: string;
}): ChatSession {
  const session: ChatSession = {
    key: input.key,
    cwd: input.cwd,
    name: input.name,
    path: input.path,
    entries: [],
    transcriptLoaded: false,
    live: null,
    runs: {},
    streaming: false,
    compacting: false,
    status: "loading",
    draft: "",
    models: [],
    thinkingLevels: [],
    autoCompaction: true,
    commands: [],
    queues: { steering: [], followUp: [] },
    attachments: [],
    dialogs: [],
    statuses: {},
    widgets: {},
    startedAt: now(),
  };
  session.draft = loadDraft(session);
  return session;
}

/** updateLive appends a text or thinking delta to the live assistant block. */
export function updateLive(
  cur: ChatSession,
  kind: "text" | "thinking",
  index: number,
  delta: string,
): LiveAssistant {
  const live: LiveAssistant = cur.live
    ? { ...cur.live, blocks: [...cur.live.blocks] }
    : { blocks: [], startedAt: now(), model: cur.model?.id, provider: cur.model?.provider };
  const block = live.blocks[index];
  if (kind === "thinking") {
    if (!block || block.kind !== "thinking") {
      live.blocks[index] = { kind: "thinking", text: delta };
    } else {
      live.blocks[index] = { ...block, text: block.text + delta };
    }
  } else {
    if (!block || block.kind !== "text") {
      live.blocks[index] = { kind: "text", text: delta };
    } else {
      live.blocks[index] = { ...block, text: block.text + delta };
    }
  }
  return live;
}

/** ensureLive returns the current live assistant message or creates an empty one. */
export function ensureLive(cur: ChatSession): LiveAssistant {
  return (
    cur.live ?? {
      blocks: [],
      startedAt: now(),
      model: cur.model?.id,
      provider: cur.model?.provider,
    }
  );
}

/** textOfBlock extracts text from a text or thinking assistant block. */
export function textOfBlock(block: AssistantBlock | undefined): string {
  if (!block) return "";
  if (block.kind === "text" || block.kind === "thinking") return block.text;
  return "";
}

/** partialText joins text blocks from a tool execution result payload. */
export function partialText(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (block && typeof block === "object" && (block as { type?: string }).type === "text") {
        return String((block as { text?: string }).text ?? "");
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

/** reduceEvent applies a pi protocol event to a chat session. */
export function reduceEvent(cur: ChatSession, event: PiEvent): ChatSession {
  switch (event.type) {
    case "agent_start":
    case "turn_start":
      return { ...cur, streaming: true, error: undefined };
    case "agent_settled":
      return { ...cur, streaming: false, retry: undefined };
    case "message_start": {
      const msg = event.message;
      if (msg.role === "assistant") {
        const live = ensureLive(cur);
        return {
          ...cur,
          live: {
            ...live,
            model: msg.model ?? live.model,
            provider: msg.provider ?? live.provider,
            usage: msg.usage ?? live.usage,
          },
        };
      }
      return cur;
    }
    case "message_end": {
      const msg = event.message;
      const normalized =
        msg.role === "assistant" ? { ...msg, usage: normalizeUsage(msg.usage) } : msg;
      const entry: Entry = {
        id: `live-${msg.timestamp ?? now()}-${cur.entries.length}`,
        type: "message",
        message: normalized,
        role: msg.role,
        timestamp:
          typeof msg.timestamp === "number" && Number.isFinite(msg.timestamp)
            ? new Date(msg.timestamp).toISOString()
            : new Date(now()).toISOString(),
      };
      if (msg.role === "assistant") {
        const usage = normalizeUsage(msg.usage);
        return {
          ...cur,
          entries: [...cur.entries, entry],
          live: null,
          streaming:
            msg.stopReason === "stop" || msg.stopReason === "toolUse" ? cur.streaming : false,
          stats: usage
            ? {
                ...cur.stats,
                tokens: usage,
                cost: usage.cost?.total ?? 0,
              }
            : cur.stats,
          error: msg.stopReason === "error" ? (msg.errorMessage ?? "model error") : cur.error,
        };
      }
      if (msg.role === "user") {
        return { ...cur, entries: [...cur.entries, entry], streaming: true };
      }
      return { ...cur, entries: [...cur.entries, entry] };
    }
    case "message_update": {
      const chunk = event.assistantMessageEvent;
      const live = ensureLive(cur);
      const next: LiveAssistant = {
        ...live,
        blocks: [...live.blocks],
        usage: normalizeUsage(event.usage) ?? live.usage,
      };
      const index = chunk.contentIndex ?? 0;
      switch (chunk.type) {
        case "text_start":
          next.blocks[index] = { kind: "text", text: "" };
          break;
        case "thinking_start":
          next.blocks[index] = { kind: "thinking", text: "" };
          break;
        case "text_end":
          next.blocks[index] = {
            kind: "text",
            text: chunk.content ?? textOfBlock(next.blocks[index]),
          };
          break;
        case "thinking_end":
          next.blocks[index] = {
            kind: "thinking",
            text: chunk.content ?? textOfBlock(next.blocks[index]),
          };
          break;
        case "toolcall_start": {
          if (chunk.id && chunk.toolName) {
            next.blocks[index] = {
              kind: "tool",
              id: chunk.id,
              name: chunk.toolName,
              args: {},
              run: cur.runs[chunk.id],
            };
          }
          break;
        }
        case "toolcall_end": {
          if (chunk.toolCall) {
            next.blocks[index] = {
              kind: "tool",
              id: chunk.toolCall.id,
              name: chunk.toolCall.name,
              args: chunk.toolCall.arguments,
              run: cur.runs[chunk.toolCall.id],
            };
          }
          break;
        }
        default:
          break;
      }
      return { ...cur, live: next };
    }
    case "tool_execution_start": {
      const runs = {
        ...cur.runs,
        [event.toolCallId]: {
          id: event.toolCallId,
          name: event.toolName,
          args: event.args ?? {},
          text: "",
          running: true,
        },
      };
      return { ...cur, runs, streaming: true };
    }
    case "tool_execution_update": {
      const prev = cur.runs[event.toolCallId];
      const text = partialText(event.partialResult);
      return {
        ...cur,
        runs: {
          ...cur.runs,
          [event.toolCallId]: {
            id: event.toolCallId,
            name: event.toolName,
            args: event.args ?? prev?.args ?? {},
            text: text || prev?.text || "",
            running: true,
          },
        },
      };
    }
    case "tool_execution_end": {
      const prev = cur.runs[event.toolCallId];
      const text = partialText(event.result) || prev?.text || "";
      return {
        ...cur,
        runs: {
          ...cur.runs,
          [event.toolCallId]: {
            id: event.toolCallId,
            name: event.toolName,
            args: prev?.args ?? {},
            text,
            isError: event.isError,
            running: false,
            durationMs: event.durationMs,
          },
        },
      };
    }
    case "entry_appended": {
      const entry = event.entry;
      if (!entry || entry.type !== "custom_message") return cur;
      const extra = entry as Entry & { content?: unknown; details?: unknown; display?: boolean };
      if (extra.display === false) return cur;
      if (cur.entries.some((item) => item.id === entry.id)) return cur;
      return {
        ...cur,
        entries: [
          ...cur.entries,
          { ...entry, message: entry.message ?? extra.content, data: entry.data ?? extra.details },
        ],
      };
    }
    case "queue_update":
      return { ...cur, queues: { steering: event.steering ?? [], followUp: event.followUp ?? [] } };
    case "session_info_changed":
      return { ...cur, name: event.name || cur.name };
    case "thinking_level_changed":
      return { ...cur, thinking: event.level };
    case "compaction_start":
      return { ...cur, compacting: true };
    case "compaction_end": {
      if (event.result) {
        const entry: Entry = {
          id: `compaction-${now()}`,
          type: "compaction",
          summary: event.result.summary,
          tokensBefore: event.result.tokensBefore,
          firstKeptEntryId: event.result.firstKeptEntryId,
        };
        return { ...cur, compacting: false, entries: [...cur.entries, entry] };
      }
      return {
        ...cur,
        compacting: false,
        error: event.errorMessage || (event.aborted ? "compaction aborted" : cur.error),
      };
    }
    case "auto_retry_start":
      return {
        ...cur,
        retry: {
          attempt: event.attempt,
          maxAttempts: event.maxAttempts,
          message: event.errorMessage,
        },
      };
    case "auto_retry_end":
      return {
        ...cur,
        retry: undefined,
        error: event.success ? undefined : (event.finalError ?? cur.error),
      };
    case "model_select":
      return event.model ? { ...cur, model: event.model } : cur;
    case "error":
      return { ...cur, error: event.error || cur.error };
    case "extension_error":
      return {
        ...cur,
        error: `${event.extensionPath ?? "extension"}: ${event.error ?? "error"}`,
      };
    default:
      return cur;
  }
}

function stopRunningRuns(runs: Record<string, ToolRunView>): Record<string, ToolRunView> {
  let next: Record<string, ToolRunView> | null = null;
  for (const [id, run] of Object.entries(runs)) {
    if (!run.running) continue;
    if (!next) next = { ...runs };
    next[id] = { ...run, running: false };
  }
  return next ?? runs;
}

function finalizedEntries(cur: ChatSession): Entry[] {
  const live = cur.live;
  if (!live || live.blocks.length === 0) return cur.entries;
  const content: ContentBlock[] = [];
  for (const block of live.blocks) {
    if (!block) continue;
    if (block.kind === "text") {
      if (block.text) content.push({ type: "text", text: block.text });
    } else if (block.kind === "thinking") {
      if (block.text) {
        content.push({ type: "thinking", thinking: block.text, redacted: block.redacted });
      }
    } else if (block.kind === "image") {
      content.push({ type: "image", data: block.image.data, mimeType: block.image.mimeType });
    } else if (block.kind === "tool") {
      content.push({ type: "toolCall", id: block.id, name: block.name, arguments: block.args });
    }
  }
  if (content.length === 0) return cur.entries;
  return [
    ...cur.entries,
    {
      id: `live-${live.startedAt}`,
      type: "message",
      role: "assistant",
      message: {
        role: "assistant",
        content,
        model: live.model,
        provider: live.provider,
        usage: live.usage,
      },
      timestamp: new Date(live.startedAt).toISOString(),
    },
  ];
}

/**
 * settleSession clears live-only state after pi exits or stops. Partial output
 * stays in the transcript, running tools stop, and pending retries, queues,
 * compaction, and dialogs are cleared.
 */
export function settleSession(cur: ChatSession, patch: Partial<ChatSession>): ChatSession {
  return {
    ...cur,
    ...patch,
    entries: finalizedEntries(cur),
    live: null,
    runs: stopRunningRuns(cur.runs),
    compacting: false,
    retry: undefined,
    queues: { steering: [], followUp: [] },
  };
}

/** applyExtensionUI applies an extension UI request to a chat session. */
export function applyExtensionUI(cur: ChatSession, req: ExtensionUIRequest): ChatSession {
  if (req.method === "notify") {
    const text = req.message ?? "";
    if (req.notifyType === "error") toast.error(text);
    else if (req.notifyType === "warning") toast.warning(text);
    else toast(text);
    return cur;
  }
  if (req.method === "setStatus") {
    const statuses = { ...cur.statuses };
    if (req.statusKey) {
      if (req.statusText) statuses[req.statusKey] = req.statusText;
      else delete statuses[req.statusKey];
    }
    return { ...cur, statuses };
  }
  if (req.method === "setWidget") {
    const widgets = { ...cur.widgets };
    if (req.widgetKey) {
      if (req.widgetLines && req.widgetLines.length) widgets[req.widgetKey] = req.widgetLines;
      else delete widgets[req.widgetKey];
    }
    return { ...cur, widgets };
  }
  if (req.method === "setTitle") {
    return { ...cur, extensionTitle: req.title };
  }
  if (req.method === "set_editor_text") {
    return { ...cur, draft: req.text ?? "" };
  }
  if (
    req.method === "select" ||
    req.method === "confirm" ||
    req.method === "input" ||
    req.method === "editor" ||
    req.method === "custom"
  ) {
    const dialog = req as ExtensionDialog;
    if (cur.dialogs.some((d) => d.id === dialog.id)) return cur;
    return { ...cur, dialogs: [...cur.dialogs, dialog] };
  }
  // Custom extension components have no RPC renderer. Map any request that
  // carries text, options, or input into the dock as an explicit fallback.
  if (req.title || req.message || req.options?.length || req.placeholder || req.prefill) {
    const dialog: ExtensionDialog = {
      ...req,
      method: "custom",
      fallbackMethod: req.method,
    };
    if (cur.dialogs.some((d) => d.id === dialog.id)) return cur;
    return { ...cur, dialogs: [...cur.dialogs, dialog] };
  }
  return cur;
}

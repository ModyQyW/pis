import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";
import { dirname } from "node:path";

export type MemoryEntry = {
  id: string;
  text: string;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
};

export const MAX_MEMORIES = 500;

/**
 * Creates the JSONL memory store for one file. Reads fold append-only
 * operations, skip malformed lines, and keep the original insertion order.
 */
export function createMemoryStore(file: string, promptMax: number) {
  /** Reads the append-only memory log and folds its operations. */
  function readMemories(): MemoryEntry[] {
    if (!file || !existsSync(file)) return [];
    const entries = new Map<string, MemoryEntry>();
    const order: string[] = [];
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch {
      return [];
    }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const op = JSON.parse(line) as {
          op?: string;
          entry?: Partial<MemoryEntry>;
          id?: string;
          text?: string;
          tags?: unknown;
          pinned?: unknown;
          updatedAt?: string;
        };
        if (op.op === "add" && op.entry?.id && typeof op.entry.text === "string") {
          const entry: MemoryEntry = {
            id: op.entry.id,
            text: op.entry.text,
            tags: Array.isArray(op.entry.tags)
              ? op.entry.tags.filter((tag) => typeof tag === "string")
              : [],
            pinned: op.entry.pinned === true,
            createdAt:
              typeof op.entry.createdAt === "string"
                ? op.entry.createdAt
                : new Date().toISOString(),
            updatedAt:
              typeof op.entry.updatedAt === "string"
                ? op.entry.updatedAt
                : new Date().toISOString(),
          };
          if (!entries.has(entry.id) && entries.size < MAX_MEMORIES) {
            entries.set(entry.id, entry);
            order.push(entry.id);
          }
        } else if (op.op === "update" && op.id && entries.has(op.id)) {
          const entry = entries.get(op.id)!;
          if (typeof op.text === "string" && op.text.trim()) entry.text = op.text.trim();
          if (Array.isArray(op.tags)) {
            entry.tags = op.tags.filter((tag): tag is string => typeof tag === "string");
          }
          if (typeof op.pinned === "boolean") entry.pinned = op.pinned;
          entry.updatedAt =
            typeof op.updatedAt === "string" ? op.updatedAt : new Date().toISOString();
        } else if (op.op === "forget" && op.id) {
          entries.delete(op.id);
        }
      } catch {
        // One malformed line must not hide the rest of the log.
      }
    }
    return order.flatMap((id) => {
      const entry = entries.get(id);
      return entry ? [entry] : [];
    });
  }

  function appendMemoryOp(op: Record<string, unknown>): boolean {
    if (!file) return false;
    try {
      mkdirSync(dirname(file), { recursive: true });
      let prefix = "";
      try {
        const info = statSync(file);
        if (info.size > 0) {
          const fd = openSync(file, "r");
          try {
            const last = Buffer.alloc(1);
            if (readSync(fd, last, 0, 1, info.size - 1) === 1 && last[0] !== 0x0a) {
              prefix = "\n";
            }
          } finally {
            closeSync(fd);
          }
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      appendFileSync(file, `${prefix}${JSON.stringify(op)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      return true;
    } catch {
      return false;
    }
  }

  function cleanTags(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value) {
      if (typeof item !== "string") continue;
      const tag = item.trim().toLowerCase().slice(0, 40);
      if (tag && !out.includes(tag) && out.length < 12) out.push(tag);
    }
    return out;
  }

  function memoryPrompt(): string {
    const entries = readMemories();
    if (entries.length === 0) return "";
    const sorted = [...entries].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.createdAt === b.createdAt) return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
      return a.createdAt < b.createdAt ? 1 : -1;
    });
    const lines = sorted.map((entry) => {
      const text = entry.text.replace(/\r\n|\r|\n/g, " ");
      const tags = entry.tags.length ? ` (${entry.tags.join(", ")})` : "";
      return `- ${text}${tags}`;
    });
    const joined = lines.join("\n");
    if (Array.from(joined).length <= promptMax) return joined;
    const limit = promptMax - 2;
    const kept: string[] = [];
    let used = 0;
    for (const line of lines) {
      const length = Array.from(line).length;
      const add = length + (kept.length > 0 ? 1 : 0);
      if (used + add > limit) continue;
      kept.push(line);
      used += add;
    }
    if (kept.length === 0) return promptMax > 0 ? "…" : "";
    return `${kept.join("\n")}\n…`;
  }

  return { readMemories, appendMemoryOp, cleanTags, memoryPrompt };
}

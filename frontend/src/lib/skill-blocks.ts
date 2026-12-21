/**
 * Parses `<skill name="..." location="...">...</skill>` blocks inside user
 * message text so the UI can collapse skill instructions into a compact badge.
 */

export type SkillBlock = {
  name: string;
  location?: string;
  body: string;
};

export type UserTextSegment = { kind: "text"; text: string } | { kind: "skill"; skill: SkillBlock };

const SKILL_BLOCK_RE = /<skill\b([^\u003e]*)>([\s\S]*?)<\/skill>/gi;
const ATTR_RE = /([a-zA-Z0-9_-]+)\s*=\s*"([^"]*)"/g;

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of raw.matchAll(ATTR_RE)) {
    const key = match[1]?.toLowerCase();
    const value = match[2];
    if (key && value !== undefined) attrs[key] = value;
  }
  return attrs;
}

/**
 * Splits user text into plain text segments and skill blocks. Empty whitespace
 * around a skill block is trimmed so collapsed badges sit cleanly in the bubble.
 */
export function splitSkillBlocks(text: string): UserTextSegment[] {
  if (!text || !text.includes("<skill")) return [{ kind: "text", text }];
  const segments: UserTextSegment[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(SKILL_BLOCK_RE)) {
    const start = match.index ?? 0;
    const rawAttrs = match[1] ?? "";
    const body = (match[2] ?? "").trim();
    const before = text.slice(lastIndex, start);
    if (before.trim()) {
      segments.push({ kind: "text", text: before.trim() });
    }
    const attrs = parseAttributes(rawAttrs);
    const name = attrs.name || "skill";
    segments.push({
      kind: "skill",
      skill: {
        name,
        location: attrs.location || undefined,
        body,
      },
    });
    lastIndex = start + match[0].length;
  }
  const after = text.slice(lastIndex);
  if (after.trim()) {
    segments.push({ kind: "text", text: after.trim() });
  }
  if (segments.length === 0) return [{ kind: "text", text }];
  return segments;
}

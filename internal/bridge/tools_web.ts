/**
 * Web and document tools for the bridge. The Go process owns URL safety and
 * document parsing; the bridge only forwards validated parameters over a
 * token-protected loopback endpoint.
 */
const MAX_TEXT = 20_000;

interface ToolRegistrar {
  registerTool(tool: {
    name: string;
    label: string;
    description: string;
    promptSnippet?: string;
    parameters: Record<string, unknown>;
    execute: (
      toolCallId: string,
      params: Record<string, unknown>,
      signal?: AbortSignal,
    ) => Promise<{ content: { type: "text"; text: string }[] }>;
  }): void;
}

function env(key: string): string {
  return process.env[key] || "";
}

function requestSignal(
  signal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; clear: () => void } {
  if (!signal) return { signal: AbortSignal.timeout(timeoutMs), clear: () => {} };
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal.reason);
  const timer = setTimeout(() => {
    controller.abort(new Error("The tool request timed out."));
  }, timeoutMs);
  if (signal.aborted) {
    controller.abort(signal.reason);
  } else {
    signal.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    },
  };
}

async function callLocal(
  path: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const base = env("PIS_TOOLS_URL");
  if (!base) throw new Error("The local tool endpoint is not configured.");
  const scoped = requestSignal(signal, 30_000);
  try {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Pis-Token": env("PIS_TOOLS_TOKEN"),
        "X-Pis-Session": env("PIS_SESSION_ID"),
      },
      body: JSON.stringify(body),
      signal: scoped.signal,
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(
        typeof data.error === "string" ? data.error : `Tool endpoint returned ${response.status}.`,
      );
    }
    return data;
  } finally {
    scoped.clear();
  }
}

const OUTPUT_SUFFIX = "\n[output truncated]";
const CONTENT_SUFFIX = "\n[content truncated]";

export function capText(text: string, truncated: boolean): string {
  if (text.length > MAX_TEXT) {
    return `${text.slice(0, MAX_TEXT - OUTPUT_SUFFIX.length)}${OUTPUT_SUFFIX}`;
  }
  if (truncated) {
    if (text.length + CONTENT_SUFFIX.length > MAX_TEXT) {
      return `${text.slice(0, MAX_TEXT - CONTENT_SUFFIX.length)}${CONTENT_SUFFIX}`;
    }
    return `${text}${CONTENT_SUFFIX}`;
  }
  return text;
}

function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

export function registerWebTools(pi: unknown): void {
  const registrar = pi as ToolRegistrar;
  const api = {
    async fetch(raw: Record<string, unknown>, signal?: AbortSignal) {
      const url = typeof raw.url === "string" ? raw.url.trim() : "";
      if (!url) throw new Error("url is required");
      const data = await callLocal("/web/fetch", { url }, signal);
      const text = typeof data.text === "string" ? data.text : "";
      return capText(text || "No readable text.", data.truncated === true);
    },
    async search(raw: Record<string, unknown>, signal?: AbortSignal) {
      const query = typeof raw.query === "string" ? raw.query.trim() : "";
      if (!query) throw new Error("query is required");
      const limit =
        typeof raw.limit === "number" && Number.isFinite(raw.limit)
          ? Math.max(1, Math.min(10, Math.floor(raw.limit)))
          : 6;
      const data = await callLocal("/web/search", { query, limit }, signal);
      const results = Array.isArray(data.results) ? data.results : [];
      if (results.length === 0) return "No search results.";
      return capText(
        results
          .map((item, index) => {
            const hit = (item ?? {}) as Record<string, unknown>;
            const title = typeof hit.title === "string" ? hit.title : "Untitled";
            const url = typeof hit.url === "string" ? hit.url : "";
            const snippet = typeof hit.snippet === "string" ? hit.snippet : "";
            return `${index + 1}. ${title}\n${url}${snippet ? `\n${snippet}` : ""}`;
          })
          .join("\n\n"),
        false,
      );
    },
    async document(raw: Record<string, unknown>, signal?: AbortSignal) {
      const path = typeof raw.path === "string" ? raw.path.trim() : "";
      if (!path) throw new Error("path is required");
      const data = await callLocal("/document/read", { path }, signal);
      const text = typeof data.text === "string" ? data.text : "";
      const notice = typeof data.notice === "string" ? data.notice : "";
      return capText(
        text || notice || "The document has no extractable text.",
        data.truncated === true,
      );
    },
  };

  registrar.registerTool({
    name: "pis_web_fetch",
    label: "Read web page",
    description:
      "Fetch a public HTTP(S) web page and return its readable text. Local and private addresses are refused.",
    promptSnippet: "Read a public web page",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        url: { type: "string", description: "Public HTTP or HTTPS URL." },
      },
      required: ["url"],
    },
    execute: async (_id, params, signal) => textResult(await api.fetch(params, signal)),
  });

  if (env("PIS_WEB_SEARCH") === "1") {
    registrar.registerTool({
      name: "pis_web_search",
      label: "Search the web",
      description:
        "Search the web for public pages. Results contain title, URL, and a short snippet. Use pis_web_fetch to read a result.",
      promptSnippet: "Search the web for public pages",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: { type: "string", description: "Search query." },
          limit: { type: "number", description: "Number of results from 1 to 10." },
        },
        required: ["query"],
      },
      execute: async (_id, params, signal) => textResult(await api.search(params, signal)),
    });
  }

  registrar.registerTool({
    name: "pis_read_document",
    label: "Read document",
    description:
      "Read text from a PDF, Word, PowerPoint, Excel, or EPUB file inside the workspace. Use the regular read tool for text files.",
    promptSnippet: "Read text from a PDF or Office document",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        path: { type: "string", description: "Workspace-relative document path." },
      },
      required: ["path"],
    },
    execute: async (_id, params, signal) => textResult(await api.document(params, signal)),
  });
}

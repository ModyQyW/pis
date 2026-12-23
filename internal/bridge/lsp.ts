/// <reference types="bun" />
/**
 * Language-server tools for pi: definition, references, rename, and diagnostics.
 *
 * One server starts per language root on first use and stays alive for later
 * calls; `disposeLsp` stops every server. Servers come from the defaults below
 * or from `PIS_LSP_SERVERS`, a JSON object keyed by server id:
 *
 *   {"go":{"extensions":[".go"],"command":["gopls"],"languageId":"go",
 *          "rootMarkers":["go.mod"]}}
 *
 * An entry that reuses a default id replaces that default. The server process
 * runs with the workspace as its working directory, and its stderr is discarded.
 */
import { resolve } from "node:path";
import { clients, LspClient } from "./lsp-client";
import {
  applyTextEdits,
  collectWorkspaceEdits,
  dedupeLocations,
  displayPath,
  errorMessage,
  formatDefinition,
  formatLocation,
  insideRoot,
  prepareTarget,
  readPosition,
  readTextFile,
  serverUnavailable,
  severityLabel,
  toLocations,
  toLspPosition,
  uriToPath,
  validateName,
  writeAtomic,
} from "./lsp-helpers";
import {
  DIAGNOSTIC_WAIT_MS,
  MAX_ITEMS,
  RENAME_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS,
  type Diagnostic,
  type FileTarget,
  type TextEdit,
  type ToolRegistrar,
} from "./lsp-types";

/**
 * Register the four `pis_lsp_*` tools on a pi extension API. Servers are
 * started lazily and shared by every registration in this process.
 */
export function registerLspTools(
  pi: any,
  workspace: string,
  canWrite?: (absolutePath: string) => boolean,
): void {
  const root = resolve(workspace);
  // The published extension API declares only the methods PiS calls; the
  // registrar type narrows the tool spec used here.
  // The host extension API is untyped in this bundle; this module uses only
  // registerTool and checks the shape by construction.
  const registrar = pi as ToolRegistrar;

  registrar.registerTool({
    name: "pis_lsp_definition",
    label: "LSP definition",
    description:
      "Find where a symbol is defined through the language server. Prints path:line:column with the source line.",
    promptSnippet: "Find a symbol definition",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["path", "line"],
      properties: {
        path: { type: "string", description: "File path, relative to the workspace or absolute." },
        line: { type: "number", description: "1-based line of the symbol." },
        column: { type: "number", description: "1-based column of the symbol. Defaults to 1." },
      },
    },
    execute: async (_toolCallId, params) => ({
      content: [{ type: "text", text: await runDefinition(root, params) }],
    }),
  });

  registrar.registerTool({
    name: "pis_lsp_references",
    label: "LSP references",
    description:
      "List where a symbol is used through the language server. Prints path:line:column, up to 100 entries.",
    promptSnippet: "Find symbol references",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["path", "line"],
      properties: {
        path: { type: "string", description: "File path, relative to the workspace or absolute." },
        line: { type: "number", description: "1-based line of the symbol." },
        column: { type: "number", description: "1-based column of the symbol. Defaults to 1." },
        includeDeclaration: {
          type: "boolean",
          description: "Include the declaration itself. Defaults to true.",
        },
      },
    },
    execute: async (_toolCallId, params) => ({
      content: [{ type: "text", text: await runReferences(root, params) }],
    }),
  });

  registrar.registerTool({
    name: "pis_lsp_rename",
    label: "LSP rename",
    description:
      "Rename a symbol across the workspace through the language server. Returns each changed file with its edit count.",
    promptSnippet: "Rename a symbol across the workspace",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["path", "line", "newName"],
      properties: {
        path: { type: "string", description: "File path, relative to the workspace or absolute." },
        line: { type: "number", description: "1-based line of the symbol." },
        column: { type: "number", description: "1-based column of the symbol. Defaults to 1." },
        newName: { type: "string", description: "New identifier." },
      },
    },
    execute: async (_toolCallId, params) => ({
      content: [{ type: "text", text: await runRename(root, params, canWrite) }],
    }),
  });

  registrar.registerTool({
    name: "pis_lsp_diagnostics",
    label: "LSP diagnostics",
    description:
      "Read the language server's diagnostics for one file. Prints path:line:column severity message (source), up to 100 entries.",
    promptSnippet: "Read language server diagnostics",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["path"],
      properties: {
        path: { type: "string", description: "File path, relative to the workspace or absolute." },
        severity: {
          type: "string",
          enum: ["error", "warning", "all"],
          description: "Only this severity. Defaults to all.",
        },
      },
    },
    execute: async (_toolCallId, params) => ({
      content: [{ type: "text", text: await runDiagnostics(root, params) }],
    }),
  });
}

/** Stop every language server this process started. Safe to call repeatedly. */
export async function disposeLsp(): Promise<void> {
  const all = [...clients.values()];
  clients.clear();
  await Promise.all(all.map((client) => client.dispose()));
}

async function runDefinition(root: string, params: Record<string, unknown>): Promise<string> {
  const target = prepareTarget(root, params.path);
  if (typeof target === "string") return target;
  const position = readPosition(params);
  if (typeof position === "string") return position;
  return withLanguageClient(root, target, async (client) => {
    client.openDocument(target.absolutePath, target.languageId, target.text);
    const result = await client.request(
      "textDocument/definition",
      { textDocument: { uri: target.uri }, position: toLspPosition(position) },
      REQUEST_TIMEOUT_MS,
    );
    const locations = dedupeLocations(toLocations(result));
    if (locations.length === 0) {
      return `No definition found at ${displayPath(root, target.absolutePath)}:${position.line}:${position.column}.`;
    }
    const sourceCache = new Map<string, string[] | null>();
    return locations.map((location) => formatDefinition(root, location, sourceCache)).join("\n");
  });
}

async function runReferences(root: string, params: Record<string, unknown>): Promise<string> {
  const target = prepareTarget(root, params.path);
  if (typeof target === "string") return target;
  const position = readPosition(params);
  if (typeof position === "string") return position;
  const includeDeclaration =
    params.includeDeclaration === undefined ? true : params.includeDeclaration;
  if (typeof includeDeclaration !== "boolean") {
    return "The includeDeclaration parameter must be a boolean.";
  }
  return withLanguageClient(root, target, async (client) => {
    client.openDocument(target.absolutePath, target.languageId, target.text);
    const result = await client.request(
      "textDocument/references",
      {
        textDocument: { uri: target.uri },
        position: toLspPosition(position),
        context: { includeDeclaration },
      },
      REQUEST_TIMEOUT_MS,
    );
    const locations = dedupeLocations(toLocations(result));
    if (locations.length === 0) {
      return `No references found at ${displayPath(root, target.absolutePath)}:${position.line}:${position.column}.`;
    }
    const lines = locations.slice(0, MAX_ITEMS).map((location) => formatLocation(root, location));
    if (locations.length > MAX_ITEMS) {
      lines.push(`(${locations.length - MAX_ITEMS} more references not shown)`);
    }
    return lines.join("\n");
  });
}

async function runRename(
  root: string,
  params: Record<string, unknown>,
  canWrite?: (absolutePath: string) => boolean,
): Promise<string> {
  const target = prepareTarget(root, params.path);
  if (typeof target === "string") return target;
  const position = readPosition(params);
  if (typeof position === "string") return position;
  const nameError = validateName(params.newName);
  if (nameError) return nameError;
  const newName = params.newName as string;

  return withLanguageClient(root, target, async (client) => {
    if (!client.supportsRename) {
      return `The ${target.config.id} language server does not support rename.`;
    }
    client.openDocument(target.absolutePath, target.languageId, target.text);
    const result = await client.request(
      "textDocument/rename",
      {
        textDocument: { uri: target.uri },
        position: toLspPosition(position),
        newName,
      },
      RENAME_TIMEOUT_MS,
    );
    const files = collectWorkspaceEdits(result);
    if (files.size === 0) return "The language server returned no rename edits.";

    const targets: { absolutePath: string; uri: string; edits: TextEdit[] }[] = [];
    for (const [uri, edits] of files) {
      const absolutePath = uriToPath(uri);
      if (!absolutePath || !insideRoot(root, absolutePath)) {
        const shown = absolutePath ?? uri;
        return `Rename would edit ${shown}, which is outside the workspace. No files were changed.`;
      }
      if (canWrite && !canWrite(absolutePath)) {
        return `Rename would edit ${displayPath(root, absolutePath)}, which is protected or outside the approved roots. No files were changed.`;
      }
      targets.push({ absolutePath, uri, edits });
    }

    const prepared: { absolutePath: string; uri: string; next: string; count: number }[] = [];
    let skipped = 0;
    for (const entry of targets) {
      const text = readTextFile(entry.absolutePath);
      if (text === null || text.includes("\u0000")) {
        skipped++;
        continue;
      }
      let next: string;
      try {
        next = applyTextEdits(text, entry.edits);
      } catch (error) {
        return `The language server returned an invalid edit for ${displayPath(root, entry.absolutePath)}: ${errorMessage(error)}. No files were changed.`;
      }
      if (next === text) continue;
      prepared.push({
        absolutePath: entry.absolutePath,
        uri: entry.uri,
        next,
        count: entry.edits.length,
      });
    }

    const skippedText = skipped > 0 ? ` Skipped ${skipped} unreadable or binary file(s).` : "";
    if (prepared.length === 0) {
      return `No files changed by renaming to ${newName}.${skippedText}`;
    }

    for (const entry of prepared) {
      writeAtomic(entry.absolutePath, entry.next);
      client.clearDiagnostics(entry.uri);
    }

    const total = prepared.reduce((sum, entry) => sum + entry.count, 0);
    const lines = prepared.map((entry) => {
      const suffix = entry.count === 1 ? "edit" : "edits";
      return `${displayPath(root, entry.absolutePath)}: ${entry.count} ${suffix}`;
    });
    return [
      `Renamed to ${newName} in ${prepared.length} file(s) (${total} edits).${skippedText}`,
      ...lines,
    ].join("\n");
  });
}

async function runDiagnostics(root: string, params: Record<string, unknown>): Promise<string> {
  const target = prepareTarget(root, params.path);
  if (typeof target === "string") return target;
  const severity = params.severity === undefined ? "all" : params.severity;
  if (severity !== "error" && severity !== "warning" && severity !== "all") {
    return 'The severity parameter must be "error", "warning", or "all".';
  }

  return withLanguageClient(root, target, async (client) => {
    let diagnostics: Diagnostic[];
    if (client.supportsPullDiagnostics) {
      client.openDocument(target.absolutePath, target.languageId, target.text);
      const result = await client.request(
        "textDocument/diagnostic",
        { textDocument: { uri: target.uri } },
        REQUEST_TIMEOUT_MS,
      );
      diagnostics = client.pullDiagnostics(result, target.uri);
    } else {
      const waiting = client.expectDiagnostics(target.uri, DIAGNOSTIC_WAIT_MS);
      client.openDocument(target.absolutePath, target.languageId, target.text);
      await waiting;
      diagnostics = client.cachedDiagnostics(target.uri);
    }

    const filtered = diagnostics
      .filter((diagnostic) => {
        if (severity === "all") return true;
        if (severity === "error") return (diagnostic.severity ?? 1) === 1;
        return diagnostic.severity === 2;
      })
      .sort(
        (left, right) =>
          left.range.start.line - right.range.start.line ||
          left.range.start.character - right.range.start.character ||
          (left.severity ?? 1) - (right.severity ?? 1),
      );

    if (filtered.length === 0) return "No diagnostics";
    const shownPath = displayPath(root, target.absolutePath);
    const lines = filtered.slice(0, MAX_ITEMS).map((diagnostic) => {
      const line = diagnostic.range.start.line + 1;
      const column = diagnostic.range.start.character + 1;
      const message = diagnostic.message.replace(/\s+/g, " ").trim();
      const source = diagnostic.source ? ` (${diagnostic.source})` : "";
      return `${shownPath}:${line}:${column} ${severityLabel(diagnostic.severity)} ${message}${source}`;
    });
    if (filtered.length > MAX_ITEMS) {
      lines.push(`(${filtered.length - MAX_ITEMS} more diagnostics not shown)`);
    }
    return lines.join("\n");
  });
}

async function withLanguageClient(
  root: string,
  target: FileTarget,
  run: (client: LspClient) => Promise<string>,
): Promise<string> {
  let client: LspClient;
  try {
    client = await clientFor(root, target);
  } catch (error) {
    return serverUnavailable(target.config, error);
  }
  try {
    return await run(client);
  } catch (error) {
    return `LSP request failed: ${errorMessage(error)}`;
  }
}

async function clientFor(root: string, target: FileTarget): Promise<LspClient> {
  const key = `${target.config.id}\u0000${target.root}`;
  const existing = clients.get(key);
  if (existing) {
    try {
      await existing.start();
      return existing;
    } catch (error) {
      if (clients.get(key) === existing) clients.delete(key);
      await existing.dispose();
      throw error;
    }
  }
  let client: LspClient;
  client = new LspClient(target.config, target.root, root, () => {
    if (clients.get(key) === client) clients.delete(key);
  });
  clients.set(key, client);
  try {
    await client.start();
  } catch (error) {
    if (clients.get(key) === client) clients.delete(key);
    await client.dispose();
    throw error;
  }
  return client;
}

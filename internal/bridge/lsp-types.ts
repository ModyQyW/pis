export const REQUEST_TIMEOUT_MS = 20_000;
export const RENAME_TIMEOUT_MS = 30_000;
export const DIAGNOSTIC_WAIT_MS = 2_000;
export const MAX_ITEMS = 100;
export const MAX_SOURCE_LINE = 200;
export const NAME_PATTERN = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;

export interface ExtensionMapping {
  extension: string;
  languageId: string;
}

export interface ServerConfig {
  id: string;
  command: string[];
  rootMarkers: string[];
  extensions: ExtensionMapping[];
}

export interface Position {
  line: number;
  character: number;
}

export interface Range {
  start: Position;
  end: Position;
}

export interface LspLocation {
  uri: string;
  range: Range;
}

export interface TextEdit {
  range: Range;
  newText: string;
}

export interface Diagnostic {
  range: Range;
  severity?: number;
  message: string;
  source?: string;
}

export interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface ServerCapabilities {
  renameProvider?: boolean | Record<string, unknown>;
  diagnosticProvider?: unknown;
}

export const DEFAULT_SERVERS: ServerConfig[] = [
  {
    id: "go",
    command: ["gopls"],
    rootMarkers: ["go.mod"],
    extensions: [{ extension: ".go", languageId: "go" }],
  },
  {
    id: "typescript",
    command: ["typescript-language-server", "--stdio"],
    rootMarkers: ["package.json"],
    extensions: [
      { extension: ".ts", languageId: "typescript" },
      { extension: ".tsx", languageId: "typescriptreact" },
      { extension: ".mts", languageId: "typescript" },
      { extension: ".cts", languageId: "typescript" },
      { extension: ".js", languageId: "javascript" },
      { extension: ".jsx", languageId: "javascriptreact" },
      { extension: ".mjs", languageId: "javascript" },
      { extension: ".cjs", languageId: "javascript" },
    ],
  },
  {
    id: "python",
    command: ["pyright-langserver", "--stdio"],
    rootMarkers: ["pyproject.toml", "setup.py"],
    extensions: [
      { extension: ".py", languageId: "python" },
      { extension: ".pyi", languageId: "python" },
    ],
  },
  {
    id: "rust",
    command: ["rust-analyzer"],
    rootMarkers: ["Cargo.toml"],
    extensions: [{ extension: ".rs", languageId: "rust" }],
  },
  {
    id: "c",
    command: ["clangd"],
    rootMarkers: ["compile_commands.json", "CMakeLists.txt"],
    extensions: [
      { extension: ".c", languageId: "c" },
      { extension: ".h", languageId: "c" },
    ],
  },
  {
    id: "cpp",
    command: ["clangd"],
    rootMarkers: ["compile_commands.json", "CMakeLists.txt"],
    extensions: [
      { extension: ".cc", languageId: "cpp" },
      { extension: ".cpp", languageId: "cpp" },
      { extension: ".cxx", languageId: "cpp" },
      { extension: ".hpp", languageId: "cpp" },
      { extension: ".hh", languageId: "cpp" },
      { extension: ".hxx", languageId: "cpp" },
    ],
  },
];

/** The part of pi's extension API this module uses. */
export interface ToolRegistrar {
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

export interface FileTarget {
  absolutePath: string;
  uri: string;
  text: string;
  languageId: string;
  config: ServerConfig;
  root: string;
}

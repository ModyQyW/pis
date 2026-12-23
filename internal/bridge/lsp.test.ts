/// <reference types="bun" />
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { disposeLsp, registerLspTools } from "./lsp";

const GO_MOD = "module example.com/fixture\n\ngo 1.22\n";
const A_GO = `package main

func greet() {}

func use() {
\tgreet()
}
`;
const B_GO = `package main

func useGreet() { greet() }
`;

const FAKE_SERVER = String.raw`
import { existsSync, writeFileSync } from "node:fs";

const pidFile = process.env.FAKE_LSP_PID_FILE;
if (pidFile) {
  writeFileSync(pidFile, String(process.pid));
  process.on("exit", function () {
    writeFileSync(pidFile + ".closed", "closed");
  });
}
const noRename = process.env.FAKE_LSP_NO_RENAME === "1";
const outside = process.env.FAKE_LSP_OUTSIDE === "1";
const pullDiagnostics = process.env.FAKE_LSP_PULL === "1";
const oversized = process.env.FAKE_LSP_OVERSIZED === "1";
const crashFile = process.env.FAKE_LSP_CRASH_FILE || "";

let buffer = Buffer.alloc(0);
let rootUri = "";
let documentUri = "";
let configAnswered = false;
let initializeReceived = false;
let pendingDefinitions = [];

function send(message) {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  process.stdout.write("Content-Length: " + body.length + "\r\n\r\n");
  process.stdout.write(body);
}
function respond(id, result) {
  send({ jsonrpc: "2.0", id: id, result: result });
}
function request(id, method, params) {
  send({ jsonrpc: "2.0", id: id, method: method, params: params });
}
function range(line, start, endLine, end) {
  return {
    start: { line: line, character: start },
    end: { line: endLine, character: end }
  };
}
function location(uri, line, character) {
  return { uri: uri, range: range(line, character, line, character + 5) };
}
function definitions() {
  const found = [location(documentUri, 2, 5)];
  if (configAnswered) found.push(location(rootUri + "/b.go", 2, 18));
  return found;
}
function references(includeDeclaration) {
  if (includeDeclaration) {
    return [
      location(documentUri, 2, 5),
      location(documentUri, 5, 1),
      location(rootUri + "/b.go", 2, 18)
    ];
  }
  const many = [];
  for (let line = 0; line < 105; line++) many.push(location(documentUri, line, 0));
  return many;
}
function renameEdit(newName) {
  const changes = {};
  changes[rootUri + "/b.go"] = [{ range: range(2, 18, 2, 23), newText: newName }];
  if (outside) {
    changes["file:///etc/pis-lsp-outside.txt"] = [
      { range: range(0, 0, 0, 0), newText: newName }
    ];
  }
  return {
    documentChanges: [
      {
        textDocument: { uri: documentUri, version: 1 },
        edits: [
          { range: range(2, 5, 2, 10), newText: newName },
          { range: range(5, 1, 5, 6), newText: newName }
        ]
      }
    ],
    changes: changes
  };
}
function diagnosticsFor(uri) {
  if (!uri.endsWith("/a.go")) return [];
  return [
    { range: range(2, 5, 2, 10), severity: 1, message: "undefined: greet", source: "gopls" },
    { range: range(0, 0, 0, 7), severity: 2, message: "unused import", source: "gopls" }
  ];
}
function publish(uri) {
  send({
    jsonrpc: "2.0",
    method: "textDocument/publishDiagnostics",
    params: { uri: uri, diagnostics: diagnosticsFor(uri) }
  });
}

function handle(message) {
  if (message.id === 1001 || message.id === 1002 || message.id === 1003) {
    if (message.id === 1001 && Array.isArray(message.result) && message.result.length === 1) {
      configAnswered = message.result[0] === null;
      const pending = pendingDefinitions;
      pendingDefinitions = [];
      for (const id of pending) respond(id, definitions());
    }
    return;
  }
  if (message.method === "initialize") {
    initializeReceived = true;
    rootUri = message.params.rootUri;
    respond(message.id, {
      capabilities: {
        definitionProvider: true,
        referencesProvider: true,
        renameProvider: noRename ? false : true,
        diagnosticProvider: pullDiagnostics
          ? { interFileDependencies: false, workspaceDiagnostics: false }
          : undefined,
        textDocumentSync: 1
      }
    });
    return;
  }
  if (message.method === "initialized") {
    request(1001, "workspace/configuration", { items: [{ section: "test" }] });
    request(1002, "window/workDoneProgress/create", { token: "progress" });
    request(1003, "client/registerCapability", { registrations: [] });
    return;
  }
  if (message.method === "textDocument/didOpen" || message.method === "textDocument/didChange") {
    documentUri = message.params.textDocument.uri;
    publish(documentUri);
    return;
  }
  if (message.method === "textDocument/definition") {
    if (oversized) {
      process.stdout.write("X".repeat(70000));
      return;
    }
    if (crashFile && !existsSync(crashFile)) {
      writeFileSync(crashFile, "crashed");
      process.exit(1);
    }
    if (!initializeReceived) {
      send({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32002, message: "Server not initialized" }
      });
      return;
    }
    if (configAnswered) respond(message.id, definitions());
    else pendingDefinitions.push(message.id);
    return;
  }
  if (message.method === "textDocument/diagnostic") {
    respond(message.id, {
      kind: "full",
      items: diagnosticsFor(message.params.textDocument.uri)
    });
    return;
  }
  if (message.method === "textDocument/references") {
    respond(message.id, references(message.params.context.includeDeclaration));
    return;
  }
  if (message.method === "textDocument/rename") {
    respond(message.id, renameEdit(message.params.newName));
    return;
  }
  if (message.method === "shutdown") {
    respond(message.id, null);
    return;
  }
  if (message.method === "exit") process.exit(0);
}

process.stdin.on("data", function (chunk) {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const headerEnd = buffer.indexOf("\r\n\r\n");
    if (headerEnd < 0) return;
    const header = buffer.subarray(0, headerEnd).toString("ascii");
    const match = /content-length:\s*(\d+)/i.exec(header);
    if (!match) {
      buffer = buffer.subarray(headerEnd + 4);
      continue;
    }
    const length = Number(match[1]);
    const bodyEnd = headerEnd + 4 + length;
    if (buffer.length < bodyEnd) return;
    const body = buffer.subarray(headerEnd + 4, bodyEnd).toString("utf8");
    buffer = buffer.subarray(bodyEnd);
    handle(JSON.parse(body));
  }
});
`;

interface RegisteredTool {
  name: string;
  execute: (
    toolCallId: string,
    params: Record<string, unknown>,
  ) => Promise<{ content: { type: string; text: string }[] }>;
}

function locate(source: string, needle: string, from = 0): { line: number; column: number } {
  const index = source.indexOf(needle, from);
  if (index < 0) throw new Error(`fixture does not contain ${needle}`);
  const before = source.slice(0, index);
  const line = before.split("\n").length;
  return { line, column: index - before.lastIndexOf("\n") };
}

const greetInA = locate(A_GO, "greet");
const secondGreetInA = locate(A_GO, "greet", A_GO.indexOf("greet") + 1);
const greetInB = locate(B_GO, "greet");

let root = "";
let fakeDirectory = "";
let fakePath = "";
let pidFile = "";
let tools = new Map<string, RegisteredTool>();

beforeAll(() => {
  fakeDirectory = mkdtempSync(join(tmpdir(), "pis-lsp-fake-"));
  fakePath = join(fakeDirectory, "fake-lsp.mjs");
  writeFileSync(fakePath, FAKE_SERVER);
});

afterAll(() => {
  rmSync(fakeDirectory, { recursive: true, force: true });
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pis-lsp-workspace-"));
  writeFileSync(join(root, "go.mod"), GO_MOD);
  writeFileSync(join(root, "a.go"), A_GO);
  writeFileSync(join(root, "b.go"), B_GO);
  pidFile = join(root, "fake.pid");
  process.env.FAKE_LSP_PID_FILE = pidFile;
  delete process.env.FAKE_LSP_NO_RENAME;
  delete process.env.FAKE_LSP_OUTSIDE;
  delete process.env.FAKE_LSP_PULL;
  delete process.env.FAKE_LSP_OVERSIZED;
  process.env.PIS_LSP_SERVERS = JSON.stringify({
    go: {
      extensions: [".go"],
      command: [process.execPath, fakePath],
      languageId: "go",
      rootMarkers: ["go.mod"],
    },
  });
  tools = new Map();
  registerLspTools(
    {
      registerTool(tool: RegisteredTool) {
        tools.set(tool.name, tool);
      },
    },
    root,
  );
});

afterEach(async () => {
  await disposeLsp();
  delete process.env.PIS_LSP_SERVERS;
  delete process.env.FAKE_LSP_PID_FILE;
  delete process.env.FAKE_LSP_NO_RENAME;
  delete process.env.FAKE_LSP_OUTSIDE;
  delete process.env.FAKE_LSP_PULL;
  delete process.env.FAKE_LSP_OVERSIZED;
  delete process.env.FAKE_LSP_CRASH_FILE;
  rmSync(root, { recursive: true, force: true });
});

async function call(name: string, params: Record<string, unknown>): Promise<string> {
  const tool = tools.get(name);
  if (!tool) throw new Error(`missing tool: ${name}`);
  const result = await tool.execute("test-call", params);
  return result.content.map((part) => part.text).join("\n");
}

describe("lsp tools", () => {
  it("returns definitions with relative paths and source lines", async () => {
    const text = await call("pis_lsp_definition", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
    });
    expect(text).toContain(`a.go:${greetInA.line}:${greetInA.column}: func greet() {}`);
    expect(text).toContain(`b.go:${greetInB.line}:${greetInB.column}: func useGreet() { greet() }`);
  });

  it("lists references and caps the list at 100", async () => {
    const text = await call("pis_lsp_references", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
    });
    expect(text.split("\n")).toEqual([
      `a.go:${greetInA.line}:${greetInA.column}`,
      `a.go:${secondGreetInA.line}:${secondGreetInA.column}`,
      `b.go:${greetInB.line}:${greetInB.column}`,
    ]);

    const many = await call("pis_lsp_references", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
      includeDeclaration: false,
    });
    const lines = many.split("\n");
    expect(lines.length).toBe(101);
    expect(lines[0]).toBe("a.go:1:1");
    expect(lines[99]).toBe("a.go:100:1");
    expect(lines[100]).toContain("5 more references");
  });

  it("applies rename edits in reverse order and reports per-file counts", async () => {
    const text = await call("pis_lsp_rename", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
      newName: "hello",
    });
    expect(text).toContain("a.go: 2 edits");
    expect(text).toContain("b.go: 1 edit");
    expect(readFileSync(join(root, "a.go"), "utf8")).toBe(
      "package main\n\nfunc hello() {}\n\nfunc use() {\n\thello()\n}\n",
    );
    expect(readFileSync(join(root, "b.go"), "utf8")).toBe(
      "package main\n\nfunc useGreet() { hello() }\n",
    );
  });

  it("rejects an oversized frame header and stops the server", async () => {
    process.env.FAKE_LSP_OVERSIZED = "1";
    const text = await call("pis_lsp_definition", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
    });
    expect(text).toContain("oversized header");
  });

  it("rejects an invalid identifier without touching files", async () => {
    const text = await call("pis_lsp_rename", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
      newName: "bad name",
    });
    expect(text).toContain("Invalid identifier");
    expect(readFileSync(join(root, "a.go"), "utf8")).toBe(A_GO);
    expect(existsSync(pidFile)).toBe(false);
  });

  it("rejects rename edits outside the workspace", async () => {
    process.env.FAKE_LSP_OUTSIDE = "1";
    const text = await call("pis_lsp_rename", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
      newName: "hello",
    });
    expect(text).toContain("outside the workspace");
    expect(readFileSync(join(root, "a.go"), "utf8")).toBe(A_GO);
    expect(readFileSync(join(root, "b.go"), "utf8")).toBe(B_GO);
  });

  it("rejects rename when the server does not support it", async () => {
    process.env.FAKE_LSP_NO_RENAME = "1";
    const text = await call("pis_lsp_rename", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
      newName: "hello",
    });
    expect(text).toContain("does not support rename");
    expect(readFileSync(join(root, "a.go"), "utf8")).toBe(A_GO);
  });

  it("formats diagnostics and filters by severity", async () => {
    const all = await call("pis_lsp_diagnostics", { path: "a.go" });
    expect(all.split("\n")).toEqual([
      "a.go:1:1 warning unused import (gopls)",
      `a.go:${greetInA.line}:${greetInA.column} error undefined: greet (gopls)`,
    ]);

    const errors = await call("pis_lsp_diagnostics", { path: "a.go", severity: "error" });
    expect(errors).toBe(`a.go:${greetInA.line}:${greetInA.column} error undefined: greet (gopls)`);

    const warnings = await call("pis_lsp_diagnostics", { path: "a.go", severity: "warning" });
    expect(warnings).toBe("a.go:1:1 warning unused import (gopls)");

    const empty = await call("pis_lsp_diagnostics", { path: "b.go" });
    expect(empty).toBe("No diagnostics");
  });

  it("uses pull diagnostics when the server advertises them", async () => {
    process.env.FAKE_LSP_PULL = "1";
    const text = await call("pis_lsp_diagnostics", { path: "a.go" });
    expect(text.split("\n")).toEqual([
      "a.go:1:1 warning unused import (gopls)",
      `a.go:${greetInA.line}:${greetInA.column} error undefined: greet (gopls)`,
    ]);
  });

  it("explains a missing language server instead of throwing", async () => {
    const missing = "pis-lsp-command-that-does-not-exist";
    process.env.PIS_LSP_SERVERS = JSON.stringify({
      go: {
        extensions: [".go"],
        command: [missing],
        languageId: "go",
        rootMarkers: ["go.mod"],
      },
    });
    const text = await call("pis_lsp_definition", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
    });
    expect(text).toContain("go language server");
    expect(text).toContain(missing);
    expect(text).toContain("PIS_LSP_SERVERS");
  });

  it("accepts object extension mappings in a custom server entry", async () => {
    process.env.PIS_LSP_SERVERS = JSON.stringify({
      go: {
        extensions: [{ extension: ".go", languageId: "go" }],
        command: [process.execPath, fakePath],
        rootMarkers: ["go.mod"],
      },
    });
    const text = await call("pis_lsp_definition", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
    });
    expect(text).toContain("func greet() {}");
  });

  it("recreates a crashed server on the next call", async () => {
    process.env.FAKE_LSP_CRASH_FILE = join(root, "crashed");
    const first = await call("pis_lsp_definition", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
    });
    expect(first).toContain("LSP request failed");
    const second = await call("pis_lsp_definition", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
    });
    expect(second).toContain("func greet() {}");
  });

  it("waits for a shared server during concurrent startup", async () => {
    const params = {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
    };
    const [first, second] = await Promise.all([
      call("pis_lsp_definition", params),
      call("pis_lsp_definition", params),
    ]);
    expect(first).toContain("func greet() {}");
    expect(second).toContain("func greet() {}");
  });

  it("disposeLsp stops the server process", async () => {
    await call("pis_lsp_definition", {
      path: "a.go",
      line: greetInA.line,
      column: greetInA.column,
    });
    expect(existsSync(pidFile)).toBe(true);
    const pid = Number(readFileSync(pidFile, "utf8"));
    expect(pid).toBeGreaterThan(0);

    await disposeLsp();
    expect(existsSync(pidFile + ".closed")).toBe(true);
    await disposeLsp();
  });
});

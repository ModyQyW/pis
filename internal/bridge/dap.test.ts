/// <reference types="bun" />
import { afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { disposeDap, registerDapTools } from "./dap";

type ToolResult = { content: { type: string; text: string }[] };
type ToolContext = { isProjectTrusted?: () => boolean };
type ToolExecute = (params: Record<string, unknown>, ctx?: ToolContext) => Promise<ToolResult>;

// Fixed data served by the fake adapter. Expectations below derive from these.
const FAKE_STOP_FILE = "/tmp/pis-dap-main.go";
const FAKE_RUNTIME_FILE = "/tmp/pis-dap-runtime.go";
const FAKE_PROGRAM = "/tmp/pis-dap-program.go";
const FAKE_BREAK_LINE = 10;
const FAKE_STEP_LINE = 12;
const FAKE_BAD_LINE = 99;
const FAKE_RUNTIME_LINE = 200;

const FAKE_SOURCE = `
import process from "node:process";

const STOP_FILE = ${JSON.stringify(FAKE_STOP_FILE)};
const RUNTIME_FILE = ${JSON.stringify(FAKE_RUNTIME_FILE)};
const BREAK_LINE = ${FAKE_BREAK_LINE};
const STEP_LINE = ${FAKE_STEP_LINE};
const BAD_LINE = ${FAKE_BAD_LINE};
const RUNTIME_LINE = ${FAKE_RUNTIME_LINE};

let buffer = Buffer.alloc(0);
let sequence = 0;
let stoppedAtStep = false;

function send(message) {
  const body = Buffer.from(JSON.stringify(message));
  process.stdout.write("Content-Length: " + body.length + "\\r\\n\\r\\n");
  process.stdout.write(body);
}

function response(request, body) {
  send({
    seq: ++sequence,
    type: "response",
    request_seq: request.seq,
    command: request.command,
    success: true,
    body: body || {},
  });
}

function event(name, body) {
  send({ seq: ++sequence, type: "event", event: name, body: body || {} });
}

function frames() {
  return [
    {
      id: 100,
      name: "main",
      source: { path: STOP_FILE },
      line: stoppedAtStep ? STEP_LINE : BREAK_LINE,
    },
    { id: 101, name: "runtime.main", source: { path: RUNTIME_FILE }, line: RUNTIME_LINE },
  ];
}

function handle(request) {
  switch (request.command) {
    case "initialize":
      response(request, { supportsConfigurationDoneRequest: true });
      event("initialized", {});
      break;
    case "launch":
      response(request, {});
      break;
    case "setBreakpoints": {
      const requested = (request.arguments && request.arguments.breakpoints) || [];
      response(request, {
        breakpoints: requested.map((bp) =>
          bp.line === BAD_LINE
            ? { verified: false, line: BAD_LINE, message: "no code at line " + BAD_LINE }
            : { verified: true, line: bp.line },
        ),
      });
      break;
    }
    case "configurationDone":
      response(request, {});
      event("stopped", { reason: "breakpoint", threadId: 1, allThreadsStopped: true });
      break;
    case "continue":
      response(request, { allThreadsContinued: true });
      stoppedAtStep = true;
      event("stopped", { reason: "step", threadId: 1, allThreadsStopped: true });
      break;
    case "stackTrace":
      response(request, { stackFrames: frames(), totalFrames: 2 });
      break;
    case "scopes":
      response(request, {
        scopes: [
          { name: "Locals", variablesReference: 1, expensive: false },
          { name: "Globals", variablesReference: 2, expensive: false },
        ],
      });
      break;
    case "variables": {
      const reference = request.arguments && request.arguments.variablesReference;
      response(request, {
        variables:
          reference === 2
            ? [{ name: "y", value: '"hi"', type: "string" }]
            : [{ name: "x", value: "42", type: "int" }],
      });
      break;
    }
    case "threads":
      response(request, { threads: [{ id: 1, name: "main" }] });
      break;
    case "disconnect":
      response(request, {});
      break;
    default:
      response(request, {});
      break;
  }
}

process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const index = buffer.indexOf("\\r\\n\\r\\n");
    if (index < 0) return;
    const header = buffer.subarray(0, index).toString("utf8");
    const match = /Content-Length:\\s*(\\d+)/i.exec(header);
    if (!match) {
      buffer = buffer.subarray(index + 4);
      continue;
    }
    const length = Number(match[1]);
    if (buffer.length < index + 4 + length) return;
    const payload = buffer.subarray(index + 4, index + 4 + length).toString("utf8");
    buffer = buffer.subarray(index + 4 + length);
    handle(JSON.parse(payload));
  }
});

process.stdin.on("end", () => process.exit(0));
`;

function loadTool(workspace: string): ToolExecute {
  const registered: { execute?: ToolExecute } = {};
  const pi = {
    registerTool(tool: {
      name: string;
      execute: (
        toolCallId: string,
        params: Record<string, unknown>,
        signal?: AbortSignal,
        onUpdate?: unknown,
        ctx?: ToolContext,
      ) => Promise<ToolResult>;
    }) {
      if (tool.name === "pis_debug") {
        registered.execute = (params, ctx) =>
          tool.execute("test-call", params, undefined, undefined, ctx);
      }
    },
  };
  registerDapTools(pi, workspace);
  const execute = registered.execute;
  if (!execute) throw new Error("pis_debug was not registered");
  return execute;
}

describe("pis_debug", () => {
  let workspace = "";
  let fakePath = "";
  let tool: ToolExecute;

  beforeAll(() => {
    workspace = mkdtempSync(join(tmpdir(), "pis-dap-"));
    fakePath = join(workspace, "fake-dap.mjs");
    writeFileSync(fakePath, FAKE_SOURCE);
    tool = loadTool(workspace);
  });

  afterEach(async () => {
    await disposeDap();
    delete process.env.PIS_DAP;
  });

  function useFakeAdapter(): void {
    process.env.PIS_DAP = JSON.stringify({
      command: [process.execPath, fakePath],
      transport: "stdio",
      program: FAKE_PROGRAM,
    });
  }

  async function run(params: Record<string, unknown>): Promise<string> {
    const result = await tool(params);
    return result.content.map((part) => part.text).join("\n");
  }

  async function start(): Promise<string> {
    useFakeAdapter();
    return run({
      action: "start",
      breakpoints: [{ path: FAKE_STOP_FILE, line: FAKE_BREAK_LINE }],
    });
  }

  it("starts the adapter, verifies breakpoints, and reports the first stop", async () => {
    const output = await start();
    expect(output).toContain("Started ");
    expect(output).toContain(" debug session.");
    expect(output).toContain(`${FAKE_STOP_FILE}:${FAKE_BREAK_LINE} verified`);
    expect(output).toContain("Stopped: breakpoint at");
    expect(output).toContain(`${FAKE_STOP_FILE}:${FAKE_BREAK_LINE}`);
    expect(output).toContain("thread 1");
  });

  it("sets breakpoints and marks unverified lines with the adapter message", async () => {
    await start();
    const output = await run({
      action: "breakpoints",
      breakpoints: [
        { path: FAKE_STOP_FILE, line: FAKE_BREAK_LINE },
        { path: FAKE_STOP_FILE, line: FAKE_BAD_LINE },
      ],
    });
    expect(output).toContain(`${FAKE_STOP_FILE}:${FAKE_BREAK_LINE} verified`);
    expect(output).toContain(`${FAKE_STOP_FILE}:${FAKE_BAD_LINE} unverified`);
    expect(output).toContain(`no code at line ${FAKE_BAD_LINE}`);
  });

  it("continues a thread and reports the next stop reason and location", async () => {
    await start();
    const output = await run({ action: "continue", threadId: 1 });
    expect(output).toContain("Stopped: step at");
    expect(output).toContain(`${FAKE_STOP_FILE}:${FAKE_STEP_LINE}`);
    expect(output).toContain("thread 1");
  });

  it("returns numbered stack frames", async () => {
    await start();
    const output = await run({ action: "stack", threadId: 1 });
    expect(output).toContain("#0 main");
    expect(output).toContain(`${FAKE_STOP_FILE}:${FAKE_BREAK_LINE}`);
    expect(output).toContain("#1 runtime.main");
    expect(output).toContain(`${FAKE_RUNTIME_FILE}:${FAKE_RUNTIME_LINE}`);
  });

  it("lists variables from every scope of the last stack frame", async () => {
    await start();
    await run({ action: "stack", threadId: 1 });
    const output = await run({ action: "variables" });
    expect(output).toContain("Locals: x = 42 (int)");
    expect(output).toContain('Globals: y = "hi" (string)');
  });

  it("stops the session and clears its state", async () => {
    await start();
    const stopped = await run({ action: "stop" });
    expect(stopped).toContain("Debug session stopped.");
    const after = await run({ action: "stack" });
    expect(after).toContain("No debug session");
    const again = await run({ action: "stop" });
    expect(again).toContain("No debug session to stop");
  });

  it("returns a message when the adapter command is missing", async () => {
    const missing = join(workspace, "missing-dap-adapter");
    process.env.PIS_DAP = JSON.stringify({
      command: [missing],
      transport: "stdio",
      program: FAKE_PROGRAM,
    });
    const output = await run({ action: "start" });
    expect(output).toContain("missing-dap-adapter");
    expect(output).toContain("PIS_DAP");
  });

  it("requires project trust before reading a project debug config", async () => {
    const project = mkdtempSync(join(tmpdir(), "pis-dap-project-"));
    mkdirSync(join(project, ".pis"), { recursive: true });
    writeFileSync(
      join(project, ".pis", "dap.json"),
      JSON.stringify({
        command: [process.execPath, fakePath],
        transport: "stdio",
        program: FAKE_PROGRAM,
      }),
    );
    const projectTool = loadTool(project);
    const untrusted = await projectTool(
      { action: "start", breakpoints: [{ path: FAKE_STOP_FILE, line: FAKE_BREAK_LINE }] },
      { isProjectTrusted: () => false },
    );
    expect(untrusted.content.map((part) => part.text).join("\n")).toContain(
      "requires project trust",
    );
    const trusted = await projectTool(
      { action: "start", breakpoints: [{ path: FAKE_STOP_FILE, line: FAKE_BREAK_LINE }] },
      { isProjectTrusted: () => true },
    );
    expect(trusted.content.map((part) => part.text).join("\n")).toContain("Started");
  });

  it("keeps the active session when a new start request is invalid", async () => {
    await start();
    const invalid = await run({
      action: "start",
      breakpoints: [{ path: FAKE_STOP_FILE, line: 0 }],
    });
    expect(invalid).toContain("Invalid start params");
    const stack = await run({ action: "stack", threadId: 1 });
    expect(stack).toContain("#0 main");
  });
});

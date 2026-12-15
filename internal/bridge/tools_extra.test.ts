/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { registerExtraTools } from "./tools_extra";

type ToolFn = (
  id: string,
  params: Record<string, unknown>,
) => Promise<{ content: { type: string; text: string }[]; details?: any }>;

function setup() {
  const workspace = mkdtempSync(join(tmpdir(), "pis-extra-"));
  const tools = new Map<string, ToolFn>();
  registerExtraTools(
    {
      registerTool(tool: { name: string; execute: ToolFn }) {
        tools.set(tool.name, tool.execute);
      },
    } as any,
    workspace,
  );
  const run = (name: string, params: Record<string, unknown>) => tools.get(name)!("id", params);
  return { workspace, tools, run };
}

function hasCommand(name: string): boolean {
  return Boolean(
    spawnSync("sh", ["-c", `command -v ${name}`])
      .stdout?.toString()
      .trim(),
  );
}

async function expectRejects(run: () => Promise<unknown>, pattern: string) {
  let caught: unknown = null;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught).not.toBeNull();
  expect(String(caught)).toContain(pattern);
}

describe("pis_conflicts", () => {
  it("lists, reads, and resolves numbered blocks", async () => {
    const { workspace, run } = setup();
    const file = join(workspace, "app.txt");
    writeFileSync(file, "before\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> branch\nafter\n");
    const listed = await run("pis_conflicts", { path: "app.txt", action: "list" });
    expect(listed.content[0]?.text).toContain("conflict://1");
    expect(listed.details.count).toBe(1);
    const read = await run("pis_conflicts", { path: "app.txt", action: "read", block: 1 });
    expect(read.content[0]?.text).toContain("ours");
    expect(read.content[0]?.text).toContain("theirs");
    const resolved = await run("pis_conflicts", {
      path: "app.txt",
      action: "resolve",
      block: 1,
      side: "ours",
    });
    expect(resolved.details.remaining).toBe(0);
    expect(readFileSync(file, "utf8")).toBe("before\nours\nafter\n");
  });

  it("refuses a resolve after the block changed", async () => {
    const { workspace, run } = setup();
    const file = join(workspace, "app.txt");
    writeFileSync(file, "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> branch\n");
    await run("pis_conflicts", { path: "app.txt", action: "list" });
    writeFileSync(file, "<<<<<<< HEAD\nchanged\n=======\ntheirs\n>>>>>>> branch\n");
    await expectRejects(
      () => run("pis_conflicts", { path: "app.txt", action: "resolve", block: 1, side: "theirs" }),
      "changed",
    );
    expect(readFileSync(file, "utf8")).toContain("changed");
  });

  it("rejects paths outside the workspace", async () => {
    const { run } = setup();
    await expectRejects(() => run("pis_conflicts", { path: "../x.txt" }), "escapes");
  });

  it("rejects a symlink that points outside the workspace", async () => {
    const { workspace, run } = setup();
    const outside = join(mkdtempSync(join(tmpdir(), "pis-outside-")), "secret.txt");
    writeFileSync(outside, "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> branch\n");
    symlinkSync(outside, join(workspace, "link.txt"));
    await expectRejects(() => run("pis_conflicts", { path: "link.txt" }), "escapes");
    expect(readFileSync(outside, "utf8")).toContain("theirs");
  });
});

describe("pis_notebook", () => {
  it("reads, edits, and inserts cells", async () => {
    const { workspace, run } = setup();
    const file = join(workspace, "demo.ipynb");
    writeFileSync(
      file,
      JSON.stringify({
        cells: [
          { cell_type: "markdown", metadata: {}, source: ["# Title\n"] },
          {
            cell_type: "code",
            metadata: {},
            source: ["print(1)"],
            outputs: [],
            execution_count: null,
          },
        ],
        metadata: {},
        nbformat: 4,
        nbformat_minor: 5,
      }),
    );
    const list = await run("pis_notebook", { path: "demo.ipynb", action: "list" });
    expect(list.content[0]?.text).toContain("[0] markdown: # Title");
    const read = await run("pis_notebook", { path: "demo.ipynb", action: "read", index: 1 });
    expect(read.content[0]?.text).toBe("print(1)");
    await run("pis_notebook", {
      path: "demo.ipynb",
      action: "edit",
      index: 1,
      source: "print(2)\n",
    });
    await run("pis_notebook", {
      path: "demo.ipynb",
      action: "insert",
      after: 0,
      cellType: "markdown",
      source: "note",
    });
    const doc = JSON.parse(readFileSync(file, "utf8"));
    expect(doc.cells).toHaveLength(3);
    expect(doc.cells[1].cell_type).toBe("markdown");
    expect(doc.cells[2].source).toEqual(["print(2)\n"]);
  });
});

describe("pis_ast_edit", () => {
  it("searches, previews, and applies ast-grep replacements", async () => {
    if (!hasCommand("ast-grep")) return;
    const { workspace, run } = setup();
    const file = join(workspace, "demo.ts");
    writeFileSync(file, "legacyWrap(1);\n");
    const search = await run("pis_ast_edit", {
      pattern: "legacyWrap($$$ARGS)",
      lang: "ts",
    });
    expect(search.content[0]?.text).toContain("demo.ts:1");
    expect(readFileSync(file, "utf8")).toBe("legacyWrap(1);\n");
    const preview = await run("pis_ast_edit", {
      pattern: "legacyWrap($$$ARGS)",
      rewrite: "newWrap($$$ARGS)",
      lang: "ts",
    });
    expect(preview.content[0]?.text).toContain("Preview only");
    expect(readFileSync(file, "utf8")).toBe("legacyWrap(1);\n");
    const applied = await run("pis_ast_edit", {
      pattern: "legacyWrap($$$ARGS)",
      rewrite: "newWrap($$$ARGS)",
      lang: "ts",
      apply: true,
    });
    expect(applied.details.applied).toBe(1);
    expect(readFileSync(file, "utf8")).toBe("newWrap(1);\n");
  });
});

describe("pis_archive and pis_sqlite", () => {
  it("lists and reads a tar archive", async () => {
    if (!hasCommand("tar")) return;
    const { workspace, run } = setup();
    writeFileSync(join(workspace, "note.txt"), "inside archive");
    const result = spawnSync("tar", ["-cf", "bundle.tar", "note.txt"], { cwd: workspace });
    expect(result.status).toBe(0);
    const list = await run("pis_archive", { path: "bundle.tar", action: "list" });
    expect(list.content[0]?.text).toContain("note.txt");
    const read = await run("pis_archive", {
      path: "bundle.tar",
      action: "read",
      member: "note.txt",
    });
    expect(read.content[0]?.text).toContain("inside archive");
    await expectRejects(
      () => run("pis_archive", { path: "bundle.tar", action: "read", member: "../secret" }),
      "invalid archive member",
    );
  });

  it("reads tables and rejects writes", async () => {
    if (!hasCommand("sqlite3")) return;
    const { workspace, run } = setup();
    const db = join(workspace, "data.db");
    const make = spawnSync("sqlite3", [
      db,
      "CREATE TABLE items(name TEXT); INSERT INTO items VALUES ('alpha');",
    ]);
    expect(make.status).toBe(0);
    const tables = await run("pis_sqlite", { path: "data.db", action: "tables" });
    expect(tables.content[0]?.text).toContain("items");
    const rows = await run("pis_sqlite", {
      path: "data.db",
      action: "query",
      query: "SELECT name FROM items",
    });
    expect(rows.content[0]?.text).toContain("alpha");
    await expectRejects(
      () => run("pis_sqlite", { path: "data.db", action: "query", query: "DELETE FROM items" }),
      "read-only",
    );
    await expectRejects(
      () => run("pis_sqlite", { path: "data.db", action: "query", query: "SELECT 1; SELECT 2" }),
      "multiple statements",
    );
  });
});

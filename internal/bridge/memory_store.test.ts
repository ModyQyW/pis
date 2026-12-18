/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createMemoryStore } from "./memory_store";

describe("memory store", () => {
  it("keeps the stored updatedAt time when replaying an update", () => {
    const file = join(mkdtempSync(join(tmpdir(), "pis-memory-store-")), "memory.jsonl");
    const ops = [
      {
        op: "add",
        entry: {
          id: "a",
          text: "First",
          tags: [],
          pinned: false,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      {
        op: "update",
        id: "a",
        text: "Updated",
        tags: ["one"],
        pinned: false,
        updatedAt: "2026-01-04T00:00:00.000Z",
      },
    ];
    writeFileSync(file, `${ops.map((op) => JSON.stringify(op)).join("\n")}\n`);
    const entries = createMemoryStore(file, 4000).readMemories();
    expect(entries[0]).toMatchObject({
      text: "Updated",
      tags: ["one"],
      updatedAt: "2026-01-04T00:00:00.000Z",
    });
  });
});

import { expect, test } from "vitest";

import { insertSlashCommand } from "./composer-command";

test("insertSlashCommand places the command before existing draft text", () => {
  expect(insertSlashCommand("fix the flaky test", "rewind")).toBe("/rewind fix the flaky test");
  expect(insertSlashCommand("  explain this", "goal")).toBe("/goal explain this");
});

test("insertSlashCommand leaves a trailing space for empty drafts", () => {
  expect(insertSlashCommand("", "rewind")).toBe("/rewind ");
  expect(insertSlashCommand("   ", "pipeline")).toBe("/pipeline ");
});

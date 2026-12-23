import { expect, test } from "vitest";

import { checkpointExternalCommand } from "../lib/checkpoint-mode";

test("checkpointExternalCommand dispatches installed package sources", () => {
  expect(checkpointExternalCommand("pis")).toBeUndefined();
  expect(checkpointExternalCommand("off")).toBeUndefined();
  expect(checkpointExternalCommand("")).toBeUndefined();
  expect(checkpointExternalCommand("pi-rewind")).toBe("rewind");
  expect(checkpointExternalCommand("declared:npm:team-rewind")).toBe("rewind");
});

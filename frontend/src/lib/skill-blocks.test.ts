import { describe, expect, it } from "vitest";
import { splitSkillBlocks } from "./skill-blocks";

describe("splitSkillBlocks", () => {
  it("returns plain text unchanged when no skill tag exists", () => {
    expect(splitSkillBlocks("Hello world")).toEqual([{ kind: "text", text: "Hello world" }]);
  });

  it("splits a skill block with name, location, and trailing user text", () => {
    const raw = [
      '<skill name="open-artifact" location="/Users/a/.agents/SKILL.md">',
      "Instructions line 1",
      "Instructions line 2",
      "</skill>",
      "",
      "Make a deck",
    ].join("\n");
    expect(splitSkillBlocks(raw)).toEqual([
      {
        kind: "skill",
        skill: {
          name: "open-artifact",
          location: "/Users/a/.agents/SKILL.md",
          body: "Instructions line 1\nInstructions line 2",
        },
      },
      { kind: "text", text: "Make a deck" },
    ]);
  });
});

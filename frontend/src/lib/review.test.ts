import { describe, expect, it } from "vitest";

import { parseReview } from "./review";

describe("parseReview", () => {
  it("reads the verdict and findings", () => {
    const review = parseReview({
      review: {
        verdict: "request_changes",
        summary: "One bug.",
        findings: [
          {
            path: "a.ts",
            line: 3,
            severity: "error",
            priority: "P1",
            confidence: "high",
            title: "Leak",
            body: "Not closed.",
          },
        ],
      },
    });
    expect(review?.verdict).toBe("request_changes");
    expect(review?.findings[0]).toMatchObject({
      path: "a.ts",
      line: 3,
      severity: "error",
      priority: "P1",
      confidence: "high",
    });
  });

  it("defaults missing or invalid priority and confidence", () => {
    const review = parseReview({
      review: {
        verdict: "comment",
        summary: "ok",
        findings: [
          { path: "a.ts", line: 1, severity: "error", title: "Missing", body: "" },
          {
            path: "b.ts",
            line: 2,
            severity: "warning",
            priority: "P9",
            confidence: "HIGH",
            title: "Invalid",
            body: "",
          },
        ],
      },
    });
    expect(review?.findings).toHaveLength(2);
    expect(review?.findings[0]).toMatchObject({ priority: "P2", confidence: "medium" });
    expect(review?.findings[1]).toMatchObject({ priority: "P2", confidence: "medium" });
  });

  it("drops malformed findings and unknown verdicts", () => {
    expect(parseReview({ review: { verdict: "maybe", summary: "" } })).toBeNull();
    const review = parseReview({
      review: {
        verdict: "approve",
        summary: "ok",
        findings: [
          { path: "", line: 1, severity: "error" },
          { path: "a.ts", line: 0, severity: "error" },
          { path: "a.ts", line: 2, severity: "loud" },
        ],
      },
    });
    expect(review?.findings).toEqual([]);
  });
});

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

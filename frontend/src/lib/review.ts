export type ReviewSeverity = "error" | "warning" | "info";
export type ReviewPriority = "P0" | "P1" | "P2" | "P3";
export type ReviewConfidence = "high" | "medium" | "low";
export type ReviewVerdict = "approve" | "comment" | "request_changes";

export type ReviewFinding = {
  path: string;
  line: number;
  severity: ReviewSeverity;
  priority: ReviewPriority;
  confidence: ReviewConfidence;
  title: string;
  body: string;
};

export type ReviewResult = {
  verdict: ReviewVerdict;
  summary: string;
  findings: ReviewFinding[];
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Reads the structured review that the bridge stores in tool details. */
export function parseReview(details: unknown): ReviewResult | null {
  const root = record(details);
  const review = record(root?.review);
  if (!review) return null;
  const verdict = review.verdict;
  if (verdict !== "approve" && verdict !== "comment" && verdict !== "request_changes") return null;
  const summary = typeof review.summary === "string" ? review.summary : "";
  const findings: ReviewFinding[] = [];
  if (Array.isArray(review.findings)) {
    for (const value of review.findings) {
      const finding = record(value);
      if (!finding) continue;
      const path = typeof finding.path === "string" ? finding.path : "";
      const line = typeof finding.line === "number" ? finding.line : 0;
      const severity = finding.severity;
      if (
        !path ||
        !Number.isInteger(line) ||
        line < 1 ||
        (severity !== "error" && severity !== "warning" && severity !== "info")
      ) {
        continue;
      }
      const priority = finding.priority;
      const confidence = finding.confidence;
      findings.push({
        path,
        line,
        severity,
        priority:
          priority === "P0" || priority === "P1" || priority === "P2" || priority === "P3"
            ? priority
            : "P2",
        confidence:
          confidence === "high" || confidence === "medium" || confidence === "low"
            ? confidence
            : "medium",
        title: typeof finding.title === "string" ? finding.title : "",
        body: typeof finding.body === "string" ? finding.body : "",
      });
    }
  }
  return { verdict, summary, findings };
}

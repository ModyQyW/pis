import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  FileText,
  FolderSearch,
  HelpCircle,
  Pencil,
  Search,
  ShieldCheck,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "../lib/cn";
import { t } from "../lib/i18n";
import { parseAnswers, parseQuestions, type Question } from "../lib/questions";
import { parseReview, type ReviewFinding, type ReviewResult } from "../lib/review";
import type { ToolBlock } from "../lib/transcript";
import { toolTarget } from "../lib/transcript";
import { DiffView } from "./DiffView";

export function ToolCard({ tool }: { tool: ToolBlock }) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const review = tool.name === "review_complete" ? parseReview(tool.result?.details) : null;
  if (review) return <ReviewCard review={review} />;
  const questions = tool.name === "ask_user_question" ? parseQuestions(tool.args) : [];
  if (questions.length > 0) return <QuestionCard tool={tool} questions={questions} />;
  const result = tool.result;
  const run = tool.run;
  const running = !result && (!run || run.running);
  const failed = result?.isError || run?.isError;
  const output = result?.text || run?.text || "";
  const details = result?.details as { diff?: unknown; patch?: unknown } | undefined;
  const diff =
    typeof details?.diff === "string"
      ? details.diff
      : typeof details?.patch === "string"
        ? details.patch
        : "";
  const target = toolTarget(tool.name, tool.args);
  const Icon = iconFor(tool.name);
  const hasBody = Boolean(output || diff || result?.images.length || Object.keys(tool.args).length);
  const longOutput = output.length > 900 || output.split("\n").length > 12;

  return (
    <div className="my-1.5 overflow-hidden rounded-lg border border-border/80 bg-surface/70">
      <button
        type="button"
        onClick={() => hasBody && setOpen((v) => !v)}
        className={cn(
          "flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors",
          hasBody && "hover:bg-surface-2/60",
        )}
      >
        <span className="flex size-5 shrink-0 items-center justify-center rounded-md border border-border bg-canvas text-subtle">
          <Icon size={11} />
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span className="shrink-0 whitespace-nowrap text-label font-medium">
            {t(labelFor(tool.name))}
          </span>
          {target ? (
            <span className="min-w-0 truncate font-mono text-micro text-subtle">{target}</span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-micro text-faint">
          {running ? (
            <span className="size-2.5 animate-spin rounded-full border border-border-strong border-t-brand" />
          ) : failed ? (
            <CircleAlert size={12} className="text-danger" />
          ) : (
            <Check size={12} className="text-success" />
          )}
          {result?.durationMs != null ? <span>{result.durationMs}ms</span> : null}
          {hasBody ? open ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : null}
        </span>
      </button>

      {open ? (
        <div className="border-t border-border/70 px-2.5 py-2">
          {diff ? <DiffView diff={diff} /> : null}
          {!diff && output ? (
            <>
              <div className="relative">
                <pre
                  className={cn(
                    "scroll-thin whitespace-pre-wrap break-words rounded-md border border-border bg-canvas px-2.5 py-2 font-mono code-text-dense leading-[1.55] text-subtle",
                    longOutput && !expanded
                      ? "max-h-48 overflow-hidden"
                      : "max-h-[70vh] overflow-auto",
                  )}
                >
                  {output}
                </pre>
                {longOutput && !expanded ? (
                  <div className="pointer-events-none absolute inset-x-px bottom-px h-10 rounded-b-md bg-linear-to-t from-canvas to-transparent" />
                ) : null}
              </div>
              {longOutput ? (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="mt-1 flex h-6 w-full items-center justify-center rounded-md text-micro text-subtle transition-colors hover:bg-surface-2 hover:text-fg"
                >
                  {expanded ? t("Show less") : t("Show all")}
                </button>
              ) : null}
            </>
          ) : null}
          {result?.images.length ? (
            <div className="mt-2 grid grid-cols-2 gap-2">
              {result.images.map((img, i) => (
                <img
                  key={i}
                  src={`data:${img.mimeType};base64,${img.data}`}
                  alt={t("Tool result")}
                  width={400}
                  height={300}
                  className="h-auto max-h-[260px] w-full rounded-md border border-border object-contain"
                />
              ))}
            </div>
          ) : null}
          {!output && !diff && !result?.images.length && Object.keys(tool.args).length ? (
            <pre className="max-h-[260px] overflow-auto scroll-thin whitespace-pre-wrap rounded-md border border-border bg-canvas px-2.5 py-2 font-mono code-text-dense leading-[1.55] text-subtle">
              {JSON.stringify(tool.args, null, 2)}
            </pre>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function StandaloneTool({ tool }: { tool: ToolBlock }) {
  return <ToolCard tool={tool} />;
}

function ReviewCard({ review }: { review: ReviewResult }) {
  const [hideLow, setHideLow] = useState(false);
  const visible = hideLow
    ? review.findings.filter((finding) => finding.confidence !== "low")
    : review.findings;
  const tone =
    review.verdict === "approve"
      ? "border-success/30 bg-success/5"
      : review.verdict === "request_changes"
        ? "border-danger/30 bg-danger/5"
        : "border-warning/30 bg-warning/5";
  const badge =
    review.verdict === "approve"
      ? "bg-success/15 text-success"
      : review.verdict === "request_changes"
        ? "bg-danger/15 text-danger"
        : "bg-warning/15 text-warning";
  const label =
    review.verdict === "approve"
      ? t("Approved")
      : review.verdict === "request_changes"
        ? t("Changes requested")
        : t("Comments");
  return (
    <div className={cn("my-1.5 overflow-hidden rounded-lg border", tone)}>
      <div className="flex items-center gap-2 border-b border-border/60 px-2.5 py-2">
        <span className="flex size-5 items-center justify-center rounded-md border border-border bg-surface text-subtle">
          <ShieldCheck size={11} />
        </span>
        <span className="text-label font-medium">{t("Review")}</span>
        <span className={cn("ml-auto rounded-full px-1.5 py-0.5 text-micro font-medium", badge)}>
          {label}
        </span>
      </div>
      <div className="px-2.5 py-2">
        <p className="text-label leading-5 text-subtle">{review.summary}</p>
        {review.findings.length ? (
          <>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-micro text-faint">
                {t("{count} findings", { count: visible.length })}
              </span>
              <Button
                variant="quiet"
                size="xs"
                aria-pressed={hideLow}
                onClick={() => setHideLow((value) => !value)}
              >
                {hideLow ? t("Show all findings") : t("Hide low confidence")}
              </Button>
            </div>
            {visible.length ? (
              <ul className="mt-1 space-y-1.5">
                {visible.map((finding, index) => (
                  <FindingRow key={`${finding.path}:${finding.line}:${index}`} finding={finding} />
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-label text-faint">{t("No findings match the filter.")}</p>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}

function FindingRow({ finding }: { finding: ReviewFinding }) {
  const confidence =
    finding.confidence === "high"
      ? t("High")
      : finding.confidence === "medium"
        ? t("Medium")
        : t("Low");
  const tone =
    finding.severity === "error"
      ? "text-danger"
      : finding.severity === "warning"
        ? "text-warning"
        : "text-subtle";
  return (
    <li className="rounded-md border border-border/70 bg-surface/60 p-2">
      <div className="flex items-center gap-2 text-micro">
        <CircleAlert size={11} className={tone} />
        <span className="truncate font-mono text-faint">
          {finding.path}:{finding.line}
        </span>
        <span className="ml-auto shrink-0 text-faint">
          {finding.priority} · {confidence}
        </span>
        <span className={cn("shrink-0 capitalize", tone)}>{t(finding.severity)}</span>
      </div>
      <div className="mt-1 text-label font-medium text-fg">{finding.title}</div>
      {finding.body ? (
        <p className="mt-0.5 whitespace-pre-wrap text-micro leading-4 text-subtle">
          {finding.body}
        </p>
      ) : null}
    </li>
  );
}

function QuestionCard({ tool, questions }: { tool: ToolBlock; questions: Question[] }) {
  const answers = parseAnswers(tool.result?.details);
  const [page, setPage] = useState(0);
  const index = Math.min(page, questions.length - 1);
  const question = questions[index];
  if (!question) return null;
  const answer = answers.find((item) => item.questionIndex === index)?.answer;
  return (
    <div className="my-1.5 overflow-hidden rounded-lg border border-brand/25 bg-surface/70">
      <div className="flex items-center gap-2 border-b border-border/70 bg-brand-soft/30 px-2.5 py-2">
        <span className="flex size-5 items-center justify-center rounded-md border border-brand/25 bg-surface text-brand-ink">
          <HelpCircle size={11} />
        </span>
        <span className="text-label font-medium">{t("Question")}</span>
        <span className="ml-auto text-micro text-faint">
          {tool.result ? t("Answered") : t("Waiting for answer")}
        </span>
      </div>
      <div className="px-2.5 py-2">
        {question.header ? (
          <div className="text-micro font-medium uppercase tracking-label text-faint">
            {question.header}
          </div>
        ) : null}
        <div className="mt-0.5 text-label leading-5 text-subtle">{question.question}</div>
        {question.options.length ? (
          <ul className="mt-1.5 space-y-1">
            {question.options.map((option) => {
              const selected = answer === option.label;
              return (
                <li
                  key={option.label}
                  className={cn(
                    "flex items-start gap-2 rounded-md border px-2 py-1.5 text-micro leading-4",
                    selected
                      ? "border-brand/40 bg-brand-soft/50 text-fg"
                      : "border-border/70 text-subtle",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 flex size-3 shrink-0 items-center justify-center rounded-full border",
                      selected ? "border-brand bg-brand text-brand-fg" : "border-border-strong",
                    )}
                  >
                    {selected ? <Check size={8} /> : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block">{option.label}</span>
                    {option.description ? (
                      <span className="mt-0.5 block text-micro text-faint">
                        {option.description}
                      </span>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
      {questions.length > 1 ? (
        <div className="flex items-center justify-between border-t border-border/70 px-1.5 py-1">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("Previous question")}
            disabled={index === 0}
            onClick={() => setPage(index - 1)}
          >
            <ChevronLeft size={12} />
          </Button>
          <span className="text-micro tabular-nums text-faint">
            {index + 1} / {questions.length}
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("Next question")}
            disabled={index === questions.length - 1}
            onClick={() => setPage(index + 1)}
          >
            <ChevronRight size={12} />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function iconFor(name: string) {
  switch (name) {
    case "bash":
    case "powershell":
      return SquareTerminal;
    case "read":
      return FileText;
    case "edit":
    case "write":
      return Pencil;
    case "grep":
      return Search;
    case "find":
    case "ls":
      return FolderSearch;
    default:
      return Wrench;
  }
}

function labelFor(name: string) {
  switch (name) {
    case "bash":
    case "powershell":
      return "Shell";
    case "read":
      return "Read";
    case "edit":
      return "Edit";
    case "write":
      return "Write";
    case "grep":
      return "Search";
    case "find":
      return "Find";
    case "ls":
      return "List";
    case "todo":
      return "Todo";
    case "ask_user_question":
      return "Question";
    case "subagent":
      return "Subagent";
    default:
      return name;
  }
}

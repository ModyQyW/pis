import { MessageSquare, MessageSquarePlus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { cn } from "../lib/cn";
import {
  formatDiffComments,
  parseDiffLines,
  removeDiffCommentBlock,
  replaceDiffCommentBlock,
  type DiffCommentSide,
  type DiffLine,
} from "../lib/diff";
import { t } from "../lib/i18n";
import { useChat } from "../store/chat";
import { diffCommentKey, useDiffComments, type DiffCommentEntry } from "../store/diff-comments";
import { Button } from "./ui/button";
import { Textarea } from "./ui/field";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

function commentTarget(line: DiffLine): { side: DiffCommentSide; lineNumber: number } | null {
  if (line.kind === "add" && line.newLine !== undefined) {
    return { side: "new", lineNumber: line.newLine };
  }
  if (line.kind === "del" && line.oldLine !== undefined) {
    return { side: "old", lineNumber: line.oldLine };
  }
  if (line.kind === "ctx" && line.newLine !== undefined) {
    return { side: "new", lineNumber: line.newLine };
  }
  return null;
}

function DiffCommentEditor({
  initialDraft,
  lineNumber,
  hasExisting,
  onChange,
  onSave,
  onDelete,
  onCancel,
}: {
  initialDraft: string;
  lineNumber: number;
  hasExisting: boolean;
  onChange: (value: string) => void;
  onSave: (text: string) => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initialDraft);
  return (
    <div className="w-[min(640px,80vw)] border-y border-border bg-surface-2/40 p-2 font-sans text-label text-fg">
      <Textarea
        autoFocus
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          onChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event["key"] === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
        rows={2}
        placeholder={t("Write a comment…")}
        aria-label={t("Comment on line {line}", { line: lineNumber })}
        className="resize-y text-label"
      />
      <div className="mt-1.5 flex items-center gap-1.5">
        <Button
          variant="primary"
          size="xs"
          disabled={!draft.trim()}
          onClick={() => onSave(draft.trim())}
        >
          {t("Save")}
        </Button>
        <Button variant="outline" size="xs" onClick={onCancel}>
          {t("Cancel")}
        </Button>
        {hasExisting ? (
          <Button variant="destructive" size="xs" onClick={onDelete}>
            {t("Delete")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Renders a unified diff with aligned old and new line numbers. With a
 * session key and file path, each line gutter opens an inline comment editor
 * backed by the frontend diff comment store.
 */
export function DiffView({
  diff,
  className,
  showHunkHeader = true,
  sessionKey,
  filePath,
}: {
  diff: string;
  className?: string;
  showHunkHeader?: boolean;
  sessionKey?: string;
  filePath?: string;
}) {
  const lines = useMemo(() => parseDiffLines(diff), [diff]);
  const comments = useDiffComments((state) => state.comments);
  const setComment = useDiffComments((state) => state.setComment);
  const deleteComment = useDiffComments((state) => state.deleteComment);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const draftsRef = useRef<Record<string, string>>({});
  const canComment = Boolean(sessionKey && filePath);

  useEffect(() => {
    setEditingKey(null);
    draftsRef.current = {};
  }, [sessionKey, filePath]);

  const openEditor = (key: string, existing: DiffCommentEntry | undefined) => {
    if (!(key in draftsRef.current)) draftsRef.current[key] = existing?.text ?? "";
    setEditingKey(key);
  };

  const closeEditor = (key: string) => {
    delete draftsRef.current[key];
    setEditingKey(null);
  };

  const saveComment = (
    key: string,
    side: DiffCommentSide,
    lineNumber: number,
    snippet: string,
    existing: DiffCommentEntry | undefined,
    text: string,
  ) => {
    if (!sessionKey || !filePath || !text) return;
    const next = { sessionKey, filePath, side, lineNumber, snippet, text };
    if (existing && (useDiffComments.getState().queued[sessionKey] ?? []).includes(key)) {
      const oldBlock = formatDiffComments([existing]);
      const nextBlock = formatDiffComments([next]);
      const draft = useChat.getState().sessions[sessionKey]?.draft ?? "";
      if (draft.includes(oldBlock)) {
        useChat
          .getState()
          .setDraft(sessionKey, replaceDiffCommentBlock(draft, oldBlock, nextBlock));
      }
    }
    setComment(next);
    closeEditor(key);
  };

  const removeComment = (key: string, existing: DiffCommentEntry | undefined) => {
    if (!sessionKey || !existing) return;
    if ((useDiffComments.getState().queued[sessionKey] ?? []).includes(key)) {
      const block = formatDiffComments([existing]);
      const draft = useChat.getState().sessions[sessionKey]?.draft ?? "";
      if (draft.includes(block)) {
        useChat.getState().setDraft(sessionKey, removeDiffCommentBlock(draft, block));
      }
    }
    deleteComment(key);
    closeEditor(key);
  };

  return (
    <div
      className={cn(
        "overflow-x-auto rounded-md border border-border bg-canvas font-mono code-text-dense leading-[1.55]",
        className,
      )}
    >
      <div className="min-w-max py-1">
        {lines.map((line, i) => {
          if (line.kind === "hunk") {
            if (!showHunkHeader) return null;
            return (
              <div
                key={i}
                className="mt-1 flex min-h-[18px] items-center whitespace-pre px-2 text-brand-ink"
              >
                {line.text}
              </div>
            );
          }
          if (line.kind === "meta") {
            return (
              <div
                key={i}
                className="flex min-h-[18px] items-center whitespace-pre px-2 text-faint"
              >
                {line.text || " "}
              </div>
            );
          }
          const target = commentTarget(line);
          const key =
            canComment && target && sessionKey && filePath
              ? diffCommentKey(sessionKey, filePath, target.side, target.lineNumber)
              : null;
          const existing = key ? comments[key] : undefined;
          const editing = key !== null && editingKey === key;
          const sign = line.kind === "add" ? "+" : line.kind === "del" ? "−" : "";
          const label = target
            ? existing
              ? t("Edit comment on line {line}", { line: target.lineNumber })
              : t("Comment on line {line}", { line: target.lineNumber })
            : "";
          const gutter = (withComment: boolean) => (
            <>
              <span className="w-9 shrink-0 select-none border-r border-border/50 pr-1.5 text-right text-faint tabular-nums">
                {line.oldLine ?? ""}
              </span>
              <span className="w-9 shrink-0 select-none border-r border-border/50 pr-1.5 text-right text-faint tabular-nums">
                {line.newLine ?? ""}
              </span>
              <span className="flex w-4 shrink-0 select-none items-center justify-center text-faint">
                {sign}
              </span>
              {withComment ? (
                <span className="flex w-6 shrink-0 items-center justify-center">
                  <span
                    className={cn(
                      "flex size-5 items-center justify-center rounded transition-opacity",
                      existing
                        ? "text-brand-ink opacity-100"
                        : "text-faint opacity-0 group-hover/line:opacity-100 group-focus-within/line:opacity-100 pointer-coarse:opacity-100",
                    )}
                  >
                    {existing ? <MessageSquare size={10} /> : <MessageSquarePlus size={10} />}
                  </span>
                </span>
              ) : null}
            </>
          );
          return (
            <div key={i}>
              <div
                className={cn(
                  "group/line flex min-h-[18px] items-stretch whitespace-pre",
                  line.kind === "add" && "bg-success/10 text-success",
                  line.kind === "del" && "bg-danger/10 text-danger",
                )}
              >
                {canComment && key && target ? (
                  <Tooltip>
                    <TooltipTrigger
                      onClick={() => openEditor(key, existing)}
                      aria-label={label}
                      className="flex shrink-0 cursor-pointer items-stretch rounded-sm hover:bg-surface-2/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--focus-ring)]"
                    >
                      {gutter(true)}
                    </TooltipTrigger>
                    <TooltipContent>{label}</TooltipContent>
                  </Tooltip>
                ) : (
                  gutter(false)
                )}
                <span className="pr-3">{line.text || " "}</span>
              </div>
              {editing && key && target ? (
                <DiffCommentEditor
                  key={key}
                  initialDraft={draftsRef.current[key] ?? ""}
                  lineNumber={target.lineNumber}
                  hasExisting={Boolean(existing)}
                  onChange={(value) => {
                    draftsRef.current[key] = value;
                  }}
                  onSave={(text) =>
                    saveComment(key, target.side, target.lineNumber, line.text, existing, text)
                  }
                  onDelete={() => removeComment(key, existing)}
                  onCancel={() => closeEditor(key)}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

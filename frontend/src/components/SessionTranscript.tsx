import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDown,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Copy,
  GitFork,
  Loader2,
  Sparkles,
} from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker";
import { Message, MessageContent, MessageFooter } from "@/components/ui/message";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ChatSession } from "../store/chat";
import { messageTime } from "../lib/format";
import { t } from "../lib/i18n";
import { splitSkillBlocks, type SkillBlock } from "../lib/skill-blocks";
import { TRUNCATED_NOTE_ID, type ChatItem } from "../lib/transcript";
import { AssistantMessage } from "./AssistantMessage";
import { StandaloneTool } from "./ToolCard";

const BOTTOM_THRESHOLD = 100;

export function SessionTranscript({
  session,
  items,
  onFork,
}: {
  session: ChatSession;
  items: ChatItem[];
  onFork?: (entryId: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const previousCount = useRef(items.length);
  const [atBottom, setAtBottom] = useState(true);
  const hasItems = items.length > 0;
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: items.length,
    enabled: items.length > 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 120,
    getItemKey: (index) => items[index]?.id ?? index,
    overscan: 8,
    paddingStart: 24,
    paddingEnd: 40,
    followOnAppend: "smooth",
  });

  const updateStick = useCallback((next: boolean) => {
    stickToBottom.current = next;
    setAtBottom(next);
  }, []);

  const handleScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    updateStick(distance <= BOTTOM_THRESHOLD);
  }, [updateStick]);

  useLayoutEffect(() => {
    updateStick(true);
    previousCount.current = items.length;
    const frame = requestAnimationFrame(() => {
      const element = scrollRef.current;
      if (element) element.scrollTop = element.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [session.key, updateStick]);

  useLayoutEffect(() => {
    const appended = items.length > previousCount.current;
    previousCount.current = items.length;
    if (!stickToBottom.current || appended) return;
    const element = scrollRef.current;
    if (!element) return;
    const frame = requestAnimationFrame(() => {
      if (!stickToBottom.current) return;
      element.scrollTop = element.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [items]);

  // Markdown, code highlighting, and images can grow rows after layout. Keep
  // the viewport pinned while the reader has not scrolled away from the end.
  useLayoutEffect(() => {
    const content = contentRef.current;
    const element = scrollRef.current;
    if (!content || !element || !atBottom) return;
    const observer = new ResizeObserver(() => {
      if (stickToBottom.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [atBottom, hasItems, session.key]);

  if (items.length === 0) {
    return (
      <div className="flex min-h-full items-center justify-center px-8">
        <div className="flex flex-col items-center gap-2 text-label text-faint">
          {session.status === "loading" ? (
            <>
              <Loader2 size={16} className="animate-spin text-subtle" />
              {t("Starting pi…")}
            </>
          ) : session.status === "error" ? (
            <span className="max-w-[420px] text-center text-danger">{session.error}</span>
          ) : (
            <>
              <span className="text-body text-subtle">{t("New chat")}</span>
              <span>{t("Ask pi to inspect, change, or explain this project.")}</span>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full">
      <div ref={scrollRef} onScroll={handleScroll} className="scroll-thin h-full overflow-y-auto">
        <div
          ref={contentRef}
          className="relative w-full"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const item = items[virtualRow.index];
            if (!item) return null;
            return (
              <div
                key={virtualRow.key}
                data-index={virtualRow.index}
                ref={virtualizer.measureElement}
                className="absolute left-0 top-0 w-full"
                style={{ transform: `translateY(${virtualRow.start}px)` }}
              >
                <div className="mx-auto w-full max-w-chat px-7">
                  <TranscriptRow item={item} onFork={onFork} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {!atBottom ? (
        <Tooltip>
          <TooltipTrigger
            onClick={() => {
              updateStick(true);
              virtualizer.scrollToEnd({ behavior: "smooth" });
            }}
            className="absolute bottom-3 left-1/2 flex size-7 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-surface text-subtle shadow-sm hover:text-fg"
            aria-label={t("Scroll to latest")}
          >
            <ArrowDown size={13} />
          </TooltipTrigger>
          <TooltipContent>{t("Scroll to latest")}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}

function TranscriptRow({ item, onFork }: { item: ChatItem; onFork?: (entryId: string) => void }) {
  switch (item.kind) {
    case "user":
      return <UserMessage item={item} onFork={onFork} />;
    case "assistant":
      return (
        <div className="pb-1 pt-4">
          <AssistantMessage item={item} />
        </div>
      );
    case "tool":
      return (
        <div className="pb-1">
          <StandaloneTool tool={item.tool} />
        </div>
      );
    case "compaction":
      return (
        <Marker variant="separator" className="my-5">
          <MarkerContent className="flex flex-col items-center gap-0.5">
            <span className="text-micro font-medium uppercase tracking-label">
              {t("Context compacted")}
            </span>
            {item.tokensBefore ? (
              <span className="text-micro">
                {t("{count}k tokens summarized", {
                  count: Math.round(item.tokensBefore / 1000),
                })}
              </span>
            ) : null}
          </MarkerContent>
        </Marker>
      );
    case "branch":
      return (
        <Marker variant="border" className="my-4">
          <MarkerContent>
            <span className="mr-2 text-micro font-medium uppercase tracking-label text-faint">
              {t("Branch summary")}
            </span>
            <span className="text-label leading-5">{item.summary || t("Earlier branch")}</span>
          </MarkerContent>
        </Marker>
      );
    case "note":
      return (
        <Marker className="my-3">
          <MarkerContent className="text-label leading-5">
            {item.id === TRUNCATED_NOTE_ID
              ? t("This chat is longer than PiS reads at once. The newest messages are not shown.")
              : item.text}
          </MarkerContent>
        </Marker>
      );
    case "notification": {
      const failed = item.status === "failed" || item.status === "killed";
      return (
        <Marker className="my-3 items-start">
          <MarkerIcon className={`mt-0.5 ${failed ? "text-danger" : "text-success"}`}>
            {failed ? <CircleAlert size={13} /> : <Check size={13} />}
          </MarkerIcon>
          <MarkerContent className="flex flex-col gap-0.5">
            <span className="text-label leading-5">
              {t("Background task")}
              {item.name ? ` “${item.name}”` : ""}
              {item.status ? ` · ${statusLabel(item.status)}` : ""}
            </span>
            {item.error || item.exitCode != null ? (
              <span className={`text-micro ${failed ? "text-danger" : "text-faint"}`}>
                {item.error ??
                  t("exit {code}", {
                    code: item.exitCode ?? 0,
                  })}
              </span>
            ) : null}
          </MarkerContent>
        </Marker>
      );
    }
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case "completed":
      return t("Completed");
    case "failed":
      return t("Failed");
    case "killed":
      return t("Killed");
    case "running":
      return t("Running");
    default:
      return status;
  }
}

function SkillBadge({ skill }: { skill: SkillBlock }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="my-1">
      <CollapsibleTrigger className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-0.5 text-micro font-medium text-subtle transition-colors hover:border-border-strong hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">
        <Sparkles size={11} className="shrink-0 text-brand-ink" />
        <span className="truncate">{t("Skill: {name}", { name: skill.name })}</span>
        {open ? (
          <ChevronDown size={11} className="shrink-0 text-faint" />
        ) : (
          <ChevronRight size={11} className="shrink-0 text-faint" />
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-1.5 rounded-lg border border-border bg-canvas/70 px-3 py-2 text-left text-micro leading-5 text-subtle">
        {skill.location ? (
          <div className="mb-1.5 truncate font-mono text-micro text-faint">{skill.location}</div>
        ) : null}
        <pre className="max-h-64 overflow-y-auto scroll-thin whitespace-pre-wrap break-words font-mono text-micro leading-5 text-fg">
          {skill.body}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
}

function UserMessage({
  item,
  onFork,
}: {
  item: Extract<ChatItem, { kind: "user" }>;
  onFork?: (entryId: string) => void;
}) {
  const time = messageTime(item.timestamp);
  const segments = splitSkillBlocks(item.text);
  const hasSkill = segments.some((seg) => seg.kind === "skill");
  return (
    <Message align="end" className="pb-2 pt-5">
      <MessageContent className="items-end gap-1">
        <Bubble variant="muted" align="end" className="max-w-[88%]">
          <BubbleContent className="whitespace-pre-wrap text-body leading-6">
            {hasSkill ? (
              <div className="flex flex-col gap-1">
                {segments.map((seg, idx) =>
                  seg.kind === "skill" ? (
                    <SkillBadge key={idx} skill={seg.skill} />
                  ) : (
                    <span key={idx}>{seg.text}</span>
                  ),
                )}
              </div>
            ) : (
              item.text
            )}
            {item.images.length ? (
              <span className="mt-2 grid grid-cols-2 gap-2">
                {item.images.map((img, i) => (
                  <img
                    key={i}
                    src={`data:${img.mimeType};base64,${img.data}`}
                    alt={t("Attached")}
                    width={320}
                    height={240}
                    className="h-auto max-h-[280px] w-auto max-w-full rounded-md border border-border object-contain"
                  />
                ))}
              </span>
            ) : null}
          </BubbleContent>
        </Bubble>
        <MessageFooter className="gap-1">
          <span className="flex items-center gap-0.5 opacity-0 transition-opacity focus-visible:opacity-100 group-focus-within/message:opacity-100 group-hover/message:opacity-100 pointer-coarse:opacity-100">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void navigator.clipboard.writeText(item.text)}
            >
              <Copy size={11} />
              {t("Copy")}
            </Button>
            {onFork ? (
              <Button variant="ghost" size="xs" onClick={() => onFork(item.id)}>
                <GitFork size={11} />
                {t("Fork from here")}
              </Button>
            ) : null}
          </span>
          {time ? (
            <time dateTime={item.timestamp} className="text-micro tabular-nums text-faint">
              {time}
            </time>
          ) : null}
        </MessageFooter>
      </MessageContent>
    </Message>
  );
}

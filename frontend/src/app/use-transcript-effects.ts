import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import type { ChatItem, TranscriptIndex } from "../lib/transcript";
import { speakText } from "../lib/voice";
import type { VoiceSettings } from "../mygo";
import type { PlanApproval } from "./AppDialogs";

/**
 * Run side effects from transcript content: speak assistant replies and ask
 * for approval when a plan completes.
 */
export function useTranscriptEffects({
  voice,
  activeKey,
  activeStatus,
  streaming,
  transcript,
  transcriptLoaded,
  items,
  setPlanApproval,
}: {
  voice?: VoiceSettings;
  activeKey: string | null;
  activeStatus?: string;
  streaming: boolean;
  transcript: TranscriptIndex | null;
  transcriptLoaded: boolean;
  items: ChatItem[];
  setPlanApproval: Dispatch<SetStateAction<PlanApproval | null>>;
}) {
  const spokenRef = useRef<{ session: string; id: string } | null>(null);

  useEffect(() => {
    if (
      !voice?.enabled ||
      !voice.speakReplies ||
      !activeStatus ||
      activeStatus === "loading" ||
      streaming
    )
      return;
    let last: Extract<ChatItem, { kind: "assistant" }> | null = null;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i];
      if (item?.kind === "assistant") {
        last = item;
        break;
      }
    }
    if (!spokenRef.current || spokenRef.current.session !== activeKey) {
      spokenRef.current = { session: activeKey ?? "", id: last?.id ?? "" };
      return;
    }
    if (!last || spokenRef.current.id === last.id) return;
    const text = last.blocks
      .filter(
        (block): block is Extract<(typeof last.blocks)[number], { kind: "text" }> =>
          block.kind === "text",
      )
      .map((block) => block.text)
      .join("\n");
    if (!text.trim()) return;
    spokenRef.current = { session: activeKey ?? "", id: last.id };
    speakText(text, voice.voice);
  }, [activeKey, activeStatus, items, streaming, voice]);

  // Ask once before executing a completed plan, and ignore plans already in history.
  const completedPlan = useMemo(() => {
    const consider = (block: { name: string; id: string; result?: { details?: unknown } }) => {
      if (block.name !== "plan_mode_complete") return null;
      const details = block.result?.details;
      if (!details || typeof details !== "object" || !("plan" in details)) return null;
      const plan = details.plan;
      return typeof plan === "string" && plan.trim()
        ? { id: `${activeKey}:${block.id}`, plan }
        : null;
    };
    const recorded = transcript?.items ?? [];
    for (let i = recorded.length - 1; i >= 0; i -= 1) {
      const item = recorded[i];
      if (!item) continue;
      if (item.kind === "tool") {
        const found = consider(item.tool);
        if (found) return found;
        continue;
      }
      if (item.kind !== "assistant") continue;
      for (let j = item.blocks.length - 1; j >= 0; j -= 1) {
        const block = item.blocks[j];
        if (block?.kind !== "tool") continue;
        const found = consider(block);
        if (found) return found;
      }
    }
    return null;
  }, [transcript, activeKey]);

  const askedPlans = useRef<Set<string>>(new Set());
  const marked = useRef<{ key: string | null; loaded: boolean }>({ key: null, loaded: false });
  // Mark historical plans as seen once the initial transcript load finishes,
  // and on chat switch. A temporary key keeps transcriptLoaded through the
  // migration to the app id, so the old plan is marked under each key before
  // the prompt effect can run. Later plans in the same loaded chat still prompt.
  useEffect(() => {
    if (!transcriptLoaded) {
      if (marked.current.key !== activeKey || marked.current.loaded) {
        marked.current = { key: activeKey, loaded: false };
      }
      return;
    }
    if (marked.current.key === activeKey && marked.current.loaded) return;
    if (completedPlan) askedPlans.current.add(completedPlan.id);
    marked.current = { key: activeKey, loaded: true };
  }, [activeKey, transcriptLoaded, completedPlan]);
  useEffect(() => {
    if (!transcriptLoaded || !completedPlan) return;
    if (askedPlans.current.has(completedPlan.id)) return;
    askedPlans.current.add(completedPlan.id);
    if (activeKey) {
      setPlanApproval({
        id: completedPlan.id,
        sessionKey: activeKey,
        plan: completedPlan.plan,
      });
    }
  }, [completedPlan, activeKey, transcriptLoaded, setPlanApproval]);
}

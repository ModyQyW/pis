import { act, type SetStateAction } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Entry } from "../mygo";
import { indexEntries, type TranscriptIndex } from "../lib/transcript";
import type { PlanApproval } from "./AppDialogs";
import { useTranscriptEffects } from "./use-transcript-effects";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function planEntries(blockId: string, plan: string): Entry[] {
  return [
    {
      id: `a-${blockId}`,
      type: "message",
      role: "assistant",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "Plan ready" },
          { type: "toolCall", id: blockId, name: "plan_mode_complete", arguments: {} },
        ],
      },
    },
    {
      id: `r-${blockId}`,
      type: "message",
      role: "toolResult",
      message: {
        role: "toolResult",
        toolCallId: blockId,
        toolName: "plan_mode_complete",
        content: [{ type: "text", text: "done" }],
        details: { plan },
        isError: false,
      },
    },
  ];
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe("useTranscriptEffects plan prompts", () => {
  it("ignores a historical plan that loads after the temp key and migration", async () => {
    const setPlanApproval = vi.fn<(action: SetStateAction<PlanApproval | null>) => void>();
    const empty = indexEntries([]);
    const oldPlan = indexEntries(planEntries("plan-old", "Old plan"));

    function Harness({
      activeKey,
      transcript,
      transcriptLoaded,
    }: {
      activeKey: string;
      transcript: TranscriptIndex;
      transcriptLoaded: boolean;
    }) {
      useTranscriptEffects({
        activeKey,
        activeStatus: "ready",
        streaming: false,
        transcript,
        transcriptLoaded,
        items: transcript.items,
        setPlanApproval,
      });
      return null;
    }

    await act(async () => {
      root.render(
        <Harness activeKey="path:/s.jsonl:temp" transcript={empty} transcriptLoaded={false} />,
      );
    });
    await act(async () => {
      root.render(<Harness activeKey="path:/s.jsonl:temp" transcript={oldPlan} transcriptLoaded />);
    });
    await act(async () => {
      root.render(<Harness activeKey="session-1" transcript={oldPlan} transcriptLoaded />);
    });

    expect(setPlanApproval).not.toHaveBeenCalled();

    const newPlan = indexEntries(planEntries("plan-new", "New plan"));
    await act(async () => {
      root.render(<Harness activeKey="session-1" transcript={newPlan} transcriptLoaded />);
    });

    expect(setPlanApproval).toHaveBeenCalledTimes(1);
    expect(setPlanApproval).toHaveBeenCalledWith({
      id: "session-1:plan-new",
      sessionKey: "session-1",
      plan: "New plan",
    });
  });
});

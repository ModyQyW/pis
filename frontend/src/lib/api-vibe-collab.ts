import { Collab, Vibe, type Recording, type ReplayEntry, type Share, type VibeRun } from "../mygo";
import { insideShell } from "./api-env";
import { mockState } from "./api-mock";

export const vibeCollabApi = {
  async vibeRuns(): Promise<VibeRun[]> {
    if (!insideShell) return mockState.vibeRuns;
    return Vibe.runs();
  },
  async vibeStart(workspace: string, prompt: string, workers: number): Promise<VibeRun> {
    if (!insideShell) {
      const run: VibeRun = {
        id: `vibe-mock-${Date.now()}`,
        workspace,
        prompt,
        status: "settled",
        startedAt: new Date().toISOString(),
        review: "Workers agree on the change; worker 2 found one missing test.",
        workers: Array.from({ length: workers }, (_, index) => ({
          id: `worker-${index + 1}`,
          index,
          sessionId: `mock-vibe-${index + 1}`,
          status: "settled",
          output: `Worker ${index + 1} completed the task.`,
        })),
      };
      mockState.vibeRuns = [run, ...mockState.vibeRuns];
      return run;
    }
    return Vibe.start(workspace, prompt, workers);
  },
  async vibeFollowUp(runID: string, workerID: string, message: string): Promise<VibeRun> {
    if (!insideShell) {
      const run = mockState.vibeRuns.find((item) => item.id === runID);
      if (run) {
        run.workers = run.workers.map((worker) =>
          worker.id === workerID ? { ...worker, output: `Follow-up: ${message}` } : worker,
        );
      }
      return run ?? mockState.vibeRuns[0]!;
    }
    return Vibe.followUp(runID, workerID, message);
  },
  async vibeStop(runID: string): Promise<void> {
    if (!insideShell) {
      mockState.vibeRuns = mockState.vibeRuns.map((run) =>
        run.id === runID ? { ...run, status: "stopped" } : run,
      );
      return;
    }
    await Vibe.stop(runID);
  },
  async collabRecordings(): Promise<Recording[]> {
    if (!insideShell) return mockState.recordings;
    return Collab.recordings();
  },
  async collabStartRecording(
    sessionId: string,
    title: string,
    workspace: string,
  ): Promise<Recording> {
    if (!insideShell) {
      const rec: Recording = {
        id: `rec-${Date.now()}`,
        sessionId,
        title,
        workspace,
        startedAt: new Date().toISOString(),
        events: 0,
      };
      mockState.recordings = [rec, ...mockState.recordings];
      return rec;
    }
    return Collab.startRecording(sessionId, title, workspace);
  },
  async collabStopRecording(sessionId: string): Promise<Recording> {
    if (!insideShell) {
      const index = mockState.recordings.findIndex(
        (rec) => rec.sessionId === sessionId && !rec.endedAt,
      );
      if (index >= 0) {
        mockState.recordings[index] = {
          ...mockState.recordings[index]!,
          endedAt: new Date().toISOString(),
        };
        return mockState.recordings[index]!;
      }
      return mockState.recordings[0]!;
    }
    return Collab.stopRecording(sessionId);
  },
  async collabReplay(id: string): Promise<ReplayEntry[]> {
    if (!insideShell) {
      return [
        { at: new Date().toISOString(), kind: "message", role: "user", text: "Mock prompt" },
        {
          at: new Date().toISOString(),
          kind: "message",
          role: "assistant",
          text: "Mock response.",
        },
      ];
    }
    return Collab.replay(id);
  },
  async collabShares(): Promise<Share[]> {
    if (!insideShell) return mockState.shares;
    return Collab.shares();
  },
  async collabStartShare(
    sessionId: string,
    title: string,
    workspace: string,
    network: boolean,
  ): Promise<Share> {
    if (!insideShell) {
      const share: Share = {
        sessionId,
        title,
        network,
        url: `http://127.0.0.1:43123/s/mock-token`,
        startedAt: new Date().toISOString(),
      };
      mockState.shares = [
        share,
        ...mockState.shares.filter((item) => item.sessionId !== sessionId),
      ];
      return share;
    }
    return Collab.startShare(sessionId, title, workspace, network);
  },
  async collabStopShare(sessionId: string): Promise<void> {
    if (!insideShell) {
      mockState.shares = mockState.shares.filter((item) => item.sessionId !== sessionId);
      return;
    }
    await Collab.stopShare(sessionId);
  },
};

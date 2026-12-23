import { events, type Event } from "../mygo";
import { authApi } from "./api-auth";
import { configApi } from "./api-config";
import { desktopApi } from "./api-desktop";
import { MOCK, insideShell } from "./api-env";
import { featuresApi } from "./api-features";
import { gitApi } from "./api-git";
import { mockState } from "./api-mock";
import { securityApi } from "./api-security";
import { sessionsApi } from "./api-sessions";
import { vibeCollabApi } from "./api-vibe-collab";

export const api = {
  ...desktopApi,
  ...sessionsApi,
  ...configApi,
  ...gitApi,
  ...featuresApi,
  ...authApi,
  ...vibeCollabApi,
  ...securityApi,
  onAgentEvent(listener: (ev: Event) => void): () => void {
    if (!insideShell) {
      if (!MOCK) return () => {};
      mockState.listeners.add(listener);
      return () => mockState.listeners.delete(listener);
    }
    return events.agentEvent.on(listener);
  },
};

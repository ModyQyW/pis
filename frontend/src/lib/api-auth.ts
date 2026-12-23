import { Auth, events, type Exit, type Output } from "../mygo";
import { MOCK, insideShell } from "./api-env";
import { mockState } from "./api-mock";

export const authApi = {
  async startAuth(provider: string, apiKey: boolean): Promise<{ id: string; provider: string }> {
    if (!insideShell) {
      const id = `mock-login-${Date.now()}`;
      setTimeout(() => {
        for (const listener of mockState.authOutput)
          listener({
            id,
            data: "Provider login (mock)\r\nPaste your key or complete the browser flow.\r\n> ",
          });
      }, 150);
      return { id, provider };
    }
    return Auth.start(provider, apiKey);
  },
  async authWrite(id: string, data: string): Promise<void> {
    if (!insideShell) {
      for (const listener of mockState.authOutput)
        listener({ id, data: data === "\r" ? "\r\nDone.\r\n" : data });
      if (data === "\r") {
        mockState.authReady = true;
        for (const listener of mockState.authExit) listener({ id, code: 0 });
      }
      return;
    }
    await Auth.write(id, data);
  },
  async authResize(id: string, cols: number, rows: number): Promise<void> {
    if (!insideShell) return;
    await Auth.resize(id, cols, rows);
  },
  async authCancel(id: string): Promise<void> {
    if (!insideShell) return;
    await Auth.cancel(id);
  },
  onAuthOutput(listener: (o: Output) => void): () => void {
    if (!insideShell) {
      if (!MOCK) return () => {};
      mockState.authOutput.add(listener);
      return () => mockState.authOutput.delete(listener);
    }
    return events.authOutput.on(listener);
  },
  onAuthExit(listener: (o: Exit) => void): () => void {
    if (!insideShell) {
      if (!MOCK) return () => {};
      mockState.authExit.add(listener);
      return () => mockState.authExit.delete(listener);
    }
    return events.authExit.on(listener);
  },
};

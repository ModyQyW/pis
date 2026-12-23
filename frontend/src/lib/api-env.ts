import { isMyGo } from "mygo-runtime";

/** True when the page is running inside the mygo shell. */
export const insideShell = isMyGo();

// The browser preview is a development tool. A dynamic, DEV-guarded import
// keeps its fixture data out of packaged builds.
export const MOCK = import.meta.env.DEV;
type MockModule = typeof import("./mock");
let mockModule: Promise<MockModule> | null = null;
export async function loadMock(): Promise<MockModule> {
  if (!MOCK) throw new Error("mock mode is only available in development");
  mockModule ??= import("./mock");
  return mockModule;
}

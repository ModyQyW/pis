/** HTTP client for the app's loopback agent endpoint. */
export function createAgentsClient(url: string, token: string) {
  async function request(
    path: string,
    init: { method?: string; body?: unknown; timeoutMs?: number } = {},
  ): Promise<Record<string, unknown>> {
    if (!url) throw new Error("The agent endpoint is not configured.");
    const response = await fetch(`${url}${path}`, {
      method: init.method ?? "GET",
      headers: {
        "Content-Type": "application/json",
        "X-Pis-Token": token,
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(
        typeof data.error === "string" ? data.error : `Agent endpoint returned ${response.status}.`,
      );
    }
    return data;
  }

  return { request };
}

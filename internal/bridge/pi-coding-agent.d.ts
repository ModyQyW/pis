declare module "@earendil-works/pi-coding-agent" {
  export interface ExtensionTool {
    name: string;
    label: string;
    description: string;
    promptSnippet?: string;
    parameters: unknown;
    execute: (
      toolCallId: string,
      params: Record<string, unknown>,
      signal: AbortSignal | undefined,
      onUpdate: unknown,
      ctx: unknown,
    ) => Promise<{
      content: { type: string; text: string }[];
      details?: unknown;
      terminate?: boolean;
    }>;
  }

  export interface ExtensionAPI {
    registerCommand(
      name: string,
      spec: { description: string; handler: (args: string, ctx: unknown) => unknown },
    ): void;
    registerTool(tool: ExtensionTool): void;
    on(event: string, handler: (event: any, ctx: any) => unknown): void;
    getActiveTools(): string[] | null;
    setActiveTools(tools: string[]): void;
    appendEntry(customType: string, data: unknown): void;
    setModel?(model: unknown): Promise<boolean>;
    setThinkingLevel?(level: string): void;
    sendMessage?(message: unknown, options?: unknown): void;
    sendUserMessage?(content: string, options?: unknown): void;
  }
}

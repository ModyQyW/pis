/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type Handler = (event: any, ctx: any) => any;

type Execute = (params: Record<string, unknown>) => Promise<ToolResult>;

interface Tool {
  name: string;
  execute: Execute;
}

interface ToolResult {
  content: { type: string; text: string }[];
  details?: { plan: string };
  terminate?: boolean;
}

async function loadBridge(
  policy = "smart",
  initialTools = ["bash", "read", "plan_mode_complete"],
  onAppend: (type: string) => void = () => {},
) {
  process.env.PIS_GUARD = policy;
  process.env.PIS_WORKSPACE = "/tmp";
  const handlers = new Map<string, Handler>();
  const commands = new Map<string, Handler>();
  const tools = new Map<string, Tool>();
  const activeTools: string[] = [];
  const pi = {
    registerCommand(name: string, spec: { handler: Handler }) {
      commands.set(name, spec.handler);
    },
    registerTool(tool: { name: string; execute: (...args: unknown[]) => Promise<ToolResult> }) {
      // pi calls execute(toolCallId, params, ...); bind the params argument.
      tools.set(tool.name, { name: tool.name, execute: (params) => tool.execute("id", params) });
    },
    on(name: string, handler: Handler) {
      handlers.set(name, handler);
    },
    getActiveTools: () => initialTools,
    setActiveTools: (tools: string[]) => activeTools.splice(0, activeTools.length, ...tools),
    appendEntry(type: string) {
      onAppend(type);
    },
  };
  // The bridge reads PIS_GUARD once at import, so import a fresh instance
  // per call: the query string defeats the module cache and resets plan state.
  const mod = await import(`./bridge?policy=${policy}`);
  mod.default(pi as ExtensionAPI);
  return { handlers, commands, tools, activeTools };
}

function context(prompt: (title: string) => void, statuses?: Map<string, string | undefined>) {
  return {
    hasUI: true,
    ui: {
      setStatus(key: string, value?: string) {
        statuses?.set(key, value);
      },
      notify() {},
      select: async (title: string) => {
        prompt(title);
        return "Deny";
      },
    },
    sessionManager: { getBranch: () => [] },
    waitForIdle: async () => {},
  };
}

describe("bridge guard", () => {
  it("labels destructive shell commands instead of throwing", async () => {
    const { handlers } = await loadBridge();
    let prompt = "";
    const result = await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "rm -rf /" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("recursive file removal");
    expect(result).toEqual({ block: true, reason: "Denied by the user." });
  });

  it("asks before long-form forced git clean", async () => {
    const { handlers } = await loadBridge();
    let prompt = "";
    const result = await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "git clean --force -d" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("forced git clean");
    expect(result.reason).toBe("Denied by the user.");
  });

  it("asks before reads of a sensitive file name without a path", async () => {
    const { handlers } = await loadBridge();
    for (const command of ["cat id_rsa", "cat auth.json", "head -n1 id_ed25519", "cat .npmrc"]) {
      let prompt = "";
      await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        context((title) => {
          prompt = title;
        }),
      );
      expect(prompt).toContain("sensitive");
    }
    // A word that is also prose must not stop a commit.
    let prompt = "";
    await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: 'git commit -m "note the secrets flow"' } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toBe("");
  });

  it("asks before package installs in their short forms", async () => {
    const { handlers } = await loadBridge();
    for (const command of [
      "npm i lodash",
      "npm ci",
      "npm rm lodash",
      "pnpm i",
      "bun i",
      "cargo add serde",
      "npx create-vite app",
      "yarn",
    ]) {
      let prompt = "";
      await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        context((title) => {
          prompt = title;
        }),
      );
      expect(prompt).toContain("package");
    }
    for (const command of ["npm run build", "bun test", "git status"]) {
      let prompt = "";
      await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        context((title) => {
          prompt = title;
        }),
      );
      expect(prompt).toBe("");
    }
  });

  it("asks before git forms that delete or discard work", async () => {
    const { handlers } = await loadBridge();
    for (const command of [
      "git clean -x -f",
      "git push origin +main:main",
      "git push --mirror origin",
      "git push origin :feature",
      "git restore .",
      "git checkout .",
      "git branch -D main",
      "git stash drop",
      "rm -R build",
    ]) {
      let prompt = "";
      await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        context((title) => {
          prompt = title;
        }),
      );
      expect(prompt).not.toBe("");
    }
    for (const command of ["git push origin main", "git push -u origin main", "rm notes.md"]) {
      let prompt = "";
      await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        context((title) => {
          prompt = title;
        }),
      );
      expect(prompt).toBe("");
    }
  });

  it("records no plan or goal entry when a session is restored", async () => {
    const appended: string[] = [];
    const { handlers } = await loadBridge("off", ["bash"], (type) => appended.push(type));
    handlers.get("session_start")!(
      {},
      {
        ...context(() => {}),
        sessionManager: {
          getBranch: () => [
            { type: "custom", customType: "pis-plan", data: { plan: true } },
            { type: "custom", customType: "pis-goal", data: { goal: "Restore me" } },
          ],
        },
      },
    );
    expect(appended).toEqual([]);
  });

  it("refuses git branch options that rewrite the repository config", async () => {
    const { handlers, commands } = await loadBridge("off");
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    for (const command of [
      "git branch --set-upstream-to=origin/main",
      "git branch --unset-upstream",
      "git branch --edit-description",
    ]) {
      const result = await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        ctx,
      );
      expect(result?.block).toBe(true);
    }
  });

  it("blocks mutating commands in plan mode", async () => {
    const { handlers, commands } = await loadBridge();
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    const result = await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "mkdir /tmp/example" } },
      ctx,
    );
    expect(result.block).toBe(true);
    expect(result.reason).toContain("Plan mode");
  });
});

describe("bridge plan and path rules", () => {
  it("blocks interpreters and downloaders that would write", async () => {
    const { handlers, commands } = await loadBridge();
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    for (const command of [
      `python3 -c "open('f','w').write('x')"`,
      `node -e "require('fs').writeFileSync('f','x')"`,
      "curl -o out.txt https://example.com",
      "find . -name '*.ts' -delete",
      "cat a > b",
    ]) {
      const result = await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        ctx,
      );
      expect(result.block).toBe(true);
    }
  });

  it("refuses read-only commands with writing flags", async () => {
    const { handlers, commands } = await loadBridge("off");
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    for (const command of [
      "sed --in-place s/a/b/ f",
      "sort -o out.txt f",
      "date -s 2020-01-01",
      "git log --output=file",
      "git branch -D main",
      "rg --pre rm x",
      "awk 'BEGIN{system(\"rm x\")}'",
    ]) {
      const result = await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        ctx,
      );
      expect(result?.block).toBe(true);
    }
  });

  it("keeps read-only surface tools active in plan mode", async () => {
    const { activeTools, commands } = await loadBridge("off", [
      "bash",
      "browser_list_pages",
      "browser_click",
      "observe_ui",
      "act_ui",
    ]);
    await commands.get("pis-plan")!(
      "on",
      context(() => {}),
    );
    expect(activeTools).toContain("browser_list_pages");
    expect(activeTools).toContain("observe_ui");
    expect(activeTools).not.toContain("browser_click");
    expect(activeTools).not.toContain("act_ui");
  });

  it("keeps the completion tool active in plan mode", async () => {
    const { activeTools, commands } = await loadBridge("off");
    await commands.get("pis-plan")!(
      "on",
      context(() => {}),
    );
    expect(activeTools).toContain("plan_mode_complete");
  });

  it("allows read-only PowerShell cmdlets and refuses mutating ones", async () => {
    const { handlers, commands } = await loadBridge("off");
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    const allowed = await handlers.get("tool_call")!(
      { toolName: "powershell", input: { command: "Get-ChildItem -Force" } },
      ctx,
    );
    expect(allowed?.block).toBeUndefined();
    const blocked = await handlers.get("tool_call")!(
      { toolName: "powershell", input: { command: "Remove-Item x" } },
      ctx,
    );
    expect(blocked?.block).toBe(true);
  });

  it("refuses fd --exec, tree -o, and git remote adds", async () => {
    const { handlers, commands } = await loadBridge("off");
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    for (const command of ["fd --exec touch x", "tree -o out.txt", "git remote add x t"]) {
      const result = await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        ctx,
      );
      expect(result?.block).toBe(true);
    }
    const grep = await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "grep -o pattern f" } },
      ctx,
    );
    expect(grep?.block).toBeUndefined();
  });

  it("allows read-only pipes and quoted operators", async () => {
    const { handlers, commands } = await loadBridge("off");
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    for (const command of [
      'grep -n "a > b" src/x.ts',
      'echo "use > to redirect"',
      "git log --format=%h | head -5",
      "go test ./...",
    ]) {
      const result = await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        ctx,
      );
      expect(result?.block).toBeUndefined();
    }
  });

  it("refuses sed, which can write files and run programs", async () => {
    const { handlers, commands } = await loadBridge("off");
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    for (const command of [
      "sed -n 1,10p f.txt",
      "sed -n '/a/w /tmp/out.txt' f.txt",
      "sed 's/a/touch x/e' f.txt",
    ]) {
      const result = await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        ctx,
      );
      expect(result?.block).toBe(true);
    }
  });

  it("refuses find output files and PowerShell statement chains", async () => {
    const { handlers, commands } = await loadBridge("off");
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    for (const command of [
      "find . -fprint out.txt",
      "find . -fls out.txt",
      "find . -fprintf out.txt x",
    ]) {
      const result = await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        ctx,
      );
      expect(result?.block).toBe(true);
    }
    for (const command of [
      "Get-ChildItem && Remove-Item x",
      "Get-ChildItem & Remove-Item x",
      "Get-ChildItem; Remove-Item x",
    ]) {
      const result = await handlers.get("tool_call")!(
        { toolName: "powershell", input: { command } },
        ctx,
      );
      expect(result?.block).toBe(true);
    }
  });

  it("refuses git config overrides and branch changes, and keeps branch listing", async () => {
    const { handlers, commands } = await loadBridge("off");
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    for (const command of [
      "git -c diff.external=touch diff",
      "git -c core.pager=rm log",
      "git branch newbranch",
      "git branch -m old new",
      "git branch -c a b",
    ]) {
      const result = await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        ctx,
      );
      expect(result?.block).toBe(true);
    }
    for (const command of ["git branch", "git branch -a", "git branch -vv"]) {
      const result = await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        ctx,
      );
      expect(result?.block).toBeUndefined();
    }
  });

  it("writes only the plan file", async () => {
    const { handlers, commands } = await loadBridge("off");
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    const plan = await handlers.get("tool_call")!(
      { toolName: "write", input: { path: "/tmp/.pis-plan.md" } },
      ctx,
    );
    expect(plan).toBeUndefined();
    const source = await handlers.get("tool_call")!(
      { toolName: "edit", input: { path: "/tmp/src/a.ts" } },
      ctx,
    );
    expect(source.block).toBe(true);
  });

  it("records a completed plan and stops the turn", async () => {
    const { commands, tools } = await loadBridge();
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    const tool = tools.get("plan_mode_complete");
    if (!tool) throw new Error("plan_mode_complete was not registered");
    const result = await tool.execute({ plan: "# Plan\n\n- step" });
    expect(result.terminate).toBe(true);
    expect(result.details?.plan).toContain("# Plan");
    const empty = await tool.execute({ plan: "   " });
    expect(empty.terminate).toBeUndefined();
    expect(empty.content[0].text).toContain("Write the complete plan");
  });

  it("blocks git push in plan mode", async () => {
    const { handlers, commands } = await loadBridge();
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    const result = await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "git push origin main" } },
      ctx,
    );
    expect(result.block).toBe(true);
    expect(result.reason).toContain("Plan mode");
  });

  it("asks before relative and $HOME paths outside the workspace", async () => {
    const { handlers } = await loadBridge();
    for (const command of ["cat ../../etc/passwd", "cat $HOME/.ssh/id_rsa"]) {
      let prompt = "";
      const result = await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        context((title) => {
          prompt = title;
        }),
      );
      expect(prompt).toContain("outside the workspace");
      expect(result.reason).toBe("Denied by the user.");
    }
  });

  it("asks before reading a sensitive file inside the workspace", async () => {
    const { handlers } = await loadBridge();
    let prompt = "";
    await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "cat .env" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("sensitive");
  });
});

describe("bridge goal", () => {
  it("sets the goal status and adds it to the system prompt", async () => {
    const { commands, handlers } = await loadBridge();
    const statuses = new Map<string, string | undefined>();
    const ctx = context(() => {}, statuses);
    await commands.get("pis-goal")!("set Ship the CSV export", ctx);
    expect(statuses.get("pis:goal")).toBe("Ship the CSV export");
    const result = await handlers.get("before_agent_start")!({ systemPrompt: "base" }, ctx);
    expect(result.systemPrompt).toContain("<pis-goal>");
    expect(result.systemPrompt).toContain("Ship the CSV export");
  });

  it("clears the goal status", async () => {
    const { commands } = await loadBridge();
    const statuses = new Map<string, string | undefined>();
    const ctx = context(() => {}, statuses);
    await commands.get("pis-goal")!("Ship the CSV export", ctx);
    await commands.get("pis-goal")!("clear", ctx);
    expect(statuses.get("pis:goal")).toBeUndefined();
  });

  it("restores a saved goal on session start", async () => {
    const { handlers } = await loadBridge();
    const statuses = new Map<string, string | undefined>();
    const ctx = {
      ...context(() => {}, statuses),
      sessionManager: {
        getBranch: () => [{ type: "custom", customType: "pis-goal", data: { goal: "Restore me" } }],
      },
    };
    handlers.get("session_start")!({}, ctx);
    expect(statuses.get("pis:goal")).toBe("Restore me");
  });
});

describe("bridge desktop and browser surfaces", () => {
  it("blocks mutating surface tools in plan mode and keeps observations", async () => {
    const { handlers, commands } = await loadBridge("off");
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    for (const toolName of ["browser_click", "chrome_act", "act_ui", "computer_use_launch_app"]) {
      const result = await handlers.get("tool_call")!({ toolName, input: {} }, ctx);
      expect(result?.block).toBe(true);
      expect(result.reason).toContain("Plan mode");
    }
    for (const toolName of [
      "browser_list_pages",
      "chrome_see",
      "observe_ui",
      "computer_use_get_window_state",
    ]) {
      const result = await handlers.get("tool_call")!({ toolName, input: {} }, ctx);
      expect(result?.block).toBeUndefined();
    }
  });

  it("asks before a surface tool changes the desktop or a browser", async () => {
    const { handlers } = await loadBridge("smart");
    let prompt = "";
    const ctx = context((title) => {
      prompt = title;
    });
    const result = await handlers.get("tool_call")!(
      { toolName: "browser_navigate", input: { url: "https://example.com" } },
      ctx,
    );
    expect(prompt).toContain("desktop or a browser");
    expect(result).toEqual({ block: true, reason: "Denied by the user." });

    prompt = "";
    const read = await handlers.get("tool_call")!(
      { toolName: "browser_list_pages", input: {} },
      ctx,
    );
    expect(read?.block).toBeUndefined();
    expect(prompt).toBe("");
  });
});

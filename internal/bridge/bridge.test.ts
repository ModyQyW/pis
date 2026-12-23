/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type Handler = (event: any, ctx: any) => any;

type Execute = (params: Record<string, unknown>) => Promise<ToolResult>;

interface Tool {
  name: string;
  execute: Execute;
}

interface ToolResult {
  content: { type: string; text: string }[];
  details?: unknown;
  terminate?: boolean;
}

let loadCount = 0;

async function loadBridge(
  policy = "smart",
  initialTools = ["bash", "read", "plan_mode_complete"],
  onAppend: (type: string) => void = () => {},
  options: {
    rules?: string;
    grants?: string;
    memory?: { enabled: boolean; file: string };
    agents?: { url: string; token: string };
    enforceRules?: boolean;
    workspace?: string;
    rootsFile?: string;
    planFile?: string;
    computerControl?: boolean;
    browserControl?: boolean;
  } = {},
) {
  process.env.PIS_GUARD = policy;
  process.env.PIS_WORKSPACE = options.workspace ?? "/tmp";
  process.env.PIS_PLAN_FILE = options.planFile ?? "";
  process.env.PIS_ROOTS_FILE = options.rootsFile ?? "";
  process.env.PIS_RULES = options.rules ?? "";
  process.env.PIS_ENFORCE_RULES = options.enforceRules ? "1" : "0";
  process.env.PIS_GRANTS_FILE = options.grants ?? "";
  process.env.PIS_MEMORY = options.memory?.enabled ? "1" : "0";
  process.env.PIS_MEMORY_FILE = options.memory?.file ?? "";
  process.env.PIS_AGENTS_URL = options.agents?.url ?? "";
  process.env.PIS_AGENTS_TOKEN = options.agents?.token ?? "";
  process.env.PIS_COMPUTER_CONTROL = options.computerControl === false ? "0" : "1";
  process.env.PIS_BROWSER_CONTROL = options.browserControl === false ? "0" : "1";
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
  const mod = await import(`./bridge?policy=${policy}&case=${++loadCount}`);
  mod.default(pi as ExtensionAPI);
  return { handlers, commands, tools, activeTools };
}

function context(
  prompt: (title: string, options?: string[]) => void,
  statuses?: Map<string, string | undefined>,
  choice = "Deny",
) {
  return {
    hasUI: true,
    ui: {
      setStatus(key: string, value?: string) {
        statuses?.set(key, value);
      },
      notify() {},
      select: async (title: string, options: string[]) => {
        prompt(title, options);
        return choice;
      },
    },
    sessionManager: { getBranch: () => [] },
    waitForIdle: async () => {},
  };
}

describe("bridge guard", () => {
  it("enforces deny, ask, and protected paths for child sessions", async () => {
    const { handlers } = await loadBridge("off", ["bash", "write", "read"], () => {}, {
      rules: "deny bash(rm *)\nask write(src/secret.txt)",
      enforceRules: true,
    });
    let prompt = 0;
    const ctx = context(() => {
      prompt += 1;
    });
    const denied = await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "rm -rf build" } },
      ctx,
    );
    expect(denied?.block).toBe(true);
    const asked = await handlers.get("tool_call")!(
      { toolName: "write", input: { path: "src/secret.txt" } },
      ctx,
    );
    expect(asked?.block).toBe(true);
    expect(prompt).toBe(0);
    const outside = await handlers.get("tool_call")!(
      { toolName: "write", input: { path: "/etc/passwd", content: "x" } },
      ctx,
    );
    expect(outside?.block).toBe(true);
    const normal = await handlers.get("tool_call")!(
      { toolName: "write", input: { path: "src/app.ts", content: "x" } },
      ctx,
    );
    expect(normal).toBeUndefined();
  });

  it("allows web search in child sessions and asks in smart mode", async () => {
    const child = await loadBridge("off", ["pis_web_search"], () => {}, { enforceRules: true });
    const childResult = await child.handlers.get("tool_call")!(
      { toolName: "pis_web_search", input: { query: "docs" } },
      context(() => {
        throw new Error("child session prompted");
      }),
    );
    expect(childResult).toBeUndefined();

    const smart = await loadBridge("smart", ["pis_web_search"]);
    let prompt = "";
    const result = await smart.handlers.get("tool_call")!(
      { toolName: "pis_web_search", input: { query: "docs" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("web search sends");
    expect(result?.block).toBe(true);
  });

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

  it("asks before a redirect that has no space before the angle bracket", async () => {
    const { handlers } = await loadBridge();
    let prompt = "";
    await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "echo evil>>/Users/me/.zshrc" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("redirect writes a file");
  });

  it("protects the pi agent directory and models.json from reads", async () => {
    const { handlers } = await loadBridge("smart", ["read"]);
    let prompt = "";
    await handlers.get("tool_call")!(
      { toolName: "read", input: { path: "/Users/me/.pi/agent/models.json" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("protected");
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
      "git restore src/app.ts",
      "git checkout .",
      "git branch -D main",
      "git branch -d old",
      "git branch --delete old",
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

  it("asks before writing flags, clock changes, and git config overrides in Smart", async () => {
    const { handlers } = await loadBridge();
    for (const command of [
      "sed --in-place s/a/b/ f",
      "sort -o/tmp/out.txt f",
      "date -s 2020-01-01",
      "date -us 2030-01-01",
      "date --set=2030-01-01",
      "tree -oout.txt",
      "rg --pre rm x",
      "git -C . -c diff.external=touch diff",
      "git --no-pager -c core.pager=rm log",
      "git -cdiff.external=touch diff",
      "git --config-env=diff.external=MY_DIFF diff",
      "git --config-env diff.external=MY_DIFF diff",
      "go env -w GOPATH=/tmp/x",
      "go -C . env -w GOPATH=/tmp/x",
      "go env -u GOFLAGS",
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
  });

  it("allows read-only date formats and git log -c in Smart", async () => {
    const { handlers } = await loadBridge();
    for (const command of ["date -Is", "date -Iseconds", "git log -c", "git diff -c"]) {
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

  it("asks before globbing or following a symlink to a sensitive file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pis-workspace-"));
    const workspace = join(dir, "ws");
    const outside = join(dir, "outside");
    mkdirSync(workspace);
    mkdirSync(outside);
    writeFileSync(join(outside, "auth.json"), "{}");
    symlinkSync(join(outside, "auth.json"), join(workspace, "leak"));
    const { handlers } = await loadBridge("smart", ["bash"], () => {}, { workspace });
    for (const command of [
      "cat auth.json*",
      "cat auth.jso?",
      "cat .e?v",
      "cat [.]env",
      "cat {foo/auth.json,bar}",
      "cat leak",
      "cat ./leak",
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
  });

  it("asks before git checkout of an existing path in Smart", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "pis-checkout-"));
    writeFileSync(join(workspace, "file.txt"), "x");
    const { handlers } = await loadBridge("smart", ["bash"], () => {}, { workspace });
    for (const command of ["git checkout file.txt", "git checkout main"]) {
      let prompt = "";
      await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        context((title) => {
          prompt = title;
        }),
      );
      if (command.endsWith("file.txt")) expect(prompt).not.toBe("");
      else expect(prompt).toBe("");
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

  it("registers resource cleanup on session_shutdown", async () => {
    const { handlers } = await loadBridge("off");
    expect(handlers.has("session_shutdown")).toBe(true);
    expect(handlers.has("session_end")).toBe(false);
    const result = await handlers.get("session_shutdown")!(
      {},
      context(() => {}),
    );
    expect(result).toBeUndefined();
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
      "sort -o/tmp/out.txt f",
      "date -s 2020-01-01",
      "date -s2030-01-01",
      "date --set=2030-01-01",
      "tree -oout.txt",
      "git log --output=file",
      "git branch -D main",
      "go env -w GOPATH=/tmp/x",
      "go -C . env -w GOPATH=/tmp/x",
      "go env -u GOFLAGS",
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

  it("keeps read-only code intelligence and debug inspection tools in plan and review modes", async () => {
    const { handlers, activeTools, commands } = await loadBridge("off", [
      "read",
      "pis_lsp_definition",
      "pis_lsp_references",
      "pis_lsp_diagnostics",
      "pis_memory_search",
      "pis_debug",
      "pis_lsp_rename",
    ]);
    const ctx = context(() => {});
    await commands.get("pis-plan")!("on", ctx);
    for (const name of [
      "pis_lsp_definition",
      "pis_lsp_references",
      "pis_lsp_diagnostics",
      "pis_memory_search",
      "pis_debug",
    ]) {
      expect(activeTools).toContain(name);
    }
    expect(activeTools).not.toContain("pis_lsp_rename");
    const blockedPlan = await handlers.get("tool_call")!(
      { toolName: "pis_debug", input: { action: "start" } },
      ctx,
    );
    expect(blockedPlan.block).toBe(true);
    expect(blockedPlan.reason).toContain("Plan mode");
    const allowedPlan = await handlers.get("tool_call")!(
      { toolName: "pis_debug", input: { action: "stack" } },
      ctx,
    );
    expect(allowedPlan).toBeUndefined();

    await commands.get("pis-review")!("on", ctx);
    expect(activeTools).toContain("pis_debug");
    const blockedReview = await handlers.get("tool_call")!(
      { toolName: "pis_debug", input: { action: "start" } },
      ctx,
    );
    expect(blockedReview.block).toBe(true);
    expect(blockedReview.reason).toContain("Review mode");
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
      "git log -c",
      "go test ./...",
      "go -C . test ./...",
      "date -Is",
      "date -Iseconds",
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
      "git -cdiff.external=touch diff",
      "git --config-env=core.pager=MY_PAGER log",
      "git --config-env core.pager=MY_PAGER log",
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
    for (const command of [
      "git branch",
      "git branch -a",
      "git branch -vv",
      "git branch --contains HEAD",
      "git branch --merged main",
      "git branch --points-at HEAD",
      "git branch --list old",
    ]) {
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
    const details = result.details as { plan: string } | undefined;
    expect(details?.plan).toContain("# Plan");
    const empty = await tool.execute({ plan: "   " });
    expect(empty.terminate).toBeUndefined();
    expect(empty.content[0]?.text).toContain("Write the complete plan");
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

  it("asks before outside paths and reads of private keys", async () => {
    const { handlers } = await loadBridge();
    for (const [command, reason] of [
      ["cat ../../etc/passwd", "outside the workspace"],
      ["cat $HOME/.ssh/id_rsa", "sensitive"],
    ] as const) {
      let prompt = "";
      const result = await handlers.get("tool_call")!(
        { toolName: "bash", input: { command } },
        context((title) => {
          prompt = title;
        }),
      );
      expect(prompt).toContain(reason);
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

  it("asks before extra edit tools touch sensitive or outside paths", async () => {
    const { handlers } = await loadBridge("smart", [
      "pis_conflicts",
      "pis_notebook",
      "pis_ast_edit",
    ]);
    let prompt = "";
    const notebook = await handlers.get("tool_call")!(
      { toolName: "pis_notebook", input: { path: "/tmp/auth.json", action: "edit" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("sensitive");
    expect(notebook.reason).toBe("Denied by the user.");

    prompt = "";
    const resolve = await handlers.get("tool_call")!(
      { toolName: "pis_conflicts", input: { path: "/etc/passwd", action: "resolve" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("outside the workspace");
    expect(resolve.reason).toBe("Denied by the user.");

    prompt = "";
    const edit = await handlers.get("tool_call")!(
      {
        toolName: "pis_ast_edit",
        input: { pattern: "x", lang: "ts", paths: ["/etc/passwd"], apply: true },
      },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("outside the workspace");
    expect(edit.reason).toBe("Denied by the user.");

    prompt = "";
    const sensitiveEdit = await handlers.get("tool_call")!(
      {
        toolName: "pis_ast_edit",
        input: { pattern: "x", lang: "ts", paths: ["src/auth.json"], apply: true },
      },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("sensitive");
    expect(sensitiveEdit.reason).toBe("Denied by the user.");
  });

  it("asks before archive reads of sensitive members", async () => {
    const { handlers } = await loadBridge("smart", ["pis_archive"]);
    let prompt = "";
    const result = await handlers.get("tool_call")!(
      {
        toolName: "pis_archive",
        input: { path: "bundle.zip", action: "read", member: "nested/auth.json" },
      },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("sensitive");
    expect(result.reason).toBe("Denied by the user.");
  });

  it("shows the resolved debug adapter in the approval prompt", async () => {
    const previous = process.env.PIS_DAP;
    process.env.PIS_DAP = JSON.stringify({
      command: ["example-dap", "--stdio"],
      transport: "stdio",
      program: "main",
    });
    try {
      const { handlers } = await loadBridge("smart", ["pis_debug"]);
      let prompt = "";
      const result = await handlers.get("tool_call")!(
        { toolName: "pis_debug", input: { action: "start" } },
        context((title) => {
          prompt = title;
        }),
      );
      expect(prompt).toContain("adapter: example-dap --stdio");
      expect(result.reason).toBe("Denied by the user.");
    } finally {
      if (previous === undefined) delete process.env.PIS_DAP;
      else process.env.PIS_DAP = previous;
    }
  });
});

describe("bridge rules and grants", () => {
  it("applies allow, ask, and deny rules before the policy", async () => {
    const rules = ["allow bash(git status*)", "ask edit(src/**)", "deny read(auth.json)"].join(
      "\n",
    );
    const { handlers } = await loadBridge("smart", ["bash", "read", "edit"], () => {}, { rules });
    const allowed = await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "git status --short" } },
      context(() => {}),
    );
    expect(allowed).toBeUndefined();

    let asked = "";
    const edit = await handlers.get("tool_call")!(
      { toolName: "edit", input: { path: "/tmp/src/a.ts" } },
      context((title) => {
        asked = title;
      }),
    );
    expect(asked).toContain("permission rule");
    expect(edit.reason).toBe("Denied by the user.");

    const denied = await handlers.get("tool_call")!(
      { toolName: "read", input: { path: "/tmp/auth.json" } },
      context(() => {}),
    );
    expect(denied.block).toBe(true);
    expect(denied.reason).toContain("Denied by a permission rule");
  });

  it("applies rules that were written in upper case", async () => {
    const { handlers } = await loadBridge("smart", ["read", "bash"], () => {}, {
      rules: "ASK READ(src/**)\nDENY BASH(rm *)",
    });
    let asked = "";
    await handlers.get("tool_call")!(
      { toolName: "read", input: { path: "/tmp/src/a.ts" } },
      context((title) => {
        asked = title;
      }),
    );
    expect(asked).toContain("permission rule");
    const denied = await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "rm notes.txt" } },
      context(() => {}),
    );
    expect(denied.block).toBe(true);
    expect(denied.reason).toContain("Denied by a permission rule");
  });

  it("matches path rules without regard to case", async () => {
    const { handlers } = await loadBridge("smart", ["edit"], () => {}, {
      rules: "deny edit(/tmp/Private/**)",
    });
    const denied = await handlers.get("tool_call")!(
      { toolName: "edit", input: { path: "/tmp/private/a.ts" } },
      context(() => {}),
    );
    expect(denied.block).toBe(true);
    expect(denied.reason).toContain("Denied by a permission rule");
  });

  it("offers only one-time approval for an ask rule", async () => {
    const { handlers } = await loadBridge("smart", ["bash"], () => {}, {
      rules: "ask bash(git push*)",
    });
    let options: string[] = [];
    await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "git push origin main" } },
      context((_title, offered) => {
        options = offered ?? [];
      }),
    );
    expect(options).toEqual(["Allow once", "Deny"]);
  });

  it("keeps deny rules in allow-all mode", async () => {
    const { handlers } = await loadBridge("allow", ["bash"], () => {}, {
      rules: "deny bash(rm -rf *)",
    });
    const result = await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "rm -rf /" } },
      context(() => {}),
    );
    expect(result.block).toBe(true);
    expect(result.reason).toContain("Denied by a permission rule");
  });

  it("matches path rules by basename and workspace glob", async () => {
    const { handlers } = await loadBridge("smart", ["read", "edit"], () => {}, {
      rules: "ask read(auth.json)\ndeny edit(/tmp/generated/**)",
    });
    let prompt = "";
    await handlers.get("tool_call")!(
      { toolName: "read", input: { path: "/tmp/a/auth.json" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("permission rule");
    const denied = await handlers.get("tool_call")!(
      { toolName: "edit", input: { path: "/tmp/generated/a.ts" } },
      context(() => {}),
    );
    expect(denied.block).toBe(true);
  });

  it("anchors relative path rules that start with a double star to the workspace", async () => {
    const { handlers } = await loadBridge("smart", ["edit"], () => {}, {
      rules: "allow edit(**/src/**)",
    });
    const inside = await handlers.get("tool_call")!(
      { toolName: "edit", input: { path: "/tmp/nested/src/a.ts" } },
      context(() => {}),
    );
    expect(inside).toBeUndefined();

    let prompt = "";
    const outside = await handlers.get("tool_call")!(
      { toolName: "edit", input: { path: "/outside/repo/src/a.ts" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("outside the workspace");
    expect(outside.reason).toBe("Denied by the user.");
  });

  it("loads saved grants and saves Always allow", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "pis-grants-")), "grants.jsonl");
    writeFileSync(
      file,
      `${JSON.stringify({ tool: "bash", command: "git push --force origin main" })}\n`,
    );

    const first = await loadBridge("smart", ["bash"], () => {}, { grants: file });
    let prompt = "";
    const granted = await first.handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "git push --force origin main" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(granted).toBeUndefined();
    expect(prompt).toBe("");

    const second = await loadBridge("smart", ["bash"], () => {}, { grants: file });
    const allowed = await second.handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "git clean -f" } },
      context(() => {}, undefined, "Always allow"),
    );
    expect(allowed).toBeUndefined();
    expect(readFileSync(file, "utf8")).toContain("git clean -f");

    const third = await loadBridge("smart", ["bash"], () => {}, { grants: file });
    const again = await third.handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "git clean -f" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(again).toBeUndefined();
    expect(prompt).toBe("");
  });

  it("asks before sensitive reads but allows ordinary outside reads", async () => {
    const { handlers } = await loadBridge("smart", ["read"], () => {});
    let prompt = "";
    const sensitive = await handlers.get("tool_call")!(
      { toolName: "read", input: { path: "/tmp/auth.json" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("sensitive");
    expect(sensitive.reason).toBe("Denied by the user.");

    prompt = "";
    const outside = await handlers.get("tool_call")!(
      { toolName: "read", input: { path: "/etc/hosts" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(outside).toBeUndefined();
    expect(prompt).toBe("");
  });

  it("asks before searches outside the workspace and protected reads", async () => {
    const { handlers } = await loadBridge("smart", ["grep", "read"], () => {});
    let prompt = "";
    await handlers.get("tool_call")!(
      { toolName: "grep", input: { path: "/etc", pattern: "root" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("outside the workspace");

    prompt = "";
    await handlers.get("tool_call")!(
      { toolName: "read", input: { path: "/tmp/../root/.config/pis/settings.json" } },
      context((title) => {
        prompt = title;
      }),
    );
    expect(prompt).toContain("protected");
  });

  it("asks before inline code, scripts, substitutions, and write redirects", async () => {
    const { handlers } = await loadBridge("smart", ["bash"], () => {});
    for (const command of [
      'python3 -c "print(1)"',
      "node script.js",
      "bash deploy.sh",
      "echo $(date)",
      "find . -delete",
      "rm build -rf",
      "git \\-c core.pager=cat log",
      "cat a > /var/out",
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
    for (const command of ["node --test", "npm run build", "git status"]) {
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

  it("keeps write and edit active in plan mode and limits them to the plan file", async () => {
    const { handlers, commands, activeTools } = await loadBridge("off", [
      "bash",
      "read",
      "write",
      "edit",
      "plan_mode_complete",
    ]);
    await commands.get("pis-plan")!(
      "on",
      context(() => {}),
    );
    expect(activeTools).toContain("write");
    expect(activeTools).toContain("edit");
    const allowed = await handlers.get("tool_call")!(
      { toolName: "write", input: { path: "/tmp/.pis-plan.md" } },
      context(() => {}),
    );
    expect(allowed).toBeUndefined();
    const blocked = await handlers.get("tool_call")!(
      { toolName: "edit", input: { path: "/tmp/src/a.ts" } },
      context(() => {}),
    );
    expect(blocked.block).toBe(true);
    const escaped = await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "find . \\-delete" } },
      context(() => {}),
    );
    expect(escaped.block).toBe(true);
    expect(escaped.reason).toContain("Plan mode");
  });

  it("allows the session plan file under user config", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pis-plan-file-"));
    const workspace = join(dir, "ws");
    const planDir = join(dir, ".config", "pis", "plans");
    mkdirSync(workspace);
    mkdirSync(planDir, { recursive: true });
    const planFile = join(planDir, "session.md");
    writeFileSync(planFile, "# plan\n");
    const { handlers } = await loadBridge("smart", ["read", "write"], () => {}, {
      workspace,
      planFile,
    });
    for (const toolName of ["read", "write"]) {
      let prompt = "";
      await handlers.get("tool_call")!(
        { toolName, input: { path: planFile, content: "# plan\n" } },
        context((title) => {
          prompt = title;
        }),
      );
      expect(prompt).toBe("");
    }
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

describe("review mode", () => {
  it("blocks writes, records the verdict, and restores tools", async () => {
    const appended: string[] = [];
    const { commands, handlers, tools, activeTools } = await loadBridge(
      "smart",
      ["read", "write", "review_complete", "bash"],
      (type) => appended.push(type),
    );
    const statuses = new Map<string, string | undefined>();
    await commands.get("pis-review")!(
      "on",
      context(() => {}, statuses),
    );
    expect(statuses.get("pis:review")).toBe("review");
    expect(activeTools).toEqual(["read", "review_complete", "bash"]);

    const blocked = await handlers.get("tool_call")!(
      { toolName: "write", input: { path: "/tmp/out.ts" } },
      context(() => {}),
    );
    expect(blocked.block).toBe(true);
    expect(blocked.reason).toContain("Review mode");

    const allowed = await handlers.get("tool_call")!(
      { toolName: "bash", input: { command: "git diff --stat" } },
      context(() => {}),
    );
    expect(allowed).toBeUndefined();

    const result = await tools.get("review_complete")!.execute({
      verdict: "request_changes",
      summary: "The retry loop never resets.",
      findings: [
        {
          path: "src/cache.ts",
          line: 42,
          severity: "error",
          priority: "P1",
          confidence: "high",
          title: "No reset",
          body: "The counter grows.",
        },
      ],
    });
    expect(result.terminate).toBe(true);
    expect(appended).toContain("pis-review-result");
    const details = result.details as {
      review: {
        verdict: string;
        findings: {
          path: string;
          line: number;
          severity: string;
          priority: string;
          confidence: string;
          title: string;
          body: string;
        }[];
      };
    };
    expect(details.review.verdict).toBe("request_changes");
    expect(details.review.findings[0]).toEqual({
      path: "src/cache.ts",
      line: 42,
      severity: "error",
      priority: "P1",
      confidence: "high",
      title: "No reset",
      body: "The counter grows.",
    });

    await commands.get("pis-review")!(
      "off",
      context(() => {}),
    );
    expect(activeTools).toEqual(["read", "write", "review_complete", "bash"]);
  });

  it("rejects a verdict outside review mode", async () => {
    const { tools } = await loadBridge("smart", ["read", "review_complete"]);
    const result = await tools.get("review_complete")!.execute({
      verdict: "approve",
      summary: "ok",
      findings: [],
    });
    expect(result.content[0]?.text).toContain("Review mode is not active");
  });
});

describe("memory tools", () => {
  it("starts a new line after a torn memory record", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pis-memory-"));
    const file = join(dir, "memory.jsonl");
    writeFileSync(file, '{"op":"add","entry":');
    const { tools } = await loadBridge("smart", ["read"], () => {}, {
      memory: { enabled: true, file },
    });
    const saved = await tools.get("pis_memory_save")!.execute({ text: "After torn tail" });
    expect(saved.content[0]?.text).toContain("Saved memory");
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1]!).entry.text).toBe("After torn tail");
    const found = await tools.get("pis_memory_search")!.execute({ query: "torn" });
    expect(found.content[0]?.text).toContain("After torn tail");
  });

  it("injects pinned and recent memories with flattened text", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pis-memory-"));
    const file = join(dir, "memory.jsonl");
    const entries = [
      {
        id: "a",
        text: "Pinned older",
        tags: [],
        pinned: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "b",
        text: "Loose older",
        tags: [],
        pinned: false,
        createdAt: "2026-01-02T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
      {
        id: "c",
        text: "Pinned newer",
        tags: [],
        pinned: true,
        createdAt: "2026-01-03T00:00:00.000Z",
        updatedAt: "2026-01-03T00:00:00.000Z",
      },
      {
        id: "d",
        text: "line one\nline two",
        tags: [],
        pinned: false,
        createdAt: "2026-01-04T00:00:00.000Z",
        updatedAt: "2026-01-04T00:00:00.000Z",
      },
    ];
    writeFileSync(
      file,
      `${entries.map((entry) => JSON.stringify({ op: "add", entry })).join("\n")}\n`,
    );
    const { handlers } = await loadBridge("smart", ["read"], () => {}, {
      memory: { enabled: true, file },
    });
    const event = { systemPromptOptions: { sections: {} as Record<string, string> } };
    handlers.get("before_agent_start")!(
      event,
      context(() => {}),
    );
    const injected = event.systemPromptOptions.sections["pis-memory"] ?? "";
    expect(injected.indexOf("Pinned newer")).toBeLessThan(injected.indexOf("Pinned older"));
    expect(injected.indexOf("Pinned older")).toBeLessThan(injected.indexOf("line one"));
    expect(injected.indexOf("line one")).toBeLessThan(injected.indexOf("Loose older"));
    expect(injected).toContain("- line one line two");
  });

  it("keeps shorter memories after an oversized entry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pis-memory-"));
    const file = join(dir, "memory.jsonl");
    const entries = [
      {
        id: "a",
        text: "Short note",
        tags: [],
        pinned: false,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "b",
        text: "x".repeat(4000),
        tags: [],
        pinned: true,
        createdAt: "2026-01-02T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    ];
    writeFileSync(
      file,
      `${entries.map((entry) => JSON.stringify({ op: "add", entry })).join("\n")}\n`,
    );
    const { handlers } = await loadBridge("smart", ["read"], () => {}, {
      memory: { enabled: true, file },
    });
    const event = { systemPromptOptions: { sections: {} as Record<string, string> } };
    handlers.get("before_agent_start")!(
      event,
      context(() => {}),
    );
    const injected = event.systemPromptOptions.sections["pis-memory"] ?? "";
    expect(injected).toContain("Short note");
    expect(injected).toContain("…");
  });

  it("blocks memory writes in child sessions unless a rule allows them", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "pis-memory-")), "memory.jsonl");
    const child = await loadBridge("off", ["pis_memory_save"], () => {}, {
      memory: { enabled: true, file },
      enforceRules: true,
    });
    const blocked = await child.handlers.get("tool_call")!(
      { toolName: "pis_memory_save", input: { text: "x" } },
      context(() => {}),
    );
    expect(blocked.block).toBe(true);
    expect(blocked.reason).toContain("Child session blocked");
    const allowedBridge = await loadBridge("off", ["pis_memory_save"], () => {}, {
      memory: { enabled: true, file },
      enforceRules: true,
      rules: "allow pis_memory_save",
    });
    const allowed = await allowedBridge.handlers.get("tool_call")!(
      { toolName: "pis_memory_save", input: { text: "x" } },
      context(() => {}),
    );
    expect(allowed).toBeUndefined();
  });

  it("saves, searches, forgets, and injects entries", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pis-memory-"));
    const file = join(dir, "memory.jsonl");
    const { handlers, tools } = await loadBridge("smart", ["read"], () => {}, {
      memory: { enabled: true, file },
    });
    const saved = await tools.get("pis_memory_save")!.execute({
      text: "Use bun, not npm.",
      tags: ["Tooling", "tooling"],
      pinned: true,
    });
    expect(saved.content[0]?.text).toContain("Saved memory");
    const journal = readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const id = journal[0].entry.id as string;
    expect(journal[0].op).toBe("add");
    expect(journal[0].entry.tags).toEqual(["tooling"]);

    const found = await tools.get("pis_memory_search")!.execute({ query: "bun" });
    expect(found.content[0]?.text).toContain("Use bun, not npm.");

    const event = { systemPromptOptions: { sections: {} as Record<string, string> } };
    handlers.get("before_agent_start")!(
      event,
      context(() => {}),
    );
    expect(event.systemPromptOptions.sections["pis-memory"]).toContain("Use bun, not npm.");

    await tools.get("pis_memory_forget")!.execute({ id });
    const gone = await tools.get("pis_memory_search")!.execute({ query: "bun" });
    expect(gone.content[0]?.text).toBe("No matching memory.");
  });

  it("blocks computer tools when computer control is turned off", async () => {
    const { handlers, activeTools } = await loadBridge(
      "off",
      ["read", "observe_ui", "computer_use_click", "computer_click", "browser_click"],
      () => {},
      { computerControl: false },
    );
    await handlers.get("session_start")!(
      {},
      context(() => {}),
    );
    expect(activeTools).not.toContain("observe_ui");
    expect(activeTools).not.toContain("computer_use_click");
    expect(activeTools).not.toContain("computer_click");
    expect(activeTools).toContain("browser_click");
    const declaredBlocked = await handlers.get("tool_call")!(
      { toolName: "computer_click", input: {} },
      context(() => {}),
    );
    expect(declaredBlocked).toMatchObject({
      block: true,
      reason: "Computer control is turned off in PiS settings.",
    });
    const blocked = await handlers.get("tool_call")!(
      { toolName: "observe_ui", input: {} },
      context(() => {}),
    );
    expect(blocked).toMatchObject({
      block: true,
      reason: "Computer control is turned off in PiS settings.",
    });
    const allowed = await handlers.get("tool_call")!(
      { toolName: "browser_click", input: {} },
      context(() => {}),
    );
    expect(allowed).toBeUndefined();
  });

  it("blocks browser tools when browser control is turned off", async () => {
    const { handlers } = await loadBridge(
      "off",
      ["browser_click", "chrome_see", "read"],
      () => {},
      {
        browserControl: false,
      },
    );
    for (const toolName of ["browser_click", "chrome_see"]) {
      const blocked = await handlers.get("tool_call")!(
        { toolName, input: {} },
        context(() => {}),
      );
      expect(blocked).toMatchObject({
        block: true,
        reason: "Browser control is turned off in PiS settings.",
      });
    }
    const normal = await handlers.get("tool_call")!(
      { toolName: "read", input: { path: "/tmp/x" } },
      context(() => {}),
    );
    expect(normal).toBeUndefined();
  });

  it("is absent when memory is disabled", async () => {
    const { tools } = await loadBridge("smart", ["read"], () => {}, {
      memory: { enabled: false, file: join(tmpdir(), "unused-memory.jsonl") },
    });
    expect(tools.has("pis_memory_save")).toBe(false);
  });
});

describe("agent tool", () => {
  it("starts a named agent through the loopback endpoint", async () => {
    const calls: { path: string; token: string; body: Record<string, unknown> }[] = [];
    const server = Bun.serve({
      port: 0,
      fetch: async (req) => {
        const body = req.method === "POST" ? ((await req.json()) as Record<string, unknown>) : {};
        calls.push({
          path: new URL(req.url).pathname,
          token: req.headers.get("x-pis-token") ?? "",
          body,
        });
        if (new URL(req.url).pathname === "/spawn") {
          return Response.json({ id: "run-1", name: "Scout", status: "running" });
        }
        return Response.json({ error: "not found" }, { status: 404 });
      },
    });
    try {
      const { tools } = await loadBridge("smart", ["read"], () => {}, {
        agents: { url: `http://127.0.0.1:${server.port}`, token: "t0ken" },
      });
      const result = await tools.get("pis_agent")!.execute({
        action: "spawn",
        agent: "Scout",
        task: "Map the cache.",
        wait: false,
      });
      expect(result.content[0]?.text).toContain("run-1");
      expect(calls[0]?.path).toBe("/spawn");
      expect(calls[0]?.token).toBe("t0ken");
      expect(calls[0]?.body).toMatchObject({ agent: "Scout", task: "Map the cache." });
      expect(calls[0]?.body).not.toHaveProperty("workspace");
    } finally {
      await server.stop(true);
    }
  });
});

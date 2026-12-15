# 功能实现

[English](features.md) | 简体中文

本页把每个用户功能对应到代码路径、数据来源和测试。修改功能前先读本页。布局和视觉规则见 [UX 与视觉方向](ux.zh.md)，设计理由见[决策](decisions.zh.md)。

## 会话启动和恢复

`Agent.Start` 校验工作目录，启动 `pi --mode rpc`，并等待 `get_state`。

- 新会话用生成的 app id 作为 `--session-id`。可选参数有 `--name`、`--append-system-prompt`、`--tools`、`--model` 和 `--thinking`、`--approve` 以及 `-e <bridge>`。
- 恢复会话使用 `--session <path>`，并获得新的 app id。如果已有存活会话使用该文件，`Start` 返回该存活会话，不启动第二个 pi 进程。
- `CloseByFile` 关闭所有使用该文件的存活会话。
- 只有在项目信任后才添加 `--approve`。
- `fetchState` 填入模型、会话文件、会话名和运行状态。

管理器把 app id 映射到进程。进程拥有 stdin、stdout、stderr、待处理调用和 stderr 尾部。`Start` 在管理器锁下设入进程；如果 `Close` 或 `Shutdown` 在启动期间移除会话，`Start` 关闭新进程并返回 `ErrNoSession`。进程退出时，管理器移除会话，发出 `status: exited`，每个待处理调用收到 `pi exited`。关闭时先发送 EOF，等 3 秒，再结束进程。

测试：`internal/agent/manager_test.go`、`coalesce_test.go`、`process_test.go`、`usage_test.go`，以及可选的 `manager_integration_test.go` / `manager_bridge_integration_test.go`。

## 对话树和删除

`Sidebar` 把项目显示为可展开节点，列出存活和最近的会话。对话行有删除单个会话的回收站操作。鼠标停在项目上时显示 New chat、Select chats（用复选框批量删除）和 Remove project。

`Desktop.RemoveRecent` 只从 `settings.json` 删除工作区，不修改项目文件。`App.tsx` 每个最近项目最多加载 80 个会话，并在项目列表或已打开会话路径变化时刷新。`sessions.List` 先读文件元数据，按时间从新到旧排序，只扫描到请求的数量。

删除时先用 `Agent.Close` 关闭每个存活会话，再调用 `Sessions.Delete` 把会话文件移到系统废纸篓。

测试：`frontend/src/store/chat.test.ts`、`internal/sessions/sessions_test.go`。

## 流式输出和对话显示

pi 用 `message_update` 事件发送 token 增量。Go 合并器按会话、类型和内容索引在 16 ms 窗口内合并。非增量事件先刷新待发送文本；工具调用开始和结束强制刷新。

前端 store 保存 `live` 助手对象。`text` 和 `thinking` 事件更新实时块。`message_end` 追加完整条目并清空实时对象。

`frontend/src/lib/transcript.ts` 从记录条目、实时块和工具运行生成显示项。`indexEntries` 在条目或工具运行变化时编译一次已记录条目和工具结果；`withLive` 追加实时助手项和截断提示，只复制显示项数组。流式增量不重建已记录条目。

工具调用按 id 配对结果。孤立工具结果单独成为一行。压缩和分支摘要成为分隔行。扩展 `custom_message` 从顶层 `content` 渲染，也接受旧的 `{role, content}` 对象。`background-task-notification` 变成紧凑提示，显示任务名、状态、错误和退出码。格式错误的内容被忽略，错误边界防止一次渲染失败清空窗口。

`SessionTranscript` 使用 TanStack Virtual，测量行高并固定尾部滚动模型。`SessionTreeDialog` 把分支树展开成前序行，做虚拟化，并把缩进限制在 12 层。

思考行显示助手消息时长；pi 不单独记录思考计时。伴随工具调用的中间文本并入该段的思考行。消息页脚显示本地时间；模型、token、费用和时长在悬停时显示。提前停止的运行显示停止原因。Markdown 用延迟加载的 Streamdown 插件处理代码、数学、CJK 和 Mermaid。

测试：`internal/agent/coalesce_test.go`、`frontend/src/lib/transcript.test.ts`、`frontend/src/store/chat.test.ts`。

## 工具卡片

工具数据来自两处：

- `tool_execution_start`、`tool_execution_update` 和 `tool_execution_end` 事件创建 `runs` 记录。
- 对话记录中的工具结果消息携带最终结果。

`ToolCard` 显示名称、目标、状态、时长、输出、差异或补丁、图片和参数。卡片默认折叠；展开后显示结果。长输出限制高度，提供 Show all / Show less。`ask_user_question` 调用显示为问题卡片，一次显示一个问题，带上一个和下一个控件。目标从常见参数读取：`command`、`path`、`pattern`、`questions` 和 `description`。

测试：`frontend/src/lib/questions.test.ts`、`frontend/src/lib/transcript.test.ts`。

## 设置和输入框

`SettingsDialog.tsx` 包含分区表、搜索、通用分区和 Pi 配置分区。Pi 分区通过 `PiConfigPanel` 渲染，启动确认对话框 `PiConfigDialog` 也使用同一面板。搜索匹配当前语言的分区标题和关键词，并打开第一个结果。设置使用 Base UI 的 `Select`、`Combobox` 和 `Checkbox`，不使用浏览器原生控件。

`internal/settings` 保存版本化 JSON 文件。`merge` 填入缺失值并迁移旧文件。读取错误时返回默认值并报告；下次 `Update` 先把无法读取的文件保存为 `settings.json.corrupt-<timestamp>`。当前 schema 版本是 `settings.Version`（8）。版本 6 加入角色、预设、费用上限和记忆；版本 7 为每个信任决定记录资源指纹，并清除没有资源集合的旧信任决定；版本 8 加入 Prewalk、顾问、语音、压缩、流规则、快捷键、Vim 模式和配置。`SetPreferences` 校验范围、规则文本、流规则模式、快捷键覆盖、沙箱支持和语言值。`App.tsx` 在绘制前应用 `--code-font-size` 和 `--ui-scale`。

设置 → pi 可执行文件显示版本和来源。自动查找依次尝试设置、`PIS_PI`、`PATH` 中兼容的 `pi`、常见位置和内置副本。`Use built-in` 保存 `piBundled`，把内置副本放到 `PATH` 之前。`Use path` 固定一个绝对路径；之后 PiS 显示该路径的错误，不自动切换。

`Composer.tsx` 处理文本、草稿、附件、文件搜索、命令和模型选择器入口：

- 草稿按会话保存在 `pis:draft:` 下。发送失败时恢复草稿和附件。
- `@` 搜索调用 `Files.Search`。`internal/files` 缓存工作区文件列表 20 秒，按文件名和路径评分排序。
- `/` 列出 `get_commands` 返回的命令。
- 最大 10 MB 的图片和最大 512 KB 的文本文件成为附件。只有纯文本附件时发送带 `<file>` 块的消息，不带提示文本。
- 发送键来自 `settings.sendOnEnter`。会话流式输出时，新提示使用 `streamingBehavior: "steer"`。
- 上下文面板显示准确的已用和总 token 数，按系统提示、工具、技能、项目上下文和消息估算的拆分，剩余空间和 Compact context 操作。`sessions.Read` 从系统消息补丁和最新压缩快照重建当前系统提示；分类值是估算值。

测试：`internal/settings/settings_test.go`、`internal/settings/settings_v6_test.go`、`frontend/src/lib/i18n.test.ts`、`frontend/src/store/chat.test.ts`、`internal/files/files_test.go`、`internal/sessions/sessions_test.go`。

## 信任

`internal/trust.Inspect` 根据这些资源计算项目信任状态：

- 项目根目录的 `.pi/settings.json`、`mcp.json`、`extensions`、`skills`、`prompts` 和 `themes`。
- `.pi/SYSTEM.md` 和 `.pi/APPEND_SYSTEM.md`。
- 项目根目录及每个祖先目录的 `.agents/skills`，排除用户自己的 `~/.agents/skills`。

决定顺序：PiS 保存的决定、pi `trust.json` 中最近的祖先记录、未决定（显示对话框）。信任决定保存用户确认的资源指纹。当前资源不同时，PiS 把项目视为未决定，再次显示对话框并说明资源已变化。已信任的项目启动 pi 时带 `--approve`。PiS 不写 pi 信任文件。项目 `sessionDir` 只在信任后使用；未信任项目使用用户和标准 pi 会话目录。

测试：`internal/trust/trust_test.go`。

## 审批、计划模式、目标和界面控制

`internal/bridge/bridge.ts` 在 pi 内运行并处理 `tool_call`。每次审批键是工具加命令或路径。会话授权保存在内存；总是允许把精确授权追加到 `<dataDir>/permission-grants.jsonl`，通过 `PIS_GRANTS_FILE` 读取。

- 策略：Smart、Ask all 和 Allow all（由来源卡片选择）。没有界面时拒绝调用。
- Smart 检查破坏性 shell、敏感和受保护读取（包括 pi agent 配置和 `models.json`）、工作区外路径、工作区外搜索、内联解释器代码、脚本文件、命令替换、破坏性 `find`/`fd`、写入重定向，以及会改变状态的电脑和浏览器控制调用。
- `internal/permissions` 解析 `permissions.rules`，每行一条规则（`allow|ask|deny tool(match)`），拒绝无效规则，把动作和工具名规范为小写并保存规范文本。管理器通过 `PIS_RULES` 传入文本。规则先于策略，按 deny、ask、allow 顺序匹配；路径和工具匹配不区分大小写。`allow` 跳过 Smart 和 Ask all；`ask` 只提供 Allow once 和 Deny；`deny` 阻止。
- 总是允许的授权和规则修改对新会话生效。设置列出已保存授权并可清除。
- 计划模式保留只读工具，只对应用数据目录下的 `PIS_PLAN_FILE` 保留 `write`、`edit` 和 `multi_edit`。它通过 `before_agent_start` 注入说明，阻止修改工具，并按只读白名单检查 shell 命令。检查会去掉 `argv[0]` 的目录前缀（因此校验命令名，不校验磁盘上的二进制），尊重引号，拒绝未加引号的重定向、替换、解释器和未知二进制。`git` 和包运行器按子命令检查。
- `plan_mode_complete({ plan })` 记录计划，离开计划模式后 PiS 询问是否发送 `Implement the plan.`。计划状态保存在 `pis-plan` 自定义条目中，恢复时不写入新条目。
- 目标：内置目标保存在 `pis-goal` 条目中，会话启动时恢复，提供 `/pis-goal set|clear`，把目标加入系统提示，并发布 `pis:goal` 状态。`internal/guard/goal.go` 检测 `pi-goal-x` 和 `pi-codex-goal`；包不存在时设置回退到 PiS。两个包声明相同工具，同时加载时 pi 退出；设置显示警告，不自动禁用某个包。
- `internal/guard/plan.go` 在 pi `settings.json` 和 `node_modules` 中检测 `pi-plan-mode` 和 `plannotator`。`internal/guard/guard.go` 对扩展分类：审批包（`cc-safety-net`、`pi-permission-system`、`@juicesharp/rpiv-permissions`）负责提示，因此 PiS 审批默认关闭，除非强制开启；沙箱包（`pi-sandbox`、`pi-agent-sandbox`、`pi-deltabox`）只限制范围，因此 PiS 审批保持开启。`Detected` 只在 pi 从包加载资源时计入（`autoload: false` 且没有资源列表的条目跳过，设置未列的已安装包跳过），并返回空切片而不是 nil。
- `internal/guard/surface.go` 在 pi 设置和 `node_modules` 中检测五个已知的电脑和浏览器控制包。设置列出每个包、安装状态和文档链接；两个浏览器包共用 `browser_` 前缀时给出警告。计划模式下 bridge 保留只读观察工具，阻止修改工具；Smart 审批在修改类界面控制调用前询问。
- 设置 → 审批、计划模式、目标、电脑控制和浏览器控制列出各来源，带 Active、Off 或 Installed 徽标和文档链接。选择 PiS 强制开启；选择审批扩展关闭 PiS。

测试：`internal/bridge/bridge.test.ts`、`internal/permissions/*_test.go`、`internal/guard/*_test.go`、`internal/app/guard_test.go`。

## 沙箱

沙箱设置开启时，`internal/sandbox` 用 macOS seatbelt 配置包裹 pi 进程。

- 配置先允许全部，再拒绝 `file-write*`，然后允许项目、pi agent 目录、会话目录、计划文件、`TMPDIR`、`/dev`、`~/Library/Caches`、`~/.bun` 和 `~/go`。
- 在允许列表之后，拒绝规则阻止写入在沙箱外运行的程序目录：`<agent-dir>/bin`、`~/.bun/bin`、`~/.bun/install/global`、`~/go/bin`、`~/.local/bin`、`~/Library/pnpm`、`~/.local/share/pnpm`、`~/.npm-global` 和 `~/.volta`。
- 配置用绝对路径运行 `/usr/bin/sandbox-exec`。路径进入策略前先解析。
- 读取、凭据和网络保持开放。非 macOS 或没有 `sandbox-exec` 时 `Supported()` 为 false；`SetPreferences` 拒绝该设置。
- `Manager.confine` 为每个新会话包裹命令，并在退出或启动失败时删除临时配置。已打开会话保持启动时的边界。失败时报告错误，不以无沙箱方式启动。

测试：`internal/sandbox/sandbox_test.go`。

## 更改、文件和 Git

`internal/gitx` 用固定超时运行 Git。

- `Status` 解析 `status --porcelain=v1 -z` 和 `diff --numstat -z`；`git status` 失败时返回错误。重命名用新路径记录统计（numstat 记录中的第二个路径）。
- `Stage`、`Unstage`、`Commit`、`Diff`、`UnstagedDiff` 和 `Revert` 传入 `--literal-pathspecs`，因此含 `[`、`*` 或 `?` 的名称只匹配该文件。
- `countLines` 解析符号链接，检查仓库边界，只统计普通文件。未跟踪差异先去掉末尾换行再拆行。`AddWorktree` 在分支名前放 `--`。
- `Diff` 返回 `HEAD` 差异，未跟踪文件返回完整新增。`Revert` 先读取完整状态，因为 pathspec 会隐藏重命名配对；重命名会恢复新旧两个路径。
- `Stage` 运行 `git add -- <path>`。`Unstage` 从 `HEAD` 恢复索引项。`StagePatch` 用 `git apply --cached --unidiff-zero` 应用选中的未暂存 hunk；`DiscardPatch` 在索引和工作区反向应用补丁。`DiffDialog` 拆分差异并调用这些方法。
- `Commit` 提交真实索引，或用 `HEAD` 加选中路径构建临时索引，不移动未选中的已暂存和未暂存改动。PiS 不记录哪些行由代理写入。
- 工作树列出、添加和删除封装 `git worktree`。
- `ReviewDiff` 对工作区运行 `git diff HEAD`，对单个提交运行 `git show`，对分支范围运行 `git diff base...HEAD`。没有提交的仓库没有已跟踪差异，但仍包含未跟踪文件。PR/MR 差异来自 `internal/forge`。

`internal/files` 列出 Git 文件或遍历工作区，缓存列表 20 秒，并带大小限制预览文件。预览和未跟踪差异解析符号链接并检查工作区边界。

测试：`internal/gitx/gitx_test.go`、`integration_test.go`、`staging_test.go`、`review_test.go`、`safety_test.go`、`internal/files/files_test.go`、`files_fifo_test.go`。

## 审查和源代码管理

`ReviewDialog` 在当前会话启动审查。`frontend/src/lib/review-run.ts` 的 `startReview` 应用 `review` 角色，通过斜杠命令开启审查模式，并把差异作为提示发送。bridge 注入审查说明，审查期间只开放读取工具和只读界面控制工具，`review_complete` 校验结论和问题后关闭模式。结果追加为 `review` 条目并从对话记录渲染。

`ForgeDialog` 调用 `internal/forge`，用固定超时封装已登录的 `gh` 或 `glab` CLI：

- `Detect` 运行 `--version` 和 `auth status`。
- `List` 和 `View` 以 JSON 读取 PR、MR 或议题。
- `Checks` 读取状态检查或流水线任务。
- `Diff` 读取 PR/MR 差异用于审查。
- `Checkout` 运行 `pr checkout` 或 `mr checkout`。
- `Create` 和 `Update` 创建或编辑 PR/MR。PiS 不保存 token。

测试：`internal/forge/forge_test.go`、`internal/gitx/review_test.go`、`internal/bridge/bridge.test.ts`、`frontend/src/lib/review.test.ts`。

## 角色、预设和费用

`settings.Version` 8 保存版本 6 的 `roles`、`presets`、`spendCap` 和 `memory`（`memory.enabled` 开关）、版本 7 的已信任项目 `trustResources` 指纹，以及版本 8 的工作流字段。角色是有序模型链：提供方、模型和思考级别，带后备项。设置编辑角色；模型选择器一键应用预设。

`Agent.ApplyRole` 按顺序尝试模型。管理器在启动时应用 `default`；前端在开启计划模式时应用 `plan`，开始审查时应用 `review`；具名代理以 `task` 启动。Prewalk 默认使用 `smol`，顾问使用 `advisor`，没有时回退到 `slow`。bridge 通过 `PIS_ROLE_MODELS` 接收所有已配置的角色模型，因此 `/pis-prewalk <角色>` 和 `/pis-prewalk @角色` 可以选择任一已配置角色。`vision`、`commit` 和 `judge` 只保存，不路由。

管理器把每次结算的运行写入应用数据目录的 `usage.jsonl`；`TodayUsage` 只累加今天的条目。费用上限在每条助手消息后检查；报告费用达到上限时，管理器中止运行并发出 `spend-cap`。`agent_settled` 清除上限标志，因此每次运行都有自己的上限。pi 不提供套餐限制、速度等级或账号。

测试：`internal/settings/settings_v6_test.go`、`internal/agent/usage_test.go`。

## 具名代理

`internal/agents` 在应用数据目录保存定义和运行。定义包含名称、指令、工具列表和可选模型。`internal/app/agents_api.go` 以关闭审批（`PIS_GUARD=off`）启动子会话，把事件写入运行记录，并通过带每进程 token（`PIS_AGENTS_TOKEN`）的本地回环 HTTP 服务提供启动、列表、读取、引导、停止和删除。

bridge 的 `pis_agent` 工具调用同一端点，因此子代理可以再启动子代理。HTTP 路由从调用者的父会话取得工作区；调用者不能选择其他工作区。运行记录状态、输出、错误和时间戳。运行结算、执行 `Stop` 或运行列表移除旧运行时，服务关闭对应 pi 进程。`AgentsDialog` 定义代理并查看或引导运行。

测试：`internal/agents/agents_test.go`、`internal/bridge/bridge.test.ts`。

## 记忆

`internal/memory` 是位于 `<data>/memory.jsonl` 的只追加 JSONL 日志。一行是一次添加、更新或忘记操作；读取时重放日志并跳过格式错误的行。`Add`、`Update`、`Forget`、`Prompt` 和 `List` 在互斥锁下运行；单次 `O_APPEND` 写入跨进程保持整行，残缺尾行之后另起一行。

bridge 通过 `PIS_MEMORY_FILE` 读写同一文件。会话启动时，`pis_memory_save`、`pis_memory_search` 和 `pis_memory_forget` 操作该文件；`memoryEnabled` 开启时把置顶和最近笔记注入系统提示。设置显示、添加、置顶、编辑和忘记笔记。

测试：`internal/memory/memory_test.go`、`internal/bridge/bridge.test.ts`。

## 代码智能

`internal/bridge/lsp.ts` 按需通过 stdio 启动语言服务器，为工作区初始化，并注册 `pis_lsp_definition`、`pis_lsp_references`、`pis_lsp_rename` 和 `pis_lsp_diagnostics`。它把常见文件扩展名和项目标记映射到 `gopls`、`typescript-language-server`、`pyright-langserver`、`rust-analyzer` 以及用于 C 和 C++ 的 `clangd`。`PIS_LSP_SERVERS` 覆盖映射。

`internal/bridge/dap.ts` 注册一个 `pis_debug` 工具。它通过 stdio 或 TCP 启动 DAP 适配器，设置断点、继续、读取栈帧和变量并停止。`PIS_DAP` 或 `<workspace>/.pis/dap.json` 提供自定义适配器命令。两者都没有时，如果安装了 `dlv`，PiS 使用 `dlv dap`；`debugpy`、`lldb-dap` 和 `node` 需要显式配置。

两个工具都需要安装服务器或适配器。PiS 不内置它们，也没有代码智能界面。工作区关闭时停止子进程。

测试：`internal/bridge/lsp.test.ts`、`internal/bridge/dap.test.ts`。

## Pi 配置和 MCP

`internal/piconf` 读取和写入 pi 用户配置：

- `Inspect` 读取 `settings.json` 默认值和资源、`models.json` 提供方（支持 JSONC 注释和尾随逗号）、发现的技能目录、pi 会加载的扩展目录、包来源以及合并的 MCP 服务器。项目条目使用来源 `project`。信任前只列出项目路径而不读取；项目默认值单独报告。
- 用户级配置的指纹驱动确认提示条。
- `Models` 运行 `pi --list-models` 并解析提供方和模型列。
- `SetDefaults`、`SaveProvider`、`RemoveProvider`、`AddPath`、`RemovePath`、`AddPackage` 和 `RemovePackage` 在 `<file>.lock` 锁下原子写入 pi 的 `settings.json` 或 `models.json`。文件在锁内读取。未知字段和每模型字段保留。
- `Inspect` 只返回 `apiKeySet` 和 `apiKeyEnv`；已存密钥不会到达页面。保存的密钥写入 `models.json`，下次编辑时输入框为空。
- `InstallPackage`、`UninstallPackage` 和 `UpdatePackages` 在用户明确操作后，从临时中性目录运行 `pi install`、`pi remove` 和 `pi update`。

`internal/mcp` 读取用户和项目 `mcp.json`。`List` 合并两者；项目条目覆盖同名的用户条目。项目条目没有 `command`、`url` 或 `type` 时，连接字段来自用户条目。`Add` 拒绝已有名称并写入简单条目。`SetEnabled` 只修改 `enabled`；`Remove` 从所选文件删除条目。写入保留未知顶层键并原子完成。`MCPDialog` 允许空工作区，列出用户条目，编辑用户级条目，并隐藏项目选项。

测试：`internal/piconf/piconf_test.go`、`internal/mcp/mcp_test.go`、`internal/jsonx/jsonx_test.go`。

## 扩展和对话框

pi 发送 `extension_ui_request` 记录。Go 不经过事件归约，直接作为 `extension-ui` 事件转发。前端处理：

- `notify`：toast。
- `setStatus`：状态栏。
- `setWidget`：选项开启时显示控件区域。
- `setTitle`：保存但不显示。
- `set_editor_text`：输入框文本。
- `select`、`confirm`、`input`、`editor`：内联对话框停靠区。

对话框响应通过 `Agent.RespondUI` 返回。带超时的对话框在超时后关闭。已关闭会话的事件被丢弃。

测试：`frontend/src/store/chat.test.ts`。

## 会话搜索和命令面板

`internal/sessions.Search` 扫描最近会话和活动分支：

- 先匹配标题。
- 查询时读取每个会话最新的 2 MB，并在该窗口内遍历活动分支，总预算 32 MB。
- 摘要读取按路径、cwd、mtime 和 size 缓存。
- `List` 按文件头 cwd 过滤共享会话目录。

`CommandPalette` 防抖 180 ms，并合并命令操作和会话结果。输入时立即清除旧结果，搜索未完成时 Enter 忽略会话结果。

测试：`internal/sessions/sessions_test.go`。

## 会话操作和配置

`internal/sessions/ops.go` 和 `internal/app/session_ops.go` 增加会话操作：

- `Schedules` 读写 `<data>/schedules.json`，到期时间使用 RFC 3339。调度器每 2 秒检查一次，在会话打开且空闲时发送到期提示。发送失败最多重试三次。损坏的文件会重命名为 `schedules.json.corrupt-<nano>`，然后 PiS 以空列表启动。写入失败时回滚内存列表。
- `Pack` 写 tar.gz 归档，包含会话 JSONL 和文件头。`Unpack` 读取归档，并在会话目录中用新 UUID 写新会话文件；超过 128 MB 的文件会失败。`Redact` 写副本，把已知密钥形状和敏感 JSON 键替换为 `[REDACTED]`。`Import` 读取 Claude 或 Codex 会话文件，并把消息转换为新的 pi 会话。
- `Collect` 把超过 30 天的已关闭会话移到活动 pi agent 目录下的 `<agentDir>/archive/sessions/<encoded-workspace>/`，但保留工作区最新的五个会话和打开中的会话。
- `SessionsService` 要求解包和导入使用已知工作区。新会话文件在活动会话目录中使用生成的 UUID 名称。
- `Profiles` 列出默认配置和 `<data>/profiles/` 下的配置目录。`SetProfile` 校验名称，必要时创建 `<data>/profiles/<name>/agent/`，保存设置，并为新 pi 进程设置 `PI_CODING_AGENT_DIR`。

测试：`internal/sessions/ops_test.go`、`internal/app/session_ops_test.go`。

## 工作流功能

`internal/bridge/workflows.ts` 在 pi 内注册命令和钩子：

- 目标预算和检查：`/pis-goal budget <tokens|off>` 和 `/pis-goal check <command|off>`。bridge 把助手消息的用量加入 `pis-goal` 条目，在预算用完时发送总结轮次，在代理结算时运行检查。检查退出码为 0 时目标完成，退出码为 1 时继续目标，其他退出码暂停目标。没有检查或预算的目标只作为提示指导。
- 循环：`/pis-loop` 按 `--count`、`--for` 时长、`--until` 或 `--while` 重复提示。同时设置 `--until` 和 `--while` 时，bridge 检查两个条件。`/pis-ratchet <gate> [prompt]` 重复直到 gate 退出码为 0，四次失败后停止；`/pis-autoresearch <benchmark> [prompt]` 在数值指标改善时重复，两次停滞之后停止。`/pis-loop off` 停止循环。
- Prewalk：`prewalk` 设置选择角色或 `provider/model[:thinking]` 目标（默认 `smol`）。规划轮次之后，bridge 在第一次成功编辑后切换会话模型。`/pis-prewalk <目标>` 接受角色、`@角色` 或 `provider/model[:thinking]`；`/pis-prewalk off` 取消；`/pis-prewalk restart` 重新启用。
- 顾问：`advisor` 设置选择角色或模型、模式（`turn` 或 `agent-end`）、间隔和关注文本。bridge 读取最近 20 条消息和最多 4000 字节的 `<workspace>/WATCHDOG.md`，调用顾问模型，并最多发送两条 `nit:`、`concern:` 或 `blocker:` 意见。
- 压缩：会话的「压缩」操作带可选焦点文本运行 pi 的压缩；`/pis-shake [elide|images|thinking]` 在不调用模型的情况下，从当前上下文丢弃大量工具输出、图片块或思考块。`/pis-handoff [focus]` 生成结构化检查点并压缩，把摘要保存到 `<planDir>/handoffs/`。`compaction` 设置设置 token 阈值和中途检查。
- 流规则：`streamRules` 设置保存文本或工具规则。规则发送提醒，或中止运行并把规则消息作为下一条用户消息发送。模式必须非空，并使用 JavaScript 兼容的正则表达式子集；bridge 支持一个位于开头的 `(?i)` 标志。

测试：`internal/bridge/workflows.test.ts`、`internal/bridge/bridge.test.ts`。

## 结构化编辑和读取格式

`internal/bridge/tools_extra.ts` 注册：

- `pis_conflicts`：列出、读取和解决编号的合并冲突块。
- `pis_notebook`：列出、读取、编辑和插入 Jupyter notebook 单元格。读取和编辑需要明确传入非负整数 `index`。
- `pis_ast_edit`：用 `ast-grep` 按语法形状搜索或替换代码。默认只预览；`apply: true` 才写入。匹配范围重叠的文件会被跳过。
- `pis_archive`：列出 zip 和 tar 条目，并读取一个文本成员。读取最多返回 64 KiB，并拒绝以 `-` 开头或包含 `..` 的成员。
- `pis_sqlite`：列出表、显示 schema、运行只读 SELECT 查询。`sqlite3` 使用 `-safe -noinit -readonly` 运行；`readfile()` 和 `writefile()` 不可用。

`internal/files/formats.go` 把 `Preview` 扩展到文本以外：

- 图片、音频和视频返回最多 25 MB 的 data URL。
- Office 文件读取 docx、xlsx 和 pptx 中的文本。
- PDF 预览在 `pdftotext` 可用时使用它；没有文本层的 PDF 会提示可能为扫描件。
- 压缩包列出条目；`archive.zip!member` 读取一个成员为文本。
- Notebook 和 PDF 预览在预览大小限制处停止。SQLite 使用 `-safe -noinit -readonly` 打开，并列出表和样例行。
- `FetchURL` 读取 HTTP(S) 页面，只在 DNS 解析后访问公共地址，去掉标记，并返回文本和标题。

测试：`internal/bridge/tools_extra.test.ts`、`internal/files/formats_test.go`。

## 扩展目录

`internal/piconf/catalog.go` 在用户查询后搜索 npm registry 中的 pi 包，返回名称、版本、描述、来源和安装状态。`Packages` 在明确用户操作后以固定超时运行 `pi install`、`pi remove` 和 `pi update`。设置 → 包和技能中的 `CatalogBrowser` 使用两种目录。测试：`internal/piconf/catalog_test.go`、`internal/piconf/packages_test.go`。

## 更新和发布

mygo 更新插件使用 GitHub Releases。`main.go` 用保存的检查间隔启动它；修改间隔在下次启动生效。`internal/app/updates.go` 读取插件状态供设置和顶栏使用。

- 设置 → 更新显示当前版本、上次状态，以及打开更新窗口、下载版本和打开发布页面的操作。
- `DownloadUpdate` 调用 `mygo.Updater.Check` 和 `Install`；服务保存已下载版本供页面显示。
- 更新就绪且设置开启时，顶栏显示 Restart to update，调用 `mygo.App.Relaunch`。
- 自动检查和自动下载保存在插件的 `updater.json`；间隔、按钮、恢复和运行保护是 PiS 设置。
- `BlockUpdateWhileRunning` 在会话运行时拒绝检查、下载和重启。`ResumeAfterUpdate` 控制启动时是否恢复上次对话。
- 没有更新功能的构建返回错误，并指明发布页面。

`scripts/release.sh` 准备版本、CHANGELOG、标签、发布工作流、资源验证和发布。发布说明是对应的 CHANGELOG 段。见[构建、签名与发布](release.zh.md)。

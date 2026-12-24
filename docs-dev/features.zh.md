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

`Desktop.RemoveRecent` 只从 `settings.json` 删除工作区，不修改项目文件。`App.tsx` 每个最近项目先加载 80 个会话，在项目列表或已打开会话路径变化时刷新，并在滚动时加载更多。`sessions.ListPageIndexed` 先读文件元数据，按时间从新到旧排序，只扫描到请求页面填满。`internal/sessions/index.go` 把摘要和有界搜索文本保存在 `<data>/session-index.json`，按路径、cwd、mtime 和 size 索引。`SessionsService` 在列表和搜索后保存索引。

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

`SettingsDialog.tsx` 是对话框框架、搜索、分类导航和保存状态的壳。`frontend/src/components/settings/` 保存分区表、导航、共享保存钩子和细分组件。分区表把 30 个分区归入六个分类：通用、外观、模型、代理与工具、安全与沙箱、高级。搜索匹配当前语言所有分类中的分区标题和关键词，并打开第一个结果；如果 pi 可执行文件路径有未保存的修改，则不会切换。Pi 分区通过 `PiConfigPanel`（`components/pi-config/`）渲染，启动确认对话框 `PiConfigDialog` 也使用同一面板。设置使用 Base UI 的 `Select`、`Combobox`、`Checkbox` 和 `Switch`，不使用浏览器原生控件。`FormSection` 和 `InfoTip` 标注分区并说明任务和场景。布尔设置使用 `SwitchField`，数值设置使用 `SettingCard`，分类标签使用带 `group` 的 `SectionLabel`。未保存的 pi 可执行文件路径在切换分区或关闭对话框前打开确认。

`internal/settings` 保存版本化 JSON 文件。`merge` 填入缺失值并迁移旧文件。读取错误时返回默认值并报告；下次 `Update` 先把无法读取的文件保存为 `settings.json.corrupt-<timestamp>`。`Update` 在调用回调前复制已保存设置，因此写入失败时已保存值不变。当前 schema 版本是 `settings.Version`（12）。版本 6 加入角色、预设、费用上限和记忆；版本 7 为每个信任决定记录资源指纹，并清除没有资源集合的旧信任决定；版本 8 加入预走（Prewalk）、顾问（Advisor）、语音、压缩、流规则、快捷键、Vim 模式和配置；版本 9 加入首次启动清单关闭状态；版本 10 加入网页搜索开关、可选 `memory.source`、`prewalk.source`、`advisor.source` 选择项，以及 `computerDisabled` 和 `browserDisabled`；版本 11 加入 `checkpointMode`；版本 12 加入 `codeFontFamily`、`textFontFamily` 和 `textFontSize`。`SetPreferences` 校验范围、字体 id、规则文本、流规则模式、快捷键覆盖、来源名称、沙箱支持和语言值。`App.tsx` 在绘制前和重新加载后应用 `--code-font-size`、`--ui-scale`、`--font-sans`、`--font-mono`、`--text-body` 和 `--text-body-lg`。

设置 → pi 可执行文件显示版本和来源。自动查找依次尝试设置、`PIS_PI`、`PATH` 中兼容的 `pi`、常见位置和内置副本。`Use built-in` 保存 `piBundled`，把内置副本放到 `PATH` 之前。`Use path` 固定一个绝对路径；之后 PiS 显示该路径的错误，不自动切换。

设置包含仓库设置、Vibe 团队、实时协作、安全扫描、诊断和首次启动清单分区。原生菜单使用解析后的应用语言。仓库语言覆盖也会更新当前工作区的页面语言和原生菜单。
- `internal/settings/repo.go` 读取工作区的 `.pis/settings.json`。覆盖项包括主题、配色、语言、发送键、沙箱、权限和额外根目录。主题、配色、语言和发送键覆盖对任何项目都合并。沙箱、权限和额外根目录只在信任项目后生效。`ResolveSettings` 报告每个字段的来源是 `user` 还是 `repository`。格式错误的文件保留用户设置并报告错误。只有明确用户操作后，`SaveRepo` 才原子写入。`RepositorySettings` 编辑覆盖项并清除它们。`App.tsx` 在工作区变化时应用生效的主题、配色、语言和发送键。
- `WorkspaceRootsDialog` 通过 `SetWorkspaceRoots` 或 `RemoveWorkspaceRoot` 保存额外根目录。管理器为每个会话写根目录文件，并通过 `PIS_ROOTS_FILE` 传入路径。`SetWorkspaceRoots` 对已信任且未启用沙箱的实时会话调用 `agent.SetSessionRoots`。启用沙箱的会话保持启动时的根目录；请新建对话以应用根目录更改。
- `App.tsx` 在首次启动调用 `Auth.AuthReady`。`internal/piconf/auth_status.go` 为默认提供方、已配置提供方和最多四个模型提供方运行 `pi auth check --provider <id> --json`。清单显示打开项目和登录步骤。打开项目并登录后，或用户关闭后隐藏，并把 `onboardingDismissed` 保存到设置。

`Composer.tsx` 处理文本、草稿、附件、文件搜索、命令和模型选择器入口：

- 草稿按会话保存在 `pis:draft:` 下。发送失败时恢复草稿和附件。
- `@` 搜索调用 `Files.Search`。`internal/files` 缓存工作区文件列表 20 秒，按文件名和路径评分排序。
- `/` 列出 `get_commands` 返回的命令。
- 最大 10 MB 的图片和最大 512 KB 的文本文件成为附件。只有纯文本附件时发送带 `<file>` 块的消息，不带提示文本。
- 发送键来自 `settings.sendOnEnter`。会话流式输出时，新提示使用 `streamingBehavior: "steer"`。
- 上下文面板显示准确的已用和总 token 数，按系统提示、工具、技能、项目上下文和消息估算的拆分，剩余空间和 Compact context 操作。`sessions.Read` 从系统消息补丁和最新压缩快照重建当前系统提示；分类值是估算值。

测试：`internal/settings/settings_test.go`、`internal/settings/settings_v6_test.go`、`internal/settings/settings_v8_test.go`、`internal/app/settings_sync_test.go`、`frontend/src/lib/i18n.test.ts`、`frontend/src/store/chat.test.ts`、`internal/files/files_test.go`、`internal/sessions/sessions_test.go`。

## 信任

`internal/trust.Inspect` 根据这些资源计算项目信任状态：

- 项目根目录的 `.pi/settings.json`、`mcp.json`、`extensions`、`skills`、`prompts` 和 `themes`。
- 项目根目录的 `.pis/settings.json` 和 `.pis/dap.json`。
- `.pi/SYSTEM.md` 和 `.pi/APPEND_SYSTEM.md`。
- 项目根目录及每个祖先目录的 `.agents/skills`，排除用户自己的 `~/.agents/skills`。

决定顺序：PiS 保存的决定、pi `trust.json` 中最近的祖先记录、未决定（显示对话框）。信任决定保存用户确认的资源指纹。当前资源不同时，PiS 把项目视为未决定，再次显示对话框并说明资源已变化。已信任的项目启动 pi 时带 `--approve`。PiS 不写 pi 信任文件。项目 `sessionDir` 只在信任后使用；未信任项目使用用户和标准 pi 会话目录。

测试：`internal/trust/trust_test.go`。

## 审批、计划模式、目标和界面控制

`internal/bridge/bridge.ts` 在 pi 内运行并处理 `tool_call`。bridge 源码拆分为 `bridge-tools.ts`、`risk.ts`、`policy.ts`、`shell-parse.ts`、`rules.ts`、`workspace.ts`、`memory_store.ts` 和 `agents_client.ts`，以及 LSP、DAP、工作流和扩展工具模块。`bridge.go` 按排序顺序内嵌每个文件，并从所有内嵌文件的 SHA-256 内容哈希计算 `Version`。每次审批键由工具名加命令或路径组成。会话授权保存在内存。总是允许把精确授权追加到 `<dataDir>/permission-grants.jsonl`，通过 `PIS_GRANTS_FILE` 读取。

- 策略：Smart、Ask all 和 Allow all（由来源卡片选择）。没有界面时拒绝调用。
- Smart 检查破坏性 shell、`git restore` 和 `git checkout` 的路径修改、短选项附带的写入标志、`date --set`、敏感和受保护读取（包括 pi agent 配置、`models.json`、通配符和符号链接目标）、工作区外路径、工作区外搜索、内联解释器代码、脚本文件、命令替换、破坏性 `find`/`fd`、写入重定向、`pis_archive` 成员路径，以及会改变状态的电脑和浏览器控制调用。`pis_debug` 的 `start` 提示显示解析后的适配器命令。
- `internal/permissions` 解析 `permissions.rules`，每行一条规则（`allow|ask|deny tool(match)`），拒绝无效规则，把动作和工具名规范为小写并保存规范文本。管理器通过 `PIS_RULES` 传入文本。规则先于策略，按 deny、ask、allow 顺序匹配；路径和工具匹配不区分大小写。`allow` 跳过 Smart 和 Ask all；`ask` 只提供 Allow once 和 Deny；`deny` 阻止。
- 总是允许的授权和规则修改对新会话生效。设置列出已保存授权并可清除。
- 以 `**` 开头的相对路径规则锚定到工作区。
- 计划和审查模式只允许 `pis_debug` 读取调用栈和变量。计划模式保持只读 LSP 和记忆搜索工具可用。
- 子会话需要 allow 规则才能保存或忘记记忆。
- 计划模式保留只读工具，只对应用数据目录下的 `PIS_PLAN_FILE` 保留 `write`、`edit` 和 `multi_edit`。它通过 `before_agent_start` 注入说明，阻止修改工具，并按只读白名单检查 shell 命令。检查会去掉 `argv[0]` 的目录前缀（因此校验命令名，不校验磁盘上的二进制），尊重引号，拒绝未加引号的重定向、替换、解释器和未知二进制。`git` 和包运行器按子命令检查。
- `plan_mode_complete({ plan })` 记录计划，离开计划模式后 PiS 询问是否发送 `Implement the plan.`。计划状态保存在 `pis-plan` 自定义条目中，恢复时不写入新条目。
- 目标：内置目标保存在 `pis-goal` 条目中，会话启动时恢复，提供 `/pis-goal set|clear`，把目标加入系统提示，并发布 `pis:goal` 状态。包文件存在时，`internal/guard/goal.go` 读取声明的工具并按工具分类目标包。包文件缺失时，保留按来源名匹配 `pi-goal-x` 和 `pi-codex-goal`。包不存在时设置回退到 PiS。设置也会列出检测到的 `declared:<source>` 目标包，供用户选择。
- 包文件存在时，`internal/guard/plan.go` 读取声明的工具；文件缺失时保留按来源名匹配 `pi-plan-mode` 和 `plannotator`。设置把检测到的 `declared:<source>` 计划包列为可选来源，并提供 `disabled` 选项。`internal/guard/guard.go` 对扩展分类：审批包（`cc-safety-net`、`@gotgenes/pi-permission-system`、`@juicesharp/rpiv-permissions`）负责提示，因此 PiS 审批默认关闭，除非强制开启；沙箱包（`pi-sandbox`、`pi-agent-sandbox`、`pi-deltabox`）只限制范围，因此 PiS 审批保持开启。`Detected` 只在 pi 从包加载资源时计入，并返回空切片而不是 nil。
- `internal/guard/declared.go` 扫描包的 `package.json` 和源码中的 `registerTool` 名称。`hasToolCallHook` 扫描清单中的扩展入口，并跟随相对导入和 `require`。它在可达模块图中统计 `tool_call` 钩子和阻止信号，因此调用返回 `{ block: true }` 的辅助函数的钩子仍会把包归类为审批 guard。`Conflicts` 报告声明了相同工具的启用包。设置显示冲突，并调用 `DisableGuardPackage`。`piconf.DisablePackage` 使用 pi 的设置锁把一个包标为未启用，不卸载它。`guard.Inspect` 扫描一次已配置的包，并为应用启动返回检测、冲突、计划、目标、界面控制和集成结果。
- `internal/guard/integrations.go` 在一次包扫描中为预走、顾问、记忆、网页访问、沙箱和审批报告已知外部包。包匹配接受 npm、git、file 和本地来源字符串。`internal/app/preferences.go` 按已启用的包解析 `prewalk.source`、`advisor.source` 和 `memory.source`：所选外部包在 pi 加载它时才关闭 PiS 内置控件；包缺失或未启用时，新会话回退到内置功能。`pi-memory` 来源还会显示不推荐说明。`SetTrust`、`OpenProject`、`RemoveRecent`、`SetProfile` 和 `DisableGuardPackage` 刷新基础快照，`agent.SetSessionSettingsResolver` 让 `Manager.Start` 按会话的 `cwd` 和信任状态重新计算功能、记忆和 guard 策略，因此会话不会继承其他工作区的包状态或过期的 pi 配置。
- Smart 审批、bridge 系统提示和沙箱都允许会话根目录文件中的额外工作区根目录。损坏的根目录文件只保留主工作区。
- `internal/guard/surface.go` 检测五个已知的电脑和浏览器控制包，以及声明了 `computer_` 或 `browser_` 工具的包。设置列出每个包、安装状态和文档链接；两个浏览器包共用 `browser_` 前缀时给出警告。`computerDisabled` 和 `browserDisabled` 向 bridge 传入 `PIS_COMPUTER_CONTROL=0` 和 `PIS_BROWSER_CONTROL=0`。bridge 从新会话的活动工具中移除匹配工具，并阻止它们的 `tool_call` 事件。计划模式下保留只读观察工具并阻止修改工具；Smart 审批在修改类界面控制调用前询问。
- 设置 → 审批、计划模式、目标、预走、顾问、记忆、网页访问、沙箱、电脑控制和浏览器控制列出各来源，带 Active、Off、Installed 或 Not installed 徽标和文档链接。选择 PiS 强制开启；选择审批扩展关闭 PiS。计划模式和目标提供关闭选项。预走、顾问和记忆包含内置来源和检测到的外部包。沙箱列出已知沙箱包，开启 PiS 写入边界时会请求确认。

测试：`internal/bridge/bridge.test.ts`、`internal/permissions/*_test.go`、`internal/guard/*_test.go`、`internal/app/guard_test.go`。

## 沙箱

沙箱设置开启时，`internal/sandbox` 用系统边界包裹 pi 进程。

- 在 macOS 上，配置先允许全部，再拒绝 `file-write*`，然后允许项目、额外工作区根目录、pi agent 目录、会话目录、计划文件、`TMPDIR`、`/dev`、`~/Library/Caches`、`~/.bun` 和 `~/go`。后续拒绝规则阻止写入在沙箱外运行的程序目录：`<agent-dir>/bin`、`~/.bun/bin`、`~/.bun/install/global`、`~/go/bin`、`~/.local/bin`、`~/Library/pnpm`、`~/.local/share/pnpm`、`~/.npm-global` 和 `~/.volta`。配置用绝对路径运行 `/usr/bin/sandbox-exec`。路径进入策略前先解析。
- 在 Linux 上，`Wrap` 要求 `PATH` 中有 `bwrap`。它把根文件系统只读绑定挂载，把同一组允许路径和额外根目录可写绑定挂载，把拒绝的程序目录重新只读绑定挂载，并保留 `/proc` 和 `/dev`。
- 读取、凭据和网络保持开放。macOS 有 `sandbox-exec` 或 Linux 有 `bwrap` 时 `Supported()` 为 true。平台没有沙箱时 `SetPreferences` 拒绝该设置。
- `Manager.confine` 为每个新会话包裹命令，并在退出或启动失败时删除临时配置。已打开会话保持启动时的边界。失败时报告错误，不以无沙箱方式启动。

测试：`internal/sandbox/sandbox_test.go`。

## 更改、文件和 Git

`internal/gitx` 使用调用方的上下文运行 Git。Git 命令不添加期限，因此提交、差异和恢复可以经过较慢的 hook 或在大仓库中完成。

- `Status` 解析 `status --porcelain=v1 -z` 和 `diff --numstat -z`；`git status` 失败时返回错误。重命名用新路径记录统计（numstat 记录中的第二个路径）。
- `Stage`、`Unstage`、`Commit`、`Diff`、`UnstagedDiff` 和 `Revert` 传入 `--literal-pathspecs`，因此含 `[`、`*` 或 `?` 的名称只匹配该文件。
- `countLines` 解析符号链接，检查仓库边界，只统计普通文件。未跟踪差异先去掉末尾换行再拆行。`AddWorktree` 在分支名前放 `--`。
- `Diff` 返回 `HEAD` 差异，未跟踪普通文件返回完整新增。它拒绝目录和特殊文件。`Revert` 先读取完整状态，因为 pathspec 会隐藏重命名配对；重命名会恢复新旧两个路径。
- `Stage` 运行 `git add -- <path>`。`Unstage` 从 `HEAD` 恢复索引项。`StagePatch` 用 `git apply --cached --unidiff-zero` 应用选中的未暂存 hunk；`DiscardPatch` 在索引和工作区反向应用补丁。`DiffDialog` 拆分差异并调用这些方法。
- `DiffView` 解析 hunk 标题，并显示对齐的新旧行号。`frontend/src/store/diff-comments.ts` 在内存中保存评论草稿，按会话、文件、侧和行号索引。`DiffDialog` 可以把格式化评论加入当前会话草稿。已发送评论只在发送成功后清除。评论不进入 pi 会话文件。
- `Commit` 提交真实索引，或用 `HEAD` 加选中路径构建临时索引，不移动未选中的已暂存和未暂存改动。PiS 不记录哪些行由代理写入。
- 工作树列出、添加和删除封装 `git worktree`。`CopyWorkingChanges` 是包函数，不是 IPC 方法。它只接受源仓库的链接工作树，从仓库根目录查找工作区子目录的未跟踪文件，把未跟踪的符号链接作为链接复制而不跟随，并拒绝覆盖已有路径。打开多个会话时，`Sidebar` 显示活动会话列表。每行显示需要输入、处理中、启动中、已停止或打开状态，并可切换到该会话。
- `ReviewDiff` 对工作区运行 `git diff HEAD`，对单个提交运行 `git show`，对分支范围运行 `git diff base...HEAD`。没有提交的仓库没有已跟踪差异，但仍包含未跟踪文件。审查命令关闭外部 diff 和 textconv 工具。PR/MR 差异来自 `internal/forge`。
- `CreateCheckpoint` 把已跟踪工作区快照保存为 `refs/pis/checkpoints/<sessionID>/<id>` 下的带注释 Git 标签，在不新增数据库的前提下保留规范化标签。`ListCheckpoints` 同时读取带注释标签和旧版直接提交引用。`RestoreCheckpoint` 校验提交哈希后直接运行 `git restore --source=<commit> --worktree -- .`。检查点方法把工作区解析到仓库根目录，因此从子目录调用时也会查看并恢复整个仓库。设置 → 检查点选择内置 Git 标签、已安装或声明的检查点包，或关闭。`internal/guard/checkpoint.go` 从 pi 设置、受信任项目设置和 `node_modules` 检测检查点包。关闭时，`App.tsx` 隐藏检查点操作；选择外部包时插入 `/rewind `。

`internal/files` 列出 Git 文件或遍历工作区，缓存列表 20 秒，并带大小限制预览文件。预览和未跟踪差异解析符号链接并检查工作区边界。`gitFiles` 最多读取 50,000 个条目或 16 MB，并在 5 秒后超时。文档预览限制每个 ZIP 条目，最多处理 2,000 个 EPUB HTML 成员，并报告截断。SQLite 预览使用一个 10 秒期限。网页搜索按字符边界把标题裁剪到 200 个字符，把摘要裁剪到 400 个字符，并把摘要与下一个锚点配对。

测试：`internal/gitx/gitx_test.go`、`integration_test.go`、`staging_test.go`、`review_test.go`、`safety_test.go`、`checkpoint_test.go`、`worktree_test.go`、`gitx_unix_test.go`、`internal/files/files_test.go`、`files_fifo_test.go`、`internal/guard/checkpoint_test.go`、`frontend/src/lib/diff.test.ts`、`frontend/src/store/diff-comments.test.ts`。

## 审查和源代码管理

`ReviewDialog` 在当前会话启动审查。`frontend/src/lib/review-run.ts` 的 `startReview` 应用 `review` 角色，通过斜杠命令开启审查模式，并把差异作为提示发送。bridge 注入审查说明，审查期间只开放读取工具和只读界面控制工具，`review_complete` 校验结论和问题后关闭模式。结果追加为 `review` 条目并从对话记录渲染。

审查结果包含严重程度、优先级和置信度。`review_complete` 丢弃已知的噪声路径。审查卡片显示优先级和置信度，并可以隐藏低置信度结果。提交对话框用 `commit` 角色根据工作区差异起草消息。

`ForgeDialog` 调用 `internal/forge`，用固定超时封装已登录的 `gh` 或 `glab` CLI：

- `Detect` 运行 `--version` 和 `auth status`。
- `List` 和 `View` 以 JSON 读取 PR、MR 或议题。
- `Checks` 读取状态检查或流水线任务。
- `Diff` 读取 PR/MR 差异用于审查。
- `Checkout` 运行 `pr checkout` 或 `mr checkout`。
- `Create` 和 `Update` 创建或编辑 PR/MR。PiS 不保存 token。

测试：`internal/forge/forge_test.go`、`internal/gitx/review_test.go`、`internal/bridge/bridge.test.ts`、`frontend/src/lib/review.test.ts`。

## 角色、预设和费用

`settings.Version` 12 保存版本 6 的 `roles`、`presets`、`spendCap` 和 `memory`（`memory.enabled` 开关）、版本 7 的 `trustResources` 指纹、版本 8 的工作流字段、版本 9 的首次启动标记、版本 10 的网页搜索开关 `webSearch`、可选来源选择项 `memory.source`、`prewalk.source`、`advisor.source`，版本 11 的 `checkpointMode`，版本 12 的 `codeFontFamily`、`textFontFamily` 和 `textFontSize`，以及 `computerDisabled` 和 `browserDisabled`。角色是有序模型链：提供方、模型和思考级别，带后备项。设置编辑角色；模型选择器一键应用预设。

`Agent.ApplyRole` 按顺序尝试模型。管理器在启动时应用 `default`；前端在开启计划模式时应用 `plan`，开始审查时应用 `review`；具名代理以 `task` 启动。Prewalk 默认使用 `smol`，顾问使用 `advisor`，没有时回退到 `slow`。提交对话框使用 `commit`，模型安全扫描使用 `review`。bridge 通过 `PIS_ROLE_MODELS` 接收所有已配置的角色模型，因此 `/pis-prewalk <角色>` 和 `/pis-prewalk @角色` 可以选择任一已配置角色。`vision` 和 `judge` 只保存，不路由。

管理器把每次结算的运行写入应用数据目录的 `usage.jsonl`；`TodayUsage` 只累加今天的条目，`UsageHistory` 返回最近 30 天的每日合计。费用上限在每条助手消息后检查；报告费用达到上限时，管理器中止运行并发出 `spend-cap`。`agent_settled` 清除上限标志，因此每次运行都有自己的上限。pi 不提供套餐限制、速度等级或账号。

测试：`internal/settings/settings_v6_test.go`、`internal/agent/usage_test.go`。

## 具名代理

`internal/agents` 在应用数据目录保存定义和运行。定义包含名称、指令、工具列表、可选模型、可选费用上限和可选工作树开关。工作树运行在新 `pis-agent/<id>` 分支启动。运行结束后，链接工作树和分支保留下来供检查；不需要时，在「工作树」对话框中移除工作树。启动或发送提示失败时，PiS 移除链接工作树和分支。`internal/app/agents_api.go` 以关闭审批（`PIS_GUARD=off`）和 `PIS_ENFORCE_RULES=1` 启动子会话，把事件写入运行记录，并通过本地回环 HTTP 服务提供启动、列表、读取、引导、停止和删除。每个会话获得随机的按会话 `PIS_AGENTS_TOKEN`，服务从 token 解析会话 ID 和工作区。子会话继承 deny 和 ask 规则以及受保护路径检查。子会话的工具列表还包含 `pis_agent`、`pis_web_fetch` 和 `pis_read_document`；网页搜索开启时包含 `pis_web_search`。子会话使用工作区信任决定。

bridge 的 `pis_agent` 工具调用同一端点，因此子代理可以再启动子代理。HTTP 路由从 bearer token 解析工作区和所属会话。调用者不能选择其他工作区；会话只能读取、引导、停止或查看自己启动的运行。运行记录状态、输出、错误和时间戳。运行结算、执行 `Stop` 或运行列表移除旧运行时，服务关闭对应 pi 进程。`AgentsDialog` 定义代理并查看或引导运行。费用字段在保存前保留输入文本；消息使报告费用达到上限后，运行停止。

`internal/app/local_tools.go` 在带令牌保护的回环端点提供 bridge 的网页和文档工具。`PIS_TOOLS_URL` 和 `PIS_TOOLS_TOKEN` 让 bridge 指向该端点。每个路由都要求 `X-Pis-Session` 指向一个打开的会话；服务器从该会话解析工作区，并忽略请求体中的工作区字段。`pis_web_fetch` 通过 `internal/files.FetchURL` 读取公共 HTTP(S) 页面。`pis_web_search` 只在 `webSearch` 设置开启时注册，并搜索 DuckDuckGo HTML 结果；设置关闭时服务器拒绝请求。`pis_read_document` 通过 `files.ReadDocument` 在工作区内读取 PDF、Word、PowerPoint、Excel 和 EPUB 文本。

测试：`internal/agents/agents_test.go`、`internal/bridge/bridge.test.ts`。

## 记忆

`internal/memory` 是位于 `<data>/memory.jsonl` 的只追加 JSONL 日志。一行是一次添加、更新或忘记操作；读取时重放日志并跳过格式错误的行。`Add`、`Update`、`Forget`、`Prompt` 和 `List` 在互斥锁下运行；单次 `O_APPEND` 写入跨进程保持整行，残缺尾行之后另起一行。

bridge 通过 `PIS_MEMORY_FILE` 读写同一文件。上一条记录缺少换行时，它先写入换行。会话启动时，`pis_memory_save`、`pis_memory_search` 和 `pis_memory_forget` 操作该文件；`memoryEnabled` 开启时把置顶和最近笔记注入系统提示。提示压平换行，把置顶笔记排在最近笔记之前并采用最新优先，跳过超过提示上限的笔记，截断后以 `…` 结尾。设置显示、添加、置顶、编辑和忘记笔记。

设置 → 记忆列出 PiS 内置来源、`pi-hermes-memory` 和 `pi-memory`。选择已启用的外部记忆包会关闭 PiS 本地记忆控件；该包停止加载后，PiS 为新会话重新启用本地记忆。`pi-memory` 显示推荐 `pi-hermes-memory` 的说明，因为 `pi-memory` 需要手动更新记忆。

测试：`internal/memory/memory_test.go`、`internal/bridge/bridge.test.ts`。

## 代码智能

`internal/bridge/lsp.ts` 按需通过 stdio 启动语言服务器，为工作区初始化，并注册 `pis_lsp_definition`、`pis_lsp_references`、`pis_lsp_rename` 和 `pis_lsp_diagnostics`。它把常见文件扩展名和项目标记映射到 `gopls`、`typescript-language-server`、`pyright-langserver`、`rust-analyzer` 以及用于 C 和 C++ 的 `clangd`。`PIS_LSP_SERVERS` 覆盖映射，并接受带顶层 `languageId` 的字符串扩展名列表，或包含 `extension` 和 `languageId` 的对象映射。并发调用等待同一次启动。退出的服务器会被移除，下一次调用重新启动它。`pis_lsp_rename` 在发送编辑前用写入策略检查每个受影响路径，因此受保护路径和已批准根目录外的路径保持不变。

`internal/bridge/dap.ts` 注册一个 `pis_debug` 工具。它通过 stdio 或 TCP 启动 DAP 适配器，设置断点、继续、读取栈帧和变量并停止。`PIS_DAP` 或 `<workspace>/.pis/dap.json` 提供自定义适配器命令。项目的 `.pis/dap.json` 需要项目信任。两者都没有时，如果安装了 `dlv`，PiS 使用 `dlv dap`；`debugpy`、`lldb-dap` 和 `node` 需要显式配置。`start` 审批提示显示解析后的适配器命令。适配器启动后未发出初始化事件时，短暂的宽限期结束等待。无效的启动请求保留活动会话。

两个工具都需要安装服务器或适配器。PiS 不内置它们，也没有代码智能界面。子进程在 `session_shutdown` 时停止。

测试：`internal/bridge/lsp.test.ts`、`internal/bridge/dap.test.ts`。

## Pi 配置和 MCP

`internal/piconf` 读取和写入 pi 用户配置：

- `Inspect` 读取 `settings.json` 默认值和资源、`models.json` 提供方（支持 JSONC 注释和尾随逗号）、发现的技能目录、pi 会加载的扩展目录、包来源以及合并的 MCP 服务器。项目条目使用来源 `project`。信任前只列出项目路径而不读取；项目默认值单独报告。
- 用户级配置的指纹驱动确认提示条。指纹包含资源和包的启用状态，以及每个原始用户 MCP 条目的哈希。哈希覆盖 env 和 headers，但不把值发送到页面。
- `Models` 运行 `pi --list-models` 并解析提供方和模型列。
- `SetDefaults`、`SaveProvider`、`RemoveProvider`、`AddPath`、`RemovePath`、`AddPackage` 和 `RemovePackage` 在 `<file>.lock` 锁下原子写入 pi 的 `settings.json` 或 `models.json`。文件在锁内读取。未知字段和每模型字段保留。
- `SetResourceEnabled` 为已发现的技能、扩展、提示或主题添加或移除精确的 `-path` 排除或 `+path` 包含项。项目修改需要信任。它保留 glob 排除项和其他条目。
- `ImportAgentConfig` 把 `.claude`、`.codex` 和 `.opencode` 中的项目技能复制到 `.pi/skills`，把 `.claude` 和 `.opencode` 中的命令复制到 `.pi/prompts`，并从 Claude、Codex 和 OpenCode 把 MCP 服务器导入 `.pi/mcp.json`。Codex MCP 导入保留 command、args、cwd、env、env_vars、URL、bearer token、HTTP header 和环境头字段。Codex 读取器拼接多行基本字符串和字面字符串，并保留字符串内的 `#`。它转义 Codex 字面值，避免 pi 把这些值当作命令运行。已有文件和名称保持不变。它需要已信任的工作区，并拒绝符号链接。
- `Inspect` 只返回 `apiKeySet` 和 `apiKeyEnv`；已存密钥不会到达页面。保存的密钥写入 `models.json`，下次编辑时输入框为空。
- `InstallPackage`、`UninstallPackage` 和 `UpdatePackages` 在用户明确操作后，从临时中性目录运行 `pi install`、`pi remove` 和 `pi update`。

`internal/mcp` 读取用户和项目 `mcp.json`。`List` 合并两者；项目条目覆盖同名的用户条目。项目条目没有 `command`、`url` 或 `type` 时，连接字段来自用户条目。`Add` 拒绝已有名称并写入简单条目。`SetEnabled` 只修改 `enabled`；`Remove` 从所选文件删除条目。写入保留未知顶层键并原子完成。`Login` 为 HTTP 服务器运行 `pi mcp login`，`Test` 运行 `pi mcp list`，`Reload` 向打开的会话发送 `/reload`。`MCPDialog` 允许空工作区，列出用户条目，编辑用户级条目，隐藏项目选项，并显示测试输出和登录操作。项目级读写拒绝 `.pi` 和 `.pi/mcp.json` 的符号链接。

测试：`internal/piconf/piconf_test.go`、`internal/mcp/mcp_test.go`、`internal/jsonx/jsonx_test.go`。

## 扩展和对话框

pi 发送 `extension_ui_request` 记录。Go 不经过事件归约，直接作为 `extension-ui` 事件转发。前端处理：

- `notify`：toast。
- `setStatus`：状态栏。
- `setWidget`：选项开启时显示控件区域。
- `setTitle`：保存但不显示。
- `set_editor_text`：输入框文本。
- `select`、`confirm`、`input`、`editor`：内联对话框停靠区。
- `custom`：内联对话框停靠区，明确显示文本降级提示和原始方法名。PiS 不渲染任意 `ctx.ui.custom()` 组件。

对话框响应通过 `Agent.RespondUI` 返回。带超时的对话框在超时后关闭。已关闭会话的事件被丢弃。`main.go` 的 `buildMenu` 按解析后的语言本地化原生菜单标签。

测试：`frontend/src/store/chat.test.ts`。

## 会话搜索和命令面板

`internal/sessions.Search` 扫描最近会话和活动分支：

- 先匹配标题。
- 查询时读取每个未缓存会话最新的 2 MB，并在该窗口内遍历活动分支，总读取预算为 32 MB。
- 持久索引按路径、cwd、mtime 和 size 缓存摘要和有界搜索文本。文件变化时替换缓存文本。缓存的搜索文本最多 8 MB 和 40,000 条消息。超出的旧文本先被移除；搜索需要时会在读取预算内重新提取。
- `ListPage` 按文件头 cwd 过滤共享会话目录，并返回带 `hasMore` 的页面。

`CommandPalette` 防抖 180 ms，并合并命令操作和会话结果。输入时立即清除旧结果，搜索未完成时 Enter 忽略会话结果。

测试：`internal/sessions/sessions_test.go`。

## 会话操作和配置

`internal/sessions/ops.go` 和 `internal/app/session_ops.go` 增加会话操作：

- `Schedules` 读写 `<data>/schedules.json`，到期时间使用 RFC 3339。调度器每 2 秒检查一次，在会话打开且空闲时发送到期提示。发送失败最多重试三次。损坏的文件会重命名为 `schedules.json.corrupt-<nano>`，然后 PiS 以空列表启动。写入失败时回滚内存列表。
- `Pack` 写 tar.gz 归档，包含会话 JSONL 和文件头。它只接受不超过 128 MB 的普通会话文件。`Unpack` 读取归档，并在会话目录中用新 UUID 写新会话文件；超过 128 MB 的文件会失败。`Redact` 写副本，把已知密钥形状和敏感 JSON 键替换为 `[REDACTED]`。`Import` 读取 Claude 或 Codex 会话文件，并把消息转换为新的 pi 会话。
- `Collect` 把超过 30 天的已关闭会话移到活动 pi agent 目录下的 `<agentDir>/archive/sessions/<encoded-workspace>/`，但保留工作区最新的五个会话和打开中的会话。
- `Pinned` 和 `SetPinned` 把置顶会话路径保存在 `<data>/session-pins.json`；文件不存在时忽略，侧边栏把置顶对话排在前面。
- `MoveToWorktree` 创建分支和链接工作树，复制未提交和未跟踪更改，并为新工作区写入会话副本。副本把未跟踪的符号链接保留为链接。原工作树和原会话保持不变。「清除上下文」调用 `Agent.NewSession`，为同一应用会话启动新的 pi 会话。
- `SessionsService` 要求解包和导入使用已知工作区。新会话文件在活动会话目录中使用生成的 UUID 名称。允许的会话路径包括每个命名配置的 agent 目录，因此配置切换后已打开的会话仍可使用。路径检查先解析符号链接，再与会话目录比较，并且只接受普通文件。
- `Profiles` 列出默认配置和 `<data>/profiles/` 下的配置目录。`SetProfile` 校验名称，必要时创建 `<data>/profiles/<name>/agent/`，保存设置，并为新 pi 进程设置 `PI_CODING_AGENT_DIR`。

测试：`internal/sessions/ops_test.go`、`internal/app/session_ops_test.go`。

## 工作流功能

`internal/bridge/workflows.ts` 在 pi 内注册命令和钩子：

- 目标预算和检查：`/pis-goal budget <tokens|off>` 和 `/pis-goal check <command|off>`。目标未暂停时，bridge 把助手消息的用量加入 `pis-goal` 条目，在预算用完时发送总结轮次，在代理结算时运行检查。检查退出码为 0 时目标完成，退出码为 1 时继续目标，其他退出码暂停目标。有检查或预算的目标在每次运行后继续，直到完成或暂停。没有检查或预算的目标只作为提示指导。工作流 shell 命令在 Unix 使用 `sh -c`，在 Windows 使用 `cmd.exe /d /s /c`。
- 循环：`/pis-loop` 按 `--count`、`--max`、`--for` 时长、`--until` 或 `--while` 重复提示。除非 `--max` 设置上限，超过默认上限的 count 会运行全部请求次数。同时设置 `--until` 和 `--while` 时，bridge 检查两个条件。`/pis-ratchet <gate> [prompt]` 重复直到 gate 退出码为 0，四次失败后停止；`/pis-autoresearch <benchmark> [prompt]` 在数值指标改善时重复，两次停滞之后停止。`/pis-loop off` 停止循环，运行中止也会停止循环。
- 预走（Prewalk）：`prewalk` 设置选择角色或 `provider/model[:thinking]` 目标（默认 `smol`）。规划轮次之后，bridge 在第一次成功编辑后切换会话模型。编辑计划文件不算第一次编辑。`/pis-prewalk <目标>` 接受角色、`@角色` 或 `provider/model[:thinking]`；`/pis-prewalk off` 取消；`/pis-prewalk restart` 重新启用。选择 `@oisin-ee/pi-prewalk` 作为来源时，该包启用期间 PiS 关闭内置交接；在 pi 内的 `prewalk.json` 中配置目标。
- 顾问（Advisor）：`advisor` 设置选择角色或模型、模式（`turn` 或 `agent-end`）、间隔和关注文本。bridge 读取最近 20 条含文本的消息和最多 4000 字节的 `<workspace>/WATCHDOG.md`，调用顾问模型，并最多发送两条 `nit:`、`concern:` 或 `blocker:` 意见。轮次间隔跨运行累计。选择 `pi-advisor-flow` 或 `@juicesharp/rpiv-advisor` 时，该包启用期间 PiS 关闭内置顾问。
- 压缩：会话的「压缩」操作带可选焦点文本运行 pi 的压缩；`/pis-shake [elide|images|thinking]` 在不调用模型的情况下，从当前上下文丢弃大量工具输出、图片块或思考块。`/pis-handoff [focus]` 生成结构化检查点并压缩，把摘要保存到 `<planDir>/handoffs/`。`compaction` 设置设置 token 阈值和中途检查。
- 流规则：`streamRules` 设置保存文本或工具规则。规则发送提醒，或中止运行并把规则消息作为下一条用户消息发送。被阻止的工具规则中止运行，并把规则消息作为后续用户消息发送。模式必须非空，并使用 JavaScript 兼容的正则表达式子集；bridge 支持一个位于开头的 `(?i)` 标志。

测试：`internal/bridge/workflows.test.ts`、`internal/bridge/bridge.test.ts`。

## 结构化编辑和读取格式

`internal/bridge/tools_extra.ts` 注册：

- `pis_conflicts`：列出、读取和解决编号的合并冲突块。
- `pis_notebook`：列出、读取、编辑和插入 Jupyter notebook 单元格。读取和编辑需要明确传入非负整数 `index`。把单元格改为 markdown 或 raw 时移除代码字段。
- `pis_ast_edit`：用 `ast-grep` 按语法形状搜索或替换代码。默认只预览；`apply: true` 才写入。匹配范围重叠的文件会被跳过。拒绝通配符路径。调用者未请求的匹配文件必须通过路径检查。
- `pis_archive`：列出 zip 和 tar 条目，并读取一个文本成员。读取最多返回 64 KiB，并拒绝以 `-` 开头或包含 `..` 的成员。拒绝通配符和未列出的成员，并在成员列表被截断时拒绝读取。
- `pis_sqlite`：列出表、显示 schema、运行只读 SELECT 查询。`sqlite3` 使用 `-safe -readonly` 运行；`readfile()` 和 `writefile()` 不可用。语句检查忽略字符串、注释和方括号标识符中的分号。

`internal/bridge/tools_web.ts` 注册 `pis_web_fetch`、可选的 `pis_web_search` 和 `pis_read_document`。这些工具调用本地工具端点，并把返回文本限制为 20,000 个字符，包括截断后缀。每个请求把工具中止信号与 30 秒期限组合，并在请求结束时清除定时器。文档工具读取会话工作区内的 PDF、Word、PowerPoint、Excel 和 EPUB 文件。

`internal/files/formats.go` 把 `Preview` 扩展到文本以外：

- 图片、音频和视频返回最多 25 MB 的 data URL。
- Office 文件读取 docx、xlsx 和 pptx 中的文本。
- PDF 预览在 `pdftotext` 可用时使用它；没有文本层的 PDF 会提示可能为扫描件。
- 压缩包列出条目；`archive.zip!member` 读取一个成员为文本。
- Notebook 和 PDF 预览在预览大小限制处停止。SQLite 使用 `-safe -readonly` 打开，并列出表和样例行。
- `FetchURL` 读取 HTTP(S) 页面，只在 DNS 解析后访问公共地址，去掉标记，并返回文本和标题。

测试：`internal/bridge/tools_extra.test.ts`、`internal/files/formats_test.go`。

## 扩展目录

`internal/piconf/catalog.go` 在用户查询后搜索 npm registry 中的 pi 包，返回名称、版本、描述、来源和安装状态。`Packages` 在明确用户操作后以固定超时运行 `pi install`、`pi remove` 和 `pi update`。设置 → 包和技能中的 `CatalogBrowser` 使用两种目录。设置还可以用 `PiConfig.SetResourceEnabled` 切换已发现的技能和扩展，并从 Claude、Codex 或 OpenCode 导入项目配置。测试：`internal/piconf/catalog_test.go`、`internal/piconf/packages_test.go`、`internal/app/config_import_test.go`。

## Vibe 模式

`internal/vibe` 用一条提示启动 2 到 8 个持久 pi worker 会话，默认 3 个。服务检查工作区、提示长度和 worker 范围。每个 worker 有自己的会话名和系统提示，然后收到相同提示。服务在内存中保留最多 20 次运行，按时间从新到旧；移除旧运行时会关闭其会话。

所有 worker 结算后，`startReview` 打开审查会话，要求它比较 worker 输出。可以向已结算或运行中的 worker 发送追问。对活动 worker 的追问使用 `steer` 行为；对已结算 worker 的追问启动新运行。追问会清除旧审查，把消息发给该 worker，并在它结算后启动新审查。如果追问提示失败且所有 worker 都已终止，运行变为错误状态。已停止或失败的运行拒绝后续追问。`Stop` 关闭所有 worker 和审查会话，并把运行标为已停止。`Vibe` 绑定启动、列表、读取、追问和停止。worker 以关闭审批和 `PIS_ENFORCE_RULES=1` 启动；它们继承 deny、ask 和受保护路径检查，且没有审批界面。Worker 使用工作区信任决定。

测试：`internal/vibe/vibe_test.go`。

## 多根目录工作区和仓库设置

`internal/settings/repo.go` 定义 `.pis/settings.json`，可选覆盖主题、配色、语言、发送键、沙箱、权限、额外根目录、模型角色、Prewalk、压缩和流规则。外观覆盖对任何项目都合并。沙箱、权限、额外根目录和工作流覆盖只在项目已信任时生效。相对额外根目录从工作区解析。缺失目录被忽略，重复项合并，最多接受 16 个根目录。`.pis` 目录和设置文件必须是普通条目，不能是符号链接，且文件不超过 256 KB。项目 `.pi/settings.json` 写入也会拒绝符号链接目录或文件。只有明确用户操作后，`SaveRepo` 才原子写入。

`internal/app/repo.go` 绑定 `EffectiveSettings`、`SetRepoConfig`、`ChooseWorkspaceRoot`、`SetWorkspaceRoots`、`RemoveWorkspaceRoot` 和 `DisableGuardPackage`。管理器只在项目已信任时于会话启动应用仓库覆盖。仓库审批覆盖遵循和用户设置相同的已检测 guard 规则。管理器解析仓库根目录，写每会话根目录文件，并通过 `PIS_ROOTS_FILE` 传入。`SetWorkspaceRoots` 从工作区解析相对输入，并检查会话属于该工作区。它只对已信任且未启用沙箱的实时会话调用 `agent.SetSessionRoots`。启用沙箱的会话保持启动时的根目录。bridge 在下次检查时读取该文件，沙箱在进程启动时取得根目录。`RepositorySettings` 和 `WorkspaceRootsDialog` 显示并编辑这些值，并在项目未信任时显示警告。

测试：`internal/settings/repo_test.go`、`internal/agent/roots_test.go`、`internal/agent/repo_config_test.go`、`internal/app/repo_test.go`。

## 安全扫描

`internal/security` 是本地模式扫描器。它检查常见私钥、云和代码托管令牌、硬编码凭据、动态求值、shell 执行和原始 HTML 输出点。它跳过常见构建和依赖目录，最多扫描 5000 个不超过 1 MB 的文件，最多保存 500 条结果。范围可以是工作区目录或其中一个文件；工作区外路径被拒绝。每个结果摘要都脱敏密钥形状，包括来自非密钥规则的结果摘要。

`modelSecurityFindings` 对工作区差异运行一次使用 `review` 角色的 pi 无头请求，解析 JSON 数组，丢弃请求范围外及生成或依赖目录中的路径，并最多返回 50 条结果。`IngestModelFindings` 把结果合并到已保存结果，并保留范围内的已忽略模型结果。

`Service.Scan` 把结果保存并合并到 `<data>/security-findings.json`。扫描元数据（范围、时间、文件数和截断标记）保存在 `<data>/security-scan-meta.json`，因此 `Findings` 在重启后恢复上次结果。`Dismiss` 保留该元数据。`Export` 通过原生保存对话框写 JSON、SARIF 或 Markdown；模型结果会在 SARIF 中加入 `model` 规则。对话框启动扫描，列出结果，并可以导出报告。该扫描不是依赖审计、二进制扫描器或托管服务。

测试：`internal/security/security_test.go`。

## 诊断

`Service.CollectDiagnostics` 询问保存路径，并原子写入一个 zip。它包含带应用版本、平台、路径和 pi 路径/版本的 `diagnostics.json`、`report.txt`、`settings.json`、最近 10 个日志文件（每个最多 512 KB），以及带实时 pi stderr 尾部的 `logs/agent-stderr.txt`。日志读取器只接受普通文件，不跟随符号链接。日志会脱敏 token、JWT、Authorization、bearer、凭据赋值和 URL 用户信息形状。zip 不包含提示或会话历史。

`main.go` 在 `<data>/logs/` 写 `pis.log`。设置可以复制简短诊断报告，或保存 zip 诊断包。

测试：`internal/app/diagnostics_test.go`。

## 实时协作

`internal/collab` 把会话事件录为 JSONL，把元数据录为 JSON，保存在 `<data>/recordings/`。可以从会话菜单开始和停止录制。事件写入和停止录制在录制锁下更新元数据，因此迟到的事件不能替换最终元数据。如果写入失败或达到 64 MB 上限，PiS 会把错误保存到 `Recording.Error`（并写入磁盘），从 `StopRecording` 返回该错误，并在协作对话框中显示。`Replay` 把录制事件转换为可读的用户、助手、工具和状态步骤。文件权限仅所有者可读写。

`StartShare` 启动本地 HTTP 监听器。默认只监听回环地址；`network: true` 监听所有接口，并显示局域网地址。URL 包含随机令牌路径前缀。页面只读，通过服务器发送事件接收实时流，并为新页面保留最近 500 条事件和最多 1 MiB。它先删除较旧事件；单个超过 1 MiB 的事件仍发送给在线页面，但不保留用于重放。慢页面会丢弃一行，不阻塞 pi 事件。用户停止或会话关闭时，分享停止。这是本地分享，不是托管协作服务。

测试：`internal/collab/collab_test.go`。

## 首次启动和平台检查

`internal/piconf/auth_status.go` 增加 `AuthReady`，运行 `pi auth check --provider <id> --json`，并为旧版 pi 回退到纯文本 `ready` 输出。PiS 从不读取 `auth.json`。首次启动清单在空状态显示打开项目和登录 pi 的步骤，并把关闭状态保存到 `settings.json`。可选功能说明其限制：听写和朗读使用系统语音引擎，不内置模型；未设置签名 secret 时 macOS 构建使用 ad-hoc 签名且不公证；Windows 安装包未签名；代码托管访问需要 `gh` 或 `glab` CLI。

`main.go --self-check` 不打开窗口，运行设置、bridge、会话索引、安全、协作和诊断检查。CI 在 macOS、Windows 和 Linux 上运行它。`scripts/check-pi-version.sh --strict` 在发布前检查固定 pi 版本。`scripts/test-installed-update.sh` 构建已签名的本地更新，并运行已安装更新自检。`scripts/check-i18n.mjs` 检查字面键和条件键覆盖率，校验允许的动态表达式，并检查过期翻译条目。`scripts/check-docs-links.mjs` 检查相对和站点绝对 Markdown 链接目标及锚点。它还检查每个 `internal/` Go 包在两个架构页面中都有表格行。

测试：调用 `internal/piconf/auth_status.go` 的测试、`selfcheck.go` 和上面的脚本。

## 更新和发布

mygo 更新插件使用 GitHub Releases。`main.go` 用保存的检查间隔启动它；修改间隔在下次启动生效。`internal/app/updates.go` 读取插件状态供设置和顶栏使用。

- 设置 → 更新显示当前版本、上次状态，以及重启并应用已下载更新、打开更新窗口、下载版本和打开发布页面的操作。更新就绪后，「重启并更新」和「下载更新」互换位置。
- `DownloadUpdate` 调用 `mygo.Updater.Check` 和 `Install`；服务保存已下载版本供页面显示。
- 更新就绪且设置开启时，顶栏显示 Restart to update，调用 `mygo.App.Relaunch`。
- 自动检查和自动下载保存在插件的 `updater.json`；间隔、按钮、恢复和运行保护是 PiS 设置。
- `BlockUpdateWhileRunning` 在会话运行时拒绝检查、下载和重启。`ResumeAfterUpdate` 控制启动时是否恢复上次对话。
- 没有更新功能的构建返回错误，并指明发布页面。

`scripts/release.sh` 准备版本、CHANGELOG、标签、发布工作流、资源验证和发布。发布说明是对应的 CHANGELOG 段。见[构建、签名与发布](release.zh.md)。

# 功能实现

[English](features.md) | 简体中文

本页把每个用户功能对应到代码路径、数据来源和测试。修改功能前先读本页。

## 会话启动与恢复

`Agent.Start` 验证工作目录，启动 `pi --mode rpc`，等待 `get_state`。

- 新会话用生成的 app id 作为 `--session-id`。
- 恢复会话使用 `--session <path>`，同时分配新的 app id。如果已有存活会话使用该文件，`Start` 返回该存活会话，不再启动第二个 pi 进程。
- `CloseByFile` 关闭使用该文件的所有存活会话。
- 项目信任后才加入 `--approve`。
- bridge 通过 `-e <bridge>` 加载。
- `fetchState` 填充模型、会话文件、会话名和运行状态。

manager 把 app id 映射到进程。进程持有 stdin、stdout、stderr、等待中的调用和 stderr 尾部。

`Start` 在 manager 锁内发布进程。如果 `Close` 或 `Shutdown` 在进程启动期间删除了会话，`Start` 会关闭新进程并返回 `ErrNoSession`。`Close` 和 `Shutdown` 忽略还没有进程的会话。

`onExit` 从 map 删除会话，并发送 `status: exited` 事件。所有等待中的调用收到 `pi exited`。

测试：`internal/agent/manager_integration_test.go`（可选真实 pi）、`internal/agent/manager_test.go`、`internal/agent/coalesce_test.go`、`internal/agent/process_test.go`。

## 对话树与删除

`Sidebar` 以可展开的树节点显示项目。每个节点列出该项目的活动会话和最近会话。对话行有垃圾桶图标，用于删除单个对话。把鼠标移到项目上会显示三个按钮：「新对话」在该项目下启动会话，「选择对话」把该项目的行变为复选框并显示批量删除操作，「移除项目」在确认后调用 `Desktop.RemoveRecent`。

`RemoveRecent` 只在 `settings.json` 中忘记该工作区，不会改动项目文件，也接受已不存在的文件夹。执行前会先关闭该项目的活动会话。

侧边栏搜索匹配项目名、项目路径和对话标题。项目名匹配时显示该项目全部对话；只有对话匹配时显示该项目和匹配的对话。`App.tsx` 并行读取每个最近项目最多 80 个会话，并在项目列表或打开会话的路径变化时刷新。`sessions.List` 先读取文件元数据，按时间从新到旧排序，只扫描到请求的上限。

`App.tsx` 为所有目标路径打开一个确认框。它用 `Agent.Close` 关闭每个活动会话，再调用 `Sessions.Delete` 删除文件。`Sessions.Delete` 把文件移到系统废纸篓；项目文件不受影响。

测试：`frontend/src/store/chat.test.ts` 覆盖启动中关闭；删除复用现有会话服务。

## 会话树对话框

`SessionTreeDialog` 把分支树按先序展开为行，并用 `useVirtualizer` 渲染。只有视口附近的行进入 DOM，长会话不会为每个条目创建一个按钮。标题可能占两行，因此逐行测量高度。缩进在 12 层封顶，长线性会话的标题不会被推到对话框外。

5,000 条的模拟树一次只渲染 24–25 行，滚动一次即可到达叶子。对话框只在打开时读取树。

## 流式输出

pi 把 token 增量作为 `message_update` 事件发送。Go coalescer 按会话、类型和内容索引，在 16 ms 窗口内合并。

前端 store 保存 `live` 助手对象。`text` 和 `thinking` 事件更新实时块。`message_end` 追加完整条目，并清空实时对象。

`indexEntries` 在条目或工具运行变化时编译一次已记录条目。`withLive` 追加实时助手条目和截断提示。流式增量只复制条目数组，不重建已记录条目。

边界：

- 非增量事件先 flush 待处理文本。
- 工具调用开始和结束会 flush 文本。
- 内容索引和类型相同的增量合并。
- `message_end` 的完整消息替换实时块。

测试：`internal/agent/coalesce_test.go`、`frontend/src/lib/transcript.test.ts`、`frontend/src/store/chat.test.ts`。

## 会话记录

`frontend/src/lib/transcript.ts` 从以下来源生成显示项：

- JSONL 或实时 store 中的会话条目。
- 实时助手块。
- 工具运行记录。

工具调用和工具结果按 id 配对。孤立工具结果单独成行。压缩摘要和分支摘要显示为分隔行。扩展 `custom_message` 按顶层 `content` 渲染；旧的 `{role, content}` 对象也支持。`background-task-notification` 条目显示为紧凑提示，包含任务名、状态、错误和退出码，不再显示原始 XML。无法解析的消息内容会被忽略；错误边界防止一次渲染错误让整个窗口变空。

`SessionTranscript` 使用 TanStack Virtual。它渲染可见区域和 overscan，测量动态行，并在读者停留在底部时固定视口。

思考行把助手消息的 `durationMs` 显示为近似时长；pi 没有单独的思考计时。伴随工具调用的中间文本折叠到该段思考行中，最后的回答单独显示。每条消息的页脚显示本地时间；助手的模型、token、费用和耗时信息在悬停时显示。提前停止的运行会显示停止原因。

Markdown 按需加载。`Markdown.tsx` 配置 Streamdown 的 code、math、CJK 和 Mermaid 插件。代码字号来自 CSS 变量。

测试：`frontend/src/lib/transcript.test.ts`。

## 工具卡片

工具数据来自两个来源：

- `tool_execution_start`、`tool_execution_update` 和 `tool_execution_end` 事件生成 `runs` 记录。
- 会话记录中的工具结果消息带有最终结果。

`ToolCard` 显示工具名、目标、状态、耗时、输出、diff 或 patch、图片和参数。卡片默认折叠，不显示输出预览；展开后查看结果。长输出限制为固定高度，并提供「展开全部」/「收起」控制。`ask_user_question` 调用显示为问题卡片，并标出已选答案；多个问题一次显示一个，可用上一个和下一个按钮翻页。

工具目标来自常见参数：`command`、`path`、`pattern`、`questions` 和 `description`。

测试：`frontend/src/lib/questions.test.ts`、`frontend/src/lib/transcript.test.ts`。

## 设置

`SettingsDialog.tsx` 保存分区表、搜索和通用分区。「外观」和「通知」是独立分区；独立的「提供商」页已删除，登录入口放在 pi 配置 →「模型和提供商」。pi 配置分区通过 `PiConfigPanel` 的 `section` 参数渲染。首次访问后面板保持挂载，切换分区不会丢失编辑。

搜索按当前语言匹配分区标签和设置关键词，并打开第一个匹配项。

`Select` 包装 Base UI Select；`Combobox` 包装 Base UI Combobox，支持过滤和可选的弹窗侧栏。
默认提供商和模型使用 `Combobox`。模型列表限定到一个提供商。提供商为「自动」时，
模型弹窗显示提供商侧栏，读者选择一个提供商来过滤列表。展开 Combobox 时会选中当前标签，输入即过滤列表，不会追加到原值。会话模型选择器有自己的搜索框。

「技能」把添加路径放在列表上方，输入时过滤技能，并链接 skills.sh。「扩展」把扩展路径和包的添加表单放在各自列表上方。「MCP 服务器」提供 pi 的 MCP 文档链接。

设置新增「模型和角色」「用量与花费」「记忆」分区。角色编辑器使用和选择器相同的模型列表，预设使用选择器的思考等级。

设置 →「pi 可执行文件」显示版本和来源。自动查找先使用兼容的已装 pi，再使用内置副本。「PiS 自带」表示应用资源中的副本。「使用内置 pi」清除自定义路径，保存内置选择，并强制使用该副本。「使用此路径」固定一个绝对路径；此后 PiS 报告该路径的错误，不换用其他安装。要回到自动查找，清空路径，再点击「使用此路径」。

不使用原生 select 和 checkbox。`Checkbox` 包装 Base UI Checkbox；在忙碌的 fieldset 中显式禁用。

## 输入框

`Composer.tsx` 处理文本、草稿、附件、文件搜索、命令和模型选择入口。

- 草稿按会话保存在 `pis:draft:` 键下。发送失败时恢复草稿和附件。
- `@` 搜索调用 `Files.Search`。Go 服务缓存文件列表，并按 basename 和路径评分排序。
- `/` 列出 `get_commands` 返回的命令。
- 图片最大 10 MB，文本文件最大 512 KB，作为附件。
- 只有文本附件而没有提示词时，消息包含 `<file>` 块并正常发送。
- 发送键来自 `settings.sendOnEnter`。
- 会话正在流式输出时，新 prompt 使用 `streamingBehavior: "steer"`。
- 点击上下文百分比打开面板，显示精确的已用/总 token 数，以及按系统提示词、工具、技能、项目上下文和消息估算的拆分、可用空间和「压缩上下文」操作。`sessions.Read` 从系统消息补丁和最近的压缩快照重建当前系统提示词；分类值使用 pi 的字符估算，并标注为估算。

测试：`frontend/src/store/chat.test.ts`、`internal/files/files_test.go`、`internal/sessions/sessions_test.go`。

## 项目信任

`internal/trust/Inspect` 生成资源列表。

- 检查工作区根目录的 `.pi` 资源。
- 检查工作区和所有上级目录的 `.agents/skills`。
- 排除用户自己的 `~/.agents/skills`。
- 先读 PiS 保存的决定，再读最近的 pi `trust.json` 记录。
- 未决定的项目显示信任对话框。
- 项目 `sessionDir` 只在信任项目后使用；未信任项目使用用户级和标准 pi 会话目录。

信任的项目用 `--approve` 启动 pi。PiS 从不写入 pi 的信任文件。

测试：`internal/trust/trust_test.go`。

## 审批、计划模式与目标

`internal/bridge/bridge.ts` 在 pi 进程内运行。

- `tool_call` 处理程序检查策略和工具输入。
- Smart 检查破坏性 shell、敏感文件、工作区外路径和修改类工具。破坏性 shell 包括 `-r`、`-R` 或 `--recursive` 的递归删除、强制 `git clean`、强制推送、镜像推送、删除远端引用、丢弃改动、删除分支、删除 stash，以及短格式的包安装和运行器（`npm i`、`npm ci`、`npx`）。敏感文件名带不带路径都会检查，因此 `cat id_rsa` 会询问。
- Smart 还检查敏感路径和受保护路径的读取、工作区外的搜索、内联解释器代码、脚本解释器、命令替换、破坏性的 `find` 和 `fd` 操作，以及写入重定向。重定向运算符前没有空格时也会检查。
- Smart 保护 pi 代理配置的读取，包括保存 provider API 密钥的 `models.json`。
- 权限规则解析把动作和工具名规范为小写，`SetPreferences` 保存规范文本。bridge 匹配动作和工具时不区分大小写。
- 路径规则匹配不区分字母大小写。
- `internal/permissions` 解析 `permissions.rules` 中的逐行文本，拒绝未知动作、空匹配，以及给没有可匹配输入的工具加匹配。manager 把文本通过 `PIS_RULES` 传给 bridge。
- bridge 按 deny、ask、allow 的顺序匹配规则。规则可写 shell 命令通配符或路径通配符。`allow` 跳过 Smart 和全部询问；`ask` 只提供「只允许这一次」和「拒绝」；`deny` 返回阻止原因。
- 「总是允许」把一条精确授权写入 `<dataDir>/permission-grants.jsonl`；`PIS_GRANTS_FILE` 指向该文件。「设置 > 审批」列出授权并可清除。规则和授权只对新会话生效。
- 会话 grant key 是 `工具 + 命令或路径`；保存的授权使用同一个 key。
- 拒绝调用时返回 `{ block: true, reason }`。
- 计划模式限制活动工具、注入指令、阻止修改类工具。它保留 `write`、`edit` 和 `multi_edit`，并只允许写计划文件（`PIS_PLAN_FILE`，位于应用数据目录）。
- 检查器会去掉 `argv[0]` 的目录前缀，因此 `/usr/bin/git status` 按 `git status` 处理；它校验命令名，而不是磁盘上实际执行的二进制。
- 计划模式的 shell 是允许列表而不是黑名单：每一段都必须以已知只读命令开头；引号内的内容按数据保留，所以 `grep "a > b"` 可以运行；未加引号的重定向、命令替换、解释器或未知程序会被拒绝。`git` 和包管理器的子命令另行检查。
- `plan_mode_complete({ plan })` 记录计划；退出计划模式后，PiS 在发送「Implement the plan.」前询问。
- 计划状态保存在 `pis-plan` 条目中，并在会话启动时恢复。恢复只读取条目，不再写入新条目，因此重开的会话不会变长。
- 「设置 > 计划模式」选择实现。`internal/guard/plan.go` 从 pi 的 `settings.json` 和 `node_modules` 检测 `pi-plan-mode` 与 `plannotator`；`PlanMode` 保存选择，扩展消失时回退到内置模式。
- `internal/guard/guard.go` 按扩展对工具调用做什么分类。`approval` 包（`cc-safety-net`、`pi-permission-system`、`@juicesharp/rpiv-permissions`）自己负责询问，除非强制启用，PiS 审批关闭。`sandbox` 包（`pi-sandbox`、`pi-agent-sandbox`、`pi-deltabox`）只限制范围，PiS 审批保持开启。`Detected` 只在 pi 会从该包加载资源时计数：`autoload: false` 且没有资源列表的条目跳过；安装在磁盘但 settings 未列出的包跳过。`Detected` 返回空切片而不是 nil，因为界面会读取它的长度。
- 「设置 > 审批」列出每个来源，带「已启用」「已关闭」或「已安装」标记和文档链接。选择 PiS 会强制开启；选择审批扩展会关闭 PiS 审批。PiS 生效时显示智能、全部询问的策略行、规则字段和已保存的授权。规则或授权修改对新会话生效。
- 「设置 > 计划模式」固定列出 PiS 内置、`pi-plan-mode` 和 Plannotator。未安装的选项禁用；每行链接到对应仓库或 PiS 审批说明页。
- 「设置 > 目标」选择目标实现。`internal/guard/goal.go` 从 pi 的 `settings.json` 和 `node_modules` 检测 `pi-goal-x` 与 `pi-codex-goal`；`GoalMode` 保存选择，包消失时回退到 PiS，并接受 `off`。
- bridge 把内置目标保存在 `pis-goal` 条目中，会话启动时恢复，提供 `/pis-goal set|clear`，并在每次运行时把目标加入系统提示词。`pis:goal` 状态把目标带到输入框。
- 「设置 > 目标」列出内置来源、每个检测到的包和「关闭」。每行链接到对应仓库或 PiS 设置说明页。
- 两个目标包声明了相同的工具。同时启用时 pi 无法启动。「设置 > 目标」显示警告，PiS 不会禁用包。
- `internal/guard/surface.go` 从 pi 的 `settings.json` 和 `node_modules` 检测电脑控制与浏览器控制包。`Bootstrap` 返回两个列表。「设置 > 电脑控制」和「浏览器控制」显示每个已知包、安装状态和文档链接。两个浏览器包都使用 `browser_` 前缀；同时安装时设置会显示警告。
- bridge 识别检测到的控制面的工具名。计划模式保留只读观察工具，阻止改变类工具。Smart 审批在改变类调用前询问。工具仍由包提供，PiS 只添加这些规则。

## 沙箱

`internal/sandbox` 在沙箱设置开启时用 macOS seatbelt 配置包裹 pi 进程。

- 配置允许全部操作，拒绝 `file-write*`，再允许项目、pi 的 agent 目录、会话目录、计划文件、`TMPDIR`、`/dev`、`~/Library/Caches`、`~/.bun` 和 `~/go`。
- 路径在进入策略前解析，因为策略匹配真实路径，而 `/tmp` 是 `/private/tmp` 的符号链接。
- 读取、凭据和网络保持开放。非 macOS 或没有 `sandbox-exec` 时 `Supported()` 为假，`SetPreferences` 会拒绝该设置。
- `Manager.confine` 为每个新会话包裹命令，并在进程退出或启动失败时清理临时配置。已打开的会话保持启动时的边界。
- Apple 已弃用 `sandbox-exec`。它仍是唯一无需额外依赖的写入边界；失败时报告错误，不启动未受限进程。

测试：`internal/sandbox/sandbox_test.go` 用真实的 `/bin/sh` 在项目内外写入。

测试：`internal/bridge/bridge.test.ts`。

## 更改、文件与 Git

`internal/gitx` 用固定超时读取 Git 状态。

- `Status` 解析 `status --porcelain=v1 -z` 和 `diff --numstat -z`。
- 重命名使用新路径匹配统计。
- `Diff` 返回 `HEAD` 差异；未跟踪文件返回完整新增。
- `Status` 在 `git status` 失败时向界面返回错误。
- `Stage`、`Unstage`、`Commit`、`Diff`、`UnstagedDiff` 和 `Revert` 向 git 传入 `--literal-pathspecs`，因此含 `[`、`*` 或 `?` 的文件名只匹配该文件。
- `countLines` 解析符号链接，检查仓库边界，并只统计普通文件。
- 未跟踪文件的 diff 在拆分行前删除末尾换行。
- `AddWorktree` 在分支名前加 `--`。
- `Revert` 先读取完整状态再还原，因为带 pathspec 会隐藏重命名配对。重命名同时还原新旧两个路径；只还原新路径会把它删掉，因为 HEAD 中没有这个文件。
- `readStderr` 走 `readRecords`，超长行被跳过，不再让读取器停止并导致子进程阻塞在写满的管道上。
- 工作树列表、创建和移除封装 `git worktree`。
- `Stage` 运行 `git add -- <path>`；`Unstage` 从 `HEAD` 恢复索引条目；`Discard` 还原已跟踪文件。
- `StagePatch` 用 `git apply --cached --unidiff-zero` 把未暂存差异中的选中 hunk 应用到索引。`DiscardPatch` 在索引和工作区反向应用补丁。`DiffDialog` 拆分未暂存差异、选择 hunk，并调用这两个方法。
- `Commit` 可以提交真实暂存区，也可以从 `HEAD` 加选中路径建立临时索引再提交，未选中的暂存和未暂存工作留在原处。
- 审查目标分别运行 `git diff HEAD`（工作区）、`git show`（某次提交）或 `git diff base...HEAD`（分支范围）。PR/MR 差异来自 `internal/forge`。
- 没有代码记录哪些行由代理写入；hunk 需要手动选择。

`internal/files` 列出 Git 文件或遍历工作区，缓存列表 20 秒，并按大小限制预览。预览和未跟踪 diff 解析符号链接，并检查工作区边界。

测试：`internal/gitx/integration_test.go`、`internal/gitx/gitx_test.go`、`internal/files/files_test.go`。

## 审查与源代码管理

`ReviewDialog` 在当前会话启动审查。`startReview` 通过斜杠命令打开审查模式，把差异作为提示发送，bridge 注入审查指令。审查模式开启时只暴露读取工具和只读 surface 工具。`review_complete` 校验结论和问题，追加 `review` 结果条目，关闭审查模式，并把结构化结果返回会话记录。

`ForgeDialog` 调用 `internal/forge`，用固定超时封装已登录的 `gh` 或 `glab` CLI：

- `Detect` 运行 `--version` 和 `auth status`。
- `List` 和 `View` 以 JSON 读取 PR、MR 或 issue。
- `Checks` 读取状态检查或流水线作业。
- `Diff` 读取 PR/MR 差异，供审查使用。
- `Checkout` 运行 `pr checkout` 或 `mr checkout`。
- `Create` 和 `Update` 新建或编辑 PR/MR；PiS 不保存 token。

测试：`internal/forge/forge_test.go`、`internal/bridge/bridge.test.ts`。

## 角色、预设与花费

`settings.SchemaVersion` 6 保存 `roles`、`presets`、`spendCap` 和 `memoryEnabled`。角色是有序模型链：提供商、模型和思考级别，可带后备。`设置 > 模型和角色` 负责编辑；模型选择器一键应用预设。

`Agent.ApplyRole` 按顺序尝试每个模型。管理器在启动时应用 `default`，开启计划模式时应用 `plan`，具名代理应用 `task`，审查开始时应用 `review`。其他角色只保存，尚未路由。

管理器把每次结算的运行写入应用数据目录的 `usage.jsonl`。`TodayUsage` 只汇总今天的条目。每条助手消息后检查费用上限；报告费用达到上限时，管理器中止运行并发出 `spend-cap`。`agent_settled` 清除上限标志，因此每次运行都从新的上限开始。pi 不提供套餐限制、速度等级或账号。

测试：`internal/settings/settings_test.go`、`internal/settings/settings_v6_test.go`、`internal/agent/usage_test.go`、`internal/agent/role_test.go`。

## 具名代理

`internal/agents` 在应用数据目录保存定义和运行。定义包含名称、指令、工具列表和可选模型。`internal/app/agents_api.go` 用关闭审批的 `Agent.Start` 启动子会话，把事件写入运行记录，并通过带每进程 token 的本地 HTTP 服务提供启动、列表、读取、引导、停止和删除。

bridge 的 `pis_agent` 工具调用同一个端点，因此子代理可以再启动子代理。在 HTTP 路由上，调用者发送自己的会话 id，服务从该会话取得工作区。调用者不能选择其他工作区。运行记录状态、输出、错误和时间戳。运行结算时，服务关闭其 pi 进程；`Stop` 也关闭进程。运行列表移除旧记录时，服务也关闭对应进程。`AgentsDialog` 定义代理，查看或引导运行。

测试：`internal/agents/agents_test.go`、`internal/app/agents_api_test.go`、`internal/bridge/bridge.test.ts`。

## 记忆

`internal/memory` 是 `<data>/memory.jsonl` 的追加式 JSONL 日志。一行是一次添加、更新或忘记操作；读取时按顺序重放。格式错误的行会跳过。`Add`、`Update`、`Forget`、`Pin`、`Search` 和 `List` 在互斥锁下运行，单次 `O_APPEND` 写入保证跨进程行不交错。

bridge 通过 `PIS_MEMORY_FILE` 读写同一个文件。会话开始时，如果 `memoryEnabled` 开启，它把置顶和最近笔记注入系统提示。`pis_memory_save`、`pis_memory_search` 和 `pis_memory_forget` 是代理工具。设置可以查看、添加、置顶、编辑和忘记笔记。

测试：`internal/memory/memory_test.go`、`internal/bridge/bridge.test.ts`。

## 代码智能

`internal/bridge/lsp.ts` 按需通过 stdio 启动语言服务器，为工作区初始化，并注册 `pis_lsp_definition`、`pis_lsp_references`、`pis_lsp_rename` 和 `pis_lsp_diagnostics`。它从常见扩展名和项目标记映射到 `gopls`、`typescript-language-server`、`pyright-langserver`、`rust-analyzer`，以及 C/C++ 的 `clangd`。`PIS_LSP_SERVERS` 可以覆盖映射。

`internal/bridge/dap.ts` 注册一个 `pis_debug` 工具。它通过 stdio 或 TCP 启动 DAP 适配器，设置断点、继续、读取调用栈和变量，并停止。`PIS_DAP` 或 `<workspace>/.pis/dap.json` 提供自定义适配器命令。两者都没有时，PiS 在装有 `dlv` 时使用 `dlv dap`；`debugpy`、`lldb-dap` 和 `node` 需要通过显式配置使用。

两个工具都要求已安装服务器或适配器。PiS 不内置，也没有代码智能界面。工作区关闭时停止子进程。

测试：`internal/bridge/bridge.test.ts`。

## pi 配置

`internal/piconf` 读取 pi 的用户配置，并在「pi 配置」对话框中列出。

- `Inspect` 读取 `settings.json` 的默认值和资源、`models.json` 的提供商（包括 JSONC 注释和尾随逗号）、发现的技能文件夹、pi 会加载的扩展文件夹、包来源和合并后的 MCP 服务器。没有项目时也读取用户级 MCP 服务器；项目级服务器带有信任状态。
- 信任前只列出项目配置的路径，不读取内容。信任后列出发现的项目级资源，并显示 `internal/trust` 的活动状态；项目默认值单独显示，用户默认值仍可编辑。
- 用户级配置的指纹控制确认提示。
- `Models` 运行 `pi --list-models`，解析提供商和模型列，供默认模型选择器使用。
- `SetDefaults`、`SaveProvider`、`RemoveProvider`、`AddPath`、`RemovePath`、`AddPackage` 和 `RemovePackage` 原子写入 pi 的 `settings.json` 或 `models.json`。每次写入都使用 pi 的 `<file>.lock`，并在锁内读取文件，因此并发的 pi 写入不会丢掉一次修改。未知字段、旧版 `skills` 对象字段和模型字段会保留。
- `Inspect` 只返回 `apiKeySet` 和 `apiKeyEnv`；已保存的密钥不会发送到页面。保存的密钥写入 `models.json`，下次编辑时输入框为空。
- 只写入包声明，不安装包。pi 在会话启动时安装。

测试：`internal/piconf/piconf_test.go`。

## MCP

`internal/mcp` 读取用户和项目 `mcp.json`。

- `List` 合并用户和项目条目。项目条目只能覆盖 `enabled`、`exposure` 和 `toolExposure`。
- `Add` 拒绝重名，并写入简单条目。
- `SetEnabled` 只修改所选文件的 `enabled` 字段。
- `Remove` 从所选文件删除条目。
- `writeConfig` 保留未知顶层字段，并原子写入。

`MCPDialog` 接受空工作区。没有项目时，它列出用户级条目，可添加和删除用户级条目，并隐藏项目本地选项。

测试：`internal/mcp/mcp_test.go`。

## 扩展与对话框

pi 发送 `extension_ui_request` 记录。Go 把它们作为 `extension-ui` 事件转发，不进入事件归约。

前端处理：

- `notify`：toast。
- `setStatus`：状态栏。
- `setWidget`：设置打开时的 widget 区域。
- `setTitle`：保存，但不显示。
- `set_editor_text`：输入框文本。
- `select`、`confirm`、`input`、`editor`：内联对话框。

对话框响应通过 `Agent.RespondUI` 返回。带超时的对话框在超时后从界面移除。已关闭会话的事件直接丢弃。

测试：`frontend/src/store/chat.test.ts`。

## 会话搜索与命令面板

`internal/sessions.Search` 扫描最近会话和活动分支。

- 先匹配标题。
- 每个会话读取最新的 2 MB，并只遍历该窗口内的活动分支。
- 摘要读取按路径、cwd、mtime 和 size 缓存。
- `List` 按文件头 cwd 过滤共享会话目录。

`CommandPalette` 防抖 180 ms，合并命令动作和会话命中。输入时立即清空上一次的命中；搜索仍在进行时，Enter 不执行会话命中，因此快速改词不会打开旧结果。

测试：`internal/sessions/sessions_test.go`。

## 设置与界面语言

`internal/settings` 保存带版本的 JSON 文件。

- `merge` 填充缺失值，并迁移旧文件。
- 加载失败时返回默认值并报告。下次 `Update` 写入前，把无法读取的文件保留为 `settings.json.corrupt-<timestamp>`。
- 版本 2 增加 `sendOnEnter`；版本 1 文件保持 Enter 发送。
- 版本 5 增加更新间隔和更新行为开关。旧文件使用默认值，而不是零值。
- `SetPreferences` 校验范围和语言值。
- `App.tsx` 在绘制前应用 `--code-font-size` 和 `--ui-scale`。
- 代码区域使用 `--code-font-size`；body 使用 `--ui-scale`。
- 设置对话框有「通用」和「pi 配置」两个标签。pi 配置标签渲染 `PiConfigPanel`；启动检查用 `PiConfigDialog` 渲染同一个面板。

前端字典在 `frontend/src/lib/i18n.ts`。`t()` 在渲染时调用。缺失键回退到英文源文本。

测试：`internal/settings/settings_test.go`、`frontend/src/lib/i18n.test.ts`。

## 更新与发布

mygo 更新插件使用 GitHub Releases。`main.go` 使用保存的检查间隔启动插件，因此修改间隔后需重启生效。`internal/app/updates.go` 读取插件状态，供设置和顶栏使用。

- 「设置 > 更新」显示当前版本、最近的更新状态和三个操作：打开更新窗口、下载新版本但不重启、打开发布页面。
- `DownloadUpdate` 调用 `mygo.Updater.Check` 和 `Install`。服务保存已下载的版本，页面可以显示版本号。
- 更新就绪且设置开启时，顶栏显示「重启并更新」按钮。按钮调用 `mygo.App.Relaunch`。
- 更新开关分两处保存。自动检查和自动下载保存在插件的 `updater.json`；间隔、按钮、继续对话和运行保护保存在 PiS 设置。
- 开启 `BlockUpdateWhileRunning` 时，有会话运行期间 PiS 拒绝检查、下载和重启。插件窗口是另一条路径。
- `ResumeAfterUpdate` 控制启动时是否恢复上次对话。关闭后，任何重启都不会重新打开对话。
- 无法自行更新的构建返回提示，并指发布页面。

`scripts/release.sh` 准备版本、CHANGELOG、tag、Release workflow、资产检查和发布。

Release notes 就是对应的 CHANGELOG 小节。脚本把它提取到临时文件，供 `gh release edit` 使用。

见[构建、签名与发布](release.zh.md)。

## 在哪里加测试

以下改动需要加测试：

- 会话解析、读取上限或缓存行为。
- 工具结果配对或会话记录渲染。
- 审批、信任或计划规则。
- 文件或路径边界。
- MCP 合并或写入。
- 可能丢失用户输入或泄漏进程的 store 状态。
- 设置迁移、角色、预设或费用上限。
- 代理运行限制、引导或审批状态。
- 记忆重放、校验或提示注入。
- LSP/DAP 进程生命周期或工具输出。

命令和测试层见[测试](testing.zh.md)。

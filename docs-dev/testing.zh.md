# 测试

[English](testing.md) | 简体中文

PiS 的测试分为五层：前端单元测试、bridge 测试、Go 测试、真实 pi 测试和手工 QA。

完整门禁：

```sh
bun run check
```

只跑前端：

```sh
bun run test
bun run test:bridge
bun run check:web
```

## 测试分层

| 层 | 命令 | 覆盖 |
|---|---|---|
| 前端单元 | `bun run test` | 会话状态、transcript、i18n、问题卡片、待办、子代理 |
| bridge | `bun run test:bridge` | 审批规则、计划模式、路径检查 |
| Go 单元 | `go test ./internal/... .` | 设置、信任、会话、MCP、pi 配置、文件、Git、认证、进程 |
| 真实 pi | `PIS_INTEGRATION=1 ...` | RPC 启动、状态、命令、真实会话 |
| 手工 QA | `bun run dev` | 界面、工具、审批、布局和跨平台行为 |

`bun run check` 还运行：

- Go 格式检查。
- Go build 和 vet。
- Vite+ 格式、lint 和类型检查。
- 生产前端构建。
- 用户文档构建。

## 前端单元测试

配置在 `frontend/vitest.config.ts`。环境是 jsdom。测试文件位于 `frontend/src/**/*.test.ts`。

现有测试覆盖：

- `store/chat.test.ts`：发送失败恢复草稿、关闭启动中的会话、关闭后事件丢弃、对话框取消。
- `lib/transcript.test.ts`：工具调用配对、孤立工具结果、实时块、压缩条目、扩展消息。
- `lib/i18n.test.ts`：翻译回退和插值。
- `lib/questions.test.ts`：问题参数解析和答案匹配。
- `lib/todos.test.ts`：待办状态提取。
- `lib/subagents.test.ts`：子代理调用和结果配对。

新增测试时：

- 在行为边界测试，不只测试实现。
- 用 mock 隔离 IPC。
- 测试失败路径和数据丢失路径。
- 新测试必须在行为破坏时失败。

组件没有完整的 DOM 测试框架。交互较多的界面用浏览器手工检查。

## bridge 测试

文件：`internal/bridge/bridge.test.ts`。

使用 Bun 测试和假的 `ExtensionAPI`。覆盖：

- 破坏性命令会触发审批。
- 计划模式阻止 `mkdir` 和 `git push`。
- `../` 和 `$HOME` 路径会触发工作区检查。
- 敏感文件会触发审批，例如 `.env`、SSH 私钥和 `auth.json`。

- 规则先于策略决定 allow、ask 和 deny；deny 优先于 ask，ask 优先于 allow。
- 路径规则匹配文件名或工作区通配符。shell 规则匹配完整命令。
- 「总是允许」写入精确授权，之后启动的 bridge 会加载它。
- 敏感路径和受保护路径的读取会询问；普通的项目外读取会运行。
- 内联解释器代码、脚本文件、命令替换、破坏性的 `find` 和项目外重定向会询问。
- 计划模式保留 `write` 和 `edit`，并只允许写计划文件。

bridge 运行在 pi 进程中。测试必须使用假的 `pi` 对象，不能加载真实 pi。

## Go 测试

按包运行：

```sh
go test ./internal/...
```

主要覆盖：

- `app`：项目路径规范化和最近项目去重。
- `auth`：pty 输入、输出和退出。
- `files`：文件排序、符号链接边界。
- `gitx`：状态解析、重命名统计、diff、还原、工作树生命周期、脏工作树移除。
- `mcp`：合并、覆盖、添加、启用、删除、未知字段保留、重名拒绝。
- `piconf`：pi 设置和提供商读取、密钥脱敏、原子写入、未知字段保留、技能发现、损坏文件的写入拒绝。
- `piinfo`：版本解析、支持范围、路径发现。
- `sessions`：活动分支、嵌套子代理排除、搜索、摘要缓存刷新。
- `settings`：默认值、损坏文件、迁移、校验、快照隔离。
- `trust`：资源检测、祖先 `.agents/skills`、用户全局技能排除、pi 信任记录。
- `agent`：增量合并、记录读取上限。

Git 测试需要本机安装 `git`。没有 Git 时，测试会跳过。

## 真实 pi 测试

启动并检查真实 pi：

```sh
PIS_INTEGRATION=1 go test ./internal/agent -run TestStartAndInspectRealPi
```

这个测试会启动真实 pi 进程，读取状态和命令列表，然后关闭会话。当前测试不发送 prompt，不消耗模型调用。

真实会话读取：

```sh
PIS_SESSION_FILE=/path/to/session.jsonl go test ./internal/sessions -run TestReadRealSession -v
PIS_WORKSPACE=/path/to/project go test ./internal/sessions -run TestListRealWorkspace -v
```

这些测试只读取文件，不修改会话。

## 手工 QA

在真实 pi 和真实项目中检查：

- 安装和首次启动。
- pi 路径检测和版本提示。`PATH` 上有已装 pi 时，状态显示它的版本和来源。点击「使用内置 pi」后，状态显示「PiS 自带」。清空路径并点击「使用此路径」后，已装 pi 重新生效。已装 pi 不能运行或版本不支持时，必须回退到内置副本。
- 提供商登录。
- 新会话、恢复、重命名、分叉、克隆、会话树。长会话树只渲染可见行；滚动到叶子并确认当前标记。
- 流式文本、思考块、代码块、Mermaid、数学公式和图片。
- 工具卡片：shell、read、edit、write、grep、find、ls、todo、子代理。
- 审批：允许一次、会话内允许、总是允许、拒绝。规则可以保存并报告解析错误。已保存的授权可以列出和清除。
- 计划模式：只读工具和修改拦截。
- 项目信任：拒绝、允许、重启会话。
- 更改面板：diff、复制 patch、还原、文件预览。
- pi 配置标签：显示当前默认值、提供商、技能、扩展、包、MCP 和 pi 文件路径。编辑直接写入 pi 的文件；已保存密钥保持隐藏。启动对话框仍会确认变化后的配置。
- 对话：行内删除单个对话，多选批量删除；两者都把文件移到废纸篓。
- 输入框：不输入提示词，直接发送文本文件，并在会话记录中看到文件块。
- MCP：添加、启用、删除、重载会话。没有项目时管理用户级服务器。
- 命令面板：快速改词时不会打开旧的会话命中。
- 工作树：创建、打开、移除、脏工作树二次确认。
- 扩展对话框、状态和 widget。
- 设置：主题模式、四套色板、语言、字号、发送键、通知。「外观」和「通知」是独立分区；不再有单独的「提供商」页。
- 侧边栏树：展开和收起项目、搜索项目名和对话标题、悬停项目显示「新对话 / 选择对话 / 移除项目」并确认移除对话框。键盘焦点必须能到达这三个按钮。
- 提供商登录：提供商列表从 pi 加载，可搜索；默认保持 anthropic，选择后才切换。
- 设置下拉框：提供商和模型字段展开时选中当前标签，输入即过滤，支持键盘选择；有条目时没有空白区域。
- 技能：搜索过滤列表，skills.sh 可打开，「添加技能路径」在列表上方。扩展路径和包的表单位于各自列表上方。MCP 服务器提供 pi 文档链接。
- 上下文徽标：百分比使用 10 px 文字，悬停时改变表面、边框和文字颜色。
- 计划模式：只读管道可以运行，未加引号的重定向或 `python3 -c` 被拒绝，只有计划文件可写，`plan_mode_complete` 之后出现批准对话框。
- 「设置 > 计划模式」列出 PiS 内置、pi-plan-mode 和 Plannotator；未安装项禁用，「计划」按钮插入所选扩展的命令。
- 「设置 > 审批」用卡片列出 PiS 内置、每个检测到的审批扩展和「全部允许」，带「已启用」「已关闭」或「已安装」标记。选择扩展会关闭 PiS；选择 PiS 会强制开启。
- 「设置 > 沙箱」列出 PiS 边界、每个检测到的沙箱扩展和「不启用沙箱」。缺少 `sandbox-exec` 时禁用边界；开启前询问。开启后，新对话在生成的配置下运行：`pgrep -fl sandbox-exec` 能看到进程，写到项目外会失败。
- 审批、计划模式、目标和沙箱的每个来源行都有文档按钮，调用 `Desktop.OpenExternal`。
- 「外观 > 语言」提供「自动」，跟随系统语言；页面和原生菜单同时切换。
- 「外观 > 显示原始扩展组件」在开启前要求确认。
- 切换分区时，设置对话框高度不变。
- `powershell` 工具调用显示在 shell 卡片上，目标为命令。
- 刷新期间刷新图标旋转。纯图标按钮显示提示。
- 退出保护：运行中退出提示。
- 更新检查和 Gatekeeper 流程。

平台检查：

- macOS arm64 是主要验证平台。
- Windows 和 Linux 构建需要在实际机器上补做运行时检查。

## 浏览器检查

只修改前端时，使用浏览器模式：

```sh
bun run dev:web
```

重点检查：

1. 设置面板的文字与输入区域。
2. 代码字号影响 Markdown 代码块、diff、工具输出和预览。
3. 界面缩放后，对话框仍在窗口内。
4. 关闭「按 Enter 发送」后，Enter 换行，`⌘Enter` 发送。
5. 每套色板的暗色和亮色模式。
6. 焦点环可见，正文和标签保持 4.5:1 对比度下限。
7. 窗口宽度 900 px 及以下时，侧栏带遮罩浮层显示，选择后自动关闭；1100 px 及以下时，右侧面板变为 sheet。
8. 中文界面没有明显的英文残留。

浏览器模式使用 mock 数据，不能代替真实 pi 测试。

## 验证记录

最近一次完整 macOS arm64 验证：2026-11-22 到 2026-11-24。

| 范围 | 结果 |
|---|---|
| Go build、vet、测试 | 通过 |
| Vite+ 格式、lint、类型检查 | 通过 |
| 前端测试 | 通过 |
| 生产前端构建 | 通过 |
| 文档构建 | 通过，中英文共 32 页 |
| 暖启动窗口 | 三次中位数 0.422 s |
| 空闲占用 | 无 pi 会话时 42 MB 物理内存 |
| 真实会话记录 | 246 条，13 ms |
| 1,000 条消息夹具 | 3.5 ms |
| 18 个会话列表 | 56 ms |
| 真实 pi 启动 | 2.06 s，包含已安装包 |
| 真实流式 prompt | 通过 |
| 真实计划模式 | 通过；修改类工具被阻止 |
| 真实 Smart 审批 | 通过；`rm -rf` 询问，拒绝后阻止 |
| 真实信任流程 | 通过；信任后加载本地扩展 |
| 登录 pty | 通过；提示、输入、回显、退出 |
| 更改、diff、会话树、搜索 | 通过 |
| 0.0.5 arm64 DMG | 7.2 MB |
| 0.0.6 arm64 DMG | 7.2 MB |
| 0.0.7 arm64 DMG | 7.2 MB |
| 0.0.8 arm64 DMG | 7.3 MB |
| 0.0.9 arm64 DMG | 7.3 MB |
| 0.0.10 arm64 DMG | 7.3 MB |

这些数字是历史结果，对应上述机器和构建。带内置 pi 的构建大约大 35–50 MB。发布前重新运行门禁和相关手工检查。

平台缺口：

- Windows 和 Linux 运行时 QA：跳过。没有本地机器。
- macOS amd64 运行时 QA：跳过。本地主机是 arm64。
- 打包后的 WKWebView 界面：只做手工检查。

## 性能检查

性能预算见 ADR-013。最近测量结果见上方验证记录。

修改以下路径时重新测量：

- 会话首屏读取。
- 会话列表扫描。
- 命令面板搜索。
- 流式文本更新。
- 长时间会话的内存和滚动。

预算不是自动测试。手工测量时记录：

- 数据集大小。
- 机器和系统。
- 冷启动或热缓存。
- 测量命令。
- 结果。

## 0.0.30 检查

- `bun run check`：通过。Go 格式化、构建、vet 和测试；111 个前端文件通过 lint 和类型检查；bridge 测试 42 个通过；Vitest 10 个文件共 39 个测试通过；前端和文档构建通过。文档构建生成 38 页。
- `PIS_INTEGRATION=1 go test ./internal/agent -run TestStartWithBundledBridge`：通过。它用隔离的 pi 配置目录把内置 bridge 加载到已装 pi，并在命令列表中找到 `pis-plan` 和 `pis-review`。
- `internal/gitx`：暂存、hunk 补丁、审查差异和临时索引提交测试使用真实 Git 仓库，包括越界补丁和两段 hunk 的部分暂存。
- `internal/forge`：假 `gh` 和 `glab` 可执行文件覆盖检测、列表、查看、检查、差异、检出、新建、更新、错误和参数边界。
- `internal/agents`：定义校验、运行生命周期、嵌套深度、环回 token 拒绝，以及引导和停止测试。
- `internal/memory`：追加、更新、忘记、置顶、搜索、损坏行和并发追加。
- Vite 预览中的 ego-browser：「更改」显示文件和 hunk 控件，「暂存选中」显示提示；「提交」显示暂存和临时索引模式；「审查」显示目标选择；「源代码管理」显示详情、检查和新的「编辑」表单；「代理」显示运行和定义；设置显示「模型和角色」「用量与花费」「记忆」。
- 真实 bridge 加载只验证命令列表。审查、代理、记忆、LSP 和 DAP 没有发起模型调用。
- Release workflow `49264832503`：第一次 macOS 作业在排队时被取消；`gh run rerun --failed` 完成 macOS、Linux 和 verify。23 个资产已上传，`SHA256SUMS` 覆盖 archive，没有 delta 文件。arm64 DMG 为 40,736,256 字节；amd64 DMG 为 46,287,360 字节。
- Release `v0.0.30` 已发布为 latest，发布时间为 2026-12-14T10:53:06Z。

## 0.0.29 检查

- `bun run check`：通过（Go 格式化、构建、vet、测试、前端检查、bridge 测试、Vitest 34、前端和文档构建）。
- `internal/bridge`：37 个测试。覆盖规则优先级、路径和命令通配符、已保存的授权、读取检查、解释器代码、脚本文件、重定向和可写的计划文件。
- `internal/permissions`：7 个测试。覆盖有效和无效规则、重复规则、限制，以及从 JSONL 文件读取授权。
- `internal/app`：`TestClearPermissionGrants` 删除文件，`TestSetPreferencesValidatesRules` 拒绝错误行。
- ego-browser 中的「设置 > 审批」：策略行、规则字段和已保存的授权列表正常显示。清除授权后列表消失并显示提示。
- 桌面应用：「设置 > 审批」在选择 PiS 后显示规则字段。开发版报告 0.0.28；发布构建报告 0.0.29。
- Release workflow `49239610588` 通过。`v0.0.29` 有 23 个资产，没有 delta 文件。`SHA256SUMS` 覆盖每个 archive。arm64 DMG 为 40,483,840 字节。
- Release `v0.0.29` 已发布为 latest。发布时间为 2026-12-14T08:14:55Z。

## 0.0.20 检查

- `bun run check`：通过（Go 格式、构建、vet、测试、前端检查、bridge 测试、Vitest 32、前端和文档构建）。
- `TestRevertRestoresBothSidesOfRename` 暂存一次重命名并修改文件，还原新路径后断言旧路径恢复且内容等于 HEAD。去掉修复后该测试失败（`old path was not restored`）。
- `TestReadStderrKeepsDrainingAfterAnOversizedLine` 先送一条 2 MB 的行再送一条普通行，断言尾部保留第二条。去掉修复后尾部为空，因为 Scanner 已停止。
- 在 ego-browser 中把 mock 对话设为 `truncated: true`，对话在消息下方显示截断提示。之后恢复了 mock，无差异。
- Release workflow `46566910451` 通过。`v0.0.20` 有 23 个资产，没有 delta 文件。arm64 DMG 为 7,294,464 字节。
- Release `v0.0.20` 已发布为 latest。
- 从 0.0.19 更新：未测试。此环境没有已安装的旧版本。

## 0.0.19 检查

- `bun run check`：通过（Go 格式、构建、vet、测试、前端检查、bridge 测试、Vitest 33、前端和文档构建）。
- `bun test internal/bridge/bridge.test.ts`：20 项通过。用例覆盖拒绝 `sed`、`find -fprint`/`-fls`/`-fprintf`、PowerShell 的 `&&`、`&`、`;` 链、`git -c`/`--config-env`、分支创建/重命名/复制、仍允许的 `git branch` 列表，以及目标命令的设置、清除和 `pis:goal` 恢复。
- 每个绕过都先在加载后的 bridge 上以 `PIS_GUARD=off` 复现，修复后确认被拦截。修复前 `sed -n '/a/w out.txt' f` 和 `sed 's/a/touch x/e' f` 确实写入并执行了命令。
- `internal/guard`：9 项测试。`Detected` 能识别 `pi-permission-system`、`@juicesharp/rpiv-permissions`、`pi-sandbox`、`pi-agent-sandbox` 和 `pi-deltabox`；分支包去重；未安装时返回空切片而非 nil。
- 目标检测：5 项测试。`GoalPackages` 读取用户与受信任项目的设置和 `node_modules`，忽略无关的 `pi-goal-*` 名称，返回空数组而非 nil。
- 真实包：`pi-goal-x` 0.36.1 和 `pi-codex-goal` 0.7.14。命令列表中有 `/goal` 和 `/create-goal`。应用插入对应命令。
- 冲突：两个包同时加载时 pi 退出。它报告 `Tool "get_goal" conflicts with .../pi-codex-goal`。「设置 > 目标」显示警告。
- 真实机器：`guard.Detected(~/.pi/agent)` 只返回 `cc-safety-net`，与 `settings.json` 一致。
- 在 ego-browser 中打开「设置 > 审批」，列出 PiS 内置、每个检测到的审批扩展和「全部允许」，每项带状态标记和文档按钮。计划模式列出内置模式、pi-plan-mode 和 Plannotator，未安装项禁用。沙箱列出 PiS 边界、每个检测到的沙箱扩展和「不启用沙箱」。
- 「设置 > 目标」列出 PiS 内置、pi-goal-x、pi-codex-goal 和「关闭」。输入框弹层可以设置目标，目标显示在输入区上方，并可清除。
- 在 ego-browser 中打开对话，删除无用的 UI 组件后消息、气泡、工具和 diff 卡片均正常显示。
- `powershell` 调用显示在 shell 卡片上，目标为命令。
- Release workflow `46564290120` 通过。`v0.0.19` 有 23 个资产，没有 delta 文件。arm64 DMG 为 7,292,928 字节。
- Release `v0.0.19` 已发布为 latest。
- 从 0.0.18 更新：未测试。此环境没有已安装的旧版本。

## 0.0.18 检查

- `bun run check`：通过（Go 格式、构建、vet、测试、前端检查、bridge 测试、Vitest 29、前端和文档构建）。
- `bun test internal/bridge/bridge.test.ts`：14 项通过，覆盖计划模式允许列表 shell、引号内操作符、写入类参数、git 子命令、PowerShell cmdlet、单一计划文件、完成工具和工具激活。
- 用 40 条命令探测检查器，发现真实绕过（`fd --exec`、`tree -o`、`git grep -O`、`git remote add`、`sed -i`/`--in-place`、`sort -o`、`date -s`、`git log --output`、`git branch -D`）和误报（`grep "a > b"`、`git stash list`）；均已修复并有测试覆盖。
- 按 pi 的 `execute(toolCallId, params, …)` 验证 `plan_mode_complete`：有计划时返回 `terminate`，空计划被拒绝，计划模式开启后仍留在活动工具集中。
- 在 mock 中注入假的 plannotator + pi-plan-mode，「设置 > 计划模式」列出二者，且「计划」按钮插入 `/plannotator-plan-mode`。真实桌面窗口在本机未找到计划扩展，回退到内置模式，与 `~/.pi/agent/settings.json` 一致。
- 计划完成后出现批准对话框；取消后即使有新的 store 事件也不再弹出。
- Release workflow `46442599135` 通过。`v0.0.18` 草稿有 23 个资产，没有 delta 文件。arm64 DMG 为 7,293,440 字节。
- Release `v0.0.18` 已发布为 latest。
- 从 0.0.17 更新：未测试。此环境没有已安装的旧版本。

## 0.0.17 检查

- `bun run check`：通过（Go 格式、构建、vet、测试、前端检查、bridge 测试、Vitest 29、前端和文档构建）。
- 17033 端口的浏览器预览：悬停项目显示「新对话 / 选择对话 / 移除项目」；移除对话框显示项目名；选择模式只勾选一个项目的对话；搜索框、「项目」标题和项目行的左右边缘一致。
- 键盘：从项目名按 Tab 可到达「新对话」按钮，操作组通过 `focus-within` 显示。
- 预览设置：「添加技能路径」「添加扩展路径」「添加包」按钮高度均为 32 px，与输入框等高。
- 从 `bun run dev` 启动的真实桌面应用使用 17033 端口：侧边栏布局一致；`PIS_OPEN` 打开的临时项目正常显示。
- `go test ./internal/app ./internal/gitx ./internal/sessions`：通过，包括 Git 子目录 diff 与还原、搜索字节预算、超过 4 MB 标题扫描上限的重命名。
- Release workflow `46400445159` 通过。`v0.0.17` 草稿有 23 个资产，没有 delta 文件。arm64 DMG 为 7,286,784 字节。
- Release `v0.0.17` 已发布为 latest。`publishedAt` 为 2026-11-30T10:36:37Z。
- 从 0.0.16 更新：未测试。此环境没有已安装的旧版本。

## 0.0.16 检查

- `bun run check`：通过（Go 格式、构建、vet、测试、前端检查、bridge 测试、Vitest 29、前端和文档构建）。
- 17033 端口的浏览器预览使用 5,000 条模拟会话树：DOM 中同时只有 24–25 行，滚动高度为 220,082 px，可滚动到叶子，当前标记在最后一行。深层缩进停在 200 px。
- 从 `bun run dev` 启动的真实桌面应用使用 17033 端口：打开真实会话，并用 `⌘⇧T` 打开会话树对话框；行正常显示。
- Release workflow `46369157933` 通过。`v0.0.16` 草稿有 23 个资产，没有 delta 文件。arm64 DMG 为 7,288,320 字节。
- Release `v0.0.16` 已发布为 latest。`publishedAt` 为 2026-11-30T06:57:15Z。
- 从 0.0.15 更新：未测试。此环境没有已安装的旧版本。

## 0.0.15 检查

- `bun run check`：通过（Go 格式、构建、vet、测试、前端检查、bridge 测试、Vitest 29、前端和文档构建）。
- `go test ./internal/...`：通过，包括受信 `sessionDir`、信任路径规范化和会话列表扫描上限。
- `bun run test:bridge`：6 项通过，包括长格式 `git clean --force`。
- 17033 端口的浏览器预览：右侧面板打开，刷新提示使用共享 Tooltip，新端口正常提供应用。
- 从 `bun run dev` 启动的真实桌面应用使用 17033 端口，并加载 pi 配置对话框和项目树。
- Release workflow `46344691505` 通过。`v0.0.15` 草稿有 23 个资产，没有 delta 文件。arm64 DMG 为 7,287,808 字节。
- Release `v0.0.15` 已发布为 latest。`publishedAt` 为 2026-11-30T03:10:12Z。
- 从 0.0.14 更新：未测试。此环境没有已安装的旧版本。

## 0.0.14 检查

- `bun run check`：通过（Go 格式、构建、vet、测试、前端检查、bridge 测试、Vitest 28、前端和文档构建）。
- 使用全新 home 目录的真实桌面应用：未打开项目，「管理 MCP 服务器…」显示用户级服务器，可添加用户级服务器，并隐藏「项目本地」选项。
- 使用 `PIS_OPEN_SESSION` 的真实桌面应用：只打开深链指定的会话；「上次会话」恢复不会额外打开会话。
- 浏览器预览：命令面板的下一次输入会清空旧会话命中；防抖期间按 Enter 时面板保持打开。
- Release workflow `46336274612` 通过。`v0.0.14` 草稿有 23 个资产，没有 delta 文件。arm64 DMG 为 7,286,784 字节。
- Release `v0.0.14` 已发布为 latest。`publishedAt` 为 2026-11-30T01:47:45Z。
- 从 0.0.13 更新：未测试。此环境没有已安装的旧版本。

## 0.0.13 检查

- `bun run check`：通过（Go 格式、构建、vet、测试、前端检查、bridge 测试、Vitest 28、前端和文档构建）。
- `go test -race ./internal/settings/ ./internal/agent/`：通过。
- `TestUpdateBacksUpCorruptFile` 验证新设置写入前，原始字节保存在 `settings.json.corrupt-*`。
- `TestCloseAndShutdownBeforeProcessStarts` 验证 Close 和 Shutdown 会忽略尚未发布进程的会话。
- 仅附件发送已在浏览器预览和真实桌面应用中检查：附加 `notes.txt`，不输入提示词，发送后看到 `<file>` 消息和 pi 回复。
- Release workflow `46272401972` 通过。`v0.0.13` 草稿有 23 个资产，没有 delta 文件。arm64 DMG 为 7,287,808 字节。
- Release `v0.0.13` 已发布为 latest。`publishedAt` 为 2026-11-29T14:28:54Z。
- 从 0.0.12 更新：未测试。此环境没有已安装的旧版本。

## 0.0.12 检查

- `bun run check`：通过（Go 格式、构建、vet、测试、前端检查、bridge 测试、Vitest、前端和文档构建）。
- 浏览器预览（`bun run dev:web` + ego-browser）：侧边栏树、搜索、提示、外观/通知拆分、从 pi 加载的登录提供商、没有空白的字段搜索、技能搜索与 skills.sh、列表上方的扩展和包表单、MCP 文档链接，以及 10 px 上下文徽标和悬停样式。
- 真实桌面应用（`bun run dev`）：打开真实会话，检查侧边栏树和搜索、设置分区、提供商和模型弹窗、「模型和提供商」登录入口、技能、扩展、包、MCP 文档和上下文徽标。
- Release workflow `45999293301` 通过。`v0.0.12` 草稿有 23 个资产：六个平台 archive、`SHA256SUMS`、六个更新 manifest、安装脚本和 macOS/Windows 安装器。没有 delta 文件。arm64 DMG 为 7,286,784 字节。
- Release `v0.0.12` 已发布为 latest。`publishedAt` 为 2026-11-27T12:37:53Z。
- 从 0.0.11 更新：未测试。此环境没有已安装的旧版本。

## 0.0.11 检查

- `bun run check`：通过（Go 格式、构建、vet、测试、前端检查、bridge 测试、Vitest 27、前端和文档构建）。
- 真实桌面应用：从源码启动；已加载会话显示上下文百分比和会话区改动。上下文面板与压缩操作在浏览器预览中检查。
- Release workflow `45981606508` 通过。`v0.0.11` 草稿有 23 个资产：六个架构产物、`SHA256SUMS`、六个更新 manifest、安装脚本和 macOS/Windows archive。没有 delta 文件。
- Release `v0.0.11` 已发布为 latest。`publishedAt` 为 2026-11-27T10:34:29Z。
- 从 0.0.10 更新及 Windows/Linux 运行时安装：跳过。此环境没有安装旧版本或测试机。

## 0.0.10 检查

- `bun run check`：通过（Go 格式、构建、vet、测试、前端检查、bridge 测试、Vitest、前端和文档构建）。
- Mock Web UI：设置分区与搜索、按提供商过滤的模型选择器、Select/Combobox/Checkbox、窄顶栏、工具输出折叠。
- Release `v0.0.10` 已发布为 latest；发布脚本校验了各平台资产和 `SHA256SUMS`。
- 从 0.0.9 更新：跳过。此环境没有安装旧版本。

## CI

`.github/workflows/ci.yml` 运行：

- Go 格式、构建、vet、测试。
- 六个目标的交叉编译。
- 前端格式、lint、类型检查、bridge 测试、Vitest、构建。
- 文档站构建。
- macOS 应用打包。

`.github/workflows/release.yml` 运行发布流程。它不会自动发布 draft。

## 已知缺口

- Windows 和 Linux 没有完整的运行时 QA。
- 打包后的 WKWebView 没有自动化界面测试。
- 更新安装路径需要手工验证。
- 组件级 DOM 测试尚未建立。

发现缺口时，在 pull request 和发布检查清单中记录检查范围和结果。

## 相关文档

- [本地开发](./development.zh.md)
- [架构与数据流](./architecture.zh.md)
- [功能实现](./features.zh.md)
- [发布](./release.zh.md)

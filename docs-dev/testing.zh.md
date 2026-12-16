# 测试

[English](testing.md) | 简体中文

PiS 有五层测试：前端单元测试、bridge 测试、Go 测试、真实 pi 测试和手工 QA。

提交或发布前运行完整检查：

```sh
bun run check
```

单独运行：

```sh
bun run test
bun run test:bridge
bun run check:web
bun run check:i18n
bun run check:docs
go test ./internal/...
go run . --self-check
```

## 测试分层

| 层 | 命令 | 覆盖范围 |
|---|---|---|
| 前端单元 | `bun run test` | 对话状态、转录、差异、审查解析、i18n、问题、待办、子代理、焦点环、会话选择、快捷键、Vim |
| bridge | `bun run test:bridge` | 审批策略、规则和授权、计划模式、路径、目标、界面控制、审查、记忆、代理工具、LSP、DAP、工作流、结构化编辑、压缩包、SQLite |
| Go 单元 | `go test ./internal/...` | 服务、设置、仓库设置、会话操作、配置、Git、代码托管、guard、权限、沙箱、记忆、代理、登录、进程、文件格式、包目录、Vibe、安全扫描、协作、诊断、会话索引 |
| 运行时自检 | `go run . --self-check` | 不打开窗口检查设置、bridge、会话索引、安全扫描、协作和诊断 |
| 真实 pi | `PIS_INTEGRATION=1 ...` | RPC 启动、bridge 加载、状态、会话读取 |
| 手工 QA | `bun run dev` | 界面、工具、审批、布局和跨平台行为 |

`bun run check` 运行 `scripts/check.sh`：

1. 检查已跟踪 Go 文件的 `gofmt`。
2. Go 构建、vet 和测试，排除 `node_modules` 中的包。
3. 翻译键覆盖率和过期条目检查（`bun run check:i18n`）。
4. Vite+ 格式、lint 和类型检查（`bun run check:web`）。
5. `bun run test:bridge`，运行 `internal/bridge` 下的全部测试文件。
6. 前端 Vitest。
7. 生产前端构建。
8. 相对和站点绝对 Markdown 链接及锚点检查（`bun run check:docs`）。
9. 用户文档构建。

## 前端单元测试

配置是 `frontend/vitest.config.ts`，环境是 jsdom。测试文件在 `frontend/src/**/*.test.ts`：

- `store/chat.test.ts`：发送失败后恢复草稿、启动中关闭、关闭后迟到事件、对话框关闭。
- `lib/transcript.test.ts`：工具配对、孤立工具结果、实时块、压缩、扩展消息。
- `lib/diff.test.ts`：差异拆分、hunk 选择、hunk 标签和统计。
- `lib/review.test.ts`：结论和问题解析。
- `lib/i18n.test.ts`：翻译回退和插值。
- `lib/questions.test.ts`：问题解析和答案匹配。
- `lib/todos.test.ts`：待办状态提取。
- `lib/subagents.test.ts`：子代理调用和结果配对。
- `lib/session-selection.test.ts`：清理批量删除选择。
- `lib/focus-ring.test.ts`：`.tsx` 中焦点可见轮廓类不与 `outline-none` 同用。
- `lib/keybindings.test.ts` 和 `lib/vim.test.ts`：快捷键匹配和输入框 Vim 模式。

在行为边界测试，模拟 IPC，覆盖失败路径和数据丢失路径。项目没有组件 DOM 测试框架；交互较多的界面用浏览器手工检查。

## bridge 测试

`internal/bridge/bridge.test.ts` 使用 Bun 和模拟的 `ExtensionAPI`，不加载真实 pi。覆盖：

- 破坏性 shell、敏感和受保护读取、工作区外路径、内联解释器代码、脚本文件、命令替换、破坏性 `find`/`fd` 和重定向。
- 规则和授权：deny > ask > allow、shell 和路径匹配、不区分大小写匹配、已保存授权。
- 计划模式：允许的只读 shell、阻止修改、可写计划文件、计划完成。
- 目标状态、目标预算和完成检查、循环、Prewalk、顾问、流规则、压缩和交接。
- 电脑和浏览器控制工具、审查模式、记忆工具和 `pis_agent` 工具。
- 结构化编辑工具：冲突块、notebook 单元格、AST 编辑、压缩包成员和只读 SQLite。

`internal/bridge/lsp.test.ts` 和 `dap.test.ts` 使用模拟语言服务器和调试适配器。`bun run test:bridge` 和主 bridge 测试一起运行它们。

## Go 测试

```sh
go test ./internal/...
```

按包覆盖：

- `agent`：增量合并、记录限制、stderr 排空、每次运行的费用上限、按文件复用会话、角色、用量账本、额外根目录、仓库配置信任和已检测 guard 策略。
- `agents`：定义存储和校验、处理器 token 检查、运行结算和进程关闭。
- `app`：项目路径规范化、最近项目去重、信任存储、偏好校验、规则和授权处理、外部 URL 协议、查找重试、guard 策略、会话操作、计划、配置、诊断、仓库设置信任和相对根目录、声明包模式以及安全 API。
- `auth`：pty 输入、输出、UTF-8 处理和退出。
- `bridge`：带版本的扩展文件和源码检查。
- `collab`：录制元数据、回放步骤、带令牌页面和回环或网络分享。
- `files`：文件排序、符号链接边界、FIFO 拒绝，以及媒体、PDF、Office、压缩包、SQLite 和网页预览。
- `forge`：模拟 `gh` 和 `glab`，覆盖检测、列表、详情、检查、差异、检出、创建、更新和错误。
- `gitx`：状态、重命名统计、差异、还原、字面路径、工作树生命周期、暂存、hunk 补丁、审查目标、临时索引提交。
- `guard`：审批、计划、目标和界面控制包检测，以及声明工具检测和冲突禁用。
- `jsonx`：JSONC 解析和普通文件检查。
- `mcp`：合并、覆盖、添加、启用、删除、保留未知字段、拒绝重名。
- `memory`：添加、更新、忘记、置顶、搜索、格式错误行、残缺尾行、并发添加。
- `permissions`：规则解析、限制、授权文件。
- `piconf`：读取、密钥隐藏、原子写入、保留未知字段、技能发现、拒绝写入损坏文件、npm 目录搜索、pi 包命令参数和登录状态解析。
- `piinfo`：版本解析、支持范围、查找顺序。
- `sandbox`：macOS 配置规则，在项目内外用真实 `/bin/sh` 写入，以及 Linux bubblewrap 参数构造。
- `security`：本地扫描模式、范围边界、保存结果、忽略元数据，以及 JSON、SARIF 与 Markdown 导出。
- `sessions`：活动分支、排除嵌套子代理、最新窗口搜索、读取预算、分页、持久索引、摘要缓存刷新、打包、解包、脱敏、导入和收集。
- `settings`：默认值、损坏文件备份、迁移、校验、角色、预设、费用、schema 版本 7 清理信任决定、版本 8 工作流设置、版本 9 首次启动标记、流规则校验、快捷键校验，以及阻止未信任安全字段的仓库配置合并。
- `shellpath`：登录 shell PATH 查找。
- `trust`：资源检测、仓库配置信任要求、祖先 `.agents/skills`、排除用户全局技能、pi 信任记录、资源集合变化后重新询问。
- `vibe`：worker 范围、并行提示启动、审查、追问失败状态、淘汰清理、停止和会话清理。

Git 测试需要本机有 `git`，缺失时跳过。沙箱测试使用系统启动器，缺少时跳过。

## 真实 pi 测试

启动并检查真实 pi：

```sh
PIS_INTEGRATION=1 go test ./internal/agent -run TestStartAndInspectRealPi
```

测试启动真实 pi 进程，读取状态和命令，然后关闭会话。不发送提示，不调用模型。

加载内置 bridge：

```sh
PIS_INTEGRATION=1 go test ./internal/agent -run TestStartWithBundledBridge
```

读取真实会话：

```sh
PIS_SESSION_FILE=/path/to/session.jsonl go test ./internal/sessions -run TestReadRealSession -v
PIS_WORKSPACE=/path/to/project go test ./internal/sessions -run TestListRealWorkspace -v
```

这些测试只读取文件，不修改会话。

## 手工 QA

使用真实 pi 和可丢弃的项目。检查：

- 安装、首次启动、pi 查找和版本警告。损坏或不支持的已装 pi 回退到内置副本。Use path、Use built-in 和 Check 正常工作。
- 提供方登录和正常发送。
- 新建、恢复、重命名、分叉、克隆和会话树。长会话树只渲染可见行。
- 流式文本、思考行、代码、Mermaid、数学和图片。
- 工具卡片：shell、读取、编辑、写入、grep、find、ls、待办、子代理、问题卡片，以及 shell 卡片上的 `powershell`。
- 审批：允许一次、会话允许、总是允许、拒绝。规则保存、解析错误显示、已保存授权列出和清除。
- 计划模式：只读 shell 可运行，重定向和内联解释器被拒绝，只有计划文件可写，计划完成后出现审批。目标设置、显示和清除。
- 信任：拒绝、允许和重启。自定义 UI 无法显示时明确回退为文本。
- 更改：差异、复制补丁、还原、文件和 hunk 暂存、丢弃、提交暂存或选中文件，以及审查目标。
- 源代码管理：列出 PR/MR 和议题、详情、检查、检出、创建和编辑。
- 设置：所有分区可搜索和打开；组合框可过滤；外观和通知分区分开；pi、模型、技能、扩展、包和 MCP 在用户操作后写入，不显示已存密钥。
- 设置 → 计划模式、目标、审批、沙箱、电脑控制和浏览器控制列出各来源，带有徽标、文档链接和禁用的未安装行。检测到的声明工具包可以选择。沙箱开启前询问，新对话在 `sandbox-exec` 下运行。
- 设置 → Prewalk、顾问、语音、压缩、流规则、快捷键和配置可以保存并重新读取。无效的流规则模式和快捷键会显示错误。Vim 模式在输入框中生效。webview 支持 Web Speech API 时，听写和朗读回复可用。
- 计划审查：编辑计划、添加评论、选择执行模型并开始。会话操作：安排提示、打包、脱敏、导入和归档旧会话。配置：切换活动配置并新建会话。
- 文件：预览 PDF、Office、压缩包、SQLite、图片、视频和网页。结构化工具：编辑 notebook、解决冲突、AST 预览和应用、读取压缩包、查询 SQLite。
- 代理：定义、并行启动、查看输出、引导、停止。记忆：添加、搜索、置顶、编辑、忘记。模型和角色与用量和花费页面按说明工作。
- 工作树：创建、打开、删除、脏工作树删除确认。
- 侧边栏树、搜索、项目操作、批量删除到废纸篓和键盘焦点。
- 输入框：只有附件的发送、上下文面板、流式期间引导。
- 设置语言跟随或覆盖系统；原生扩展控件开启前询问；自定义 UI 请求明确显示文本降级；原生菜单跟随中文模式。
- Vibe 团队：启动 2 到 8 个 worker，读取审查结果，向一个 worker 追问并停止运行。确认 worker 没有审批提示。
- 多根目录工作区和仓库设置：保存 `.pis/settings.json`，显示生效值和来源，项目未信任时显示警告，添加相对和绝对根目录，并确认打开的未沙箱会话看到新根目录，而沙箱会话保持启动时的根目录。确认仓库主题、语言和发送键覆盖应用到当前工作区和原生菜单。
- 安全扫描：运行工作区扫描和文件扫描，忽略一条结果，并确认范围、文件数和截断状态仍然显示。导出 JSON、SARIF 和 Markdown。诊断：复制报告并保存 zip；确认日志已脱敏。
- 实时协作：录制和回放会话，在回环地址分享，复制令牌 URL，打开页面并停止分享。
- 首次启动清单：显示项目和登录步骤，登录后更新，重启后保持关闭。
- 设置 → 仓库设置、Vibe 团队、实时协作、安全扫描、诊断和平台沙箱状态显示预期值。Linux 安装 `bwrap` 时沙箱使用它。
- 侧边栏分页在滚动时加载更多对话；搜索通过会话索引在重启后仍可用。
- 会话运行时退出确认。更新检查和 Gatekeeper 流程。

## 浏览器检查

只改前端时，运行 `bun run dev:web`：

1. 设置中的文本和输入框，包括固定的对话框高度。
2. 代码字号影响 Markdown 代码、差异、工具输出和预览。
3. 界面缩放后对话框仍在窗口内。
4. 关闭 Send on Enter 时，Enter 换行，`⌘Enter` 发送。
5. 每种配色的明暗模式；焦点环可见；文本对比度 4.5:1。
6. 900 px 及以下侧边栏覆盖并带遮罩；1100 px 及以下右侧面板变为抽屉。
7. 中文界面没有明显的英文残留。
8. 复选框与多行标签的第一行对齐。对话框主体滚动时，底部操作保持可见。

浏览器模式使用模拟数据，不替代真实 pi 测试。

## 发布验证

每次发布时，在这里和发布检查清单中记录完整检查结果和跳过的检查。旧记录保留在 Git 历史中。

### 0.0.38（2026-12-16）

- `bun run check`：通过。Go 格式、构建、vet 和测试；翻译覆盖率检查 105 个文件；Vite+ 检查 136 个格式文件和 124 个 lint 文件；bridge 6 个文件 116 项测试；Vitest 12 个文件 59 项测试；68 个文件中的 481 个本地链接；前端和文档构建（38 页）。
- 本次发布没有新增单元测试，只改动界面显示。用 `bun run dev:web` 和 ego-browser 检查了设置、对话框和输入框 Goal 弹层中的复选框行、主按钮颜色、对话框底部操作、流规则行和分组标签。模拟预览中没有 `PlanReviewDialog` 的触发入口。类型检查和构建通过。
- 发布工作流 `49710752973`：所有任务通过（draft、quality、macOS、Linux、Windows、verify）。`v0.0.38` 已发布且为最新版本，有 23 个资源，无增量文件。`ee0d7a4` 的 CI 工作流 `49710203675` 和 `d0efe08` 的 CI 工作流 `49710747780` 通过。
- 手动桌面检查：未运行；这次改动只涉及布局，已用 `bun run dev:web` 覆盖浏览器检查。
- 从 0.0.37 升级、手动 Windows/Linux 桌面检查和打包桌面检查：跳过。没有旧版安装环境或测试机。

### 0.0.37（2026-12-16）

- `bun run check`：通过。Go 格式、构建、vet 和测试；翻译覆盖率检查 105 个文件；Vite+ 检查 136 个格式文件和 124 个 lint 文件；bridge 6 个文件 116 项测试；Vitest 12 个文件 59 项测试；68 个文件中的 481 个本地链接；前端和文档构建（38 页）。
- 新测试覆盖 bridge 关闭和计划模式防护、DAP 信任和启动校验、LSP 自定义映射和重启、记忆提示顺序和残缺尾行、归档和 SQL 边界、网页输出上限，以及目标、循环、Prewalk、顾问和流规则行为。
- 发布工作流 `49701243051`：所有任务通过（draft、quality、macOS、Linux、Windows、verify）。`v0.0.37` 已发布且为最新版本，有 23 个资源，无增量文件。`bfb7fd6` 的 CI 工作流 `49701238518` 通过。
- 手动桌面检查：未运行；没有界面变化。文档构建和前端测试通过。
- 从 0.0.36 升级、手动 Windows/Linux 桌面检查和打包桌面检查：跳过。没有旧版安装环境或测试机。

### 0.0.36（2026-12-16）

- `bun run check`：通过。Go 格式、构建、vet 和测试；翻译覆盖率检查 105 个文件；Vite+ 检查 135 个格式文件和 123 个 lint 文件；bridge 5 个文件 91 项测试；Vitest 12 个文件 59 项测试；68 个文件中的 481 个本地链接；前端和文档构建（38 页）。
- 新测试覆盖审查元数据默认值、Codex 多行 MCP 字符串、诊断凭据脱敏、内嵌 bridge 导入、guard 和沙箱检测、符号链接项目设置拒绝，以及重载的安全扫描元数据。
- 发布工作流 `49684985173`：所有任务通过（draft、quality、macOS、Linux、Windows、verify）。`v0.0.36` 已发布且为最新版本，有 23 个资源，无增量文件。
- 手动检查：`bun run dev:web` 打开设置、工作树和代理页面；字段标签关联控件，代理费用输入框接受中间小数文本，布局正常显示。`bun run dev` 使用新的前端构建打开 PiS 窗口。未在桌面窗口点击设置对话框；模拟网页预览覆盖了该检查。
- 从 0.0.35 升级、手动 Windows/Linux 桌面检查和打包桌面检查：跳过。没有旧版安装环境或测试机。

### 0.0.35（2026-12-16）

- `bun run check`：通过。Go 格式、构建、vet 和测试；翻译覆盖率检查 105 个文件；Vite+ 检查 135 个格式文件和 123 个 lint 文件；bridge 5 个文件 91 项测试；Vitest 12 个文件 58 项测试；68 个文件中的 481 个本地链接；前端和文档构建（38 页）。
- 新测试覆盖子代理网页工具和工作树清理、Codex MCP 导入字段和字面值转义、仓库设置、安全扫描、会话操作、MCP 登录和重载、扩展切换和配置导入。
- 发布工作流 `49572702259`：所有任务通过（draft、quality、macOS、Linux、Windows、verify）。`v0.0.35` 已发布且为最新版本，有 23 个资源，无增量文件。
- 计划审查的新会话模型回退：类型检查和构建通过。没有进行真实桌面点击检查，因为该流程需要完整计划和模型调用。
- 从 0.0.34 升级、手动 Windows/Linux 桌面检查和打包桌面检查：跳过。没有旧版安装环境或测试机。

### 0.0.34（2026-12-15）

- `bun run check`：通过。Go 格式、构建、vet 和测试；Vite+ 检查 134 个格式文件和 122 个 lint 文件；翻译覆盖率和 480 个文档链接；bridge 5 个文件 89 项测试；Vitest 12 个文件 58 项测试；前端和文档构建（38 页）。
- 新测试覆盖 Vibe worker 和追问、仓库设置信任和根目录、安全扫描和报告、诊断包脱敏、协作录制和分享鉴权、会话分页和索引缓存上限、声明工具的包模式、登录状态和会话搜索读取预算。
- 发布工作流 `49489844482`：所有任务通过（draft、quality、macOS、Windows、Linux、verify）。`v0.0.34` 已发布且为最新版本，有 23 个资源，无增量文件。
- 从 0.0.33 升级、手动 Windows/Linux 桌面检查和打包桌面检查：跳过。没有旧版安装环境或测试机。

### 0.0.33（2026-12-15）

- `bun run check`：通过。Go 格式、构建、vet 和测试；Vite+ 检查 126 个格式文件和 114 个 lint 文件；bridge 5 个文件 89 项测试；Vitest 12 个文件 58 项测试；前端和文档构建（38 页）。
- 新测试覆盖发送失败后的提示恢复、保留草稿的程序化提示、失败会话清理、Vim 单词和整行删除行为，以及中文动态标签。项目信任祖先测试改用 `.pi/SYSTEM.md` 资源路径。
- 发布工作流 `49468152410`：所有任务通过（draft、quality、macOS、Windows、Linux、verify）。`v0.0.33` 已发布且为最新版本，有 23 个资源，无增量文件。
- 从 0.0.32 升级、Windows/Linux 运行检查和打包桌面检查：跳过。没有旧版安装环境或测试机。

### 0.0.32（2026-12-15）

- `bun run check`：通过。Go 格式、构建、vet 和测试；Vite+ 114 个文件；bridge 5 个文件 89 项测试；Vitest 12 个文件 53 项测试；前端和文档构建（38 页）。
- 新测试覆盖会话打包、解包、脱敏、导入、收集、计划、配置、版本 8 设置迁移、流规则和快捷键校验、流工具只搜索行为、工作流功能、结构化编辑工具、文件预览格式和包目录搜索。
- 发布工作流 `49459038944`：所有任务通过（draft、quality、macOS、Windows、Linux、verify）。`v0.0.32` 已发布且为最新版本，有 23 个资源，无增量文件。
- 从 0.0.31 升级、Windows/Linux 运行检查和打包桌面检查：跳过。没有旧版安装环境或测试机。

### 0.0.31（2026-12-15）

- `bun run check`：通过。Go 格式、构建、vet 和测试；Vite+ 111 个文件；bridge 46 项测试；Vitest 10 个文件 39 项测试；前端和文档构建（38 页）。
- 新测试覆盖 git 字面路径、费用上限重置、会话复用、guard 自动加载、规则大小写、搜索尾部、FIFO 拒绝、记忆追加、登录 UTF-8 和沙箱进程包裹。
- 发布工作流 `49443672190`：所有任务通过（draft、quality、macOS、Windows、Linux、verify）。`v0.0.31` 已发布且为最新版本，有 23 个资源，无增量文件。
- 从 0.0.30 升级、Windows/Linux 运行检查和打包桌面检查：跳过。没有旧版安装环境或测试机。

### 0.0.30（2026-12-14）

- `bun run check`：通过。bridge 42 项测试；Vitest 10 个文件 39 项测试；文档 38 页。
- `PIS_INTEGRATION=1 go test ./internal/agent -run TestStartWithBundledBridge`：通过。
- 发布工作流 `49264832503`：排队中的 macOS 任务重跑后通过。`v0.0.30` 已发布且为最新版本，有 23 个资源，无增量文件。
- 真实 bridge 加载只检查命令列表。审查、代理、记忆、LSP 和 DAP 未做模型调用。

## 性能检查

预算在 ADR-013 中。修改会话首次显示、会话列表扫描、命令面板搜索、流式更新或长会话内存与滚动时重新测量。预算不是自动测试。测量时记录数据大小、机器和系统、冷缓存或热缓存、命令和结果。

## CI

`.github/workflows/ci.yml` 运行：

- Go 格式、构建、vet 和测试。
- 翻译键覆盖率（包括过期条目）以及 Markdown 链接和锚点检查（包括站点绝对目标）。
- macOS、Windows 和 Linux 上的运行时自检（`go run . --self-check`）。
- 交叉编译六个目标（linux、windows、darwin；amd64 和 arm64）。
- 前端格式、lint、类型检查、bridge 测试、Vitest、前端构建和文档构建。
- macOS 的 arm64 和 amd64 应用包。

`.github/workflows/release.yml` 创建草稿发布、运行质量检查、构建所有平台资源并验证。它不发布草稿；`scripts/release.sh` 在验证后发布。

## 已知缺口

- Windows 和 Linux 有 CI 运行时自检，但缺少完整手动桌面 QA。
- 打包的 WKWebView 没有自动 UI 测试。
- `scripts/test-installed-update.sh` 检查本地已签名更新，但从上一个公开版本更新仍需要装有该版本的机器。
- 没有组件级 DOM 测试。
- PiS 以文本降级显示自定义扩展 UI；不渲染任意 `ctx.ui.custom()` 组件。

在 PR 和发布检查清单中记录缺口及其检查范围。

## 相关文档

- [本地开发](development.zh.md)
- [架构与数据流](architecture.zh.md)
- [功能实现](features.zh.md)
- [构建、签名与发布](release.zh.md)

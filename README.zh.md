[English](README.md) | 简体中文

<p align="center"><img src="resources/icon.png" alt="PiS 图标" width="120" height="120"></p>

默认图标使用白色背景。黑色背景版本见
[`resources/icon-dark.png`](resources/icon-dark.png)。

# PiS

PiS 是基于 [mygo](https://mygo.run)、以 [pi](https://pi.dev) 为引擎的桌面 Coding Agent。S 表示 strong。

![PiS 空状态](docs-user/public/images/empty.png)

PiS 是围绕 pi 的小型原生外壳，并提供完整的 Web UI。它通过 RPC 运行 pi。PiS 自带 pi 的独立包，所以新安装无需单独配置 pi 即可开始会话；模型、凭据、会话、技能、提示模板、包和扩展仍由 pi 保存。已装的兼容 pi 优先启动；内置副本作为后备。PiS 不安装第二套 agent runtime，默认也不保留第二份配置。可选的命名配置保存独立的 pi agent 目录。只有你在应用中明确操作后，PiS 才写入 pi 的 `settings.json`、`models.json` 和 `mcp.json`。明确导入和资源切换可以写入项目 `.pi` 文件。PiS 在解包、导入、脱敏或移到工作树时写新的会话文件；清除上下文时，pi 启动新的会话文件。

## 状态（2026-12-23）

V1 已完成，并针对 macOS arm64 打包验证。Release workflow 为 macOS、Windows 和 Linux 构建 amd64 与 arm64 产物。CI 在 macOS、Windows 和 Linux 上运行运行时自检。核心会话、流式 Markdown、扩展、审批、计划模式、审查、源代码管理、更改、模型角色、用量、代理、记忆、代码智能、MCP 配置、工作树、会话搜索、工作流功能、会话操作、多根目录工作区、安全扫描、诊断、协作和桌面外壳均可用。

当前公开版本是 **[0.0.48](https://github.com/ModyQyW/pis/releases/tag/v0.0.48)**。更新 feed 指向 `0.0.48`。Release 和更新 feed 公开。默认 macOS 构建使用 ad-hoc 签名，Gatekeeper 需要一次手动放行；配置签名 secret 后可以发布签名并公证的构建。默认语言是英文，设置中可切换中文。

验证证据见 [`docs-dev/testing.zh.md`](docs-dev/testing.zh.md)。项目历史见 [`docs-dev/history.zh.md`](docs-dev/history.zh.md)。

## 可用功能

- **真实 pi 会话**：新建、恢复、重命名、分叉、克隆、会话树导航、导出 HTML、删除到废纸篓，以及多个并发会话。
- **流式聊天**：Streamdown Markdown、GFM 表格、Shiki 代码、KaTeX 数学、Mermaid 图、CJK 换行、思考块（近似时长）、图片、工具卡片、实时 shell 输出、diff、压缩、重试、用量和费用。
- **工具卡片**：`bash`、`read`、`edit`、`write`、`grep`、`find`、`ls`、`todo`、`ask_user_question`、子代理，以及任意扩展工具（通用卡片）。长输出默认限制高度，并提供「展开全部」和「收起」。
- **输入框**：`@file` 搜索、pi 斜杠命令、图片粘贴和拖放、文本附件、按会话保存草稿、模型和思考级别选择器，以及设置中的文字和代码字体族、文字和代码字号、界面大小和发送键。
- **扩展**：现有 pi 扩展原样加载。RPC 对话框显示在内联坞中，状态和 widget 安静显示，扩展错误可见。内置 bridge 只以 `pis-*` 名称提供会话树、计划模式、目标、审查、具名代理、记忆、LSP 和 DAP 工具，以及可选 Smart 审批。
- **项目信任**：加载项目级 pi 资源前显示明确对话框。pi 自己的信任存储只读，不写入。
- **审批**：可选 Smart / Ask all / Allow all 策略，支持一次、会话内和已保存的授权，以及按工具的 allow/ask/deny 规则，不自动拒绝。检测到 `cc-safety-net`、`@gotgenes/pi-permission-system` 等审批 guard 时，PiS 的内置 guard 默认关闭，除非在设置中启用。`pi-sandbox`、`pi-agent-sandbox`、`pi-deltabox` 这类沙箱单独识别：它们限制访问范围，但不做审批，因此内置审批保持开启。`pi-web-access` 等包不是审批 guard。
- **计划模式**：只读探索和计划。常见修改类工具和 shell 命令会被阻止。它是工作流保护，不是沙箱。设置可以关闭计划模式。计划审查可以完善计划，也可以在当前上下文、压缩后或新会话中执行。
- **目标**：每个会话一个持续目标，保留在系统上下文中并显示在输入区上方。设置可选择内置目标、检测到的 `pi-goal-x` 或 `pi-codex-goal` 包，或关闭。两个包不能同时运行。内置目标可以有 token 预算、shell 完成检查、提示循环、ratchet 和 autoresearch 循环。
- **工作流**：预走（Prewalk）模型切换、顾问（Advisor）审查、带示例的流规则（Stream rules）、压缩阈值和中途检查、带焦点压缩、交接检查点、批量内容丢弃、带评论和执行模型选择的计划审查、语音听写和朗读、自定义快捷键，以及输入框 Vim 模式。设置可以选择预走、顾问、记忆和网页访问的外部包；所选包启用时，内置功能才会关闭。
- **会话操作和配置**：安排提示、打包、解包、脱敏、导入 Claude 或 Codex 会话、归档旧会话，以及保存独立 pi agent 目录的命名配置。可以置顶会话、清除上下文，或把会话移到新工作树。
- **Vibe 模式**：把一条提示交给 2 到 8 个并行、持久的 worker，查看输出审查结果，向任意 worker 追问，并停止运行。
- **实时协作**：录制实时会话并回放可读步骤，或在回环地址或本地网络中分享带令牌保护的只读查看页面。
- **多根目录工作区和仓库设置**：为一个会话添加额外根目录，把 `.pis/settings.json` 与用户设置合并，并显示每个生效值的来源。
- **安全扫描和诊断**：扫描项目或指定范围中的常见风险模式，可以用 review 模型审查工作区差异，忽略结果，导出 JSON、SARIF 或 Markdown，并保存包含脱敏日志和配置的诊断 zip。
- **首次启动设置清单**：在用户登录前显示打开项目和登录 pi 的步骤，并记住关闭状态。
- **读取格式和编辑工具**：预览图片、音频、视频、PDF 文本、Office 文本、压缩包条目、SQLite 表和公共网页。bridge 增加 notebook 单元格编辑、冲突解决、AST 编辑、压缩包读取和只读 SQLite 查询工具。代理可以获取公共页面、读取项目 PDF 和 Office 文档，并在开启网页访问后搜索网页。
- **更改与文件**：Git 分支和状态、逐文件统一 diff、复制 patch、文件和 hunk 暂存、hunk 丢弃、逐文件还原到 HEAD 并确认、提交暂存文件或用临时索引只提交选中文件、显示文件、文件列表和只读预览。
- **审查**：审查工作区、某次提交、某个分支以来的更改或 PR/MR 差异，审查时不改文件。问题带文件、行号、严重程度、优先级和置信度。bridge 丢弃噪声路径，审查卡片可以隐藏低置信度问题；结束时给出结论。提交对话框可以用 `commit` 角色起草提交消息。
- **源代码管理**：通过已登录的 `gh` 或 `glab` CLI 读取拉取/合并请求和议题，显示检查，检出 PR 分支，新建和编辑 PR，并启动审查。PiS 不保存 token。
- **模型角色、预设和用量**：为 default、plan、task、review 等角色指定模型和后备模型；保存模型选择器预设；限制单次运行费用；从本地账本读取今天的费用、token 和运行次数，以及 30 天历史。
- **具名代理**：定义指令、工具、模型、费用上限和工作树隔离；并行运行代理；查看输出、引导和停止；运行可以启动自己的代理。子会话和 Vibe worker 继承权限规则和受保护路径检查。
- **记忆**：可选本地笔记在会话开始时注入；可以在设置或提示中添加、搜索、置顶和忘记。设置还支持 `pi-hermes-memory`（推荐）和 `pi-memory`（不推荐，因为需要手动更新记忆）作为外部来源。
- **代码智能**：安装对应服务器或适配器后，提供 LSP 定义、引用、重命名、诊断，以及一个 DAP 调试工具。
- **电脑和浏览器控制**：检测 `@amaster.ai/pi-computer-use`、`@nredd/pi-computer-use`、`@amaster.ai/pi-browser-use`、`pi-browser-use` 和 `pi-browser-use-lite`。设置列出每个包并提供文档链接，还提供「允许电脑控制」和「允许浏览器控制」开关。Smart 审批在改变屏幕或浏览器的调用前询问；计划模式阻止这类调用，保持只读调用可用。
- **扩展目录**：在 npm registry 搜索 pi 包和技能，通过 pi 安装或移除包，并更新所有包。
- **pi 配置**：查看 pi 加载的默认值、自定义提供商和模型、技能、扩展、包和 MCP 服务器，并在配置变化时确认。可以修改启动默认值、兼容提供商及其模型、技能和扩展路径、包来源。可以启用或停用已发现的技能和扩展，并从 Claude、Codex 或 OpenCode 导入项目配置。设置包含六个分类，带分类强调条、分区信息提示、开关、预览卡片和跨分类搜索；提供商和模型字段可搜索，模型弹窗按提供商过滤。只有你保存时，写入才进入 pi 自己的文件；已保存的 API 密钥不会读回。
- **MCP 与工作树**：管理用户级和项目级 MCP 条目（添加、启用、删除、登录、测试、重载；高级字段留在 `mcp.json`），以及列出、创建、打开、移除和移入 Git 工作树。移除有未提交文件的工作树会被拒绝；强制移除需要第二次确认。
- **会话搜索和计划**：命令面板全文搜索会话分支；Plan 标签读取 pi 的 todo 状态，具名代理运行显示在 Agents 对话框中；`ask_user_question` 显示为内联卡片，并标出已选答案。
- **通知和语言**：后台运行结束时发送原生通知，设置中有测试按钮，界面支持英文和中文。
- **外观和文字**：八套色板带实时预览、主题卡片、语言选择、文字和代码字体族、文字和代码字号，以及界面缩放。未保存的 pi 可执行文件路径在离开分区或关闭设置前请求确认。
- **发布流程**：GitHub CI 覆盖 Go、前端、交叉构建和打包；版本化 Release workflow；可选签名和 notarization；mygo 更新窗口。设置可检查、下载、重启并应用更新，也可打开发布页面，还可设置检查间隔、自动下载和顶部重启按钮。更新来自公开 GitHub Releases。
- **提供商**：应用内 pty 终端运行 `pi auth login`。应用不保存或记录凭据。自定义提供商密钥通过「pi 配置」对话框写入 pi 的 `models.json`，不会返回界面。
- **原生外壳**：隐藏式 inset 标题栏、原生菜单、macOS 外观、运行中会话退出保护、单个小二进制。

更多截图：[聊天](docs-user/public/images/chat.png)、
[审批](docs-user/public/images/approval.png)、
[计划模式](docs-user/public/images/plan.png)、
[信任](docs-user/public/images/trust.png)、
[会话树](docs-user/public/images/session-tree.png)、
[diff](docs-user/public/images/diff.png)、
[登录](docs-user/public/images/login.png)、
[MCP](docs-user/public/images/mcp.png)、
[工作树](docs-user/public/images/worktrees.png)、
[中文聊天](docs-user/public/images/zh-chat.png)、
[中文设置](docs-user/public/images/zh-settings.png)。

## 要求

- macOS、Windows 和 Linux。CI 在三个系统上运行运行时自检。
- 构建需要 Go 1.27.3+ 和 Bun。
- 一个已登录的提供商。PiS 优先使用兼容的已装 pi；没有时使用内置副本。要固定使用其他 pi，在设置中填写路径；该 pi 必须满足 **>= 1.6 < 2**。
  使用 `pi auth login`（也可以在应用内运行）连接提供商。

PiS 内置 pi。arm64 DMG 约 41 MB，其中包含 pi。已装的兼容 pi 优先启动；内置副本作为后备。内置副本随 PiS 更新；`pi update` 不修改它。

## 从源码运行

```sh
bun install
bun run dev        # mygo dev：应用窗口 + Vite 热更新
```

开发时可用的环境变量：

| 变量                 | 作用                                        |
| -------------------- | ------------------------------------------- |
| `PIS_PI`             | 指定 pi 可执行文件                          |
| `PIS_OPEN`           | 启动时打开项目                              |
| `PIS_OPEN_SESSION`   | 启动时打开会话文件                          |
| `PIS_DEV_PROMPT`     | 深链接会话打开后发送一条 prompt             |
| `PIS_GUARD_OVERRIDE` | 为测试强制 `off`、`smart`、`ask` 或 `allow` |

## 构建

```sh
bun run build
open "build/darwin-arm64/PiS.app"
```

未设置 macOS 签名 secret 时，Release 构建使用 ad-hoc 签名，未 notarize。此时 macOS 可能需要“系统设置 → 隐私与安全性 → 仍要打开”。发布产物见 [GitHub Releases](https://github.com/ModyQyW/pis/releases)。签名和公证路径使用 `docs-dev/release.zh.md` 中记录的 `MACOS_SIGNING_*` 和 `MACOS_NOTARY_*` 仓库 secret。

## 验证

提交前先格式化，再运行完整门禁：

```sh
bun run format
./scripts/check.sh
```

`bun run format` 只做格式化：对模块包运行 `go fmt`，再运行 Vite+ 的 `vp fmt`。
`./scripts/check.sh` 运行 Go 格式、构建、vet、测试，翻译覆盖率检查，Vite+ 格式、lint、类型检查，bridge 和前端测试，前端构建，文档链接检查，以及中英文文档构建。`bun run check` 使用同一个门禁。`bun install` 会安装 Vite+ pre-commit hook，提交时运行 `./scripts/check.sh`。Vite+ 是项目依赖，不需要全局 `vp`。真实 pi 集成测试是可选：

```sh
PIS_INTEGRATION=1 go test ./internal/agent -run TestStartAndInspectRealPi
```

## 架构

```text
mygo 窗口（Go，系统 WebView）
  ├─ typed IPC 服务：Desktop、Agent、Sessions、Files、Git、Auth
  ├─ 每个打开会话一个 `pi --mode rpc` 进程
  ├─ 快速 session JSONL 读取，用于首屏
  ├─ 内置 `pis-bridge` pi 扩展（会话树、计划、目标、审批）
  └─ React 19 前端（Vite、Tailwind、Base UI/shadcn、
     Streamdown code/Mermaid 插件、TanStack Virtual）
```

决策和取舍见 [`docs-dev/decisions.zh.md`](docs-dev/decisions.zh.md)。当前架构见 [`docs-dev/architecture.zh.md`](docs-dev/architecture.zh.md)。

## 已知限制

- macOS arm64 已验证运行时；Windows 和 Linux 有 CI 运行时自检，但完整的手动桌面 QA 仍有限。
- PiS 不自动安装 pi。已装的兼容 pi 优先启动；内置副本作为后备。内置副本随 PiS 更新；`pi update` 不更新内置副本。外置 pi 必须是兼容版本（`>= 1.6 < 2`）。
- RPC 支持扩展对话框、状态和 widget，但不支持 `ctx.ui.custom()` TUI 组件或自定义编辑器/主题。部分扩展会降级或提供文本回退；PiS 不伪造。
- 自动更新使用 GitHub Releases 和 Ed25519 密钥。`0.0.1 → 0.0.2` 签名更新已验证。公开的 `0.0.4` manifest 和 `0.0.2 → 0.0.4` delta 已验证。现在不再发布 delta 文件，更新下载完整 archive。使用 `scripts/test-installed-update.sh` 执行本地已安装更新。签名并公证的 macOS 构建需要 Apple 签名 secret；没有 secret 时构建使用 ad-hoc 签名，Gatekeeper 需要一次“仍要打开”。
- 自定义扩展 UI 请求以明确的文本降级形式显示在对话框坞中。PiS 仍不渲染任意 `ctx.ui.custom()` 组件。
- Markdown 中的远程图片会自动加载。模型输出或导入的会话可能发起网络请求。链接仍然只有点击后才会打开。见 [`docs-dev/decisions.zh.md`](docs-dev/decisions.zh.md) 的 ADR-019。
- Smart 审批和计划模式是启发式规则，不是沙箱。需要真实边界时使用 OS、容器或 pi 自己的隔离。
- PiS 不记录哪些行由代理写入。部分提交前需要手动选择 hunk。
- 模型角色保存在 PiS 设置，不在 pi 设置中，因此 pi TUI 不共享这些角色。default、plan、task、review、smol、advisor 和 commit 已接入；vision 和 judge 已保存，供以后接入。
- 费用上限使用 pi 报告的费用。它不读取提供商套餐限制、重置时间或账号；账本从本次发布开始记录。
- 具名代理和 Vibe worker 关闭审批，因为子会话没有审批界面。它们继承 deny、ask 和受保护路径规则；其他风险调用需要 allow 规则或已保存授权。只对可信工作启动它们。
- 记忆是 PiS 数据目录中的明文 JSONL 文件。它在会话开始时进入提示，不加密。
- LSP 和 DAP 不内置。只有在安装了对应语言服务器或调试适配器时，工具才可用。DAP 支持启动、断点、继续、调用栈、变量和停止，不是完整 IDE 调试器。

## 文档

- **用户指南**：[`docs-user/en/`](docs-user/en/) 和 [`docs-user/zh/`](docs-user/zh/)，用 [Rspress](https://rspress.rs/) 构建，发布在 <https://pis.modyqyw.top>。内容覆盖安装、界面、项目、会话、输入框、更改、审批、模型、MCP、工作树、扩展、设置和故障排查。
- **开发文档**：[`docs-dev/`](docs-dev/)，从 [`docs-dev/README.zh.md`](docs-dev/README.zh.md) 开始。内容覆盖架构、功能实现、UX、本地开发、测试、发布、文档站、决策、陷阱和项目历史。主要指南有英文和中文版本。
- **更新日志**：[`CHANGELOG.md`](CHANGELOG.md) 和 [`CHANGELOG.zh.md`](CHANGELOG.zh.md)。

Rspress 源文件在 `docs-user/`。构建输出是 `docs-user-build/`，不进入 Git。

```sh
bun run docs:dev
bun run docs:build
bun run docs:preview
```

Cloudflare Pages 部署步骤见 [`docs-dev/docs-site.zh.md`](docs-dev/docs-site.zh.md)。

## 许可证

MIT。图标包含改编自 Noto Emoji 的剪影；见
[`NOTICE.md`](NOTICE.md) 和 [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt)。

# 规划与需求

[English](roadmap.md) | 简体中文

本页记录 PiS 相对 omp 的能力缺口和需要改进的地方。需求按优先级排序，同级按影响排序。本页只记录需求，实施阶段和设计另起一轮。已接受的取舍见[决策记录](decisions.zh.md)，竞品背景见[调研](research.zh.md)。

## 范围与方法

比较日期：2026-12-15（PiS 0.0.33）。需求 R-01 到 R-09 和 R-11 到 R-22 已实现，列在下方。R-10 不做。来源：

- omp 文档：<https://omp.sh/docs>，全文见 <https://omp.sh/llms-full.txt>。
- pi 文档：<https://docs.pi.dev/latest>。
- PiS：`README.md`、[功能实现](features.zh.md)、`docs-user/en/` 和源码。

“PiS 没有 X”指源码和文档都搜不到 X。某项能力可能在 pi 或未安装的 pi 扩展中存在，但仍会列在这里。

层级：

- **PiS**：Go 应用、bridge 扩展或前端可以加上。
- **pi**：要先由 pi 提供机制。
- **both**：pi 提供一部分，PiS 提供其余部分。
- **service**：需要外部服务或先做产品决定。

## 优先级

| 优先级 | 含义 |
|---|---|
| P0 | 大多数用户每天都会遇到的缺口。 |
| P1 | 对特定工作有明显帮助。 |
| P2 | 服务团队或小众流程。 |

优先级不是排期。

## 已完成需求

没有未完成的 P0 或 P1 需求。本表记录 R-01 到 R-09 和 R-11 到 R-22 的实现方式和限制。

| ID | 需求 | 实现与限制 |
|---|---|---|
| R-01 | 审查模式 | 审查工作区、某次提交、分支范围或 PR/MR 差异。审查模式阻止修改，要求问题对应到改动的行，记录结论。问题保留在对话框中，不发到代码托管平台。`internal/bridge/bridge.ts`、`frontend/src/components/ReviewDialog.tsx` |
| R-02 | 提交与暂存 | 文件和 hunk 暂存、hunk 丢弃和提交对话框。提交使用真实暂存区，或用临时索引只提交选中文件，其他已暂存和未暂存工作留在原处。PiS 不识别哪些行由代理写入；需要选择 hunk。`internal/gitx`、`frontend/src/components/DiffDialog.tsx`、`frontend/src/components/CommitDialog.tsx` |
| R-03 | GitHub 与 GitLab | 源代码管理列出 issue 和 PR/MR，显示详情和检查，检出 PR，新建和编辑 PR，并通过用户的 `gh` 或 `glab` 登录对 PR 差异启动审查。不能新建 issue，也不能启动 CI。`internal/forge`、`frontend/src/components/ForgeDialog.tsx` |
| R-04 | 模型角色与预设 | 十个角色、后备链和选择器预设。default、plan、task、review、smol 和 advisor 已接入；vision、commit 和 judge 只保存，供以后接入。`/pis-prewalk` 和 `/pis-prewalk @角色` 可以选择任一已配置模型的角色。`internal/settings`、`internal/agent`、`internal/bridge/bridge.ts`、`frontend/src/components/SettingsDialog.tsx` |
| R-05 | 成本与套餐用量 | 单次运行费用上限和本地账本，显示今天的费用、token 和运行次数。费用由 pi 报告；pi 不提供套餐限制、重置时间、速度等级或账号，因此 PiS 不显示也不切换这些内容。`internal/agent`、`frontend/src/components/SettingsDialog.tsx` |
| R-06 | 子代理控制 | 具名代理包含指令、工具和模型；支持并行运行、输出、引导、停止，以及通过 `pis_agent` 再开代理。子会话没有审批界面，因此关闭审批运行。`internal/agents`、`internal/app/agents_api.go`、`frontend/src/components/AgentsDialog.tsx` |
| R-07 | 记忆 | 一个本地 JSONL 存储，支持会话开始注入、`pis_memory_*` 工具，以及设置中的添加、搜索、置顶、编辑和忘记。没有其他后端和语义索引。`internal/memory`、`internal/bridge/bridge.ts` |
| R-08 | 语言服务器与调试适配器 | LSP 定义、引用、重命名和诊断，以及 DAP 启动、断点、继续、调用栈、变量和停止的 bridge 工具。服务器和适配器必须已安装；PiS 不内置，也没有代码智能界面。`internal/bridge/lsp.ts`、`internal/bridge/dap.ts` |
| R-09 | 审批规则 | 按工具的 allow/ask/deny 规则、shell 和路径 glob、精确保存授权、受保护路径，并在提示中写明命中的规则。目录限制使用路径规则；保存的授权精确到工具加命令或路径，不是目录授权。`internal/permissions`、`internal/bridge/bridge.ts` |
| R-11 | 目标预算与循环 | 目标有 token 预算和 shell 完成检查。`/pis-loop` 按次数、时长或条件重复提示；`/pis-ratchet` 和 `/pis-autoresearch` 增加 gate 和指标循环。`internal/bridge/workflows.ts` |
| R-12 | Prewalk | 规划轮次之后，在第一次成功编辑后切换模型。目标是角色或模型，默认 `smol`。`internal/bridge/workflows.ts` |
| R-13 | 顾问 | 审查模型读取最近 20 条消息和可选的 `WATCHDOG.md`。它每轮或代理结束时运行，最多发送两条意见。它不编辑文件。`internal/bridge/workflows.ts` |
| R-14 | 语音 | 听写和朗读回复使用 Web Speech API。听写键和声音是设置项。支持取决于 webview。`frontend/src/lib/voice.ts` |
| R-15 | 计划审查 | 计划批准对话框可以编辑计划、添加评论和选择执行模型。评论加入执行提示。`frontend/src/components/PlanReviewDialog.tsx` |
| R-16 | 结构化编辑 | bridge 工具编辑 notebook 单元格、解决编号冲突块、运行 `ast-grep` 搜索或替换。`pis_archive` 和 `pis_sqlite` 读取压缩包和数据库。`internal/bridge/tools_extra.ts` |
| R-17 | 读取格式与预览 | 预览显示图片、音频、视频、PDF 文本、Office 文本、压缩包条目、SQLite 表和网页文本。网页预览只允许 HTTP(S) 和公共地址。`internal/files/formats.go` |
| R-18 | 压缩控制 | 带焦点文本压缩；`/pis-handoff` 保存结构化检查点；`/pis-shake` 不调用模型即丢弃大块输出、图片或思考。阈值和中途检查是设置项。`internal/bridge/workflows.ts` |
| R-19 | 流规则 | 文本和工具规则发送提醒，或中止运行并发送规则消息。允许一个位于开头的 `(?i)`。`internal/settings`、`internal/bridge/workflows.ts` |
| R-20 | 会话操作 | 安排提示、归档旧会话、命名配置、打包、解包、脱敏，以及导入 Claude 或 Codex 会话。配置保存独立的 pi agent 目录。`internal/sessions/ops.go`、`internal/app/session_ops.go` |
| R-21 | 扩展生态 | 在 npm registry 浏览包和技能，通过 pi 安装或移除包，并更新所有包。Pi 配置仍列出已加载资源。`internal/piconf/catalog.go`、`internal/piconf/packages.go` |
| R-22 | 快捷键 | 在设置中改应用快捷键，输入框支持 Vim 普通和插入模式。快捷键覆盖需要主修饰键。`frontend/src/lib/keybindings.ts`、`frontend/src/lib/vim.ts` |

## P1 需求

没有未完成的 P1 需求。

## P2 需求

| ID | 功能与描述 | 参照 | 层级 | PiS 现状 |
|---|---|---|---|---|
| R-23 | **Vibe 模式。** 一个提示启动一队并行工作单元，再审查产出。 | `omp.sh/docs/vibe` | PiS | 无。 |
| R-24 | **多根工作区。** 一个会话可加第二个工作区根。 | `omp.sh/docs/files` | PiS | 每个会话一个目录。 |
| R-25 | **安全扫描。** 按范围扫描漏洞，跟踪问题，导出结果。 | `omp.sh/docs/security` | service | 无。 |
| R-26 | **诊断。** 收集一个包含版本、日志和配置的包，用于报缺陷。 | `omp.sh/docs/troubleshooting` | PiS | 设置 → 诊断可复制应用版本、平台、数据与设置路径、pi 路径和版本。没有日志包。`internal/app/service.go` |
| R-27 | **实时协作。** 共享实时会话，直播，录制，回放。 | `omp.sh/docs/collab` | PiS | 无。 |
| R-28 | **仓库级设置。** 仓库配置与用户设置合并，并显示哪个值生效。 | `omp.sh/docs/settings` | PiS | 只有全局应用设置。`internal/settings/settings.go` |

## 现有功能的改进

| ID | 优先级 | 问题 | 要求 | 证据 |
|---|---|---|---|---|
| O-01 | P0 | Windows 和 Linux 只有构建，没有运行验证。macOS 仅临时签名，未公证。 | 两个平台都做运行验证。macOS 补签名和公证。 | `README.md` known limits |
| O-02 | P1 | 已安装应用的更新从未跑过。只发全量包。 | 在当前版本到下一版之间实测一次已安装更新。 | `README.md` known limits |
| O-03 | P1 | 扩展自定义界面退化成文本。中文模式下原生菜单仍是英文。 | 自定义界面接入对话框，或明确提示降级。菜单本地化。 | `README.md` known limits |
| O-04 | P1 | 守卫识别写死包名。两个目标包只警告。 | 按声明的工具识别，不按包名。提供禁用冲突包的入口。 | `internal/guard` |
| O-05 | P1 | 沙箱只支持 macOS，且使用已弃用的 `sandbox-exec`。界面已写明 macOS 限制。 | 补 Linux 边界，或保留已写明的限制并在 Apple 移除 `sandbox-exec` 前替换它。 | `internal/sandbox`、`frontend/src/components/SettingsDialog.tsx` |
| O-06 | P1 | 每个项目最多 80 个会话。搜索读取每个会话最新的 2 MB（总计 32 MB）。没有清理。 | 加收集、分页和索引。 | `frontend/src/app/App.tsx`、`internal/sessions` |
| O-07 | P2 | 内置 pi 是后备，由 `scripts/fetch-pi.sh` 固定版本，只随 PiS 更新。 | 每次发布核对固定版本，或下载托管副本到用户目录。 | `internal/piinfo`、`scripts/fetch-pi.sh` |
| O-09 | P2 | 缺翻译时静默回退英文。 | 在门禁里加键覆盖率检查。 | `frontend/src/lib/i18n.ts` |
| O-10 | P2 | 三套文档、各两种语言。门禁只构建用户文档，不检查链接。 | 在门禁里加链接和锚点检查。 | `scripts/check.sh` |
| O-11 | P2 | 新用户必须先登录一次才能开始第一个会话。 | 首次启动时加登录清单。 | `internal/app`、`frontend/src` |

## 非目标

- 终端界面、Tern 和其他纯终端功能。PiS 是桌面窗口。
- omp 的 CLI、SDK、RPC 和 ACP。pi 已提供这些接口。PiS 是 pi 的客户端，不是第二个运行时。
- 在第二套存储中保存凭据，或保留第二套会话数据库。配置使用 pi 自己的 agent 目录。见[决策记录](decisions.zh.md)。
- 安装或更新已装的 pi。PiS 只启动它，从不修改它。
- 密钥脱敏、环境密钥加载、凭据加密和离线模式（R-10）。PiS 把凭据留在 pi。过滤模型流量会重复 pi 的职责。

## 待定问题

1. 模型角色应该移到 pi 设置让 TUI 共享，还是留在 PiS 设置？
2. PiS 应检测哪些 LSP 和 DAP 服务器扩展？只检测还是也负责安装？
3. `gh` 和 `glab` 是否是可接受的 GitHub 和 GitLab 路径？它避免保存 token。

## 相关

- [调研](research.zh.md)：竞品经验和测量事实。
- [功能实现](features.zh.md)：当前功能地图。
- [决策记录](decisions.zh.md)：已接受的取舍。

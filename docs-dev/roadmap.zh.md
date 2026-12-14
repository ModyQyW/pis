# 规划与需求

[English](roadmap.md) | 简体中文

本页记录 PiS 相对 omp 的能力缺口和需要改进的地方。需求按优先级排序，同级按影响排序。本页只记录需求，实施阶段和设计另起一轮。已接受的取舍见[决策记录](decisions.zh.md)，竞品背景见[调研](research.zh.md)。

## 范围与方法

比较日期：2026-12-14（PiS 0.0.30）。来源：

- omp 文档：<https://omp.sh/docs>，全文见 <https://omp.sh/llms-full.txt>。
- pi 文档：<https://docs.pi.dev/latest>。
- PiS：`README.md`、[功能实现](features.zh.md)、`docs-user/en/` 和源码。

“PiS 没有 X”指源码和文档都搜不到 X。某项能力可能在 pi 或未安装的 pi 扩展中存在，但仍会列在这里。参照列给出描述该功能的 omp 页面。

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

## P0 需求

| ID | 功能与描述 | 参照 | 层级 | PiS 现状 |
|---|---|---|---|---|
| R-01 | **审查模式。** 审查工作区 diff、某次提交或 PR/MR。只列出这次改动引入的缺陷，逐条对应到行，给出结论。不修改文件。 | `omp.sh/docs/review` | PiS | 0.0.30 增加审查模式，支持工作区、某次提交、分支范围和 PR/MR 差异。审查期间阻止改文件，问题带文件和行号，记录结论，结束后自动关闭。不会把问题发到代码托管平台。`internal/bridge/bridge.ts`、`frontend/src/components/ReviewDialog.tsx` |
| R-02 | **提交与暂存。** 只提交代理写过的行，保留用户已暂存和未暂存的工作。在 Git 视图里按块暂存或丢弃。 | `omp.sh/docs/commit` | PiS | 0.0.30 增加文件和 hunk 暂存、hunk 丢弃，以及提交对话框。可以提交暂存区，或用临时索引只提交选中文件，其他工作留在原处。单个已跟踪文件仍可还原到 HEAD。它不自动识别哪些行由代理写入；需要手动选择 hunk。`internal/gitx`、`frontend/src/components/DiffDialog.tsx`、`frontend/src/components/CommitDialog.tsx` |
| R-03 | **GitHub 与 GitLab。** 读 issue 和 PR，检出 PR，创建和更新 PR，盯 CI。复用用户的 `gh` 或 `glab` 登录。 | `omp.sh/docs/github` | PiS | 0.0.30 增加源代码管理对话框。它列出 issue 和 PR/MR，显示详情和检查，检出 PR，新建和编辑 PR，并对 PR 差异启动审查。不能新建 issue，也不能启动 CI。`internal/forge`、`frontend/src/components/ForgeDialog.tsx` |
| R-04 | **模型角色与预设。** 给 default、smol、slow、vision、plan、commit、task、advisor、judge 等角色分配模型。保存预设。模型失败时按链回退。 | `omp.sh/docs/roles` | PiS | 0.0.30 增加十个角色、后备列表和选择器预设。设置负责保存。default、plan、task、review 已接入；其他角色已保存但尚未路由。`internal/settings`、`internal/agent`、`frontend/src/components/SettingsDialog.tsx` |
| R-05 | **成本与套餐用量。** 显示套餐限额和重置时间，设置单次花费上限，切换服务商速度等级，轮换账号。 | `omp.sh/docs/usage` | PiS | 0.0.30 增加单次运行费用上限和本地账本，显示今天的费用、token 和运行次数。费用由 pi 报告；pi 不提供套餐限制、重置时间、速度等级或账号。`internal/agent`、`frontend/src/components/SettingsDialog.tsx` |
| R-06 | **子代理控制。** 定义带指令、工具集和模型的命名代理。并行启动，查看，接管，停止。允许代理再开代理。 | `omp.sh/docs/subagents` | both | 0.0.30 增加定义、并行运行、输出、引导、停止，以及通过 `pis_agent` 再开代理。子会话没有审批界面，因此启动时关闭审批。`internal/agents`、`internal/app/agents_api.go`、`frontend/src/components/AgentsDialog.tsx` |
| R-07 | **记忆。** 跨会话保留决策、约定和偏好，可选后端。能查看、修正、遗忘条目。 | `omp.sh/docs/memory` | both | 0.0.30 增加一种本地 JSONL 后端、会话开始时注入、`pis_memory_*` 工具，以及设置中的添加、搜索、置顶、编辑和忘记。没有其他后端，也没有语义索引。`internal/memory`、`internal/bridge/bridge.ts` |
| R-08 | **语言服务器与调试适配器。** 用项目的 LSP 回答定义、引用、重命名和诊断。连接调试器读运行时状态。 | `omp.sh/docs/code-intelligence` | pi | 0.0.30 增加 LSP 定义、引用、重命名、诊断，以及 DAP 启动、断点、继续、调用栈、变量和停止的 bridge 工具。工具需要已安装的语言服务器或调试适配器；PiS 不内置。没有代码智能界面。`internal/bridge/lsp.ts`、`internal/bridge/dap.ts` |
| R-10 | **密钥脱敏与离线模式。** 密钥进入模型或共享会话前脱敏，加载 `.env`，加密保存的凭据，并提供把辅助调用限制在当前服务商的离线模式。 | `omp.sh/docs/secrets`、`omp.sh/docs/privacy` | both | 没有自己的凭据存储；保存的服务商密钥写入 pi 的 `models.json`，Pi 配置界面只报告是否已设置密钥。无脱敏，无离线模式。`internal/piconf` |

## P1 需求

| ID | 功能与描述 | 参照 | 层级 | PiS 现状 |
|---|---|---|---|---|
| R-09 | **审批规则。** 按模式加按工具规则、bash 模式、受限目录。跨会话记住授权。提示前显示命中的规则。 | `omp.sh/docs/approvals` | PiS | 0.0.29 增加按工具的 allow/ask/deny 规则、持久授权、受保护路径，并在提示里写明命中的规则。授权只按工具加命令或路径精确记录；没有受限目录和目录授权。`internal/permissions`、`internal/bridge/bridge.ts` |
| R-11 | **目标预算与循环。** 给目标加 token 预算和完成检查。按次数、时长或条件重复提示。运行 ratchet 和 autoresearch 循环。 | `omp.sh/docs/goal` | PiS | 每个会话一个目标，无预算。`internal/guard/goal.go` |
| R-12 | **Prewalk。** 强模型规划并做第一次修改，会话随后切到更便宜的模型。 | `omp.sh/docs/prewalk` | PiS | 无。 |
| R-13 | **Advisor。** 接入审查模型，读实时运行并写意见。控制发言时机和关注点。 | `omp.sh/docs/advisor` | PiS | 无。 |
| R-14 | **语音。** 与代理对话，听写提示，播放回复。可选听写键和音色。 | `omp.sh/docs/voice` | PiS | 无。 |
| R-15 | **计划审查。** 批准前对计划评论和修改。选择执行计划的模型。 | `omp.sh/docs/plan` | PiS | 计划模式保存计划文件，执行前询问；计划在记录中只读。不能评论、修改或选择执行模型。`internal/bridge/bridge.ts`、`frontend/src/app/App.tsx` |
| R-16 | **结构化编辑。** 按语法形状搜索替换。编辑 notebook 单元格。读取压缩包和数据库。通过编号块解决冲突。 | `omp.sh/docs/editing` | pi | 文本编辑卡片和 diff。 |
| R-17 | **读取格式与预览。** 读取和预览 PDF、Office、压缩包、图片、视频、SQLite 和网页。 | `omp.sh/docs/files` | both | 只能预览文本。`internal/files` |
| R-18 | **压缩控制。** 带焦点文本压缩。生成结构化交接检查点。不调模型就丢弃大块输出。设置阈值和中途检查。 | `omp.sh/docs/context` | PiS | Compact 操作、自动压缩开关和上下文拆分面板。没有焦点文本、交接检查点、直接丢弃大块输出、阈值和中途检查。`frontend/src/components/Composer.tsx`、`frontend/src/components/ModelPickerDialog.tsx` |
| R-19 | **流规则。** 模型跑偏时打断流。规则可看文本或工具调用，提醒或阻断。 | `omp.sh/docs/ttsr` | PiS | 无。 |
| R-20 | **会话操作。** 定时提示。清理旧会话。命名配置档。跨机器迁移、脱敏、导入其他代理的会话。 | `omp.sh/docs/sessions` | PiS | 搜索、导出 HTML、移到废纸篓。 |
| R-21 | **扩展生态。** 在应用内浏览和安装插件与技能。列出每个已加载资源及其来源。 | `omp.sh/docs/plugins`、`omp.sh/docs/skills` | PiS | 设置列出 pi 加载的技能、扩展和 pi 包，含路径和来源，可用文本添加路径或包。不能在应用内浏览、安装、更新或移除已安装文件。`frontend/src/components/PiConfigDialog.tsx` |
| R-22 | **快捷键。** 改快捷键。输入框支持 Vim 键。 | `omp.sh/docs/keybindings` | PiS | 固定原生菜单。 |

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
| O-06 | P1 | 每个项目最多 80 个会话。搜索每会话读 2 MB。没有清理。 | 加收集、分页和索引。 | `frontend/src/app/App.tsx`、`internal/sessions` |
| O-07 | P2 | 内置 pi 是后备，由 `scripts/fetch-pi.sh` 固定版本，只随 PiS 更新。 | 每次发布核对固定版本，或下载托管副本到用户目录。 | `internal/piinfo`、`scripts/fetch-pi.sh` |
| O-09 | P2 | 缺翻译时静默回退英文。 | 在门禁里加键覆盖率检查。 | `frontend/src/lib/i18n.ts` |
| O-10 | P2 | 三套文档、各两种语言。门禁只构建用户文档，不检查链接。 | 在门禁里加链接和锚点检查。 | `scripts/check.sh` |
| O-11 | P2 | 新用户必须先登录一次才能开始第一个会话。 | 首次启动时加登录清单。 | `internal/app`、`frontend/src` |

## 非目标

- 终端界面、Tern 和其他纯终端功能。PiS 是桌面窗口。
- omp 的 CLI、SDK、RPC 和 ACP。pi 已提供这些接口。PiS 是 pi 的客户端，不是第二个运行时。
- 保存凭据、保留第二套会话存储。见[决策记录](decisions.zh.md)。
- 安装或更新已装的 pi。PiS 只启动它，从不修改它。

## 待定问题

1. 模型角色应该移到 pi 设置让 TUI 共享，还是留在 PiS 设置？
2. PiS 应检测哪些 LSP 和 DAP 服务器扩展？只检测还是也负责安装？
3. 密钥脱敏和离线模式需要 pi 支持，还是 bridge 可以过滤事件？
4. `gh` 和 `glab` 是否是可接受的 GitHub 和 GitLab 路径？它避免保存 token。
5. 下一个实施阶段从哪个未完成的 P0 开始？剩下的 P0 是 R-10 密钥脱敏和离线模式。

## 相关

- [调研](research.zh.md)：竞品经验和测量事实。
- [功能实现](features.zh.md)：当前功能地图。
- [决策记录](decisions.zh.md)：已接受的取舍。

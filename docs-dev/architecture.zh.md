# 架构与数据流

[English](architecture.md) | 简体中文

PiS 是 pi 的桌面外壳。它不实现模型调用，不保存凭据，不维护第二套会话。

```mermaid
flowchart LR
  UI[React UI] -->|typed IPC| SVC[Go services]
  SVC --> MGR[Agent manager]
  MGR --> P1[pi --mode rpc]
  MGR --> P2[pi --mode rpc]
  P1 -->|JSONL events| MGR
  P2 -->|JSONL events| MGR
  MGR -->|coalesced events| UI
  SVC --> FS[文件 / Git / MCP / 设置]
  SVC --> AUTH[pty 登录]
  UI -->|首屏| JSONL[pi session JSONL]
```

## 组件

| 目录 | 职责 |
|---|---|
| `main.go` | 窗口、原生菜单、IPC 绑定、退出保护 |
| `internal/agent` | pi RPC 进程（`process.go`）、会话启动与根目录（`start.go`）、实时 RPC 命令（`commands.go`）、事件观察（`observe.go`）、增量合并与用量账本 |
| `internal/agents` | 具名代理定义和运行记录 |
| `internal/app` | 项目、设置、仓库设置、信任、通知、诊断、会话服务、本地回环代理端点 |
| `internal/auth` | `pi auth login` 的 pty 终端 |
| `internal/collab` | 会话事件录制、回放条目和带令牌保护的只读直播页面 |
| `internal/bridge` | 内置 pi 扩展：审批、规则、计划模式、目标、预算、循环、Prewalk、顾问、流规则、压缩、审查、代理、记忆、LSP/DAP、编辑、压缩包和 SQLite 工具。`bridge.go` 内嵌主文件和辅助模块，并从内容哈希计算扩展版本。 |
| `internal/capbuf` | 有界输出缓冲区：保留固定长度头部并丢弃溢出内容，避免内存无限增长 |
| `internal/files` | 文件列表、搜索，以及文本、媒体、PDF、Office、压缩包、SQLite 和网页的只读预览 |
| `internal/forge` | 通过已登录的 `gh` 或 `glab` CLI 读取和执行 PR/MR 与 issue 操作 |
| `internal/gitx` | Git 状态、diff、暂存、提交、还原、工作树、审查差异 |
| `internal/guard` | 检测审批、计划、目标、检查点和界面控制包 |
| `internal/jsonx` | 带注释 JSON 读取和普通文件检查 |
| `internal/mcp` | `mcp.json` 读取和原子写入 |
| `internal/memory` | 本地追加式 JSONL 记忆日志 |
| `internal/permissions` | 权限规则解析和已保存授权 |
| `internal/piconf` | pi 设置与模型列表（`piconf.go`）、原子配置写入（`mutations.go`）、资源发现（`resources.go`）、npm 包目录和 pi 包命令 |
| `internal/piinfo` | pi 路径发现和版本检查；优先使用已装 pi，内置副本作为后备 |
| `internal/sandbox` | pi 进程的 macOS seatbelt 或 Linux bubblewrap 写入边界 |
| `internal/security` | 本地模式扫描、已保存结果和 JSON、SARIF 或 Markdown 导出 |
| `internal/sessions` | 会话 JSONL 读取、摘要、分页列表、持久搜索索引、打包、解包、脱敏、导入和收集 |
| `internal/settings` | 应用设置、仓库设置合并和 schema 迁移 |
| `internal/shellpath` | 登录 shell 的 `PATH` |
| `internal/trust` | 项目信任资源和 pi 信任记录读取 |
| `internal/vibe` | 并行、持久 worker 会话和审查会话 |
| `frontend/src` | React 主壳与按职责拆分的应用 hooks（`frontend/src/app/`）、对话框、Zustand 状态库和 IPC 包装 |

## 窗口和 IPC

mygo 提供系统 WebView、窗口、菜单、通知和 IPC。Go 服务用 `mygo.BindAs` 绑定：

| 名称 | 服务 |
|---|---|
| `Desktop` | 启动状态、项目、设置、诊断、通知 |
| `Agent` | 会话、模型、事件、扩展 UI |
| `Sessions` | 会话文件列表、读取、删除、导出 |
| `Files` | 文件搜索和预览 |
| `Git` | 状态、diff、暂存、还原、提交、工作树 |
| `Forge` | GitHub 和 GitLab 读取与操作 |
| `Agents` | 代理定义、运行、引导、停止 |
| `Memory` | 记忆列表、添加、更新、置顶、忘记 |
| `MCP` | MCP 配置 |
| `PiConfig` | pi 配置读取、模型列表和用户操作写入 |
| `Auth` | 登录 pty |
| `Vibe` | worker 团队运行、追问和停止 |
| `Collab` | 会话录制、回放和只读分享 |
| `Security` | 工作区扫描、结果、忽略和报告导出 |

`frontend/src/mygo.ts` 由 `bun run generate` 生成。它导出每个绑定方法的 TypeScript 签名。不得手改这个文件。

每个导出的 Go 方法都会出现在 IPC 表面。新增导出方法前确认它需要给页面调用。渲染进程被攻破时，页面可以调用所有导出方法。

## 进程模型

每个打开的会话对应一个 `pi --mode rpc` 子进程。一个会话文件只有一个存活进程：恢复已打开的文件时返回存活会话，不启动第二个进程。

启动参数：

- 新会话：`--session-id <id>`，可选 `--name`、`--append-system-prompt`、`--tools`、`--model` 和 `--thinking`、`--approve`、`-e <bridge>`。
- 恢复会话：`--session <path>`。
- 环境变量：`PIS=1`、`PIS_SESSION_ID`、`PIS_GUARD`、`PIS_RULES`、`PIS_GRANTS_FILE`、`PIS_WORKSPACE`、`PIS_ROOTS_FILE`、`PIS_PLAN_FILE`、`PIS_MEMORY`、`PIS_MEMORY_FILE`、`PIS_AGENTS_URL`、`PIS_AGENTS_TOKEN`、`PIS_PARENT_SESSION`、`PIS_AGENT`、`PIS_COMPUTER_CONTROL` 和 `PIS_BROWSER_CONTROL`。
- 开启沙箱设置时，macOS 用生成的 seatbelt 配置在 `/usr/bin/sandbox-exec` 下启动进程，Linux 用 `bwrap` 以只读根文件系统和可写绑定挂载启动。两种模式都允许额外工作区根目录。启用沙箱的会话保持启动时的根目录；未启用沙箱的会话可以实时更新根目录。

`Agent manager` 用 map 保存会话 id 到进程。会话关闭时，Go 侧关闭 stdin，等待 3 秒，再杀进程。

多个会话互不阻塞。每个进程有自己的上下文和工具状态。

```mermaid
sequenceDiagram
  participant UI as React UI
  participant M as Agent manager
  participant P as pi --mode rpc
  participant F as Session JSONL

  UI->>M: Start(cwd, path)
  M->>P: spawn
  M->>P: get_state
  P-->>M: state
  M-->>UI: ready
  UI->>F: read session JSONL
  F-->>UI: transcript
  P-->>M: events
  M-->>UI: coalesced events
  UI->>M: prompt
  M->>P: prompt
  P-->>M: response + events
  UI->>M: close
  M->>P: close stdin
```

## RPC 帧

pi 通过 stdout 输出 JSONL，每行一个 JSON 对象。类型：

- `response`：命令响应，按 `id` 匹配。
- `extension_ui_request`：扩展 UI 请求。
- 事件：`agent_start`、`message_update`、`tool_execution_start`、`agent_settled`。其他事件见 pi 文档。

Go 侧行为：

- `dispatch` 按 `id` 把响应交给等待的调用。
- UI 请求单独发给前端，不进入事件归约。`custom` 请求进入对话框坞，并明确显示文本降级。
- 其他记录交给 manager 和 coalescer。
- 单行上限为 64 MB。超长行被丢弃，并产生一条错误事件。读取器边读边丢，不先缓存整行。
- stderr 保留最后 200 行，用于崩溃信息。它不是日志系统。

命令调用有超时。超时或进程退出时，调用返回错误。进程退出时，所有等待中的调用收到 `pi exited`。

## 进程外服务

Git 写入、代码托管调用、LSP、DAP 和代理运行都不进入 pi 的 RPC 流。

- `internal/gitx` 使用调用方的上下文运行 `git`。只提交选中文件时，提交使用临时索引。
- `internal/forge` 运行用户的 `gh` 或 `glab`。PiS 不保存 token，也不读取代码托管凭据。
- `internal/app/agents_api.go` 在本地环回监听器上提供代理控制。每个会话获得自己的随机 bearer token；服务从 token 解析会话 ID 和工作区，bridge 的 `pis_agent` 工具调用同一个端点。
- 应用启动对当前工作区调用一次 `guard.Inspect`。它通过一次包扫描返回 guard、冲突、计划、目标和界面控制检测结果。
- bridge 按需为每个工作区启动一个语言服务器，为每个调试会话启动一个调试适配器。工作区关闭时停止它们。二进制不内置。
- 记忆读写应用数据目录中的一个 JSONL 文件；路径通过 `PIS_MEMORY_FILE` 传入。
- PiS 在 `<data>/logs/` 写一个日志文件。诊断包包含最近的日志尾部、脱敏设置和实时 pi stderr 尾部。
- `internal/vibe` 为一个提示启动 2 到 8 个持久 worker 会话。所有 worker 结算后，审查会话比较输出。worker 没有审批界面，因此关闭审批。
- `internal/collab` 在 `<data>/recordings/` 保存代理事件录制，并从本地 HTTP 监听器提供只读页面。页面 URL 包含随机令牌。默认只监听回环地址；本地网络分享需要用户选择。
- `internal/security` 用本地模式扫描工作区，结果保存在 `<data>/security-findings.json`。
- `internal/settings` 读取工作区的 `.pis/settings.json`，把覆盖值与用户设置合并，并记录每个字段的来源。外观字段对任何项目都合并。沙箱、审批和额外根目录只在用户信任项目后生效。应用把这些值用于新会话和当前工作区视图。
- 子代理和 Vibe worker 会话是带 `PIS_GUARD=off` 和 `PIS_ENFORCE_RULES=1` 的普通 pi 进程。它们没有审批界面，所以 deny、ask 和受保护路径检查仍然生效。只在可信工作上启动它们。

## 增量合并

pi 的文本输出按 token 发送。直接转发会造成大量 React 更新。

`coalescer` 每 16 ms 合并一次：

- `text_delta` 和 `thinking_delta` 按会话、类型和内容索引合并。
- 非增量事件先 flush 待处理文本，再按顺序转发。
- 会话结束、工具调用开始和结束时强制 flush。

前端收到的 `text` 和 `thinking` 事件只包含增量。完整消息以 `message_end` 到达。

## 前端状态

`frontend/src/store/chat.ts` 管理会话状态和 RPC 生命周期，拆分出 `chat-drafts.ts`（草稿防抖持久化与上次会话记录）和 `chat-events.ts`（纯事件归约与扩展 UI 更新）：

- 会话条目、实时助手块、工具运行记录。
- 模型、思考级别、自动压缩。
- 草稿、附件、对话框、状态和 widget。
- 事件队列和孤儿事件。

事件处理：

1. 按 `sessionId` 找到会话。
2. 找不到时放入 `orphan`，等待会话 id 就绪后重放。
3. 关闭的会话 id 记入 `closedSessions`。迟到事件直接丢弃。
4. 文本增量更新实时块。
5. 消息结束追加到条目。
6. 工具事件更新工具卡片。

会话启动可能在 id 就绪前收到事件。`orphan` 队列解决这个时间差。会话在启动完成前被关闭时，迟到的启动结果会立刻 `closeSession`，pi 进程不会残留。

`frontend/src/lib/transcript.ts` 把条目、实时块和工具运行记录转换成显示项。工具结果按 id 配对。扩展 `custom_message` 按顶层 `content` 渲染。

`AppDialogs.tsx` 和 `RightPanel.tsx` 中的非首屏对话框按打开状态懒加载，每个对话框有独立的 `Suspense` 边界。`Markdown.tsx` 保留全部代码高亮语言，仅在消息渲染图表块时通过 `streamdown-pele` 按需加载 `pele/lazy` 渲染器。

会话列表使用 TanStack Virtual。只渲染可见区域和 overscan。

## 首屏

PiS 不等待 pi 重建上下文。打开会话时：

1. 直接读取 pi 的 session JSONL。
2. 构建活动分支。
3. 显示消息、工具结果、压缩摘要和分支摘要。
4. 同时启动 pi 进程。

读取上限：

- 单次显示读取：128 MB。
- 摘要扫描：每个文件 4 MB。
- 命令面板搜索：每个未缓存会话读取最新的 2 MB，总计 32 MB。
- 摘要和搜索缓存：`session-index.json` 按路径、cwd、mtime 和 size 命中。文件变化时替换缓存文本。索引最多保留 8 MB 和 40,000 条消息的搜索文本。
- 侧边栏每次加载 80 个会话，滚动时加载更多。
- 搜索读取不修改会话文件。

pi 仍然是模型上下文的权威来源。PiS 的读取只用于显示。

## 数据所有权

pi 拥有：

- 会话文件。
- 登录状态。
- 模型配置。
- 扩展、技能和提示模板。
- pi 的信任记录。

PiS 拥有：

- `settings.json`、`window-state.json`、本地草稿和最后会话键。
- 内置 bridge 扩展及其生成的版本目录。
- 代理定义和运行、记忆日志、用量账本、已保存权限授权和会话计划。
- 会话搜索索引（`session-index.json`）、安全结果和扫描元数据（`security-scan-meta.json`）、协作录制、诊断日志和 Vibe 运行状态。
- 命名配置目录 `<data>/profiles/<name>/agent/`。每个 `agent` 目录是一个 pi agent 目录：pi 在其中保存会话、凭据和设置。

PiS 只在应用中的明确用户操作下写入 pi 的 `mcp.json`、`settings.json` 和 `models.json`。写入是原子的，并保留 PiS 未编辑的字段。删除会话时，PiS 把文件移到系统废纸篓。

PiS 读取会话文件用于显示、搜索和预览。用户执行会话操作时，PiS 可以在会话目录中写入新文件：`Unpack` 安装打包的归档，`Import` 转换 Claude 或 Codex 会话，`Redact` 写入脱敏副本，`Pack` 写入归档。移到工作树会为新工作区写入会话副本。清除上下文发送 pi 的新会话命令，由 pi 写入新文件。源会话保持不变。`Collect` 把超过 30 天的已关闭会话移到活动 pi agent 目录下的 `<agentDir>/archive/sessions/<encoded-workspace>/`，但保留最新的五个会话和打开中的会话。`SessionsService` 要求解包和导入使用已知工作区。

命名配置在启动和用户切换时把 `PI_CODING_AGENT_DIR` 设为其目录。默认配置使用 pi 的普通 agent 目录。打开中的会话保持启动时的配置。

PiS 不写 pi 的 `trust.json` 或 `auth.json`。自定义提供商密钥写入 `models.json`；`PiConfig.Inspect` 只报告是否已保存密钥。`Package` 只在明确用户操作后运行 `pi install`、`pi remove` 和 `pi update`。

## pi 可执行文件

`internal/piinfo.Discover` 按以下顺序尝试：

1. 设置中的路径。它是权威来源：不能运行时，PiS 显示它的错误，不换用其他安装。
2. `PIS_PI`，用于开发和测试。
3. `PATH` 上兼容的 `pi`。
4. 常见安装位置中兼容的 pi。
5. 应用资源目录中的内置 pi：`pi/pi`，Windows 上是 `pi/pi.exe`。

已装 pi 不能运行，或版本超出支持范围时，不会阻止使用内置副本。`piBundled` 设置把内置副本移到第 3 步，并在设置页成为一个明确选项。

`scripts/fetch-pi.sh` 把 pi 的独立包下载到 `resources/<goos>-<goarch>/pi/`，mygo 把该平台目录合并进应用的 `Contents/Resources`。可执行文件和运行时文件不修改；脚本删除上游文档文件。PiS 用与其他 pi 相同的参数运行它。

## 信任

`internal/trust/Inspect` 计算项目信任状态。

检查的资源：

- 项目根目录的 `.pi/settings.json`、`mcp.json`、`extensions`、`skills`、`prompts`、`themes`。
- 项目根目录的 `.pis/settings.json`。其中的沙箱、审批、根目录和工作流覆盖需要信任；主题、配色、语言和发送键覆盖不需要。
- `.pi/SYSTEM.md` 和 `.pi/APPEND_SYSTEM.md`。
- 项目根目录和所有上级目录的 `.agents/skills`。
- 用户自己的 `~/.agents/skills` 被排除。

决定来源优先级：

1. PiS 自己保存的决定。
2. pi 的 `trust.json` 中最近的上级记录。
3. 未决定，显示对话框。

PiS 把决定和已确认资源集合的指纹一起保存。当前集合不同时，`Inspect` 返回未决定并设置 `changed`，对话框再次询问。设置版本 7 清除没有指纹的旧决定。

用户信任后，启动参数加入 `--approve`。pi 把它视为本次运行的临时批准。PiS 不写 pi 的信任文件。

`--approve` 是完整信任。资源列表必须覆盖 pi 实际会加载的资源，否则会出现没有对话框的加载。新增 pi 信任资源时，同步更新 `internal/trust` 和测试。

## 审批和计划模式

`internal/bridge/bridge.ts` 是以 `-e` 加载的 pi 扩展，在 `tool_call` 中处理工具调用：

- `permissions.rules` 中的规则按 deny、ask、allow 顺序先匹配。Smart 检查破坏性 shell、敏感和受保护读取、工作区外路径、解释器代码和修改类工具。没有 UI 时拒绝调用。子代理和 Vibe worker 设置 `PIS_ENFORCE_RULES=1`：deny 和 ask 规则阻止调用，风险调用需要 allow 规则或已保存授权。
- 会话授权保存在内存中。总是允许通过 `PIS_GRANTS_FILE` 把精确授权追加到 `permission-grants.jsonl`。
- 计划模式保留只读工具，把 `write`、`edit` 和 `multi_edit` 限制到 `PIS_PLAN_FILE`，按只读白名单检查 shell 命令，并把状态保存在 `pis-plan` 条目中。
- 目标状态保存在 `pis-goal` 条目中。目标可以有 token 预算和 shell 完成检查。bridge 从助手消息记录用量，在预算用完时发送总结轮次，并在代理结算时运行完成检查。
- 流规则检查助手文本和工具调用。规则可以发送提醒，也可以中止运行并发送规则消息作为后续输入。bridge 支持一个位于开头的 `(?i)` 标志，用于忽略大小写。
- bridge 还运行提示循环、预走模型交接、顾问审查、压缩阈值、交接检查点和批量内容省略。guard、计划、目标和界面控制包检测位于 `internal/guard`。
- `PIS_COMPUTER_CONTROL=0` 和 `PIS_BROWSER_CONTROL=0` 让 bridge 从新会话中移除对应工具，并阻止它们的 `tool_call` 事件。PiS 检查已知电脑和浏览器包，以及声明了 `computer_` 或 `browser_` 工具的包。包仍保持安装。
- `internal/guard/integrations.go` 在一次包扫描中为预走、顾问、记忆、网页访问、沙箱和审批报告已知外部包。如果所选的预走、顾问或记忆外部包未在 pi 中启用，服务为新会话回退到 PiS 内置功能。

计划模式是规则保护，不是安全边界：已批准的脚本或未知扩展工具仍可能修改文件。ADR-009、ADR-010 和 ADR-025 记录了这个边界。每种检查的细节见[功能实现](features.zh.md#审批计划模式目标和界面控制)。

## 安全边界

- 项目信任控制项目资源是否加载。
- 审批控制单次工具调用。规则和已保存的授权细化审批，不替代审批。
- 计划模式控制当前会话是否允许修改。
- 可选的沙箱设置是 pi 进程在 macOS seatbelt 或 Linux bubblewrap 上的操作系统写入边界。它不限制读取、凭据或网络。
- Vibe worker 和具名子代理关闭审批运行。它们继承权限规则和受保护路径检查。只对可信工作启动它们。
- bridge 中的网页和文档工具调用带令牌保护的回环端点。服务器从打开的会话 ID 取得工作区，通过 `internal/files` 检查每个 URL 和路径，并拒绝本地或私有地址。
- 安全扫描是本地模式检查，或对工作区差异的可选 review 模型检查。它不替代依赖审计、密钥扫描服务或代码审查。
- 系统权限、容器和虚拟机才是隔离边界。

其他事实：

- 诊断不包含 prompt。它包含脱敏日志尾部、设置、路径和实时 pi stderr 尾部。
- 文件预览和未跟踪 diff 会解析符号链接，并检查工作区边界。
- Markdown 远程图片会直接加载，ADR-019 记录了这个取舍。

## 性能约束

ADR-013 把性能作为验收条件。

主要手段：16 ms 增量合并、虚拟化对话记录和会话树、按需加载 Markdown 和语法块、从 JSONL 首次显示、会话摘要缓存、有上限的搜索读取和按需渲染工具输出。预算在 ADR-013 中；修改这些路径前先核对预算。

## 相关文档

- [本地开发](./development.zh.md)
- [功能实现](./features.zh.md)
- [测试](./testing.zh.md)
- [决策记录](./decisions.zh.md)
- [常见陷阱](./pitfalls.zh.md)

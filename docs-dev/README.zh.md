# PiS 开发文档

[English](README.md) | 简体中文

本目录说明 PiS 如何工作、如何开发和测试，以及如何发布。用户应阅读 [https://pis.modyqyw.top](https://pis.modyqyw.top) 上的指南。

PiS 是 pi 的桌面外壳。它不实现模型调用、不保存凭据，也不替换 pi 数据。修改代码前，先读[架构与数据流](architecture.zh.md)。

## 文档

| 文档 | 用途 |
|---|---|
| [架构与数据流](architecture.zh.md) | 进程模型、IPC、事件流、数据归属和安全边界 |
| [功能实现](features.zh.md) | 每个功能的位置、工作方式和测试 |
| [本地开发](development.zh.md) | 环境、命令、目录结构、生成代码和调试 |
| [测试](testing.zh.md) | 测试分层、手工检查、完整检查和已知缺口 |
| [构建、签名与发布](release.zh.md) | 版本、构建、更新密钥、发布脚本和验证 |
| [决策](decisions.zh.md) | 已接受的 ADR；设计修改前先读 |
| [陷阱](pitfalls.zh.md) | 已发生的问题和防止复发的规则 |
| [UX 与视觉方向](ux.zh.md) | 布局、交互、组件和键盘 |
| [设计系统](design-system.zh.md) | 令牌、配色、字号、组件和扩展步骤 |
| [文档站维护](docs-site.zh.md) | 在 Cloudflare Pages 构建和部署用户指南 |
| [调研](research.zh.md) | 实测事实和竞品经验 |
| [项目历史](history.zh.md) | 从起点到当前状态的简短时间线 |
| [路线图和需求](roadmap.zh.md) | 0.1.0 稳定化计划、能力缺口、外置减法、UI/UX 与代码结构 |
| [0.1.0 执行手册](0.1.0-execution-plan.zh.md) | 供执行模型按顺序实施的分批步骤与验收标准 |

## 快速开始

```sh
git clone https://github.com/ModyQyW/pis.git
cd pis
bun install
bun run dev
```

只调试 Web UI 时，运行 `bun run dev:web`。浏览器模式使用模拟数据，不连接 pi。

提交前，运行 `bun run format` 和 `bun run check`。[本地开发](development.zh.md)列出全部命令，[测试](testing.zh.md)说明检查内容。

## 仓库结构

```text
main.go                应用入口、窗口、菜单、IPC 绑定
internal/
  agent/               pi RPC 进程、命令、事件、合并、用量账本
  agents/              具名代理定义和运行记录
  app/                 项目、设置、信任、通知、代理端点
  auth/                pty 登录
  bridge/              内置 pi 扩展：审批、计划、审查、工作流、记忆、代理、LSP、DAP、附加工具
  capbuf/              命令输出有界头缓冲
  collab/              会话事件录制、回放和本地只读查看服务
  files/               文件搜索和格式预览
  forge/               通过 GitHub 和 GitLab CLI 读取和执行操作
  gitx/                Git 状态、差异、暂存、提交、还原、工作树、审查差异
  guard/               检测审批、计划、目标和界面控制包
  jsonx/               带注释 JSON 读取和普通文件检查
  mcp/                 mcp.json 管理
  memory/              本地 JSONL 记忆日志
  permissions/         规则解析和已保存授权
  piconf/              pi 设置、模型、技能、目录和包
  piinfo/              pi 查找和版本检查（已装优先，内置作为后备）
  sandbox/             macOS seatbelt 与 Linux bubblewrap 写入边界
  security/            本地工作区风险扫描与结果导出
  sessions/            会话 JSONL 读取、索引、搜索与会话操作
  settings/            应用设置、schema 迁移与仓库级覆盖
  shellpath/           登录 shell PATH
  trust/               项目信任资源和 pi 信任记录读取
  vibe/                并行持久化 pi worker 团队与审查器
frontend/
  src/app/             根组件
  src/components/      UI 组件
  src/store/           对话状态
  src/lib/             API、类型、i18n、工具
  src/mygo.ts          由 bun run generate 生成
docs-user/             用户指南（Rspress 站点），英文和中文
docs-dev/              开发文档，英文和中文
resources/             应用资源；<platform>/pi/ 存放下载的 pi
scripts/               检查、发布、下载 pi、更新密钥和发布说明表头脚本
```

## 文档规则

- 每页都有英文 `.md` 和中文 `.zh.md`，顶部带语言链接。两种语言保持同步。
- `docs-user/` 只写用户可见行为。不要加入架构、开发、发布或部署说明。
- 用户页面放在 `docs-user/en/` 和 `docs-user/zh/`。新增或移动页面时更新 `_nav.json` 和 `_meta.json`。用户链接使用站内路径，例如 `/guide/install`；Rspress 为中文页面添加 `/zh` 前缀。
- 用户截图放在 `docs-user/public/images/`。开发页面可以用相对路径引用。
- 移动页面前，先在仓库中搜索旧路径。
- 不创建归档目录。当前调研放 `research.md`，取舍放 `decisions.md`，时间线放 `history.md`，版本变化放 `CHANGELOG.md`。
- 文档和注释使用 ASD-STE100 风格。代码变更时同步更新对应页面。

## 相关文件

- `mygo.config.ts`：应用名、slug、bundle ID、默认版本。
- `rspress.config.ts`：文档语言、域名和主题。
- `package.json`：开发、检查、构建和文档命令。
- `scripts/check.sh`：完整检查。
- `scripts/release.sh`：发布流程。
- `scripts/fetch-pi.sh`：为指定平台下载内置 pi。
- `AGENTS.md`：代理入口和工作规则。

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
| [项目历史](history.zh.md) | 从起点到当前状态的简短时间线 |

## 快速开始

```sh
git clone https://github.com/ModyQyW/pis.git
cd pis
bun install
bun run dev
```

只调试 Web UI 时，运行 `bun run dev:web`。浏览器模式使用模拟数据，不连接 pi。

提交前，运行 `bun run format` 和 `bun run check`。[本地开发](development.zh.md)列出全部命令，[测试](testing.zh.md)说明检查内容。

## 文档规则

- 每页都有英文 `.md` 和中文 `.zh.md`，顶部带语言链接。两种语言保持同步。
- `docs-user/` 只写用户可见行为。不要加入架构、开发、发布或部署说明。
- 用户页面放在 `docs-user/en/` 和 `docs-user/zh/`。新增或移动页面时更新 `_nav.json` 和 `_meta.json`。用户链接使用站内路径，例如 `/guide/install`；Rspress 为中文页面添加 `/zh` 前缀。
- 用户截图放在 `docs-user/public/images/`。开发页面可以用相对路径引用。
- 移动页面前，先在仓库中搜索旧路径。
- 不创建归档目录。已接受的取舍放 `decisions.md`，项目时间线放 `history.md`，版本变化放 `CHANGELOG.md`。
- 文档和注释使用 ASD-STE100 风格。代码变更时同步更新对应页面。

## 相关文件

- `mygo.config.ts`：应用名、slug、bundle ID、默认版本。
- `rspress.config.ts`：文档语言、域名和主题。
- `package.json`：开发、检查、构建和文档命令。
- `scripts/check.sh`：完整检查。
- `scripts/release.sh`：发布流程。
- `scripts/fetch-pi.sh`：为指定平台下载内置 pi。
- `AGENTS.md`：代理入口和工作规则。

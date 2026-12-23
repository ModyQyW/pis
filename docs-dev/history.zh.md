# 项目历史

[English](history.md) | 简体中文

本页记录 PiS 的构建过程。已接受的取舍见[决策](decisions.zh.md)。版本变化和日期见[更新日志](../CHANGELOG.zh.md)。

## 起点

PiS 最初是 mygo 上围绕 pi 的桌面外壳：一个小型原生窗口，带对话记录、真实 pi 会话、审批、计划模式、扩展和发布流程。它不是第二个代理运行时。它不保存凭据，也不替换 pi 数据。ADR-023 后来把未修改的 pi 独立包随应用一起发布。

早期原型确认了五项限制：

- RPC 复用真实 pi 扩展，并隔离崩溃。
- SDK 需要重新实现加载器、登录和扩展 UI 桥。
- 首次显示直接读取 JSONL 比等待 `get_messages` 快。
- RPC 无法显示 pi 的项目信任提示，所以 PiS 在启动 pi 前询问。
- pi 的 RPC UI 子集有局限。PiS 说明这些局限，不伪造 TUI 组件。

## 架构

PiS 使用 RPC；每个打开的会话一个 pi 进程；启动前由应用处理信任；首次显示使用 JSONL 且以 pi 为准；使用 16 ms 合并的增量流；并内置 `pis-*` bridge。会话和凭据留在 pi。应用设置使用一个小的版本化文件。完整理由记录在[决策](decisions.zh.md)。

## 里程碑

V1 交付真实 pi 会话、流式 Markdown、工具卡片、审批、计划模式、更改、工作树、搜索、扩展、本地化和打包。0.0.30 到 0.0.46 增加审查和 diff 评论、Git 暂存和提交、代码托管、模型角色、用量、具名代理、记忆、LSP 和 DAP 工具、工作流循环和流规则、命名配置、会话操作、多根目录工作区、安全扫描、诊断、实时协作、检查点和外部包来源。

0.0.47 增加侧边栏中的活动会话状态收件箱、带 pi-rewind 的检查点来源选择、首次运行限制说明、CI 格式检查加固、内部包覆盖检查、依赖更新，以及 `internal/app`、`internal/bridge` 和前端 API 与语言模块的拆分。

0.0.48 增加更新、外观和文字设置的卡片布局；八套带实时预览的色板；代码和文字字体族与正文字号；未保存的 pi 可执行文件路径确认；以及设置中的重启并更新操作。

[功能实现](features.zh.md)把功能对应到当前代码。[测试](testing.zh.md)列出检查分层和发布证据。

## 当前状态

- 0.0.48 是当前公开版本。
- macOS arm64 是主要手动验证平台。CI 在 macOS、Windows 和 Linux 上运行运行时自检；Windows 和 Linux 的完整手动桌面 QA 仍有限。
- 没有 Apple 签名 secret 时，macOS 使用 ad-hoc 签名，未公证。设置 secret 后，发布 workflow 可以签名并公证应用。Windows 安装包未签名。
- 更新使用 GitHub Releases 和 Ed25519 密钥，下载完整归档（无增量）。`scripts/test-installed-update.sh` 检查本地已签名更新。
- 文档站地址是 `https://pis.modyqyw.top`。
- 用户指南、开发文档和更新日志提供两种语言。

## 相关文档

- [决策](decisions.zh.md)
- [陷阱](pitfalls.zh.md)
- [构建、签名与发布](release.zh.md)

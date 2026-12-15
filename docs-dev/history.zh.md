# 项目历史

[English](history.md) | 简体中文

本页简短记录 PiS 的构建过程。实测调研在[调研](research.zh.md)，已接受的取舍在[决策](decisions.zh.md)。版本变化和日期在[更新日志](../CHANGELOG.zh.md)。

## 起点和调研

PiS 最初是 mygo 上围绕 pi 的桌面外壳：一个小型原生窗口，带丰富的对话记录、真实 pi 会话、审批、计划模式、扩展和发布流程。它不是第二个代理运行时，也不保存凭据或替换 pi 数据。ADR-023 后来把未修改的 pi 独立包随应用一起发布。

调研比较了 mygo、pi 的 RPC 和 SDK 方式，以及五个已有的 pi 客户端。它原型验证了 RPC 会话、扩展 UI、项目信任、243 条消息的恢复会话、pty 登录和 mygo hello 构建。主要发现：

- RPC 复用真实 pi 扩展，并隔离崩溃。
- SDK 需要重新实现加载器、登录和扩展 UI 桥。
- 直接读取 JSONL 首次显示比等待 `get_messages` 快。
- RPC 无法显示 pi 的项目信任提示，所以应用必须自己询问。
- pi 的 RPC UI 子集是真实限制；PiS 说明这一点，不伪造 TUI 组件。

## 决策与构建

主要架构选择是：使用 RPC；每个打开的会话一个 pi 进程；启动前由应用处理信任；JSONL 首次显示且 pi 为准；16 ms 合并的增量流；内置 `pis-*` bridge；会话和凭据归 pi 所有；系统 webview 中的小型版本化设置文件。完整理由记在 ADR 中。

V1 从 Go/React 外壳发展到真实 pi 会话、流式 Markdown、工具卡片、审批、计划模式、更改、工作树、搜索、扩展、本地化和打包。后续版本加入了 Pi 配置界面、macOS 写入沙箱、权限规则和授权、随应用发布 pi，以及 0.0.30 的工作流功能：审查、暂存和提交、代码托管、角色、费用统计、具名代理、本地记忆和 LSP/DAP 工具。0.0.31 修复了 0.0.30 审查发现的正确性和安全问题。0.0.32 加入目标预算和循环、Prewalk、顾问、语音、计划审查、结构化编辑、文件预览格式、压缩控制、流规则、会话操作、配置、扩展目录、快捷键和输入框 Vim 模式。0.0.33 修复了 0.0.32 复核发现的正确性和安全问题。0.0.34 加入 Vibe 模式、多根目录工作区、安全扫描、诊断包、实时协作、仓库级设置、Linux bubblewrap 沙箱、会话分页和持久索引、原生菜单本地化、包冲突检测、首次启动清单、CI 运行时自检、可选 macOS 签名和公证 secret、固定 pi 发布检查，以及翻译和文档链接检查。

[功能实现](features.zh.md)把结果对应到当前代码。[测试](testing.zh.md)列出验证分层和最近一次发布检查。

## 当前状态

- 0.0.34 是当前公开版本。
- macOS arm64 是主要手动验证平台。CI 在 macOS、Windows 和 Linux 上运行运行时自检；Windows 和 Linux 的完整手动桌面 QA 仍有限。
- 没有 Apple 签名 secret 时，macOS 使用 ad-hoc 签名，未公证。设置 secret 后，发布 workflow 可以签名并公证应用。Windows 安装包未签名。
- 更新使用 GitHub Releases 和 Ed25519 密钥，下载完整归档（无增量）。`scripts/test-installed-update.sh` 检查本地已签名更新。
- 文档站地址是 `https://pis.modyqyw.top`。
- 用户指南、开发文档和更新日志提供两种语言。

## 相关文档

- [调研](research.zh.md)
- [决策](decisions.zh.md)
- [陷阱](pitfalls.zh.md)
- [构建、签名与发布](release.zh.md)

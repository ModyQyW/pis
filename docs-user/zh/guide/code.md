# 代码智能

PiS 向模型提供语言服务器和调试器工具。它们是模型工具，不是单独的代码面板。模型在需要定义、引用、重命名、诊断或运行时状态时调用。

PiS 不内置语言服务器或调试适配器。请先安装对应语言的服务器。

## 语言服务器

bridge 在工具首次需要时，为每个语言根启动一个服务器，并保留给后续调用。它用工作区作为工作目录，丢弃服务器 stderr。

| 语言 | 服务器 | 项目标记 |
|---|---|---|
| Go | `gopls` | `go.mod` |
| TypeScript、JavaScript | `typescript-language-server` | `package.json` |
| Python | `pyright-langserver` | `pyproject.toml` 或 `setup.py` |
| Rust | `rust-analyzer` | `Cargo.toml` |
| C、C++ | `clangd` | `compile_commands.json` 或 `CMakeLists.txt` |

安装示例：

```sh
go install golang.org/x/tools/gopls@latest
npm install -g typescript typescript-language-server
npm install -g pyright
rustup component add rust-analyzer
```

`clangd` 请用系统包管理器安装，具体命令取决于平台。

模型可以调用：

- `pis_lsp_definition`：查找符号定义。
- `pis_lsp_references`：列出工作区引用。
- `pis_lsp_rename`：重命名符号并应用服务器的编辑。
- `pis_lsp_diagnostics`：读取一个文件的诊断。

重命名会修改文件。提交前先检查结果。

### 自定义服务器

把 `PIS_LSP_SERVERS` 设为按服务器 id 索引的 JSON 对象。使用默认 id 的条目会替换该默认项。`extensions` 接受带顶层 `languageId` 的字符串，或包含 `extension` 和 `languageId` 的对象。

```json
{
  "go": {
    "extensions": [{ "extension": ".go", "languageId": "go" }],
    "command": ["gopls"],
    "rootMarkers": ["go.mod"]
  }
}
```

## 调试适配器

`pis_debug` 工具为工作区启动一个 Debug Adapter Protocol 会话。一个工作区保留一个会话；再次启动会替换旧会话。

默认行为：

- 装有 `dlv` 时，PiS 使用 `dlv dap`。
- 否则设置 `PIS_DAP` 或创建 `<workspace>/.pis/dap.json`。项目的 `.pis/dap.json` 需要项目信任。项目未信任时，设置 `PIS_DAP` 或信任项目。

```json
{
  "command": ["dlv", "dap", "--listen=127.0.0.1:0"],
  "transport": "tcp",
  "port": 0,
  "program": "./cmd/app",
  "args": [],
  "cwd": "."
}
```

`transport` 为 `stdio` 或 `tcp`。带 `--listen` 参数时默认选 `tcp`。`program` 和 `cwd` 传给适配器的启动请求。

操作：

- `start`：启动程序，可带断点。
- `breakpoints`：为文件设置断点。
- `continue`：继续到下一次停止。
- `stack`：读取调用栈。
- `variables`：读取栈帧变量。
- `stop`：停止适配器和程序。

`start` 的审批提示显示适配器命令。无效的 `start` 请求会保留活动会话。

在计划和审查模式中，`pis_debug` 只能读取调用栈和变量。`start`、`breakpoints`、`continue` 和 `stop` 被阻止。

`debugpy`、`lldb-dap` 和 `node` 适配器需要显式配置。PiS 不安装任何适配器。

## 编辑和读取工具

bridge 还注册帮助模型修改结构化文件、读取压缩包和数据库的工具：

- `pis_conflicts` 列出、读取和解决单个文件中的编号合并冲突块。
- `pis_notebook` 列出、读取、编辑和插入 Jupyter notebook 单元格，不直接编辑原始 JSON。
- `pis_ast_edit` 用 `ast-grep` 按语法形状搜索或替换代码。默认只预览，`apply` 为 true 才写入。需要 `ast-grep` 命令。
- `pis_archive` 列出 zip 和 tar 条目，并读取一个文本成员。
- `pis_sqlite`：列出表、显示 schema、运行只读 `SELECT` 查询。
- `pis_web_fetch`：读取公共 HTTP 或 HTTPS 页面的文本。它拒绝本地和私有网络地址。
- `pis_web_search`：通过 DuckDuckGo 搜索网页。在设置 → 网页访问中开启。查询会离开这台电脑。结果包含标题、URL 和简短摘要。
- `pis_read_document`：读取工作区内 PDF、Word、PowerPoint、Excel 或 EPUB 文件的文本。它不读取工作区外文件。

网页和文档工具通过 PiS 中带令牌保护的回环端点发送请求。PiS 检查会话工作区、URL 地址和文档边界。工具输出中的文本最多 20,000 个字符。

只有模型请求时，这些工具才修改工作区文件。审批与其他工具调用相同。

## 限制

- 工具要求服务器或适配器在 `PATH` 中，或提供显式命令。
- 没有代码智能界面、边栏标记或悬停卡片。模型在对话中报告工具输出。
- 语言服务器可以看到工作区并读取项目文件。只运行你信任的服务器。
- 调试适配器会以你的权限启动子进程。
- 服务器 stderr 被丢弃。启动失败会显示为带命令和退出状态的工具错误。
- 工作区关闭时停止服务器进程。崩溃后下一次调用会重试。

## 下一步

- [扩展](/zh/guide/extensions)：加载其他 pi 工具。
- [信任、审批与计划模式](/zh/guide/approvals)：控制工具调用。
- [故障排查](/zh/reference/troubleshooting)：解决启动和路径问题。

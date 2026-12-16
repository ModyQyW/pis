# Code intelligence

PiS gives the model language-server and debugger tools. They are model tools, not a separate code panel. The model calls them when a question needs a definition, a reference, a rename, a diagnostic, or live debugger state.

PiS does not bundle a language server or a debug adapter. Install the one for your language first.

## Language servers

The bridge starts one server per language root when a tool first needs it, and keeps it for later calls. It uses the workspace as the working directory and discards server stderr.

| Language | Server | Project marker |
|---|---|---|
| Go | `gopls` | `go.mod` |
| TypeScript, JavaScript | `typescript-language-server` | `package.json` |
| Python | `pyright-langserver` | `pyproject.toml` or `setup.py` |
| Rust | `rust-analyzer` | `Cargo.toml` |
| C, C++ | `clangd` | `compile_commands.json` or `CMakeLists.txt` |

Install examples:

```sh
go install golang.org/x/tools/gopls@latest
npm install -g typescript typescript-language-server
npm install -g pyright
rustup component add rust-analyzer
```

Use your package manager for `clangd`. The exact command depends on the platform.

The model can call:

- `pis_lsp_definition`: find where a symbol is defined.
- `pis_lsp_references`: list references across the workspace.
- `pis_lsp_rename`: rename a symbol and apply the server's edits.
- `pis_lsp_diagnostics`: read diagnostics for one file.

A rename edits files. Review the result before you commit.

### Custom servers

Set `PIS_LSP_SERVERS` to a JSON object keyed by server id. An entry with a default id replaces that default. `extensions` accepts strings with a top-level `languageId`, or objects with `extension` and `languageId`.

```json
{
  "go": {
    "extensions": [{ "extension": ".go", "languageId": "go" }],
    "command": ["gopls"],
    "rootMarkers": ["go.mod"]
  }
}
```

## Debug adapters

The `pis_debug` tool starts a Debug Adapter Protocol session for the workspace. A workspace keeps one session; starting again replaces it.

Default behavior:

- PiS uses `dlv dap` when `dlv` is installed.
- Otherwise set `PIS_DAP` or create `<workspace>/.pis/dap.json`. A project `.pis/dap.json` needs project trust. Without trust, set `PIS_DAP` or trust the project.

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

`transport` is `stdio` or `tcp`. A `--listen` argument selects `tcp` by default. `program` and `cwd` are passed to the adapter launch request.

Actions:

- `start`: launch the program with optional breakpoints.
- `breakpoints`: set breakpoints for a file.
- `continue`: continue to the next stop.
- `stack`: read stack frames.
- `variables`: read variables in a frame.
- `stop`: stop the adapter and the program.

The approval prompt for `start` shows the adapter command. An invalid `start` request keeps the active session.

In plan and review modes, `pis_debug` can read stack frames and variables only. `start`, `breakpoints`, `continue`, and `stop` are blocked.

`debugpy`, `lldb-dap`, and `node` adapters work through an explicit configuration. PiS does not install any adapter.

## Editing and read tools

The bridge also registers tools that help the model change structured files and read archives or databases:

- `pis_conflicts` lists, reads, and resolves numbered merge-conflict blocks in one file.
- `pis_notebook` lists, reads, edits, and inserts Jupyter notebook cells without editing raw JSON.
- `pis_ast_edit` searches or replaces code by AST shape with `ast-grep`. It previews by default and writes only when `apply` is true. It needs the `ast-grep` command.
- `pis_archive` lists zip and tar entries and reads one text member.
- `pis_sqlite` lists tables, shows the schema, and runs read-only `SELECT` queries.
- `pis_web_fetch` reads text from a public HTTP or HTTPS page. It refuses local and private network addresses.
- `pis_web_search` searches the web through DuckDuckGo. Turn it on in Settings → Web access. Queries leave this computer. Results contain a title, URL, and short snippet.
- `pis_read_document` reads text from a PDF, Word, PowerPoint, Excel, or EPUB file inside the workspace. It does not read outside the workspace.

The web and document tools send their request through a token-protected loopback endpoint in PiS. PiS checks the session workspace, URL addresses, and document boundaries. Returned text is capped at 20,000 characters in the tool output.

These tools change workspace files only when the model asks them to. Approvals apply to the same tool calls as other tools.

## Limits

- The tools need a server or adapter on `PATH`, or an explicit command.
- There is no code-intelligence UI, gutter marker, or hover card. The model reports tool output in the chat.
- A language server sees the workspace and can read project files. Run only servers you trust.
- A debug adapter starts a child process with your permissions.
- Server stderr is discarded. A failed start appears as a tool error with the command and exit state.
- Server processes stop when the workspace closes. A crash is retried on the next call.

## Next

- [Extensions](/guide/extensions): load other pi tools.
- [Trust, approvals, and plan mode](/guide/approvals): control tool calls.
- [Troubleshooting](/reference/troubleshooting): solve start and path problems.

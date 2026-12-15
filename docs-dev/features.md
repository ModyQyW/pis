# Feature implementation

[English](features.md) | [简体中文](features.zh.md)

This page maps each user feature to its code path, data source, and tests. Read it before you change a feature.

## Session start and resume

`Agent.Start` validates the working directory, starts `pi --mode rpc`, and waits for `get_state`.

- A new session uses a generated app id as `--session-id`.
- A resume uses `--session <path>` and gets a new app id. If a live session already uses that file, `Start` returns the live session and does not start a second pi process.
- `CloseByFile` closes every live session that uses the file.
- `--approve` is added only after project trust.
- The bridge loads with `-e <bridge>`.
- `fetchState` fills the model, session file, session name, and run state.

The manager maps the app id to the process. The process owns stdin, stdout, stderr, pending calls, and the stderr tail.

`Start` publishes the process under the manager lock. If `Close` or `Shutdown` removed the session while the process was starting, `Start` closes the new process and returns `ErrNoSession`. `Close` and `Shutdown` ignore sessions that do not have a process yet.

`onExit` removes the session from the map and emits a `status: exited` event. Every pending call receives `pi exited`.

Tests: `internal/agent/manager_integration_test.go` (opt-in real pi), `internal/agent/manager_test.go`, `internal/agent/coalesce_test.go`, `internal/agent/process_test.go`.

## Chat tree and deletion

`Sidebar` shows projects as expandable tree nodes. Each node lists its live and recent sessions. A chat row has a trash icon for single deletion. Hovering a project shows three buttons: New chat starts a session in that project, Select chats turns that project's rows into checkboxes with a bulk delete action, and Remove project calls `Desktop.RemoveRecent` after a confirmation.

`RemoveRecent` forgets the workspace in `settings.json`; it never touches project files, and it accepts a folder that no longer exists. Closing live sessions of that project happens first.

The sidebar search matches project names, project paths, and chat titles. A project match shows all its chats; a chat-only match shows the project with the matching chats. `App.tsx` loads up to 80 sessions per recent project in parallel and refreshes them when the project list or open session paths change. `sessions.List` reads file metadata first, sorts newest first, and scans only until the requested limit is full.

`App.tsx` opens one confirmation for all target paths. It closes each live session with `Agent.Close`, then calls `Sessions.Delete` for the file. `Sessions.Delete` moves the file to the system Trash; project files are untouched.

Tests: `frontend/src/store/chat.test.ts` covers close during start; delete uses the existing session service.

## Session tree dialog

`SessionTreeDialog` flattens the branch tree into pre-order rows and renders them with `useVirtualizer`. Only rows around the viewport enter the DOM, so a long session does not create one button per entry. Row heights are measured because a title can wrap to two lines. Indentation stops at 12 levels; a long linear session keeps a readable title instead of pushing it off the dialog.

A 5,000-entry mock tree rendered 24–25 rows at a time and reached the leaf after one scroll. The dialog reads the tree only when it opens.

## Streaming

pi emits token deltas as `message_update` events. The Go coalescer merges them in a 16 ms window by session, type, and content index.

The frontend store keeps a `live` assistant object. `text` and `thinking` events update live blocks. `message_end` appends a full entry and clears the live object.

`indexEntries` compiles the recorded entries once per change to entries or tool runs. `withLive` appends the live assistant item and the truncation note. A streaming delta copies only the item array and does not rebuild the recorded items.

Edge cases:

- A non-delta event flushes pending text first.
- A tool call start and end flush text.
- Deltas with the same content index and type merge.
- The full message in `message_end` replaces the live blocks.

Tests: `internal/agent/coalesce_test.go`, `frontend/src/lib/transcript.test.ts`, `frontend/src/store/chat.test.ts`.

## Transcript

`frontend/src/lib/transcript.ts` builds display items from:

- Session entries from JSONL or the live store.
- Live assistant blocks.
- Tool runs.

It pairs tool calls with tool results by id. An orphan tool result becomes its own row. Compaction and branch summaries become separators. Extension `custom_message` entries render from top-level `content`; a legacy `{role, content}` object also works. A `background-task-notification` entry becomes a compact notice with the task name, status, error, and exit code instead of raw XML. Malformed message content is ignored, and an error boundary keeps one render failure from blanking the window.

`SessionTranscript` uses TanStack Virtual. It renders the visible area and overscan, measures dynamic rows, and keeps the viewport pinned while the reader stays at the bottom.

Thinking rows show the assistant message `durationMs` as an approximate
duration; pi records no separate thinking timer. Intermediate text that
accompanies a tool call folds into that segment's thinking row, so the final
answer reads alone. Each message footer shows its local wall-clock time;
assistant model, token, cost, and duration metadata appear on hover. A run that
stops early shows its stop reason.

Markdown is lazy. `Markdown.tsx` configures Streamdown with code, math, CJK, and Mermaid plugins. The code font size comes from a CSS variable.

Tests: `frontend/src/lib/transcript.test.ts`.

## Tool cards

Tool data comes from two sources:

- `tool_execution_start`, `tool_execution_update`, and `tool_execution_end` events create a `runs` record.
- Tool result messages in the transcript carry the final result.

`ToolCard` shows the tool name, target, status, duration, output, diff or patch, images, and arguments. Cards start collapsed and show no output preview; expand one to see the result. Long output is clamped to a fixed height with a Show all / Show less control. A tool call with `ask_user_question` becomes a question card with the selected answers; multiple questions show one at a time with previous and next controls.

The tool target comes from common argument shapes: `command`, `path`, `pattern`, `questions`, and `description`.

Tests: `frontend/src/lib/questions.test.ts`, `frontend/src/lib/transcript.test.ts`.

## Settings

`SettingsDialog.tsx` holds the section table, search, and the general sections. Appearance and Notifications are separate sections; the standalone Providers page is gone, and signing in lives in Pi configuration → Models and providers. Pi configuration sections render through `PiConfigPanel` with a `section` prop. The panel stays mounted after the first visit so edits survive a section switch.

Search matches section labels and setting keywords in the current language and opens the first match.

`Select` wraps Base UI Select; `Combobox` wraps Base UI Combobox with filtering and an optional popup side rail. The provider and model defaults use `Combobox`. The model list is scoped to one provider. When the provider is Automatic, the model popup shows a provider rail and the reader selects one provider to filter the list. Opening a combobox selects its current label, so typing filters the list instead of appending to the value. The session model picker has its own search field.

The Skills section puts Add skill path above the list, filters skills as you type, and links to skills.sh. A skill row shows a Sparkles icon with a tooltip that explains a skill, and the section title has an info tip. The Extensions section puts the extension path and package forms above their lists. The MCP section links to pi's MCP documentation.

Settings adds Models and roles, Usage and spend, and Memory sections. The role editor uses the same model list as the picker, and presets use the picker's thinking levels.

Settings → pi executable shows the version and the source. Automatic discovery uses a compatible installed pi, then the bundled copy. `Bundled with PiS` means the copy in the app's resources. Use built-in clears a custom path, stores the bundled choice, and forces that copy. Use path pins one absolute path; PiS then reports that path's error instead of switching. To return to automatic discovery, clear the path and click Use path.

Native selects and checkboxes are not used. `Checkbox` wraps Base UI Checkbox and is disabled explicitly inside busy fieldsets.

## Composer

`Composer.tsx` handles text, drafts, attachments, file search, commands, and the model picker entry point.

- Drafts save per session under the `pis:draft:` key. A failed send restores the draft and attachments.
- `@` search calls `Files.Search`. The Go service caches the file list and ranks paths by basename and path score.
- `/` lists commands from `get_commands`.
- Images up to 10 MB and text files up to 512 KB become attachments.
- A text-only attachment sends a message with a `<file>` block and no prompt text.
- The send key comes from `settings.sendOnEnter`.
- While a session streams, a new prompt uses `streamingBehavior: "steer"`.
- Clicking the context percentage opens a panel with the exact used and total token counts, an estimated split by system prompt, tools, skills, project context, and messages, the free space, and a Compact context action. `sessions.Read` reconstructs the current system prompt from system-message patches and the latest compaction snapshot; category values use pi's character-based estimate and are labeled as estimates.

Tests: `frontend/src/store/chat.test.ts`, `internal/files/files_test.go`, `internal/sessions/sessions_test.go`.

## Trust

`internal/trust/Inspect` builds the resource list.

- It checks `.pi` resources in the workspace root.
- It checks `.agents/skills` in the workspace and every ancestor.
- It excludes the user's own `~/.agents/skills`.
- It reads the saved PiS decision, then the nearest pi `trust.json` record.
- An undecided project shows the trust dialog.
- A project `sessionDir` is used only after the project is trusted; untrusted projects use the user and standard pi session directories.

A trusted project starts pi with `--approve`. PiS never writes the pi trust file.

Tests: `internal/trust/trust_test.go`.

## Approvals, plan mode, and goals

`internal/bridge/bridge.ts` runs inside pi.

- The `tool_call` handler checks the policy and the tool input.
- Smart checks destructive shell, sensitive files, outside-workspace paths, and change tools. Destructive shell covers recursive removal with `-r`, `-R`, or `--recursive`, forced `git clean`, forced, mirror, and deleting pushes, discarded changes, branch deletion, stash deletion, and package installs and runners in their short forms (`npm i`, `npm ci`, `npx`). A sensitive name is checked with or without a path, so `cat id_rsa` asks.
- Smart also checks reads of sensitive and protected paths, searches outside the workspace, inline interpreter code, script interpreters, command substitution, destructive `find` and `fd` actions, and write redirects. A redirect matches with or without a space before the operator.
- Smart protects reads of pi agent configuration, including `models.json`, which holds provider API keys.
- `internal/permissions` parses the one-rule-per-line text in `permissions.rules` and rejects unknown actions, empty matches, and a match on a tool without matchable input. `Parse` normalizes actions and tool names to lowercase, and `SetPreferences` stores the canonical text. The manager passes the text to the bridge as `PIS_RULES`. The bridge matches actions and tools without regard to case.
- Path rules match without regard to letter case.
- The bridge matches rules in this order: deny, ask, allow. A rule can name a shell command glob or a path glob. `allow` skips Smart and Ask all; `ask` offers only Allow once and Deny; `deny` returns a block.
- Always allow writes one exact grant to `<dataDir>/permission-grants.jsonl`, and `PIS_GRANTS_FILE` points the bridge at it. Settings lists the grants and can clear them. Rules and grants apply to new sessions.
- A session grant key is `tool + command or path`; a saved grant uses the same key.
- A denied call returns `{ block: true, reason }`.
- Plan mode limits the active tool set, injects instructions, and blocks change tools. It keeps `write`, `edit`, and `multi_edit` active and allows them only for the plan file (`PIS_PLAN_FILE`, under the app data folder).
- The checker strips a directory prefix from `argv[0]`, so `/usr/bin/git status` is treated as `git status`; it validates the command name, not which binary on disk runs.
- Plan-mode shell is an allowlist, not a blacklist: each segment must start with a known read-only command, quotes are respected so `grep "a > b"` runs, and an unquoted redirect, substitution, interpreter, or unknown binary is refused. `git` and package runners are checked by subcommand.
- `plan_mode_complete({ plan })` records the plan, and PiS asks before sending `Implement the plan.` after leaving plan mode.
- Plan state is stored in a `pis-plan` entry and restored on session start. A restore reads the entry and does not write a new one, so a resumed session does not grow.
- Settings → Plan mode picks the implementation. `internal/guard/plan.go` detects `pi-plan-mode` and `plannotator` in pi `settings.json` and in `node_modules`; `PlanMode` persists the choice, and a package that disappears falls back to the built-in mode.
- `internal/guard/guard.go` classifies other extensions by what they do to a tool call. An `approval` package (`cc-safety-net`, `pi-permission-system`, `@juicesharp/rpiv-permissions`) owns the prompt, so PiS approvals go off unless forced. A `sandbox` package (`pi-sandbox`, `pi-agent-sandbox`, `pi-deltabox`) only limits reach, so PiS approvals stay on. `Detected` counts a package only when pi loads resources from it: an entry with `autoload: false` and no resource list is skipped, and an installed package that settings do not list is skipped. `Detected` returns an empty slice, never nil, because the UI reads its length.
- Settings → Approvals lists every source with an Active, Off, or Installed badge and a documentation link. Selecting PiS forces the guard on; selecting an approval extension turns PiS approvals off. The policy row (Smart, Ask all), the Rules field, and the saved grants appear while PiS is active. A rule or grant edit applies to new sessions.
- Settings → Plan mode always lists PiS built-in, `pi-plan-mode`, and Plannotator. An uninstalled option is disabled; each row links to its repository or the PiS approvals page.
- Settings → Goal selects the goal source. `internal/guard/goal.go` detects `pi-goal-x` and `pi-codex-goal` in the pi `settings.json` files and in `node_modules`. `GoalMode` stores the selection. If the package is absent, the mode falls back to Pis. The `off` mode hides the button.
- The bridge keeps the built-in goal in a `pis-goal` entry. It restores the entry on session start. It provides `/pis-goal set|clear` and adds the objective to the system prompt on each run. The `pis:goal` status carries the objective to the composer.
- Settings → Goal lists the built-in source, each detected package, and Off. Each row links to its repository or the PiS settings page.
- The two goal packages declare the same tools. pi exits when both are enabled. Settings → Goal shows a warning. PiS does not disable a package.
- `internal/guard/surface.go` detects computer-control and browser-control packages in pi's `settings.json` files and in `node_modules`. `Bootstrap` sends two lists. Settings → Computer control and Browser control show each known package, its install state, and a documentation link. Two browser packages use the `browser_` prefix, and Settings warns when both are installed.
- The bridge recognizes the tool names of the detected surfaces. In plan mode it keeps the read-only observation tools active and blocks the changing tools. Smart approvals ask before a changing surface call. The package still owns the tools; PiS only adds these rules.

Tests: `internal/bridge/bridge.test.ts`, `internal/permissions/*_test.go`, `internal/guard/surface_test.go`.

## Sandbox

`internal/sandbox` wraps a pi process in a macOS seatbelt profile when the Sandbox setting is on.

- The profile allows everything, denies `file-write*`, then allows the project, pi's agent directory, the session directories, the plan file, `TMPDIR`, `/dev`, `~/Library/Caches`, `~/.bun`, and `~/go`.
- After the allow list, a deny rule blocks program folders that run outside the sandbox: `<agent-dir>/bin`, `~/.bun/bin`, `~/.bun/install/global`, `~/go/bin`, `~/.local/bin`, `~/Library/pnpm`, `~/.local/share/pnpm`, `~/.npm-global`, and `~/.volta`. A sandboxed command cannot replace a program that the app or the shell runs later.
- The profile runs `/usr/bin/sandbox-exec` by its absolute path.
- Paths are resolved before they enter the policy, because the policy matches real paths and `/tmp` is a symlink to `/private/tmp`.
- Reads, credentials, and the network stay open. `Supported()` is false outside macOS or without `sandbox-exec`; `SetPreferences` rejects the setting there.
- `Manager.confine` wraps the command for each new session and runs the temp profile's cleanup when the process exits or fails to start. Open sessions keep the boundary they started with.
- `sandbox-exec` is deprecated by Apple. It stays the only dependency-free write boundary; a failure is reported instead of starting an unconfined process.

Tests: `internal/sandbox/sandbox_test.go` runs a real `/bin/sh` write inside and outside the project.

## Changes, files, and Git

`internal/gitx` reads Git state with fixed timeouts.

- `Status` parses `status --porcelain=v1 -z` and `diff --numstat -z`. A failed `git status` returns an error to the page.
- `Stage`, `Unstage`, `Commit`, `Diff`, `UnstagedDiff`, and `Revert` pass `--literal-pathspecs` to git, so a name with `[`, `*`, or `?` matches only that file.
- `countLines` resolves symlinks, checks the repository boundary, and counts only regular files.
- An untracked diff removes the final newline before it splits lines.
- `AddWorktree` puts `--` before the branch name.
- A rename uses the new path for its stat.
- `Diff` returns the `HEAD` diff or a full addition for an untracked file.
- `Revert` reads the full status before restoring, because a pathspec hides the rename pairing. A rename restores both the old and new path; restoring only the new one deletes it, since HEAD has no such file.
- `readStderr` uses `readRecords`, so an oversized line is skipped instead of ending the reader and leaving the child blocked on a full pipe.
- Worktree list, add, and remove wrap `git worktree`.
- `Stage` runs `git add -- <path>`; `Unstage` restores the index entry from `HEAD`; `Discard` restores tracked files.
- `StagePatch` applies selected hunks from the unstaged diff to the index with `git apply --cached --unidiff-zero`. `DiscardPatch` reverses the patch in the index and worktree. `DiffDialog` splits the unstaged diff, selects hunks, and calls these methods.
- `Commit` either commits the real index or builds a temporary index from `HEAD` plus the selected paths, so unselected staged and unstaged work stays put.
- Review targets run `git diff HEAD` for the working tree, `git show` for one commit, or `git diff base...HEAD` for a branch range. On a repository with no commit, the working-tree review has no tracked diff and still includes untracked files. A PR/MR diff comes from `internal/forge`.
- No code records which lines the agent wrote; hunk selection is manual.

`internal/files` lists Git files or walks the workspace, caches the list for 20 seconds, and previews files with a size limit. Preview and untracked diff resolve symlinks and check the workspace boundary.

Tests: `internal/gitx/integration_test.go`, `internal/gitx/gitx_test.go`, `internal/files/files_test.go`.

## Review and source control

`ReviewDialog` starts a review in the current session. `startReview` turns on review mode through a slash command, sends the diff as the prompt, and the bridge injects the review instructions. The bridge exposes only read tools and read-only surface tools while the mode is on. `review_complete` validates the verdict and findings, appends a `review` result entry, turns the mode off, and returns the structured result to the transcript.

`ForgeDialog` calls `internal/forge`, which wraps the signed-in `gh` or `glab` CLI with fixed timeouts:

- `Detect` runs `--version` and `auth status`.
- `List` and `View` read PRs, MRs, or issues as JSON.
- `Checks` reads status checks or pipeline jobs.
- `Diff` reads the PR/MR diff for a review.
- `Checkout` runs `pr checkout` or `mr checkout`.
- `Create` and `Update` create or edit a PR/MR; PiS stores no token.

Tests: `internal/forge/forge_test.go`, `internal/bridge/bridge.test.ts`.

## Roles, presets, and spend

`settings.SchemaVersion` 6 stores `roles`, `presets`, `spendCap`, and `memoryEnabled`. A role is an ordered model chain: provider, model, and thinking level, with fallbacks. `Settings → Models and roles` edits them; the model picker applies a preset in one click.

`Agent.ApplyRole` tries each model in order. The manager applies `default` at start, `plan` when plan mode turns on, `task` to named agents, and `review` when a review starts. Other roles are stored but not routed.

The manager writes each settled run to `usage.jsonl` in the app data folder. `TodayUsage` sums only today's entries. The spend cap is checked after each assistant message; when the reported cost reaches the cap, the manager aborts the run and emits `spend-cap`. `agent_settled` clears the cap flag, so each run starts with a fresh cap. pi does not expose plan limits, speed tiers, or accounts.

Tests: `internal/settings/settings_test.go`, `internal/settings/settings_v6_test.go`, `internal/agent/usage_test.go`, `internal/agent/role_test.go`.

## Named agents

`internal/agents` stores definitions and runs in the app data folder. Definitions hold a name, instructions, a tool list, and an optional model. `internal/app/agents_api.go` starts a child `Agent.Start` with approvals off, streams events into a run record, and exposes start, list, get, steer, stop, and delete over a loopback HTTP server with a per-process token in the environment.

The bridge's `pis_agent` tool calls the same endpoint, so a child can start its own child. On the HTTP route, the caller sends its session id and the server takes the workspace from that session. A caller cannot choose another workspace. A run records status, output, error, and timestamps. When a run settles, the service closes its pi process; `Stop` also closes the process. When the run list drops an old run, the service closes that process too. `AgentsDialog` defines agents and watches or steers runs.

Tests: `internal/agents/agents_test.go`, `internal/app/agents_api_test.go`, `internal/bridge/bridge.test.ts`.

## Memory

`internal/memory` is an append-only JSONL log at `<data>/memory.jsonl`. One line is one add, update, or forget operation; reads replay the log. A malformed line is skipped. `Add`, `Update`, `Forget`, `Pin`, `Search`, and `List` run under a mutex, and a single `O_APPEND` write keeps lines whole across processes.

The bridge reads and writes the same file through `PIS_MEMORY_FILE`. At session start it injects pinned and recent notes into the system prompt when `memoryEnabled` is on. `pis_memory_save`, `pis_memory_search`, and `pis_memory_forget` are the agent-facing tools. Settings shows, adds, pins, edits, and forgets notes.

Tests: `internal/memory/memory_test.go`, `internal/bridge/bridge.test.ts`.

## Code intelligence

`internal/bridge/lsp.ts` starts a language server on demand over stdio, initializes it for the workspace, and registers `pis_lsp_definition`, `pis_lsp_references`, `pis_lsp_rename`, and `pis_lsp_diagnostics`. It maps common file extensions and project markers to `gopls`, `typescript-language-server`, `pyright-langserver`, `rust-analyzer`, and `clangd` for C and C++. `PIS_LSP_SERVERS` overrides the map.

`internal/bridge/dap.ts` registers one `pis_debug` tool. It starts a DAP adapter over stdio or TCP, sets breakpoints, continues, reads stack frames and variables, and stops. `PIS_DAP` or `<workspace>/.pis/dap.json` supplies a custom adapter command. Without either, PiS uses `dlv dap` when `dlv` is installed; `debugpy`, `lldb-dap`, and `node` work through an explicit configuration.

Both tools require the server or adapter to be installed. PiS bundles neither and shows no code-intelligence UI. Child processes are stopped on workspace close.

Tests: `internal/bridge/bridge.test.ts`.

## Pi configuration

`internal/piconf` reads pi's user configuration and lists it in the Pi configuration dialog.

- `Inspect` reads `settings.json` defaults and resources, `models.json` providers (including JSONC comments and trailing commas), discovered skill folders, extension folders that pi would load, package sources, and merged MCP servers. User MCP servers are read without a workspace; project servers carry the trust state.
- Before trust, project-configured paths are listed without reading them. After trust, discovered project resources are listed with the active state; project defaults are reported separately so the user defaults stay editable.
- A fingerprint of the user-level configuration drives the confirmation banner.
- `Models` runs `pi --list-models` and parses the provider and model columns for the default-model picker.
- `SetDefaults`, `SaveProvider`, `RemoveProvider`, `AddPath`, `RemovePath`, `AddPackage`, and `RemovePackage` write pi's `settings.json` or `models.json` atomically. Every write takes pi's `<file>.lock`, and the file is read inside the lock, so a concurrent pi write cannot lose an edit. Unknown fields, legacy `skills` object fields, and per-model fields are preserved.
- `Inspect` returns only `apiKeySet` and `apiKeyEnv`; a stored key never reaches the page. A saved key goes to `models.json`, and the input stays blank on the next edit.
- Package declarations are written, not installed. pi installs them at session start.

Tests: `internal/piconf/piconf_test.go`.

## MCP

`internal/mcp` reads the user and project `mcp.json` files.

- `List` merges user and project entries. A project entry can override only `enabled`, `exposure`, and `toolExposure`.
- `Add` rejects an existing name and writes a simple entry.
- `SetEnabled` changes only the `enabled` field of the selected file.
- `Remove` deletes the entry from the selected file.
- `writeConfig` keeps unknown top-level keys and writes atomically.

`MCPDialog` accepts an empty workspace. Without a project, it lists user entries, adds and removes user-level entries, and hides the project-local option.

Tests: `internal/mcp/mcp_test.go`.

## Extensions and dialogs

pi sends `extension_ui_request` records. Go forwards them as `extension-ui` events without passing them through the event reducer.

The frontend handles:

- `notify`: toast.
- `setStatus`: status rail.
- `setWidget`: widget area when the setting is on.
- `setTitle`: stored, not displayed.
- `set_editor_text`: composer text.
- `select`, `confirm`, `input`, `editor`: inline dialog dock.

Dialog responses go back with `Agent.RespondUI`. A dialog with a timeout is dismissed in the UI when the timeout expires. Events for a closed session are dropped.

Tests: `frontend/src/store/chat.test.ts`.

## Session search and command palette

`internal/sessions.Search` scans recent sessions and the active branch.

- It matches the title first.
- It reads the newest 2 MB of each session for a query and walks the active branch inside that window.
- Summary reads cache by path, cwd, mtime, and size.
- `List` filters a shared session directory by the header cwd.

`CommandPalette` debounces queries by 180 ms and merges command actions with session hits. Typing clears the previous hits at once, and Enter ignores a session hit while its search is still running, so a fast query change cannot open an old result.

Tests: `internal/sessions/sessions_test.go`.

## Settings and interface language

`internal/settings` stores a versioned JSON file.

- `merge` fills missing values and migrates old files.
- A load error returns defaults and is reported. The next `Update` preserves the unreadable file as `settings.json.corrupt-<timestamp>` before writing.
- Version 2 adds `sendOnEnter`; a version 1 file keeps Enter as the send key.
- Version 5 adds the update interval and the update behavior switches. An older file gets the defaults, not zero values.
- `SetPreferences` validates ranges and language values.
- `App.tsx` applies `--code-font-size` and `--ui-scale` before paint.
- Code surfaces use `--code-font-size`; the body uses `--ui-scale`.
- The Settings dialog has General and Pi configuration tabs. The Pi tab renders `PiConfigPanel`; the launch review renders the same panel in `PiConfigDialog`.

The frontend dictionary is in `frontend/src/lib/i18n.ts`. `t()` is called during render. Missing keys fall back to the English source.

Tests: `internal/settings/settings_test.go`, `frontend/src/lib/i18n.test.ts`.

## Updates and release

The mygo updater plugin uses GitHub Releases. `main.go` starts it with the saved check interval, so a changed interval applies at the next launch. `internal/app/updates.go` reads the plugin state for Settings and the top bar.

- Settings → Updates shows the current version, the last state, and three actions: open the update window, download a version without a restart, and open the release page.
- `DownloadUpdate` calls `mygo.Updater.Check` and `Install`. The staged version is kept in the service so the page can name it.
- The top-bar Restart to update button appears when an update is ready and the setting is on. It calls `mygo.App.Relaunch`.
- The update switches live in two places. Automatic checks and automatic downloads stay in the plugin's `updater.json`; the interval, button, resume, and run guard are PiS settings.
- `BlockUpdateWhileRunning` makes PiS refuse a check, a download, and a restart while a session runs. The plugin window is a separate path.
- `ResumeAfterUpdate` gates the launch restore of the last chat. With it off, PiS does not reopen the chat after any restart.
- A build without updates returns a message that names the release page.

`scripts/release.sh` prepares the version, CHANGELOG, tag, release workflow, asset verification, and publication.

Release notes are the matching CHANGELOG section. The script extracts it to a temporary file for `gh release edit`.

See [Build, sign, and release](release.md).

## Where to add tests

Add a test when a change touches:

- Session parsing, limits, or cache behavior.
- Tool result pairing or transcript rendering.
- Approval, trust, or plan rules.
- File or path boundaries.
- MCP merge or write behavior.
- Store state that can lose user input or leak a process.
- Settings migration, roles, presets, or spend caps.
- Agent run limits, steering, or approval state.
- Memory replay, validation, or prompt injection.
- LSP/DAP process lifecycle or tool output.

See [Testing](testing.md) for commands and layers.

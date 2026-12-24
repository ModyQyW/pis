# Feature implementation

[English](features.md) | [简体中文](features.zh.md)

This page maps each user feature to its code path, data source, and tests. Read it before you change a feature. For layout and visual rules, see [UX and visual direction](ux.md); for the reasoning behind a design, see [Decisions](decisions.md).

## Session start and resume

`Agent.Start` validates the working directory, starts `pi --mode rpc`, and waits for `get_state`.

- A new session uses a generated app id as `--session-id`. Optional arguments are `--name`, `--append-system-prompt`, `--tools`, `--model` with `--thinking`, `--approve`, and `-e <bridge>`.
- A resume uses `--session <path>` and gets a new app id. If a live session already uses that file, `Start` returns the live session and does not start a second pi process.
- `CloseByFile` closes every live session that uses the file.
- `--approve` is added only after project trust.
- `fetchState` fills the model, session file, session name, and run state.

The manager maps the app id to the process. The process owns stdin, stdout, stderr, pending calls, and the stderr tail. `Start` publishes the process under the manager lock; if `Close` or `Shutdown` removed the session during startup, `Start` closes the new process and returns `ErrNoSession`. On exit, the manager removes the session, emits `status: exited`, and every pending call receives `pi exited`. Close sends EOF, waits 3 seconds, then kills the process.

Tests: `internal/agent/manager_test.go`, `coalesce_test.go`, `process_test.go`, `usage_test.go`, and opt-in `manager_integration_test.go` / `manager_bridge_integration_test.go`.

## Chat tree and deletion

`Sidebar` shows projects as expandable nodes with their live and recent sessions. A chat row has a trash action for single deletion. Hovering a project shows New chat, Select chats (bulk delete with checkboxes), and Remove project.

`Desktop.RemoveRecent` forgets the workspace in `settings.json` and never touches project files. `App.tsx` loads the first page of 80 sessions per recent project, refreshes when the project list or open session paths change, and loads more on scroll. `sessions.ListPageIndexed` reads file metadata first, sorts newest first, and scans only until the requested page is full. `internal/sessions/index.go` stores summaries and bounded search text in `<data>/session-index.json` keyed by path, cwd, mtime, and size. `SessionsService` saves the index after list and search calls.

Delete closes each live session with `Agent.Close`, then calls `Sessions.Delete`, which moves the session file to the system Trash.

Tests: `frontend/src/store/chat.test.ts`, `internal/sessions/sessions_test.go`.

## Streaming and transcript

pi emits token deltas as `message_update` events. The Go coalescer merges them in a 16 ms window by session, type, and content index. A non-delta event flushes pending text first; tool call start and end force a flush.

The frontend store keeps a `live` assistant object. `text` and `thinking` events update live blocks. `message_end` appends a full entry and clears the live object.

`frontend/src/lib/transcript.ts` builds display items from recorded entries, live blocks, and tool runs. `indexEntries` compiles recorded entries and tool results once per change to entries or runs; `withLive` appends the live assistant item and truncation note, copying only the item array. A streaming delta does not rebuild recorded items.

Tool calls pair with results by id. An orphan tool result becomes its own row. Compaction and branch summaries become separators. Extension `custom_message` entries render from top-level `content` and also accept a legacy `{role, content}` object. `background-task-notification` entries become a compact notice with task name, status, error, and exit code. Malformed content is ignored, and an error boundary prevents one render failure from blanking the window.

`SessionTranscript` uses TanStack Virtual with measured rows and a pinned-end scroll model. `SessionTreeDialog` flattens the branch tree into pre-order rows, virtualizes them, and caps indentation at 12 levels.

Thinking rows show the assistant message duration; pi records no separate thinking timer. Intermediate text that accompanies a tool call folds into that segment's thinking row. Message footers show local time; model, token, cost, and duration appear on hover. A stopped run shows its stop reason. Markdown uses lazy Streamdown plugins for code, math, CJK, and Mermaid.

Tests: `internal/agent/coalesce_test.go`, `frontend/src/lib/transcript.test.ts`, `frontend/src/store/chat.test.ts`.

## Tool cards

Tool data comes from two sources:

- `tool_execution_start`, `tool_execution_update`, and `tool_execution_end` events create a `runs` record.
- Tool result messages in the transcript carry the final result.

`ToolCard` shows name, target, status, duration, output, diff or patch, images, and arguments. Cards start collapsed; expand one to see the result. Long output clamps to a fixed height with Show all / Show less. `ask_user_question` calls become a question card with one question at a time and previous/next controls. Targets come from common arguments: `command`, `path`, `pattern`, `questions`, and `description`.

Tests: `frontend/src/lib/questions.test.ts`, `frontend/src/lib/transcript.test.ts`.

## Settings and composer

`SettingsDialog.tsx` is the shell for the dialog frame, search, category navigation, and save state. `frontend/src/components/settings/` holds the section table, navigation, shared save hook, and focused section components. The section table groups 30 sections into six categories: General, Appearance, Models, Agents & tools, Safety & sandbox, and Advanced. Search matches section titles and keywords in all categories in the current language and opens the first match unless the pi executable path has unsaved edits. The Pi sections render through `PiConfigPanel` (`components/pi-config/`), shared with the launch confirmation dialog `PiConfigDialog`. Settings uses Base UI `Select`, `Combobox`, `Checkbox`, and `Switch`; browser-native controls are not used. `FormSection` and `InfoTip` label each section and explain its task and scene. Boolean settings use `SwitchField`, numeric settings use `SettingCard`, and category labels use `SectionLabel` with `group`. An unsaved pi executable path opens a confirmation before a section switch or dialog close.

`internal/settings` stores a versioned JSON file. `merge` fills missing values and migrates old files. A read error returns defaults and reports it; the next `Update` first saves the unreadable file as `settings.json.corrupt-<timestamp>`. `Update` clones the stored settings before it calls the callback, so a write error leaves the stored value unchanged. The current schema version is `settings.Version` (12). Version 6 added roles, presets, spend caps, and memory; version 7 records a resource fingerprint for each trust decision and drops old trust decisions without a resource set; version 8 adds prewalk, advisor, voice, compaction, stream rules, keybindings, Vim mode, and profiles; version 9 adds first-launch checklist dismissal; version 10 adds the web search switch, optional `memory.source`, `prewalk.source`, and `advisor.source` selectors, and `computerDisabled` and `browserDisabled`; version 11 adds `checkpointMode`; version 12 adds `codeFontFamily`, `textFontFamily`, and `textFontSize`. `SetPreferences` validates ranges, font ids, rule text, stream rule patterns, keybinding overrides, source names, sandbox support, and language values. `App.tsx` applies `--code-font-size`, `--ui-scale`, `--font-sans`, `--font-mono`, `--text-body`, and `--text-body-lg` before paint and after a reload.

Settings → pi executable shows version and source. Automatic discovery tries Settings, `PIS_PI`, a compatible `pi` on `PATH`, common locations, then the bundled copy. `Use built-in` stores `piBundled` and puts the bundled copy before `PATH`. `Use path` pins one absolute path; PiS reports that path's error instead of switching.

Settings includes sections for repository settings, Vibe team, live collaboration, security scan, diagnostics, and the first-launch checklist. The native menu uses the resolved app language. A repository language override also updates the page locale and native menu for the active workspace.
- `internal/settings/repo.go` reads `.pis/settings.json` in a workspace. Overrides apply to theme, palette, language, send key, sandbox, permissions, and extra roots. Theme, palette, language, and send-key overrides merge for any project. Sandbox, permissions, and extra roots apply only after trust. `ResolveSettings` reports `user` or `repository` as the source of each field. A malformed file keeps user settings and reports an error. `SaveRepo` writes atomically only after an explicit user action. `RepositorySettings` edits overrides and clears them. `App.tsx` applies the effective theme, palette, locale, and send key when the workspace changes.
- `WorkspaceRootsDialog` saves extra roots through `SetWorkspaceRoots` or `RemoveWorkspaceRoot`. The manager writes a roots file for each session and passes its path in `PIS_ROOTS_FILE`. `SetWorkspaceRoots` uses `agent.SetSessionRoots` for a trusted, unconfined live session. A sandboxed session keeps its start roots; open a new chat to apply root changes.
- `App.tsx` calls `Auth.AuthReady` on first launch. `internal/piconf/auth_status.go` runs `pi auth check --provider <id> --json` for the default provider, configured providers, and up to four model providers. The checklist shows project open and sign-in steps. It hides after the user opens a project and signs in, or after the user dismisses it, and stores `onboardingDismissed` in settings.

`Composer.tsx` handles text, drafts, attachments, file search, commands, and the model picker entry point:

- Drafts save per session under `pis:draft:`. A failed send restores the draft and attachments.
- `@` search calls `Files.Search`. `internal/files` caches workspace file lists for 20 seconds and ranks by basename and path score.
- `/` lists commands from `get_commands`.
- Images up to 10 MB and text files up to 512 KB become attachments. A text-only attachment sends a `<file>` block with no prompt text.
- The send key comes from `settings.sendOnEnter`. While a session streams, a new prompt uses `streamingBehavior: "steer"`.
- The context panel shows exact used and total tokens, an estimated split by system prompt, tools, skills, project context, and messages, free space, and Compact context. `sessions.Read` reconstructs the current system prompt from system-message patches and the latest compaction snapshot; category values are estimates.

Tests: `internal/settings/settings_test.go`, `internal/settings/settings_v6_test.go`, `internal/settings/settings_v8_test.go`, `internal/app/settings_sync_test.go`, `frontend/src/lib/i18n.test.ts`, `frontend/src/store/chat.test.ts`, `internal/files/files_test.go`, `internal/sessions/sessions_test.go`.

## Trust

`internal/trust.Inspect` computes project trust state from these resources:

- `.pi/settings.json`, `mcp.json`, `extensions`, `skills`, `prompts`, and `themes` in the project root.
- `.pis/settings.json` and `.pis/dap.json` in the project root.
- `.pi/SYSTEM.md` and `.pi/APPEND_SYSTEM.md`.
- `.agents/skills` in the project root and every ancestor, excluding the user's `~/.agents/skills`.

Decision order: the saved PiS decision, the nearest ancestor record in pi `trust.json`, then undecided (show the dialog). A trusted decision stores the fingerprint of the resources the user confirmed. If the current resources differ, PiS treats the project as undecided and shows the dialog again with a changed notice. A trusted project starts pi with `--approve`. PiS never writes the pi trust file. A project `sessionDir` is used only after trust; untrusted projects use the user and standard pi session directories.

Tests: `internal/trust/trust_test.go`.

## Approvals, plan mode, and goals

`internal/bridge/bridge.ts` runs inside pi and handles `tool_call`. The bridge source is split into `bridge-tools.ts`, `risk.ts`, `policy.ts`, `shell-parse.ts`, `rules.ts`, `workspace.ts`, `memory_store.ts`, and `agents_client.ts`, plus the LSP, DAP, workflow, and tool modules. `bridge.go` embeds each file in sorted order and computes `Version` from the SHA-256 hash of all embedded files. Each approval prompt uses a grant key made of the tool name plus the command or path. Session grants stay in memory. Always allow appends an exact grant to `<dataDir>/permission-grants.jsonl`, read through `PIS_GRANTS_FILE`.

- Policies: Smart, Ask all, and Allow all (through the guard source cards). Calls are refused when no UI is available.
- Smart checks destructive shell, `git restore` and `git checkout` path changes, attached short-option writers, `date --set`, sensitive and protected reads (including pi agent configuration, `models.json`, globs, and symlink targets), outside-workspace paths, searches outside the workspace, inline interpreter code, script files, command substitution, destructive `find`/`fd`, write redirects, `pis_archive` member paths, and computer/browser surface calls that change state. A `pis_debug` start prompt shows the resolved adapter command.
- `internal/permissions` parses `permissions.rules`, one rule per line (`allow|ask|deny tool(match)`), rejects invalid rules, normalizes actions and tool names to lowercase, and stores canonical text. The manager passes the text as `PIS_RULES`. Rules run before the policy in deny, ask, allow order; path and tool matching ignore letter case. `allow` skips Smart and Ask all; `ask` offers Allow once and Deny; `deny` blocks.
- Always allow grants and rule edits apply to new sessions. Settings lists saved grants and can clear them.
- Relative path rules that start with `**` anchor to the workspace.
- Plan and review modes allow `pis_debug` stack and variable reads only. Plan mode keeps read-only LSP and memory search tools active.
- Child sessions need an allow rule to save or forget memory.
- Plan mode keeps active tools read-only and keeps `write`, `edit`, and `multi_edit` only for `PIS_PLAN_FILE` under the app data folder. It injects instructions through `before_agent_start`, blocks change tools, and checks shell commands against a read-only allowlist. It strips a directory prefix from `argv[0]` (so it validates the command name, not the binary), respects quotes, and refuses unquoted redirects, substitution, interpreters, and unknown binaries. `git` and package runners are checked by subcommand.
- `plan_mode_complete({ plan })` records the plan, and PiS asks before sending `Implement the plan.` after leaving plan mode. Plan state lives in a `pis-plan` custom entry and restores without writing a new entry.
- Goal: the built-in goal lives in a `pis-goal` entry, restores on session start, provides `/pis-goal set|clear`, adds the objective to the system prompt, and publishes the `pis:goal` status. `internal/guard/goal.go` reads declared tools when package files exist and classifies goal packages from those tools. When package files are absent, it keeps the source-name match for `pi-goal-x` and `pi-codex-goal`. When the package is absent, Settings falls back to PiS. Settings also lists detected `declared:<source>` goal packages so the user can select them.
- `internal/guard/plan.go` reads declared tools when package files exist and keeps the source-name match for `pi-plan-mode` and `plannotator` when files are absent. Settings lists detected `declared:<source>` planning packages as selectable sources and includes a `disabled` option. `internal/guard/guard.go` classifies extensions: an approval package (`cc-safety-net`, `@gotgenes/pi-permission-system`, `@juicesharp/rpiv-permissions`) owns prompts, so PiS approvals default off unless forced; a sandbox package (`pi-sandbox`, `pi-agent-sandbox`, `pi-deltabox`) only limits reach, so PiS approvals stay on. `Detected` counts a package only when pi loads resources from it and returns an empty slice, never nil.
- `internal/guard/declared.go` scans package `package.json` and source for `registerTool` names. `hasToolCallHook` scans manifest extension entries and follows relative imports and requires. It counts a `tool_call` hook and a block signal across the reachable module graph, so a hook that calls a helper returning `{ block: true }` still classifies the package as an approval guard. `Conflicts` reports active packages that declare a shared tool. Settings shows the conflict and calls `DisableGuardPackage`. `piconf.DisablePackage` marks one package inactive in pi settings with pi's settings lock and without uninstalling it. `guard.Inspect` scans configured packages once and returns detection, conflicts, plan, goal, surface, and integrations results for app bootstrap.
- `internal/guard/integrations.go` reports known external packages for prewalk, advisor, memory, web access, sandbox, and approvals from one package scan. Package matching accepts npm, git, file, and local source strings. `internal/app/preferences.go` resolves `prewalk.source`, `advisor.source`, and `memory.source` against the active packages: a selected external package turns the PiS built-in control off only while pi loads that package, and a missing or inactive package falls back to the built-in feature for new sessions. The `pi-memory` source also reports a not-recommended note. `SetTrust`, `OpenProject`, `RemoveRecent`, `SetProfile`, and `DisableGuardPackage` refresh the base snapshot, and `agent.SetSessionSettingsResolver` lets `Manager.Start` recompute features, memory, and guard policy from the session `cwd` and trust state so a session cannot inherit another workspace's package state or a stale pi configuration.
- Extra workspace roots from the session roots file are allowed by Smart approvals, the bridge system prompt, and the sandbox. A corrupt roots file leaves only the main workspace active.
- `internal/guard/surface.go` detects the five known computer- and browser-control packages plus packages that declare `computer_` or `browser_` tools. Settings lists each package, its install state, and a documentation link, and warns when two browser packages share the `browser_` prefix. `computerDisabled` and `browserDisabled` pass `PIS_COMPUTER_CONTROL=0` and `PIS_BROWSER_CONTROL=0` to the bridge. The bridge removes matching tools from active tools and blocks their `tool_call` events in new sessions. In plan mode it keeps read-only observation tools and blocks changing tools; Smart approvals ask before changing surface calls.
- Settings → Approvals, Plan mode, Goal, Prewalk, Advisor, Memory, Web access, Sandbox, Computer control, and Browser control list sources with Active, Off, Installed, or Not installed badges and documentation links. Selecting PiS forces the guard on; selecting an approval extension turns PiS off. Plan mode and Goal include an Off option. Prewalk, Advisor, and Memory include their built-in source and detected external packages. Sandbox lists known sandbox packages, and turning the PiS write boundary on asks for confirmation.

Tests: `internal/bridge/bridge.test.ts`, `internal/permissions/*_test.go`, `internal/guard/*_test.go`, `internal/app/guard_test.go`.

## Sandbox

`internal/sandbox` wraps a pi process in a macOS seatbelt profile when the Sandbox setting is on.

- On macOS, the profile allows everything, denies `file-write*`, then allows the project, extra workspace roots, pi's agent directory, session directories, the plan file, `TMPDIR`, `/dev`, `~/Library/Caches`, `~/.bun`, and `~/go`. Deny rules then block program folders that run outside the sandbox: `<agent-dir>/bin`, `~/.bun/bin`, `~/.bun/install/global`, `~/go/bin`, `~/.local/bin`, `~/Library/pnpm`, `~/.local/share/pnpm`, `~/.npm-global`, and `~/.volta`. The profile runs `/usr/bin/sandbox-exec` by absolute path. Paths are resolved before they enter the policy.
- On Linux, `Wrap` requires `bwrap` on `PATH`. It uses a read-only root bind mount, writable bind mounts for the same allowed paths plus extra roots, and read-only bind mounts for the denied program folders. It also keeps `/proc` and `/dev` available.
- Reads, credentials, and the network stay open. `Supported()` is true on macOS with `sandbox-exec` and on Linux with `bwrap`. `SetPreferences` rejects the setting when the platform has no sandbox.
- `Manager.confine` wraps each new session and removes the temp profile on exit or start failure. Open sessions keep their starting boundary. A failure is reported instead of starting unconfined.

Tests: `internal/sandbox/sandbox_test.go`.

## Changes, files, and Git

`internal/gitx` runs Git with the caller's context. Git commands add no deadline so commits, diffs, and restores can finish through slow hooks or on large repositories.

- `Status` parses `status --porcelain=v1 -z` and `diff --numstat -z`; a failed `git status` returns an error. A rename uses the new path for its stat (second path in the numstat record).
- `Stage`, `Unstage`, `Commit`, `Diff`, `UnstagedDiff`, and `Revert` pass `--literal-pathspecs`, so a name with `[`, `*`, or `?` matches only that file.
- `countLines` resolves symlinks, checks the repository boundary, and counts only regular files. An untracked diff removes the final newline before splitting. `AddWorktree` puts `--` before the branch name.
- `Diff` returns the `HEAD` diff or a full addition for an untracked regular file. It rejects directories and special files. `Revert` reads the full status first because a pathspec hides rename pairing; a rename restores both old and new paths.
- `Stage` runs `git add -- <path>`. `Unstage` restores the index entry from `HEAD`. `StagePatch` applies selected unstaged hunks with `git apply --cached --unidiff-zero`; `DiscardPatch` reverses the patch in index and worktree. `DiffDialog` splits the diff and calls these methods.
- `DiffView` parses hunk headers and shows aligned old and new line numbers. `frontend/src/store/diff-comments.ts` keeps comment drafts in memory, keyed by session, file, side, and line. `DiffDialog` can append formatted comments to the active session draft. Sent comments clear only after the send succeeds. Comments do not enter pi session files.
- `Commit` commits the real index or builds a temporary index from `HEAD` plus selected paths, so unselected staged and unstaged work stays put. PiS does not record which lines the agent wrote.
- Worktree list, add, and remove wrap `git worktree`. `CopyWorkingChanges` is a package function, not an IPC method. It accepts only a linked worktree of the source repository, lists untracked files from the repository top for the workspace subdirectory, copies untracked symbolic links as links without following them, and refuses to overwrite existing paths. `Sidebar` shows an Active sessions list when more than one session is open. Each row shows needs input, working, starting, stopped, or open status and switches to that session.
- `ReviewDiff` runs `git diff HEAD` for the working tree, `git show` for one commit, or `git diff base...HEAD` for a branch range. A repository with no commit has no tracked diff and still includes untracked files. Review commands disable external diff and textconv helpers. PR/MR diffs come from `internal/forge`.
- `CreateCheckpoint` stores tracked working tree snapshots as annotated Git tags under `refs/pis/checkpoints/<sessionID>/<id>`. The tag keeps the normalized checkpoint label without a separate database. `ListCheckpoints` reads both annotated tags and older direct commit refs. `RestoreCheckpoint` runs `git restore --source=<commit> --worktree -- .` directly after validating the commit hash. The checkpoint methods resolve the workspace to the repository root, so calls from a subdirectory see and restore the whole repository. Settings → Checkpoints selects the built-in Git tags, an installed or declared checkpoint package, or off. `internal/guard/checkpoint.go` detects checkpoint packages from pi settings, trusted project settings, and `node_modules`. `App.tsx` hides the Checkpoints action when off and inserts `/rewind ` when an external package is selected.

`internal/files` lists Git files or walks the workspace, caches the list for 20 seconds, and previews files with a size limit. Preview and untracked diff resolve symlinks and check the workspace boundary. `gitFiles` stops at 50,000 entries or 16 MB and times out after 5 seconds. Document previews cap each ZIP entry, stop after 2,000 EPUB HTML members, and report truncation. SQLite preview uses one 10-second deadline. Web search clips titles to 200 characters and snippets to 400 characters at rune boundaries and pairs each snippet with the next anchor.

Tests: `internal/gitx/gitx_test.go`, `integration_test.go`, `staging_test.go`, `review_test.go`, `safety_test.go`, `checkpoint_test.go`, `worktree_test.go`, `gitx_unix_test.go`, `internal/files/files_test.go`, `files_fifo_test.go`, `internal/guard/checkpoint_test.go`, `frontend/src/lib/diff.test.ts`, `frontend/src/store/diff-comments.test.ts`.

## Review and source control

`ReviewDialog` starts a review in the current session. `startReview` in `frontend/src/lib/review-run.ts` applies the `review` role, turns on review mode through a slash command, and sends the diff as the prompt. The bridge injects review instructions, exposes only read tools and read-only surface tools while active, and turns the mode off after `review_complete` validates the verdict and findings. The result is appended as a `review` entry and rendered from the transcript.

Review findings carry severity, priority, and confidence. `review_complete` drops known noise paths. Review cards show priority and confidence and can hide low-confidence findings. The commit dialog uses the `commit` role to draft a message from the working diff.

`ForgeDialog` calls `internal/forge`, which wraps the signed-in `gh` or `glab` CLI with fixed timeouts:

- `Detect` runs `--version` and `auth status`.
- `List` and `View` read PRs, MRs, or issues as JSON.
- `Checks` reads status checks or pipeline jobs.
- `Diff` reads the PR/MR diff for a review.
- `Checkout` runs `pr checkout` or `mr checkout`.
- `Create` and `Update` create or edit a PR/MR. PiS stores no token.

Tests: `internal/forge/forge_test.go`, `internal/gitx/review_test.go`, `internal/bridge/bridge.test.ts`, `frontend/src/lib/review.test.ts`.

## Roles, presets, and spend

`settings.Version` 12 stores the version 6 fields `roles`, `presets`, `spendCap`, and `memory` (the `memory.enabled` switch), the version 7 `trustResources` fingerprints, the version 8 workflow fields, the version 9 onboarding flag, and the version 10 web search switch `webSearch`, optional source selectors `memory.source`, `prewalk.source`, and `advisor.source`, the version 11 `checkpointMode`, the version 12 `codeFontFamily`, `textFontFamily`, and `textFontSize`, and `computerDisabled` and `browserDisabled`. A role is an ordered model chain: provider, model, and thinking level, with fallbacks. Settings edits them; the model picker applies a preset in one click.

`Agent.ApplyRole` tries each model in order. The manager applies `default` at start; the frontend applies `plan` when plan mode turns on and `review` when a review starts; named agents start with `task`. Prewalk uses `smol` by default, and the advisor uses `advisor` then `slow`. The commit dialog uses `commit`, and the model security scan uses `review`. The bridge receives all configured role models in `PIS_ROLE_MODELS`, so `/pis-prewalk <role>` and `/pis-prewalk @role` can pick any configured role. `vision` and `judge` are stored but not routed.

The manager writes each settled run to `usage.jsonl` in the app data folder; `TodayUsage` sums today's entries, and `UsageHistory` returns daily totals for the last 30 days. The spend cap is checked after each assistant message; when the reported cost reaches the cap, the manager aborts the run and emits `spend-cap`. `agent_settled` clears the cap flag, so each run has its own cap. pi does not expose plan limits, speed tiers, or accounts.

Tests: `internal/settings/settings_v6_test.go`, `internal/agent/usage_test.go`.

## Named agents

`internal/agents` stores definitions and runs in the app data folder. Definitions hold a name, instructions, a tool list, an optional model, an optional cost limit, and an optional worktree switch. A worktree run starts on a new `pis-agent/<id>` branch. The linked worktree and branch stay after the run ends for review; remove the worktree in the Worktrees dialog when it is not needed. When start or prompt fails, PiS removes the linked worktree and branch. `internal/app/agents_api.go` starts child sessions with approvals off (`PIS_GUARD=off`) and `PIS_ENFORCE_RULES=1`, streams events into run records, and serves start, list, get, steer, stop, and delete over a loopback HTTP server. Each session gets a random per-session `PIS_AGENTS_TOKEN`, and the server resolves its session ID and workspace from the token. Child sessions inherit deny and ask rules and protected-path checks. Their tool list also includes `pis_agent`, `pis_web_fetch`, and `pis_read_document`; `pis_web_search` is included when web search is on. Child sessions use the workspace trust decision.

The bridge's `pis_agent` tool calls the same endpoint, so a child can start its own child. The HTTP route resolves the workspace and owning session from the bearer token. A caller cannot choose another workspace, and a session can only read, steer, stop, or view output for runs it started. Runs record status, output, error, and timestamps. When a run settles, `Stop` runs, or the run list evicts an old run, the service closes that pi process. `AgentsDialog` defines agents and watches or steers runs. The cost field keeps the typed text until save, and a run stops after a message pushes the reported cost to the limit.

`internal/app/local_tools.go` serves the bridge's web and document tools on a token-protected loopback endpoint. `PIS_TOOLS_URL` and `PIS_TOOLS_TOKEN` point the bridge at this endpoint. Every route requires an open session in `X-Pis-Session`; the server resolves the workspace from that session and ignores workspace fields in the request body. `pis_web_fetch` reads a public HTTP(S) page through `internal/files.FetchURL`. `pis_web_search` is registered only when the `webSearch` setting is on, searches DuckDuckGo HTML results, and the server refuses it when the setting is off. `pis_read_document` reads PDF, Word, PowerPoint, Excel, and EPUB text through `files.ReadDocument` inside the workspace.

Tests: `internal/agents/agents_test.go`, `internal/bridge/bridge.test.ts`.

## Memory

`internal/memory` is an append-only JSONL log at `<data>/memory.jsonl`. One line is one add, update, or forget operation; reads replay the log and skip malformed lines. `Add`, `Update`, `Forget`, `Prompt`, and `List` run under a mutex; a single `O_APPEND` write keeps lines whole across processes, and a write after a torn tail starts a new line.

The bridge reads and writes the same file through `PIS_MEMORY_FILE`. It writes a newline first when the last byte is not a newline. At session start, `pis_memory_save`, `pis_memory_search`, and `pis_memory_forget` operate on the file, and pinned plus recent notes enter the system prompt when `memoryEnabled` is on. The prompt flattens line breaks, sorts pinned notes before recent notes with the newest first, skips notes over the prompt limit, and ends with `…` after truncation. Settings shows, adds, pins, edits, and forgets notes.

Settings → Memory lists the PiS built-in source, `pi-hermes-memory`, and `pi-memory`. Selecting an active external memory package turns the PiS local memory controls off; when that package stops loading, PiS enables local memory again for new sessions. `pi-memory` shows a note that recommends `pi-hermes-memory` because `pi-memory` needs manual memory updates.

Tests: `internal/memory/memory_test.go`, `internal/bridge/bridge.test.ts`.

## Code intelligence

`internal/bridge/lsp.ts` starts a language server on demand over stdio, initializes it for the workspace, and registers `pis_lsp_definition`, `pis_lsp_references`, `pis_lsp_rename`, and `pis_lsp_diagnostics`. It maps common file extensions and project markers to `gopls`, `typescript-language-server`, `pyright-langserver`, `rust-analyzer`, and `clangd` for C and C++. `PIS_LSP_SERVERS` overrides the map and accepts string extension lists with a top-level `languageId` or object mappings with `extension` and `languageId`. Concurrent callers wait for one start. A server that exits is removed, and the next call starts it again. `pis_lsp_rename` checks every affected path with the write policy before it sends edits, so protected paths and paths outside approved roots stay unchanged.

`internal/bridge/dap.ts` registers one `pis_debug` tool. It starts a DAP adapter over stdio or TCP, sets breakpoints, continues, reads stack frames and variables, and stops. `PIS_DAP` or `<workspace>/.pis/dap.json` supplies a custom adapter command. Project `.pis/dap.json` needs project trust. Without either, PiS uses `dlv dap` when `dlv` is installed; `debugpy`, `lldb-dap`, and `node` work through explicit configuration. A `start` approval prompt shows the resolved adapter command. If an adapter launches without an initialized event, a short grace period ends the wait. An invalid start request keeps the active session.

Both tools require an installed server or adapter. PiS bundles neither and shows no code-intelligence UI. Child processes stop on `session_shutdown`.

Tests: `internal/bridge/lsp.test.ts`, `internal/bridge/dap.test.ts`.

## Pi configuration and MCP

`internal/piconf` reads and writes pi user configuration:

- `Inspect` reads `settings.json` defaults and resources, `models.json` providers (JSONC comments and trailing commas supported), discovered skill folders, extension folders pi would load, package sources, and merged MCP servers. Project entries use source `project`. Before trust, project paths are listed without reading; project defaults are reported separately.
- A fingerprint of the user-level configuration drives the confirmation banner. It includes resource and package active state and a hash of each raw user MCP entry. The hash covers env and headers without sending their values to the page.
- `Models` runs `pi --list-models` and parses provider and model columns.
- `SetDefaults`, `SaveProvider`, `RemoveProvider`, `AddPath`, `RemovePath`, `AddPackage`, and `RemovePackage` write pi's `settings.json` or `models.json` atomically under `<file>.lock`. The file is read inside the lock. Unknown fields and per-model fields are preserved.
- `SetResourceEnabled` adds or removes an exact `-path` exclusion or `+path` inclusion for a discovered skill, extension, prompt, or theme. A project change needs trust. It preserves glob exclusions and other entries.
- `ImportAgentConfig` copies project skills from `.claude`, `.codex`, and `.opencode` into `.pi/skills`, commands from `.claude` and `.opencode` into `.pi/prompts`, and MCP servers from Claude, Codex, and OpenCode into `.pi/mcp.json`. The Codex MCP import keeps command, args, cwd, env, env_vars, URL, bearer token, HTTP header, and environment header fields. The Codex reader joins multiline basic and literal strings and keeps `#` inside strings. It escapes literal Codex values so pi does not run them as commands. Existing files and names stay unchanged. It requires a trusted workspace and rejects symlinks.
- `Inspect` returns only `apiKeySet` and `apiKeyEnv`; a stored key never reaches the page. A saved key goes to `models.json`, and the input stays blank on the next edit.
- `InstallPackage`, `UninstallPackage`, and `UpdatePackages` run `pi install`, `pi remove`, and `pi update` from a neutral temporary directory after an explicit user action.

`internal/mcp` reads user and project `mcp.json` files. `List` merges them; a project entry replaces a user entry with the same name. When the project entry has no `command`, `url`, or `type`, the transport fields come from the user entry. `Add` rejects an existing name and writes a simple entry. `SetEnabled` changes only `enabled`; `Remove` deletes the entry from the selected file. Writes keep unknown top-level keys and are atomic. `Login` runs `pi mcp login` for an HTTP server, `Test` runs `pi mcp list`, and `Reload` sends `/reload` to the open session. `MCPDialog` accepts an empty workspace, lists user entries, edits user-level entries, hides the project option, and shows test output and sign-in actions. Project-local reads and writes reject symbolic links at `.pi` and `.pi/mcp.json`.

Tests: `internal/piconf/piconf_test.go`, `internal/mcp/mcp_test.go`, `internal/jsonx/jsonx_test.go`.

## Extensions and dialogs

pi sends `extension_ui_request` records. Go forwards them as `extension-ui` events without event reduction. The frontend handles:

- `notify`: toast.
- `setStatus`: status rail.
- `setWidget`: widget area when the option is on.
- `setTitle`: stored, not displayed.
- `set_editor_text`: composer text.
- `select`, `confirm`, `input`, `editor`: inline dialog dock.
- `custom`: inline dialog dock with an explicit text fallback notice and the original method name. PiS does not render arbitrary `ctx.ui.custom()` components.

Dialog responses go back with `Agent.RespondUI`. A dialog with a timeout is dismissed when the timeout expires. Events for a closed session are dropped. `buildMenu` in `main.go` localizes native menu labels from the resolved language.

Tests: `frontend/src/store/chat.test.ts`.

## Session search and command palette

`internal/sessions.Search` scans recent sessions and the active branch:

- It matches the title first.
- It reads the newest 2 MB of each uncached session for a query and walks the active branch inside that window, with a 32 MB total read budget.
- The persistent index caches summaries and bounded search text by path, cwd, mtime, and size. A changed file replaces its cached text. Cached search text is capped at 8 MB and 40,000 messages. Older text is dropped first and extracted again within the read budget when needed.
- `ListPage` filters a shared session directory by the header cwd and returns a page with `hasMore`.

`CommandPalette` debounces queries by 180 ms and merges command actions with session hits. Typing clears previous hits at once, and Enter ignores a session hit while its search is still running.

Tests: `internal/sessions/sessions_test.go`.

## Session operations and profiles

`internal/sessions/ops.go` and `internal/app/session_ops.go` add session operations:

- `Schedules` reads and writes `<data>/schedules.json` with RFC 3339 due times. The scheduler checks every 2 seconds and sends a due prompt when the session is open and idle. A failed send retries three times. A corrupt file is renamed to `schedules.json.corrupt-<nano>` before PiS starts with an empty list. Failed writes roll back the in-memory list.
- `Pack` writes a tar.gz archive with the session JSONL and its header. It accepts only regular session files up to 128 MB. `Unpack` reads an archive and writes a new session file with a fresh UUID in the session directory; files over 128 MB fail. `Redact` writes a copy with known secret shapes and sensitive JSON keys replaced by `[REDACTED]`. `Import` reads a Claude or Codex session file and converts its messages into a new pi session.
- `Collect` moves closed sessions older than 30 days to `<agentDir>/archive/sessions/<encoded-workspace>/` under the active pi agent folder, except the newest five sessions of the workspace and open sessions.
- `Pinned` and `SetPinned` keep pinned session paths in `<data>/session-pins.json`; missing files are omitted and the sidebar lists pinned chats first.
- `MoveToWorktree` creates a branch and linked worktree, copies uncommitted and untracked changes, and writes a copied session for the new workspace. The copy keeps untracked symbolic links as links. The original worktree and session stay unchanged. `Clear context` calls `Agent.NewSession`, which starts a fresh pi session for the same app session.
- `SessionsService` requires a known workspace for unpack and import. The new session file uses a generated UUID name in the active session directory. Allowed session paths include every named profile agent directory, so open sessions stay usable after a profile switch. Path checks resolve symlinks before they compare the file with allowed session folders and accept only regular files.
- `Profiles` lists the default profile and the profile folders under `<data>/profiles/`. `SetProfile` validates the name, creates `<data>/profiles/<name>/agent/` when needed, saves the setting, and sets `PI_CODING_AGENT_DIR` for new pi processes.

Tests: `internal/sessions/ops_test.go`, `internal/app/session_ops_test.go`.

## Workflow features

`internal/bridge/workflows.ts` registers commands and hooks inside pi:

- Goal budget and check: `/pis-goal budget <tokens|off>` and `/pis-goal check <command|off>`. The bridge adds usage from assistant messages to the `pis-goal` entry while the goal is not paused, sends a wrap-up turn at the budget, and runs the check at agent settle. A check exit code of 0 completes the goal, exit code 1 continues the goal, and any other exit code pauses the goal. A goal with a check or budget continues after each run until it completes or pauses. A goal without a check or budget stays as prompt guidance. Workflow shell commands use `sh -c` on Unix and `cmd.exe /d /s /c` on Windows.
- Loops: `/pis-loop` repeats a prompt by `--count`, `--max`, `--for` duration, `--until`, or `--while`. A count above the default cap runs all requested iterations unless `--max` sets a cap. When both `--until` and `--while` are set, the bridge checks both. `/pis-ratchet <gate> [prompt]` repeats until the gate exits 0 and stops after four failures; `/pis-autoresearch <benchmark> [prompt]` repeats while the numeric metric improves and stops after two stalls. `/pis-loop off` stops a loop, and an aborted run stops it.
- Prewalk: the `prewalk` setting picks a role or `provider/model[:thinking]` target (default `smol`). After a planning turn, the bridge switches the session model after the first successful edit. Editing the plan file does not count. `/pis-prewalk <target>` accepts a role, `@role`, or `provider/model[:thinking]`; `/pis-prewalk off` cancels; `/pis-prewalk restart` re-arms. Selecting `@oisin-ee/pi-prewalk` as the source turns the built-in handoff off while the package is active; configure its target in `prewalk.json` inside pi.
- Advisor: the `advisor` setting picks a role or model, a mode (`turn` or `agent-end`), an interval, and watch text. The bridge reads the last 20 messages that contain text plus at most 4000 bytes of `<workspace>/WATCHDOG.md`, calls the advisor model, and sends at most two `nit:`, `concern:`, or `blocker:` notes. The turn interval continues across runs. Selecting `pi-advisor-flow` or `@juicesharp/rpiv-advisor` turns the built-in advisor off while that package is active.
- Compaction: the session Compact action runs pi's compaction with optional focus text; `/pis-shake [elide|images|thinking]` drops bulk tool output, image blocks, or thinking blocks from the active context without a model call. `/pis-handoff [focus]` compacts with a structured checkpoint and saves the summary under `<planDir>/handoffs/`. The `compaction` setting sets a token threshold and mid-turn checks.
- Stream rules: the `streamRules` setting holds text or tool rules. A rule sends a reminder or aborts the run and sends the rule message as the next user message. A blocked tool rule aborts the run and sends the rule message as a follow-up user message. Patterns must be non-empty and use the JavaScript-compatible regular expression subset; the bridge registers one leading `(?i)` flag.

Tests: `internal/bridge/workflows.test.ts`, `internal/bridge/bridge.test.ts`.

## Structural editing and read formats

`internal/bridge/tools_extra.ts` registers:

- `pis_conflicts`: list, read, and resolve numbered merge-conflict blocks.
- `pis_notebook`: list, read, edit, and insert Jupyter notebook cells. Read and edit require an explicit non-negative integer `index`. Changing a cell to markdown or raw removes code fields.
- `pis_ast_edit`: search or replace code by AST shape with `ast-grep`. Preview is the default; `apply: true` writes. A file with overlapping matches is skipped. Wildcard paths are rejected. Matched files that the caller did not request must pass the path guard.
- `pis_archive`: list zip and tar entries and read one text member. Reads stop at 64 KiB and reject members that start with `-` or contain `..`. It rejects wildcards and members that are not listed, and it refuses a read when the member list is truncated.
- `pis_sqlite`: list tables, show schema, and run read-only SELECT queries. `sqlite3` runs with `-safe -readonly`; `readfile()` and `writefile()` are unavailable. The statement check ignores semicolons inside strings, comments, and bracket identifiers.

`internal/bridge/tools_web.ts` registers `pis_web_fetch`, the opt-in `pis_web_search`, and `pis_read_document`. These tools call the local tool endpoint and cap returned text at 20,000 characters, including the truncation suffix. Each request combines the tool abort signal with a 30-second deadline and clears the timer when the request ends. The document tool reads PDF, Word, PowerPoint, Excel, and EPUB files inside the session workspace.

`internal/files/formats.go` extends `Preview` beyond text:

- Images, audio, and video return a data URL up to 25 MB.
- Office files read text from docx, xlsx, and pptx.
- PDF preview uses `pdftotext` when available; a PDF without a text layer reports that it may be scanned.
- Archives list entries; `archive.zip!member` reads one member as text.
- Notebook and PDF previews stop at the preview size limit. SQLite opens with `-safe -readonly` and lists tables with sample rows.
- `FetchURL` reads an HTTP(S) page, follows only public addresses after DNS resolution, strips markup, and returns text and title.

Tests: `internal/bridge/tools_extra.test.ts`, `internal/files/formats_test.go`.

## Extension catalog

`internal/piconf/catalog.go` searches the npm registry for pi packages after a user query and returns name, version, description, source, and install state. `Packages` runs `pi install`, `pi remove`, and `pi update` with fixed timeouts after an explicit user action. `CatalogBrowser` in Settings → Packages and Skills works with both catalogs. Settings can also toggle discovered skills and extensions with `PiConfig.SetResourceEnabled` and import project configuration from Claude, Codex, or OpenCode. Tests: `internal/piconf/catalog_test.go`, `internal/piconf/packages_test.go`, `internal/app/config_import_test.go`.

## Vibe mode

`internal/vibe` starts a team of 2 to 8 persistent pi worker sessions from one prompt. The default is 3 workers. The service checks the workspace, prompt length, and worker range. Each worker gets its own session name and system prompt, then receives the same prompt. The service keeps the runs in memory, newest first, up to 20 runs; it closes sessions for an evicted run.

When all workers settle, `startReview` opens a reviewer session and asks it to compare the worker outputs. A settled or running worker can receive a follow-up message. A follow-up to an active worker uses the `steer` behavior; a follow-up to a settled worker starts a new run. A follow-up clears the old review, sends the message to that worker, and starts a new review after it settles. If the follow-up prompt fails and every worker is terminal, the run becomes an error. A stopped or failed run rejects later follow-ups. `Stop` closes every worker and reviewer session and marks the run stopped. `Vibe` binds start, list, get, follow-up, and stop. Workers start with approvals off and `PIS_ENFORCE_RULES=1`; they inherit deny, ask, and protected-path checks and have no approval surface. Workers use the workspace trust decision.

Tests: `internal/vibe/vibe_test.go`.

## Multi-root workspaces and repository settings

`internal/settings/repo.go` defines `.pis/settings.json` with optional overrides for theme, palette, language, send key, sandbox, permissions, extra roots, model roles, prewalk, compaction, and stream rules. Cosmetic overrides merge for every project. Sandbox, permissions, extra roots, and workflow overrides apply only when the project is trusted. Relative extra roots resolve from the workspace. Missing folders are omitted, duplicates collapse, and at most 16 roots are accepted. The `.pis` folder and settings file must be regular entries, not symbolic links, and the file is at most 256 KB. Project `.pi/settings.json` writes also reject a symlinked folder or file. `SaveRepo` writes atomically after an explicit user action.

`internal/app/repo.go` binds `EffectiveSettings`, `SetRepoConfig`, `ChooseWorkspaceRoot`, `SetWorkspaceRoots`, `RemoveWorkspaceRoot`, and `DisableGuardPackage`. The manager applies repository overrides at session start only when the project is trusted. A repository approval override follows the same detected-guard rule as user settings. The manager resolves repository roots, writes a per-session roots file, and passes it as `PIS_ROOTS_FILE`. `SetWorkspaceRoots` resolves relative input from the workspace and checks that a session belongs to the workspace. It calls `agent.SetSessionRoots` only for a trusted, unconfined live session. A sandboxed session keeps its start roots. The bridge reads the file on the next check, and the sandbox gets the roots at process start. `RepositorySettings` and `WorkspaceRootsDialog` show and edit these values and warn when the project is untrusted.

Tests: `internal/settings/repo_test.go`, `internal/agent/roots_test.go`, `internal/agent/repo_config_test.go`, `internal/app/repo_test.go`.

## Security scans

`internal/security` is a local pattern scanner. It checks common private keys, cloud and source-host tokens, hardcoded credentials, dynamic evaluation, shell execution, and raw HTML sinks. It skips common build and dependency folders, scans at most 5000 files of up to 1 MB each, and caps findings at 500. A scope can be a workspace folder or one file inside it; a path outside the workspace is rejected. Every excerpt masks secret shapes, including excerpts from findings that use non-secret rules.

`modelSecurityFindings` runs a one-shot headless pi request with the `review` role on the working diff, parses a JSON array, drops paths outside the requested scope and generated or vendored paths, and caps the result at 50 findings. `IngestModelFindings` merges the findings into the saved result and keeps dismissed model findings in scope.

`Service.Scan` saves and merges findings in `<data>/security-findings.json`. Scan metadata (scope, time, file count, and truncation) is saved in `<data>/security-scan-meta.json`, so `Findings` restores the last result after a restart. `Dismiss` keeps this metadata. `Export` writes JSON, SARIF, or Markdown through a native save dialog, and a model finding adds the `model` rule to SARIF. The dialog starts a scan, lists findings, and can export the report. The scan is not a dependency audit, binary scanner, or hosted service.

Tests: `internal/security/security_test.go`.

## Diagnostics

`Service.CollectDiagnostics` asks for a save path and writes one zip atomically. It contains `diagnostics.json` with app version, platform, paths, and pi path/version, `report.txt`, `settings.json`, the last 10 log files (up to 512 KB each), and `logs/agent-stderr.txt` with live pi stderr tails. Log readers accept only regular files and do not follow symbolic links. Logs redact token, JWT, Authorization, bearer, credential assignment, and URL userinfo shapes. The zip does not include prompts or session history.

`main.go` writes `pis.log` under `<data>/logs/`. Settings can copy the short diagnostics report or save the zip bundle.

Tests: `internal/app/diagnostics_test.go`.

## Live collaboration

`internal/collab` records session events as JSONL and metadata as JSON under `<data>/recordings/`. A recording can start and stop from the session menu. Event writes and recording stop update metadata under the recording lock, so a late event cannot replace the final metadata. If a write fails or hits the 64 MB limit, PiS saves the error in `Recording.Error` (and on disk), returns it from `StopRecording`, and shows it in the collaboration dialog. `Replay` turns recorded events into readable user, assistant, tool, and status steps. File permissions are owner-only.

`StartShare` starts a local HTTP listener. The default listener is loopback; `network: true` listens on all interfaces and shows a LAN address. The URL includes a random token path prefix. The viewer is read-only, receives the live event stream through server-sent events, and keeps up to the last 500 events and 1 MiB for a new viewer. It drops older events first; an event larger than 1 MiB still reaches live viewers but is not kept for replay. A slow viewer drops a line instead of blocking pi events. A share stops when the user stops it or the session closes. This is a local share, not a hosted collaboration service.

Tests: `internal/collab/collab_test.go`.

## Onboarding and platform checks

`internal/piconf/auth_status.go` adds `AuthReady`, which runs `pi auth check --provider <id> --json` and falls back to plain `ready` output for older pi builds. PiS never reads `auth.json`. The first-launch checklist shows project open and pi sign-in steps in the empty state and stores dismissal in `settings.json`. Optional features state their limits: dictation and spoken replies use the system speech engine and bundle no model; macOS builds are ad-hoc signed and not notarized unless signing secrets are set; Windows installers are unsigned; and forge access needs the `gh` or `glab` CLI.

`main.go --self-check` runs settings, bridge, session index, security, collab, and diagnostics checks without opening a window. CI runs it on macOS, Windows, and Linux. `scripts/check-pi-version.sh --strict` checks the pinned pi version before release. `scripts/test-installed-update.sh` builds a signed local update and runs the installed update self-check. `scripts/check-i18n.mjs` checks literal and conditional translation keys, verifies allowlisted dynamic expressions, and checks stale translation entries. `scripts/check-docs-links.mjs` checks relative and site-absolute Markdown link targets and anchors. It also verifies that every `internal/` Go package has a row in both architecture pages.

Tests: `internal/piconf/auth_status.go` callers, `selfcheck.go`, and the scripts listed above.

## Updates and release

The mygo updater plugin uses GitHub Releases. `main.go` starts it with the saved check interval; a changed interval applies at the next launch. `internal/app/updates.go` reads plugin state for Settings and the top bar.

- Settings → Updates shows the current version, last state, and actions to restart into a ready update, open the update window, download a version, and open the release page. Restart and Download trade places when an update is ready.
- `DownloadUpdate` calls `mygo.Updater.Check` and `Install`; the staged version is kept in the service.
- The top-bar Restart to update button appears when an update is ready and the setting is on; it calls `mygo.App.Relaunch`.
- Automatic checks and automatic downloads live in the plugin's `updater.json`; the interval, button, resume, and run guard are PiS settings.
- `BlockUpdateWhileRunning` refuses check, download, and restart while a session runs. `ResumeAfterUpdate` gates restoring the last chat on launch.
- A build without updates returns a message that names the release page.

`scripts/release.sh` prepares the version, CHANGELOG, tag, release workflow, asset verification, and publication. Release notes are the matching CHANGELOG section. See [Build, sign, and release](release.md).

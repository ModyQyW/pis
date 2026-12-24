# Changelog

 English | [简体中文](CHANGELOG.zh.md)

## 0.0.51 (2026-12-24)

- Replace `@streamdown/mermaid` with `streamdown-pele` and load `pele/lazy` only when a message renders a diagram. Map Pele surface, border, accent, and series tokens to the active PiS palette, embed theme fallbacks in exported SVG and PNG files, and re-render diagrams when the code font changes.
- Harden shell risk checks for brace expansion, piped interpreters (`|&`, `/usr/bin/env`, environment assignments, and `sudo`/`env` options), `fd` execution flags, recursive `chmod`/`chown` variants, checkout globs, and `.pis` paths. Fire multiple workflow rules and fix path containment checks for sibling paths.
- Fix backend repository, session, and MCP behavior: scope worktree diffs to the source subdirectory, return an empty diff for unchanged tracked files, list all untracked files, handle cross-device archive moves, resolve session symlinks safely, import Codex and Claude records without duplicates or false detection, merge MCP credential changes under a file lock, and escape MCP literals during import.
- Fix Vibe reviewer races after a follow-up, scheduled task workspace detection, security path boundary checks, and git hook and pager invocation. Close stale reviewer sessions.
- Fix frontend session races and state handling: deduplicate concurrent new-chat starts and submits, wait for transcript loading before prompting completed plans, refresh the right panel after turns settle, keep drafts across session switches, show transcript read failures, reset Vim state on session switches, and clear pending dialogs on exit. Apply live tool runs without reindexing the transcript.
- Harden `scripts/release.sh`: match workflow runs by tag or commit, push a missing remote tag on resume, check every required release asset against `SHA256SUMS`, and verify asset hashes with GitHub digests before falling back to a download.
- Add regression tests for the fixes, including concurrent reviewer starts, session conversion, MCP auth merges, worktree copies, bridge policy, frontend hooks, and transcript overlays.

## 0.0.50 (2026-12-24)

- Lazy-load non-first-paint dialogs in `AppDialogs.tsx` and `RightPanel.tsx` behind per-dialog `Suspense` boundaries, and load the Mermaid diagram renderer in `Markdown.tsx` only when a message renders a diagram block while keeping all syntax highlighting languages.
- Split second-tier large files into focused modules without changing public contracts: `frontend/src/store` (`chat.ts`, `chat-drafts.ts`, `chat-events.ts`), `frontend/src/components/pi-config/` (`PiConfigDialog.tsx`, `DefaultsTab.tsx`, `ModelsTab.tsx`, `ProviderForm.tsx`, `ResourcesTab.tsx`, `shared.tsx`), and `internal/bridge/shell-parse.ts` (embedded in `bridge.go`).
- Harden shell risk parsing in `internal/bridge/shell-parse.ts`: handle escaped quotes inside double-quoted strings in `shellSegments` and `flagSegments`, and stop word parsing at unquoted `#` comments so trailing quotes in comments cannot bypass `shellFlagRisk`.
- Harden file previews in `internal/files/formats.go`: open PDF and SQLite previews through `openResolvedFile` (`os.OpenRoot`) so `pdftotext` reads from stdin and `sqlite3` reads from an inherited descriptor on Unix, fix broken `<title>` scanning in `extractHTML`, and slice `clipText` on UTF-8 rune boundaries.
- Fix lifecycle and state bugs found in code and quality reviews: cancel active login PTY sessions when `LoginDialog` unmounts, avoid mutating `state.orphan` inside Zustand `set()` callbacks, clear `DefaultsTab` model selection cleanly when the provider is cleared, remove an unreachable branch in `internal/piconf/mutations.go`, release the agent event lock asynchronously before closing settled child agents, and close settled or failed Vibe reviewer processes.
- Add bounded retries for transient `gh` failures and stream drops in `scripts/release.sh` without buffering `gh` stdout or hiding workflow rerun failures.
- Add high-value tests and fuzzers: `workspace-hooks.test.tsx`, `field-controls.test.tsx` (with `Select` and `Combobox` keyboard navigation), `internal/bridge/shell-parse.test.ts` property tests, and Go `testing.F` targets (`FuzzResolveFileConfinement`, `FuzzPreviewFormats`, `FuzzSessionJSONL`).
- Update developer documentation and comments in ASD-STE100 style.

## 0.0.49 (2026-12-23)

- Split four large source files into focused modules without changing IPC contracts: `internal/piconf` (`piconf.go`, `mutations.go`, `resources.go`), `internal/agent` (`manager.go`, `start.go`, `commands.go`, `observe.go`), `internal/bridge` (`bridge.ts`, `bridge-tools.ts`, `risk.ts`), and `frontend/src/app` (`App.tsx`, `AppDialogs.tsx`, and focused hooks). Embed the new bridge modules in `bridge.go`.
- Fix quit confirmation behavior in `main.go`: prevent duplicate dialogs on repeated quit events, fix singular session phrasing, and localize the dialog text.
- Fix backend concurrency, leak, and boundary bugs: close `stdin` pipes on agent startup failure, remove temporary roots files on shutdown, guard `SetSessionRoots` cleanup when a session ID is reused, reject empty workspaces in `files`, open file reads and previews through `os.OpenRoot`, bound `.pi/settings.json` reads, protect `Index.Save` and recording metadata writes with locks, isolate temporary Git index files, mark truncated review diffs, keep newest permission grants first, check `piinfo.Usable()` before listing models or auth status, and copy MCP auth files instead of hard-linking them.
- Harden bridge approvals and runtime stability: check `git` global options before destructive subcommands, detect `bun x`, `dash`/`ksh`, `go -o`, and ANSI-C quoting, keep `2>&1`/`&>` redirections inside one shell segment, match path rules against both lexical and real paths (`every` for `allow`, `some` for `deny`/`ask`), handle DAP/LSP stream errors, and add an advisor request timeout.
- Fix frontend performance, async races, and accessibility: narrow Zustand subscriptions in `App.tsx` during streaming, deduplicate concurrent session starts by path and trust state, debounce and flush draft writes cleanly, ignore stale transcript refreshes, fix Vim backward word motion (`b`), surface file-read and dialog errors, link `Field` labels to `Select` and `Combobox` controls, and localize the toast close label.
- Run `go test -race` in CI, run the full `scripts/check.sh` gate in the Release workflow, and fix changelog section checks in `scripts/release.sh`.
- Update code comments and developer documentation in ASD-STE100 style.

## 0.0.48 (2026-12-23)

- Redesign the Updates, Appearance, and Text and input sections with one card per setting.
- Add theme cards, live palette previews, and four new palettes: Rose, Olive, Plum, and Forest. PiS now offers eight palettes.
- Add text and code font family selectors and a body text size setting. Keep the code size and interface scale controls. Settings schema version 12 stores and validates the new font options.
- Show a Restart to update button in Settings when a downloaded update is ready. Broadcast update state when preferences, updater state, or a chat run changes so the top-bar affordance stays current.
- Ask for confirmation when you leave the pi executable section or close Settings with an unconfirmed path change.
- Harden backend operations: check workspace trust for worktree runs, restrict working-change copy to linked worktrees, reject symlinks in project config paths, serialize MCP config edits, and reject non-regular config files. Preserve large integers in session redaction, and show a notice when a slow live viewer misses events.
- Resolve symlinked workspace paths before Git commands. Let exact file names win over archive-member names in file previews.
- Add tests for font validation, worktree trust, config locks, session redaction, and slow viewer notices.

## 0.0.47 (2026-12-23)

- Add an Active sessions list to the sidebar when more than one session is open. Each row shows needs input, working, starting, stopped, or open status and switches to that session.
- Add Settings → Checkpoints to select the checkpoint source: PiS built-in Git tags, an installed or declared checkpoint package, or off. PiS hides the Checkpoints action when off and inserts `/rewind` for external packages.
- Show clear limit notes for optional first-run features: dictation and spoken replies use the system speech engine, unsigned builds need a manual Gatekeeper approval, and forge access needs the `gh` or `glab` CLI.
- Split `internal/app`, `internal/bridge`, and the frontend API and Chinese locale modules into focused files. Embed all bridge helper modules and keep the bridge content hash, i18n coverage, and documentation checks in sync.
- Check that every `internal/` Go package has a table row in both architecture pages.
- Update Go and Bun dependencies, enable the dev-only inspector only while serving, use the Vitest `vmThreads` pool, and run bridge and documentation checks without `bunx`/`node`.
- Scope agent endpoint requests to the calling session and its workspace with per-session bearer tokens and run ownership checks.
- Resolve checkpoints from the repository root, reject symbolic links in project MCP paths, and bound share replay history to 1 MiB. Git operations use the caller context instead of a fixed timeout.
- Exclude `.agents/**` from the CI Go formatting check.
- Add settings version 11 migration coverage and checkpoint package detection tests. Remove the obsolete roadmap and research documents and tighten the developer docs.
- Known limits: there is no dedicated worktree compare action; review changes from the worktree project. Manual desktop update QA on Windows and Linux remains a known gap; CI runs the runtime self-check and cross-builds, and `scripts/test-installed-update.sh` checks a local signed update.

## 0.0.46 (2026-12-22)

- Persist recording write failures and the 64 MB size limit error in `Recording.Error`. Return the error from `StopRecording` and show it in the live collaboration dialog.
- Detect attached `git -c<key>=<value>` and `--config-env=...` options in Smart approvals and plan mode. Stop option scanning at `--`.
- Return specific rejection reasons from `planShellRisk` for shell substitution, redirects/subshells, and unbalanced quotes.
- Remove the unused first `git restore` call in `RestoreCheckpoint` and validate checkpoint commit hashes strictly.
- Persist checkpoint labels in annotated Git tags under `refs/pis/checkpoints/<sessionID>/<id>` while keeping `ListCheckpoints` compatible with older direct commit refs.
- Remove the unused `Manager.toolsToken` field and the unused `token` parameter from `SetToolsBridge`. Update comments and docs to match per-session token auth.
- Update the pinned bundled pi to 1.11.0.
- Update comments and documentation in ASD-STE100 style.

## 0.0.45 (2026-12-21)

- Show a friendly `New chat closed.` toast when you delete an unsaved new chat that has no session file on disk yet.
- Move the Composer focus ring from the inner `textarea` to the outer rounded card (`border-brand` with a subtle `ring-1`) so focus styling matches the card shape.
- Collapse `<skill name="..." location="...">...</skill>` blocks in user messages into an expandable `SkillBadge` chip (`Skill: {name}`) showing the skill path and body only when expanded.
- Derive session titles from user text without skill blocks, using `/skill:{name}` when a message contains only a skill block.
- Add `frontend/src/lib/skill-blocks.ts` with unit tests in `frontend/src/lib/skill-blocks.test.ts`.

## 0.0.44 (2026-12-21)

- Upgrade Go modules (`[github.com/egoist/mygo](https://github.com/egoist/mygo)` v0.11.1 and indirect deps) and Bun/NPM dependencies (`mygo-runtime` 0.11.1, `mygo-cli` 0.11.1, `typescript` 7.1.2, `vite` 8.4.4, `vite-plus` 1.11.1, `vitest` 5.1.2, `@rspress/core` 2.2.0, `@base-ui/react` 1.10.0, `lucide-react` 1.94.0, `streamdown` 2.8.3, and related packages). Regenerate `frontend/src/mygo.ts`.
- Add `internal/bridge/tsconfig.json` and wire `bun run check:bridge` into `scripts/check.sh` and `.github/workflows/ci.yml`. Fix 31 strict TypeScript diagnostics in `internal/bridge/bridge.test.ts`, `internal/bridge/dap.ts`, and `internal/bridge/lsp.ts`.
- Extract usage ledger types and functions from `internal/agent/manager.go` into `internal/agent/usage.go`.
- Extract file lock and JSON/JSONC IO helpers from `internal/piconf/piconf.go` into `internal/piconf/io.go`.
- Add Git workspace checkpoints (`internal/gitx/checkpoint.go`, `CheckpointsDialog`, session menu item, and command palette entry) to save, diff, and restore tracked file snapshots.

## 0.0.43 (2026-12-21)

- Check session resume files with `os.Lstat` in `AgentAPI.Start` to reject symlinks. Return workspace trust lookup errors instead of ignoring them.
- Update the `LocalTools.Handler` doc comment to match per-session `X-Pis-Token` and `X-Pis-Session` checks.
- Return errors from `os.Chmod` in `internal/bridge/bridge.go` and from writing the sandbox `pid` file in `internal/sandbox/sandbox.go`.
- Extract `resetSessionMode` in `internal/bridge/bridge.ts` to share session mode resets between `session_start` and `session_shutdown`.
- Restore the Go doc comments directly above `Redact` and `Import` in `internal/sessions/ops.go`, and remove the obsolete comment in `internal/gitx/staging.go`.
- Add tests for cross-session token rejection in `internal/app/local_tools_test.go` and invalid provider rejection in `internal/auth/auth_test.go`.
- Align the current public release version across `README.md`, `README.zh.md`, `docs-dev/history.md`, and `docs-dev/history.zh.md`.

## 0.0.42 (2026-12-20)

- Harden auth pty handling: tighten `providerRE` to reject leading punctuation and `..`, lock `writeMu` around `pty.Setsize` in `Resize()` and `ptmx.Close()` in `Shutdown()`, replace `time.After` with stopped `time.NewTimer` in `wait()` and `Cancel()`, and wait briefly for `<-s.done` on shutdown.
- Close `stdin` on both `os.Pipe()` error paths in `startProcess()`.
- Check the error from `abort.write` in the spend-cap handler and include it in the emitted `spend-cap` status message.
- Move `MarkUpdateInstalled` to a package-level helper `app.MarkUpdateInstalled(s *Service)` so it is no longer exposed on the `Desktop` IPC binding.
- Read the latest session state inside `applyEvent` and `applyExtensionUI` updaters in the chat store, narrow `ev.kind` before calling `updateLive`, and evict only the oldest orphan key when buffering reaches 20 entries.

## 0.0.41 (2026-12-20)

- Restrict the renderer IPC `Agent` binding to a narrow `app.AgentAPI` surface and validate session paths and trust state in `Start`. Close the local tools server cleanly on quit.
- Enforce per-session token and `X-Pis-Session` ownership checks on the loopback local tools server and use constant-time comparison for `X-Pis-Token` in the agent server.
- Harden approval guard scanning (`block: true` matching, npm package names, `EvalSymlinks` boundary checks), security scans (regular-file checks, `0o700`/`0o600` exports, keeping model findings), diagnostics redaction, config import limits, session archive/import checks, git patch validation and process-group timeouts, sandbox sweep safety, and `piconf` untrusted inspection.
- Harden bridge permissions (`0o600`), stale temp cleanup, `pathRisk` and `isPlanFile` symlink checks, mode reset on session start/shutdown, `pis_debug` approval details, `pis_agent` abort/output caps, relative extra root resolution against workspace, and rule `realPath` matching.
- Fix `FilePreviewDialog` stale archive member state and `AssistantMessage` post-tool text folding and per-block `durationMs`.
- Fix data race in `TestLoginPtyRoundTrip` and race-free `ApplyRole`, `startPiDiscovery`, and `setPi` handling.

## 0.0.40 (2026-12-19)

- Show project actions on hover and keyboard focus. Swap Stop selecting and Delete selected chats. Wrap dropdown menu triggers with tooltips. Add confirmation dialogs for dangerous actions.
- Rework Settings readability: category accent bars, larger section headings with info tooltips, switch controls for booleans, numeric thresholds with examples, and clearer off wording. Allow disabling plan mode and goal. Add stream rule examples.
- Show English names beside uncommon Chinese terms.
- Support external package sources for prewalk (`@oisin-ee/pi-prewalk`), advisor (`pi-advisor-flow`, `@juicesharp/rpiv-advisor`), memory (`pi-hermes-memory`, `pi-memory`), web access (`pi-web-access`), sandbox (`pi-deltabox`, `pi-sandbox`), and approvals (`@gotgenes/pi-permission-system`). Mark `pi-memory` as not recommended and exclude non-approval packages from approval detection.
- Add Allow computer control and Allow browser control switches. Resolve external package state for each new session from its workspace and trust state, and refresh agent settings after trust, workspace, or profile changes. Follow relative imports and split hook and block modules when scanning approval guards.
- Update comments and documentation in ASD-STE100 style.

## 0.0.39 (2026-12-18)

- Add inline diff comments. The diff view shows old and new line numbers and hunk headers. Click a line gutter to add, edit, or delete a comment. Send comments to prompt adds a Markdown block to the composer draft. Sent comments clear only after the send succeeds.
- Group Settings into six categories: General, Appearance, Models, Agents & tools, Safety & sandbox, and Advanced. Search filters all categories and opens the first match. Split SettingsDialog into section components under `frontend/src/components/settings/`.
- Widen the right panel to 420 px so tab labels and controls fit. Show hover-only actions on keyboard focus. Reserve image dimensions to prevent layout shifts. Use at least 8 px padding in containers and remove nested dialog borders.
- Derive the bridge extension version from the SHA-256 content hash of embedded files. Split `bridge.ts` into policy, rules, workspace, memory, and agent client modules. Disable git external diff and textconv helpers for review patches.
- Mask secrets in every security scan excerpt. Reject non-regular files in Git untracked diff and session pack, and bound packed session reads to 128 MB.
- Resolve session file symlinks before allowlist checks. Copy settings before an update callback so a failed write cannot change stored settings. Include active resources, packages, and raw MCP entries in the pi configuration fingerprint without exposing their values.
- Serialize recording metadata updates in live collaboration. Send follow-up prompts to active Vibe workers as steer messages. Scan configured packages once per app bootstrap. Block update checks from the menu and Settings while a chat runs.
- Tighten Smart approvals for `git restore` and `git checkout`, short-option write flags, globs, and symlink reads. Keep DAP start working when an adapter skips the initialized event. Use the platform shell for workflow commands on Windows.
- Remove the 0.1.0 execution plan. Worktree status inbox (A-02) and turn checkpoints (A-03) stay deferred in the roadmap.
- Update comments and documentation in ASD-STE100 style.

## 0.0.38 (2026-12-16)

- Show each checkbox and its label in one row. Align the checkbox with the first line of multiline labels. Replace the native checkbox in the security scan dialog with the shared checkbox component.
- Use the primary button style for main actions in Settings, sign-in, the composer goal popover, the dialog dock, and error screens. Remove the brand button variant.
- Add a shared dialog footer. Keep dialog actions in the footer and use consistent sizes. Move the plan review actions out of the scrolling body.
- Align stream rule rows. Use section labels in the Worktrees and MCP dialogs. Remove the invalid shadow class from the onboarding card.
- Update UI docs and comments in ASD-STE100 style.

## 0.0.37 (2026-12-16)

- Keep the active debug session when a new `start` request is invalid or cannot resolve its adapter. Project `.pis/dap.json` needs project trust. The approval prompt shows the adapter command.
- Restart language servers after a crash, wait for concurrent startup, and accept object extension mappings in `PIS_LSP_SERVERS`.
- Limit `pis_debug` to stack and variables in plan and review modes. Keep `pis_lsp_definition`, `pis_lsp_references`, `pis_lsp_diagnostics`, `pis_memory_search`, and `pis_debug` active in plan mode.
- Block child-session memory writes unless an allow rule permits them. Flatten memory prompt lines, sort pinned notes before recent notes, skip oversized notes, and start a new line after a torn memory record.
- Anchor relative path rules that start with `**` to the workspace. Check writing flags attached to short options, `date --set`, and `pis_archive` member paths. Check unrequested files returned by `pis_ast_edit`.
- Reject wildcard and missing archive members. Accept semicolons in SQL strings and comments. Remove code fields when a notebook cell becomes markdown. Keep web output within 20,000 characters.
- Stop loops on abort, keep the advisor interval across runs, do not count paused goal tokens, continue a goal with a budget, and let `--count` run above the default loop cap. Editing the plan file does not trigger prewalk. Tool stream rules abort the run and send the rule message.
- Stop language servers and debug adapters on `session_shutdown`. Update docs and comments in ASD-STE100 style.

## 0.0.36 (2026-12-16)

- Fix shell path checks for quoted paths, environment assignments, process substitution, and destructive `git clean` and `git checkout` flags. Plan mode permits only the plan file. `pis_lsp_rename` applies the protected-path and outside-root checks of other edits.
- Reject symbolic links for project `.pis` and `.pi` settings writes. Diagnostics read only regular log files and redact token, JWT, Authorization, bearer, credential assignment, and URL credential shapes.
- Run MCP for untrusted projects in a neutral folder with `--no-approve`. Worktree copies keep untracked symbolic links as links. Open profile sessions stay allowed, and archive collection counts only the target workspace.
- Save security scan metadata across restarts and include model findings in SARIF rules. Bound file previews, web search, and SQLite with fixed limits and timeouts. Clear web request timers when a request ends.
- Keep chat drafts and attachments across failed sends. Give each session start a unique key, keep removed attachments on retry, and load the worktree project before opening a moved session. Fix cost field editing, translated labels, image alternative text, and Markdown link safety.
- Check conditional translation keys and allowlisted dynamic expressions in the i18n gate. Update comments and docs in ASD-STE100 style.

## 0.0.35 (2026-12-16)

- Child agents and Vibe workers now inherit permission rules and protected-path checks. Deny and ask rules block a child call, and risky calls need an allow rule or a saved grant.
- Add agent web and document tools. `pis_web_fetch` reads public pages, `pis_read_document` reads project PDF, Word, PowerPoint, Excel, and EPUB files, and the opt-in `pis_web_search` uses DuckDuckGo. Named agents receive these tools. The loopback endpoint takes the workspace from the open session and refuses local or private addresses.
- Add named agent cost limits and worktree isolation. A worktree run starts on a new branch, and the linked worktree and branch stay after the run ends for review. If start or prompt fails, PiS removes the linked worktree and branch.
- Review findings now carry severity, priority, and confidence. The bridge drops noise paths, and review cards can hide low-confidence findings. The commit dialog can draft a message with the `commit` role.
- Add session pin, clear context, and move to worktree. Plan review can refine the plan and choose same-session, compacted, or fresh-session implementation context.
- Add a model-backed security scan of the working diff with the `review` role.
- Add MCP sign-in, connection test, and session reload actions in the MCP dialog.
- Enable or disable discovered skills and extensions, import project skills and MCP servers from Claude Code, Codex, and OpenCode (plus commands from Claude Code and OpenCode), and show 30-day usage history. Codex MCP import keeps command, args, cwd, env, env_vars, URL, bearer token, and header fields. Repository settings can override model roles, prewalk, compaction, and stream rules.
- Settings schema version 10 adds the opt-in `webSearch` switch and keeps it off for older files.

## 0.0.34 (2026-12-15)

- Add Vibe mode. Send one prompt to 2 to 8 parallel persistent pi workers, read a review of their outputs, follow up with any worker, and stop the run.
- Add multi-root workspaces. Save extra roots in the repository settings file, update a live session when roots change, and allow listed roots in Smart approvals and the sandbox.
- Add security scans. Scan a project or scope for common risky patterns, track and dismiss findings, and export JSON, SARIF, or Markdown reports.
- Add diagnostics bundles. Save one zip with versions, paths, redacted logs, settings, and live pi stderr tails.
- Add live collaboration. Record session events for replay, or share a token-protected read-only live viewer on loopback or the local network.
- Add per-repository settings. Merge `.pis/settings.json` with user settings, show the effective value and its source, and apply theme, palette, language, and send-key overrides to the active workspace. Sandbox, permission, and root overrides apply only after project trust. A sandboxed session keeps its start roots.
- Add a first-launch setup checklist. It shows project open and pi sign-in steps, uses `pi auth check`, and remembers dismissal.
- Show custom extension UI requests in the dialog dock with an explicit text fallback. Localize native menus in Chinese.
- Detect package conflicts from declared tools instead of package names. Settings offers to disable one conflicting package. Goal and plan packages that declare tools are selectable modes.
- Add a Linux bubblewrap sandbox boundary next to the macOS seatbelt profile. Both sandbox modes include extra workspace roots.
- Add session paging and a persistent session index. Load more chats on scroll, and cache search text until a session file changes.
- Add a runtime self-check job for macOS, Windows, and Linux in CI. The release workflow can import a signing certificate and configure notarization from repository secrets.
- Add `scripts/test-installed-update.sh` to run an installed update between two signed local builds.
- Check the pinned pi version before release. Run the i18n key and stale-entry check and the documentation link and anchor check in the full gate. The link check includes site-absolute paths.
- Update the pinned bundled pi to 1.10.0.

## 0.0.33 (2026-12-15)

- Stop a pi process pipe race from losing the last output and exit diagnostics.
- Reserve a session ID, file, and bridge path before spawn, so two starts cannot share one pi process. Clean up a failed start.
- Put an unsent prompt back in the composer after a send or plan rejection. Keep text and attachments typed while a send is pending.
- Keep attachments chosen before the first message in the new chat.
- Stop a session start when bridge setup fails.
- Resolve symbolic links before guard checks for Smart approvals and LSP rename. Block paths outside the workspace and protected paths.
- Let `**` in permission path globs match zero folders. Stop smart approvals from allowing protected writes through PowerShell, git, `fd --exec`, or redirection syntax.
- Open SQLite in read-only safe mode for previews and the `pis_sqlite` tool. Limit archive and SQLite reads, skip overlapping `ast-grep` matches, and require a notebook index for `pis_notebook`.
- Canonicalize missing denied paths in the sandbox, and keep the mode of tool-written files.
- Reject empty stream rule patterns and Go-only regular expression syntax. Validate workflow fields when settings open and save.
- Fix guard auto-load, project trust with null entries, usage ledger writes, thinking level events, and agent run cleanup races.
- Wait for the session to become idle before a scheduled prompt runs. Cancel a schedule that fails to save, and back up a corrupt schedule file.
- Reject a session archive above 128 MB and cap line reads. Keep structured secrets redacted, and preserve conversation order.
- Run package install, update, and remove from a neutral folder, and keep unknown provider fields when a key is cleared.
- Make review work with staged changes on a repository with no commit, and check untracked symbolic links.
- Fix model role routing to the bridge, prewalk edit tracking, goal check exit codes, loop flags and conditions, and the watchdog cap.
- Fix login events during early output, dictation lifecycle, stale forge results, Vim `w` and `dd`, duplicate dialog responses, shortcut hints, and Chinese labels.

## 0.0.32 (2026-12-15)

- Add session operations. Schedule a prompt for later, pack a session into a `.tar.gz` archive, unpack a PiS session archive, redact a session copy, import a Claude or Codex session, and archive closed sessions older than 30 days. Unpack and import write a new session file and do not edit the source.
- Add named profiles. Each profile keeps its own pi agent folder with its own sessions, credentials, and pi settings. New sessions use the active profile; open sessions keep their start profile.
- Add plan review. Edit the plan, add comments for the implementation, and choose the implementation model before you approve.
- Add prewalk, advisor, goal budgets and finish checks, prompt loops, and ratchet and autoresearch loops.
- Add compaction control. Compact with focus text, save a structured handoff checkpoint, and drop bulk tool output, images, or thinking without a model call. Set a threshold and mid-turn checks.
- Add stream rules for assistant text and tool calls. A rule sends a reminder or stops the run and sends the rule message.
- Add voice dictation and spoken replies through the browser speech engine, custom keybindings, and Vim prompt mode.
- Add structural editing tools: notebook cells, numbered conflict blocks, and `ast-grep` search or replace. Add archive and read-only SQLite tools.
- Add file previews for images, audio, video, PDF text, Office text, archive entries, SQLite tables, and web page text. Web preview allows HTTP(S) public addresses only.
- Add an extension catalog. Search the npm registry for packages and skills, install or remove packages through pi, and update all packages.
- Smart approvals now also check a conflict-resolution tool call that changes a file.
- Prewalk now switches the model after the first edit succeeds, not before the edit runs.
- A restored goal that was paused now stays paused. Before this, it could restart without your action.
- Settings from version 7 now migrate cleanly to version 8 and keep default workflow values.
- A redacted session copy can no longer overwrite the source session file.
- Keybinding overrides now need a primary modifier and a key. An empty value resets the action to its default.
- File preview now checks the real path of a symbolic link, so a link inside the project cannot read outside it.
- Voice dictation now toggles once when you use its shortcut.
- Settings search finds the new workflow sections, and their controls follow the shared dialog style.

## 0.0.31 (2026-12-15)

- Stage, unstage, commit, and revert now treat each file name as a literal path. Before this, a name with `[`, `*`, or `?` could select another file.
- The Sandbox now blocks writes to folders that hold programs outside the sandbox, such as `~/.bun/bin` and the pi launcher folder. The sandbox starts `/usr/bin/sandbox-exec` by absolute path.
- The agent endpoint now takes the workspace from the parent session. A pi session cannot start an agent in another folder.
- PiS now closes the pi process of an agent run when the run settles, stops, or leaves the run list.
- The spend cap now applies to each run. Before this, the cap stopped working after it aborted one run.
- A resume of a session that is already open now returns the open session. Before this, a reload started a second pi process on the same session file.
- Permission rules now apply with any letter case, and PiS stores actions and tool names in lowercase. Path rules ignore letter case.
- A detected approval package now turns PiS approvals off only when pi loads resources from it.
- Smart approvals now ask before a redirect with no space before `>`, and before reads of `~/.pi/agent/models.json`. Protected reads also include the configured pi agent folder.
- Session search now reads the newest 2 MB of a session file. Before this, a large session matched only text in its first 2 MB.
- The composer and the Escape key now ignore keys during an IME composition. Before this, Enter could replace composed text with a suggestion, and Escape could stop the run.
- "Implement plan" now sends the message to the chat that owns the plan.
- A chat that only opened no longer sends a "Run finished" notification.
- Streaming text now updates only the live tail. PiS compiles the recorded transcript once per change to entries or tool runs.
- A failed `git status` now shows an error instead of "No changes".
- Review of a working tree now works in a repository with no commit.
- An untracked file diff no longer adds an empty last line.
- Add worktree now puts the branch name after `--`.
- Untracked file line counts and previews no longer follow symbolic links outside the repository.
- The login terminal no longer splits a UTF-8 character across chunks.
- The memory log now starts a new line after a torn last line.
- Reading a non-regular file such as a device through a project config path now fails instead of blocking.

## 0.0.30 (2026-12-14)

- Add Review mode. Start it from Changes or from a pull or merge request. It reviews a working tree, one commit, changes since a branch, or a PR/MR diff, reports only bugs the change introduces, ties each finding to a path and line, and asks for a verdict. The session cannot edit files while review mode is on; it turns off after the verdict.
- Add file and hunk staging in the Changes panel. Stage or discard selected hunks, unstage a file, commit staged files, or commit only selected files through a temporary index. Other staged and unstaged work stays where it is. Revert still restores one tracked file to HEAD.
- Add Source control. It reads pull and merge requests and issues, shows checks, checks out a PR branch, creates and edits a PR, and starts a review of a PR diff through the signed-in `gh` or `glab` CLI.
- Add model roles and presets. Settings → Models and roles assigns a model and thinking level to default, smol, slow, vision, plan, commit, task, advisor, judge, and review, with fallback models. Presets appear in the model picker. Default, plan, task, and review roles are active.
- Add Usage and spend. Set a per-run cost cap; PiS stops the run when pi reports that cost. The page shows today's cost, tokens, and runs from a local ledger.
- Add named agents. Define instructions, tools, and a model; start runs in parallel; watch output, steer, and stop. A run can start its own agents through the `pis_agent` bridge tool.
- Add local memory. Optional notes are stored as JSONL in the app data folder and injected at session start. The `pis_memory_*` tools and Settings can add, search, pin, and forget notes.
- Add code-intelligence tools. The bridge registers LSP definition, references, rename, and diagnostics tools, plus a DAP debugger tool, when the matching language server or debug adapter is installed.

## 0.0.29 (2026-12-14)

- Prefer a compatible installed pi. Discovery tries Settings, `PIS_PI`, `PATH`, common locations, then the bundled copy. `Use built-in` still forces the bundled copy.
- Add permission rules. Settings → Approvals accepts one rule per line: `allow`, `ask`, or `deny`, a tool, and an optional command or path match. Deny beats ask; ask beats allow.
- Add Always allow. It saves an exact tool and command or path for new sessions. Settings lists the saved grants and can clear them.
- Smart approvals now ask before sensitive and protected reads, searches outside the workspace, inline interpreter code, script files, command substitution, destructive `find` and `fd` actions, and writes outside the workspace through a redirect or `tee`.
- Plan mode keeps `write` and `edit` active and allows them only for the plan file. Before this, the model could not write the plan file.

## 0.0.28 (2026-12-11)

- PiS ships pi. A new install starts a session without a separate pi setup, and the bundled copy is the default. Settings → pi executable lists the version and source; Use built-in returns to the bundled copy after a custom path.
- Installers are larger because they include pi: the macOS DMG is about 41 MB.

## 0.0.27 (2026-12-10)

- Fix "pi was not found" for a pi installed by the official installer. PiS now checks `~/.pi/agent/bin/pi` before the bun, npm, pnpm, and Volta locations. PiS uses `PI_CODING_AGENT_DIR` when that variable is set.
- pi from the official installer now runs when PiS starts from Finder or a desktop launcher. Before this, the app needed the login shell `PATH`.

## 0.0.26 (2026-12-10)

- Smart approvals ask before the short forms of package installation: `npm i`, `npm ci`, `npm rm`, `pnpm i`, `bun i`, a bare `yarn`, `npx`, and `cargo add`. Before this, only the long forms asked.
- Smart approvals ask before `rm -R` and `rm --recursive`. The pattern was case-sensitive and missed the capital flag, so a folder removal ran without a question.
- Smart approvals ask before more Git commands that delete or discard work: `git clean -x -f`, a forced, mirror, or deleting push, `git restore .`, `git checkout .`, `git branch -D`, and `git stash drop`.
- Smart approvals ask before a read of a sensitive file name without a path, for example `cat id_rsa`. The check needed a slash in the name before.
- Plan mode refuses `git branch --set-upstream-to` and `--edit-description`. Both change the repository configuration.
- Reopening a session no longer adds a second plan or goal entry. The session file no longer grows at each open.
- Closing or deleting a chat keeps the current chat in view. Before this, the app moved to the first open chat after a delete.
- Provider edits take pi's `models.json` lock. A provider or key saved in the app is no longer lost when pi writes the same file.
- A command that pi answers just before it exits now returns that answer instead of "pi exited".
- A second sign-in request is refused before it starts a pi process.
- The trust prompt and the sign-in terminal keep their answers while another chat streams.

## 0.0.25 (2026-12-10)

- Fix "pi was not found" after a launch from Finder or the Dock when the shell rc files live in iCloud Drive. The first `PATH` read now has time to pass the macOS permission prompt, keeps the output of a shell that exits non-zero, and is read again instead of being cached as final.
- Keep looking for pi while it cannot run: PiS probes again after 5, 10, 20, and 30 seconds, then once a minute, and the app recovers on its own when the shell answers. A version that pi reports itself ends the retries.
- Stop making a session start wait for a slow shell profile: it uses the cached `PATH`, and only discovery and Check read the shell.
- Ask only `$SHELL`, or `/bin/zsh` on macOS, for the interactive `PATH`, so an answer from `/bin/sh` cannot stand in for the rc-file entries that carry node.
- Show the probe error under the "pi was not found" banner, and translate the supported-range message.

## 0.0.24 (2026-12-09)

- Add Settings → Computer control. It lists `@amaster.ai/pi-computer-use` and `@nredd/pi-computer-use`, shows which package is installed, and links each package to its documentation.
- Add Settings → Browser control. It lists `@amaster.ai/pi-browser-use`, `pi-browser-use`, and `pi-browser-use-lite`. PiS warns when both `browser_` packages are installed.
- Smart approvals ask before a computer-control or browser-control call that changes the screen or a browser. Plan mode blocks these calls and keeps the read-only calls active.
- Rebuild Settings → Updates. It checks now, downloads an update without a restart, and opens the release page.
- Add update options: automatic checks, a check interval from 30 minutes to 24 hours, automatic downloads, a top-bar restart button, resume the chat after a restart, and a guard that stops updates while a chat runs.
- Show a Restart to update button in the top bar when an update is ready.
- Add Reload pi configuration. It reads pi's files again and refreshes the detected approval, plan, goal, computer, and browser sources.
- Add an icon and a tooltip to each skill row, and an info tip to the Skills section.

## 0.0.23 (2026-12-09)

- Redesign Settings → Approvals as a list of every approval source: PiS built-in, each detected approval extension, and Allow all. Each row shows Active, Off, or Installed, selecting PiS forces it on, and an open-documentation button links to the source's page.
- List PiS built-in, pi-plan-mode, and Plannotator in Settings → Plan mode even when a package is not installed. Unavailable rows are disabled, and each row links to its repository.
- List the PiS sandbox, each detected sandbox extension (including `pi-agent-sandbox`), and No sandbox in Settings → Sandbox, with the same state badges and documentation links.
- Add a session Goal: the composer's Goal button sets one objective, PiS keeps it in the system context across turns, and the objective appears above the composer until cleared.
- Add Settings → Goal. It detects `pi-goal-x` and `pi-codex-goal`, selects the built-in goal, a detected package, or Off, and links each source to its documentation.
- Warn in Settings → Goal when both goal packages are installed. pi does not start when both declare the same tools.
- Wrap long paths and URLs inside notification toasts instead of letting them overflow the card.
- Keep the Delete selected chats tooltip visible while nothing is selected, and remove the Done label from the Select chats toggle.

## 0.0.22 (2026-12-01)

- Add Settings → Sandbox: every new pi process runs inside a macOS `sandbox-exec` boundary that allows writes only in the project, pi's own folders, the plan file, and temporary storage. Reads, credentials, and the network stay open.
- Redesign Settings → Approvals. One status line replaces the checkbox description and the separate warning that said the same thing.
- Redesign Settings → Plan mode as a radio group of the built-in mode and each detected plan extension.
- Add Automatic to the language setting. It follows the system language and uses English when the system language is not supported.
- Show raw extension widgets now warns that a terminal widget can render incorrectly or break the app, and asks for confirmation before it turns on.
- Give the settings dialog a fixed height, so the section list no longer jumps between sections.
- Center the search icon in the sidebar.
- Sidebar chats: Select chats toggles selection, one button selects or clears all chats in the project, and Delete selected chats sits beside the project name.
- Load `code-inspector-plugin` in the dev server. Option+Shift+click a DOM node to open its source line.

## 0.0.21 (2026-12-01)

- Fix focus rings disappearing across the app. Tailwind v4's `outline-none` sets `--tw-outline-style: none`, and `focus-visible:outline-2` only sets the width, so buttons, inputs, tooltips, and selects painted no ring. Keyboard focus is visible again on every control.
- Give the composer, the command palette, and the two panel search fields a focus ring.
- Cap dialog height on short windows: the previous `min(760px,calc(100%-64px))` compiled to invalid CSS and was dropped.
- Render Mermaid diagrams in the current light or dark theme instead of always light.
- Keep the conversation title in the top bar at phone width.
- Bind the documented motion tokens to every transition: panels and popovers now use the base duration and ease-out instead of Tailwind's default.
- Correct the design docs: the sidebar and right panel are fixed widths with no drag handle, icons are 11–15 px, and dialogs no longer claim a `calc(100vw - 48px)` width.

## 0.0.20 (2026-12-01)

- Restore both paths when reverting a renamed file. Before this, the new path was deleted from disk and its content was lost.
- Keep reading a session's stderr after one oversized line. A single large line used to stop the reader, hide later crash output, and leave pi blocked on a full pipe.
- Say when a chat is longer than PiS reads at once, instead of showing a partial history without a marker.

## 0.0.19 (2026-12-01)

- Detect `pi-permission-system` and `@juicesharp/rpiv-permissions` as approval guards, so PiS approvals stay off while one of them asks.
- Detect `pi-sandbox` and `pi-deltabox` as sandboxes. They limit what a command can reach but do not decide destructive commands, so PiS approvals stay on.
- Say which kind each detected package is in Settings → Approvals.
- Fix the Approvals section throwing when no guard package is installed: the detected list was `null` instead of empty.
- Show the `powershell` tool on the shell card, like `bash`, instead of a generic card.

## 0.0.18 (2026-11-30)

- Plan mode now keeps its plan in one file under PiS's data folder and lets nothing else be written.
- Replace the plan-mode shell blacklist with an allowlist: each command segment must start with a known read-only command. Interpreters, downloaders, redirects, `sed -i`, writing flags, and unknown binaries are refused; quoted text such as `grep "a > b"` now runs.
- Add the `plan_mode_complete` tool and an approval prompt: when a plan is ready, PiS asks before leaving plan mode and sending `Implement the plan.`.
- Detect installed planning extensions (`pi-plan-mode`, Plannotator) and let Settings → Plan mode choose which one the Plan button uses. The built-in mode stays the default, and a package that disappears falls back to it.
- Ask for plan approval once per plan, so cancelling the prompt does not bring it back.

## 0.0.17 (2026-11-30)

- Drop the sidebar New chat button above Projects; starting a chat moved into each project's hover actions.
- Move project actions into the project row: hover or keyboard focus shows New chat, Select chats, and Remove project. The buttons are keyboard reachable.
- Removing a project asks for confirmation, closes that project's open chats, and forgets the project in settings only. Files on disk stay untouched.
- Remove a sidebar entry even after its folder is gone; path normalization now resolves symlinks through the parent directory.
- Keep a chat's hover highlight and its delete button in the same card.
- Align the sidebar search field, the Projects label, and the project rows on the same edges.
- Show the full project name in the top bar, up to 60% of the width, truncating only beyond that.
- Match the Add buttons for skills, extensions, and packages to the height of their inputs.
- Limit bulk selection to the chats of the chosen project.
- Show the changes panel diff and Revert correctly when the project is a subdirectory of the Git repository.
- Bound a palette session search to 32 MB across all sessions, not 2 MB per session.
- Read a session's rename that sits past the 4 MB title-scan limit.
- Show pi `error` events and model changes that did not come from PiS in the transcript and model chip.

## 0.0.16 (2026-11-30)

- Virtualize the session tree so a long session renders only the rows near the viewport.
- Cap session tree indentation so long linear sessions keep readable titles.

## 0.0.15 (2026-11-30)

- Ignore malformed session message content and add an error boundary so one bad entry cannot blank the window.
- Clear the changes panel and its open dialogs when the workspace changes, so stale rows cannot target the new project.
- Use a project `sessionDir` only after the project is trusted.
- Keep the active chat from overriding a newly opened project; load up to 80 chats per project.
- Scan only the newest session files up to the requested limit.
- Canonicalize trust paths so symlinked projects keep their trust decision.
- Report model, thinking, and auto-compaction failures instead of dropping them silently.
- Allow `mailto:` links and report external-open failures.
- Match long-form `git clean --force` in Smart approvals.
- Use shared tooltips for the remaining icon buttons, bound the closed-session set, and cache date formatters.
- Remove the unused `RemoveRecent` IPC path.
- Change the development server default port to 17033.

## 0.0.14 (2026-11-30)

- Opening a deep-linked session no longer restores the last session at the same launch.
- Clear command-palette session hits on every query change and ignore a stale session hit while its search is running.
- Manage user-level MCP servers without a project; the dialog hides the project-local option and writes to the user `mcp.json`.

## 0.0.13 (2026-11-29)

- Keep a corrupt `settings.json` as `settings.json.corrupt-<timestamp>` before the next save writes defaults.
- Send a message that contains only a text attachment, with no prompt text.
- Make Close and Shutdown safe while a pi process is still starting; Start closes the new process if the session was removed.
- Add regression tests for the settings backup, attachment-only send, and start/close lifecycle.

## 0.0.12 (2026-11-27)

- Show projects and their chats as an expandable sidebar tree. Search filters project names, paths, and chat titles; bulk select moved to the Projects header.
- Split Notifications from Appearance and remove the standalone Providers settings page. Sign in now lives in Models and providers.
- Load the provider list for sign-in from pi and keep the picker searchable; anthropic stays the default until you choose another provider.
- Make the provider and model combobox fields searchable: opening selects the current label, typing filters the list, and the blank area below short lists is gone.
- Put skill paths and packages above their lists, add skill search and a skills.sh link, and align extension paths.
- Add links to pi's MCP documentation.
- Shrink the context percentage badge to 10 px and add hover feedback.
- Replace the remaining native tooltips in the touched surfaces with the shared Tooltip.
- Require browser and desktop verification after every UI change.

## 0.0.11 (2026-11-27)

- Center tool rows, hide tool output until a card expands, and page question cards one question at a time.
- Fold intermediate assistant text into its thinking row, show stop reasons, show message times, and add icons to message actions and usage.
- Render background task notifications as compact notices instead of raw XML.
- Replace native tooltips with Base UI Tooltip and Popover primitives; composer controls use the shared primitives.
- Add a context usage panel with system prompt, tools, skills, project context, messages, and free space, plus a Compact context action. Category values are estimates.
- Load session stats when a session opens and refresh the context panel when it opens.
- Require real desktop QA and Base UI primitives in AGENTS.md and the design docs.

## 0.0.10 (2026-11-27)

- Rebuild Settings as searchable sections: a left section list, search across setting names, and one section at a time instead of one long scroll.
- Replace native selects and checkboxes with shared Base UI Select, Combobox, and Checkbox components.
- Make the default provider and model fields searchable. Show only one provider's models, with a provider rail when the provider is Automatic.
- Keep tool names and targets on one line, clamp long tool output with Show all and Show less, and show an approximate thinking duration.
- Prevent state and command labels from wrapping in narrow windows, and align sidebar chat icons.
- Exclude the `.agents` skill assets from gofmt and vite-plus checks.

## 0.0.9 (2026-11-27)

- Add a Pi configuration tab to Settings with current defaults, providers and models, skills, extensions, packages, and MCP servers, plus the pi file paths.
- Add single-chat delete buttons and multi-select bulk delete in the sidebar.
- Spin refresh icons while a refresh runs and add tooltips to icon-only buttons.
- Link every download table row to its release asset and repair the tables on existing releases.
- Keep the delete confirmation open until deletion finishes; close live sessions in parallel and show the first error.
- Preserve symlinked pi settings, model, and MCP files; reject non-regular files in previews.
- Cache the available model list for 60 seconds; the Pi configuration refresh forces a reload.

## 0.0.8 (2026-11-27)

- Add the Pi configuration dialog: review pi's default model, custom providers, skills, extensions, packages, and MCP servers, and confirm the list when it changes.
- Configure startup defaults, compatible providers and their models, skill and extension paths, and package sources in the GUI. Writes go to pi's `settings.json` and `models.json` only when you save; unknown fields survive, and stored API keys are never returned to the page.
- Show user MCP servers without a project, mark project servers as not loaded until trust, and include user MCP changes in the confirmation fingerprint.
- Accept pi's JSONC in `models.json` and warn before a save writes plain JSON.
- Add a Skills user guide and list the extensions with specific PiS support.

## 0.0.7 (2026-11-26)

- Add four color palettes (Amber, Graphite, Teal, and Ink) with separate light and dark tuning and a palette picker in Settings.
- Rebuild the visual system on one token layer: type scale, control boundaries, scrim, focus ring, dialog surfaces, and shared button, field, pill, and key primitives.
- Raise secondary text, muted labels, and success states to the 4.5:1 contrast floor; controls keep a 3:1 boundary.
- Persist the palette in settings (schema v3). Existing users keep Amber.
- Refresh the user and developer docs for palettes, tokens, and the settings fields.
- Stop generating delta update files and open each release note with a download table for the right installer.

## 0.0.6 (2026-11-25)

- Add English and Chinese UI strings across the shell, dialogs, composer, and settings.
- Add a bilingual user guide and developer docs; remove the development archive.
- Add a Chinese README and CHANGELOG, and make the CHANGELOG the only GitHub release record.
- Keep project trust aligned with pi by checking ancestor `.agents/skills` resources.
- Reject symlinked file reads that escape the workspace.
- Filter subagent sessions from the session list, cache sidebar summaries, and cap search reads.
- Bound pi JSONL records, propagate fork/clone cancellation, preserve unknown MCP fields, and reject duplicate servers.
- Restore rejected drafts, dismiss expired extension dialogs, and confirm forced worktree removal.
- Build, vet, and test only module Go packages; npm packages can ship Go code.
- Serialize release uploads, verify SHA256SUMS coverage, and require the Chinese CHANGELOG section before publishing.

## 0.0.5 (2026-11-24)

- Add a manual `Check for updates…` button to Settings. The Help menu item and
  the daily background check remain.
- Make a configured pi path authoritative: when it fails, Settings shows that
  path's error instead of a later auto-detected path.
- Resolve the login-shell `PATH` before pi discovery and before starting pi.
  Apps launched from Finder now run bun/npm-installed pi scripts that need
  node, including `~/.bun/bin/pi`.
- Auto-detect pi under `$BUN_INSTALL/bin` (default `~/.bun/bin`) and common
  npm, pnpm, and Volta global locations.
- `scripts/release.sh` publishes in one run: version, notes, full check,
  commit, tag, push, Release workflow, draft verification, and publication.
  `scripts/release.sh build` keeps the local build behavior used by CI.
- Improve pi errors: a missing path, a directory, and a failing `--version`
  now have distinct messages.

## 0.0.4 (2026-11-24)

- Publish the changes that were prepared in the unpublished 0.0.3 draft.
  0.0.4 is the public release; the 0.0.3 draft is not a release.
- Remove the unused `netlify.toml`. Netlify deployments use manual upload or
  dashboard settings. Update the deployment and release documentation.
- No application behavior changes from the 0.0.3 source. 0.0.4 changes the
  version, release notes, and documentation.

## 0.0.3 (2026-11-24, draft only)

- Add Vite+ 1.8 (Oxlint, Oxfmt, tsrs) as the frontend format/lint/type-check
  gate; `bun run format` formats, and `bun run check` / `scripts/check.sh`
  cover Go and Vite+ checks.
- Remove the separate `tsc` typecheck commands; Vite+ typechecks the frontend,
  bridge, and root configs in one pass.
- Install a Vite+ pre-commit hook through `vp config --no-agent`; every commit
  runs the full verification gate.
- Replace the πS mark with a monochrome π + flexed-arm icon; ship white- and
  black-background variants, defaulting to white. The development app uses the
  dark-background variant.
- Split the Rspress user guide into `docs-user/` and the research, decisions,
  progress, QA, and delivery notes into `docs-dev/`.
- Add Cloudflare Pages and Netlify deployment instructions.
- Fix smart approvals' destructive-command table (regexes were typed as rules)
  and bump the bridge version so installed bridge copies refresh.

## 0.0.2 (2026-11-24)

- Add the Rspress user guide in `docs-user/`, with guides from first launch to
  architecture and release work.
- Add a root `tsconfig.json` and config typecheck to the verification gate.
- `release.sh` now prompts for a version with a suggested next patch version
  when `PIS_VERSION` is not set, and validates the result.
- Refresh the approval screenshot and release documentation.
- No runtime behavior changes from 0.0.1.

## 0.0.1 (2026-11-24)

- Initial public macOS, Windows, and Linux release of PiS.
- Product identity is PiS (`pis`), with a new πS icon and refreshed desktop
  screenshots. The S stands for strong.
- Real pi sessions, streaming transcript, tool cards, approvals, plan mode,
  session tree, changes, and extensions.
- TanStack Virtual transcript, Streamdown code/Mermaid plugins, and native
  desktop shell.
- MCP configuration, worktrees, session text search, todo panel, per-file
  revert, and native completion notifications.

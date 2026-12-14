# Testing

[English](testing.md) | [简体中文](testing.zh.md)

PiS has five test layers: frontend unit tests, bridge tests, Go tests, real pi tests, and manual QA.

Full gate:

```sh
bun run check
```

Frontend only:

```sh
bun run test
bun run test:bridge
bun run check:web
```

## Layers

| Layer | Command | Coverage |
|---|---|---|
| Frontend unit | `bun run test` | Session state, transcript, i18n, questions, todos, subagents |
| bridge | `bun run test:bridge` | Approval rules, plan mode, path checks |
| Go unit | `go test ./internal/... .` | Settings, trust, sessions, MCP, pi configuration, files, Git, auth, process |
| Real pi | `PIS_INTEGRATION=1 ...` | RPC start, state, commands, real session |
| Manual QA | `bun run dev` | Interface, tools, approvals, layout, and cross-platform behavior |

`bun run check` also runs:

- Go format check.
- Go build and vet.
- Vite+ format, lint, and type checks.
- Production frontend build.
- User documentation build in English and Chinese.

## Frontend unit tests

The config is `frontend/vitest.config.ts`. The environment is jsdom. Tests are in `frontend/src/**/*.test.ts`.

Current coverage:

- `store/chat.test.ts`: failed send restores the draft, close during start, late events after close, dialog dismiss.
- `lib/transcript.test.ts`: tool pairing, orphan tool results, live blocks, compaction, extension messages.
- `lib/i18n.test.ts`: translation fallback and interpolation.
- `lib/questions.test.ts`: question parsing and answer matching.
- `lib/todos.test.ts`: todo state extraction.
- `lib/subagents.test.ts`: subagent call and result pairing.

When you add a test:

- Test at the behavior boundary.
- Mock IPC.
- Test failure paths and data-loss paths.
- Make sure the test fails when the behavior breaks.

There is no full DOM test framework for components. Check interaction-heavy UI in a browser by hand.

## bridge tests

File: `internal/bridge/bridge.test.ts`.

The test uses Bun and a fake `ExtensionAPI`. Coverage:

- Destructive commands trigger approval.
- Plan mode blocks `mkdir` and `git push`.
- `../` and `$HOME` paths trigger the workspace check.
- Sensitive files trigger approval, for example `.env`, SSH private keys, and `auth.json`.

- Rules decide allow, ask, and deny before the policy; deny beats ask, and ask beats allow.
- Path rules match a basename or a workspace glob. Shell rules match the full command.
- Always allow writes an exact grant, and a later bridge instance loads it.
- Reads of sensitive and protected paths ask; an ordinary outside read runs.
- Inline interpreter code, script files, command substitution, destructive `find`, and outside redirects ask.
- Plan mode keeps `write` and `edit` active and allows them only for the plan file.

The bridge runs in the pi process. Tests must use a fake `pi` object. Do not load real pi.

## Go tests

Run by package:

```sh
go test ./internal/...
```

Coverage:

- `app`: project path normalization, recent project deduplication, and pi
  discovery retries.
- `auth`: pty input, output, and exit.
- `files`: file ranking and symlink boundaries.
- `gitx`: status parsing, rename stats, diff, revert, worktree lifecycle, dirty worktree removal.
- `mcp`: merge, override, add, enable, remove, unknown field preservation, duplicate name rejection.
- `piconf`: pi settings and provider reads, key redaction, atomic writes, unknown field preservation, skill discovery, corrupt-file write refusal.
- `piinfo`: version parsing, supported range, path discovery.
- `sessions`: active branch, nested subagent exclusion, search, summary cache refresh.
- `settings`: defaults, damaged file, migration, validation, snapshot isolation.
- `trust`: resource detection, ancestor `.agents/skills`, user global skill exclusion, pi trust record.
- `agent`: delta coalescing, record read limit.

Git tests need `git` on the machine. They skip when Git is missing.

## Real pi tests

Start and inspect real pi:

```sh
PIS_INTEGRATION=1 go test ./internal/agent -run TestStartAndInspectRealPi
```

The test starts a real pi process, reads state and commands, then closes the session. It sends no prompt and uses no model call.

Read a real session:

```sh
PIS_SESSION_FILE=/path/to/session.jsonl go test ./internal/sessions -run TestReadRealSession -v
PIS_WORKSPACE=/path/to/project go test ./internal/sessions -run TestListRealWorkspace -v
```

These tests only read files. They do not change sessions.

## Manual QA

Use real pi and a real project. Check:

- Install and first start.
- pi path detection and version warning. With an installed pi on `PATH`, the status shows that version and source. Click Use built-in: the status shows `Bundled with PiS`. Clear the path and click Use path: the installed pi returns. A broken or unsupported installed pi must fall back to the bundled copy.
- Provider sign-in.
- New, resume, rename, fork, clone, and session tree. A long session tree renders only the visible rows; scroll to the leaf and confirm the current marker.
- Streaming text, thinking blocks, code blocks, Mermaid, math, and images.
- Tool cards: shell, read, edit, write, grep, find, ls, todo, subagent.
- Approvals: allow once, allow for session, always allow, deny. Rules save and report a parse error. Saved grants list and clear.
- Plan mode: read-only tools and change blocking.
- Project trust: deny, allow, restart session.
- Changes panel: diff, copy patch, revert, file preview.
- Pi configuration tab: current defaults, providers, skills, extensions, packages, MCP, and pi file paths. Edits write pi's files; stored keys stay hidden. The launch dialog still confirms a changed configuration.
- Chats: single delete from the row and multi-select bulk delete; both move files to Trash.
- Composer: send a text file with no prompt text and receive the file block in the transcript.
- MCP: add, enable, remove, reload session. Manage user-level servers without a project.
- Command palette: a fast query change does not open an old session hit.
- Worktrees: create, open, remove, dirty worktree second confirmation.
- Extension dialogs, statuses, and widgets.
- Settings: theme mode, all four palettes, language, font size, send key, notifications. Appearance and Notifications are separate sections; there is no standalone Providers page.
- Sidebar tree: expand and collapse projects, search project names and chat titles, hover a project for New chat / Select chats / Remove project, and confirm the remove dialog. Keyboard focus must reach the three project buttons.
- Provider sign-in: the provider list loads from pi, is searchable, and defaults to anthropic until you select another provider.
- Settings comboboxes: the provider and model fields select the current label when opened, filter as you type, accept keyboard selection, and have no blank area when options exist.
- Skills: search filters the list, skills.sh opens, and Add skill path is above the list. Extension paths and packages use forms above their lists. MCP servers link to pi's documentation.
- Context badge: the percentage uses 10 px text and changes surface, border, and text color on hover.
- Plan mode: a read-only pipe runs, an unquoted redirect or `python3 -c` is refused, only the plan file is writable, and the approval dialog appears after `plan_mode_complete`.
- Settings → Plan mode lists PiS built-in, pi-plan-mode, and Plannotator; an uninstalled row is disabled, and the Plan button inserts the chosen extension's command.
- Settings → Approvals lists PiS built-in, each detected approval extension, and Allow all as cards with an Active, Off, or Installed badge. Selecting an extension turns PiS off; selecting PiS forces it on.
- Settings → Sandbox lists the PiS boundary, each detected sandbox extension, and No sandbox. The boundary is disabled where `sandbox-exec` is missing and asks before it turns on. With it on, a new chat runs under the generated profile: `pgrep -fl sandbox-exec` shows the process and a write outside the project fails.
- Every source row in Approvals, Plan mode, Goal, and Sandbox has an open-documentation button that calls `Desktop.OpenExternal`.
- Appearance → Language offers Automatic, which follows the system language; the page and native menus both switch.
- Appearance → Show raw extension widgets asks for confirmation before it turns on.
- The Settings dialog keeps one height when you switch sections.
- A `powershell` tool call renders on the shell card, with the command as its target.
- Refresh icons spin while the request runs. Icon-only buttons show a tooltip.
- Quit guard: running session warning.
- Update check and Gatekeeper flow.

Platform checks:

- macOS arm64 is the main validated platform.
- Windows and Linux builds need runtime checks on real machines.

## Browser checks

For frontend-only changes, use browser mode:

```sh
bun run dev:web
```

Check:

1. Text and input in Settings.
2. Code font size affects Markdown code blocks, diff, tool output, and previews.
3. Dialogs stay inside the window after interface scaling.
4. With Send on Enter off, Enter adds a line and `⌘Enter` sends.
5. Dark and light modes for each palette.
6. Focus rings are visible and body text and labels keep the 4.5:1 contrast floor.
7. At 900 px and below, the sidebar overlays with a scrim and closes after a selection; at 1100 px and below, the right panel becomes a sheet.
8. Chinese interface has no obvious English leftovers.

Browser mode uses mock data. It does not replace a real pi test.

## Verification record

Last full macOS arm64 validation: 2026-11-22 to 2026-11-24.

| Area | Result |
|---|---|
| Go build, vet, tests | Pass |
| Vite+ format, lint, type checks | Pass |
| Frontend tests | Pass |
| Production frontend build | Pass |
| Documentation build | Pass, 32 pages in English and Chinese |
| Warm window | 0.422 s median of three runs |
| Idle footprint | 42 MB physical, no pi session |
| Real transcript | 246 entries in 13 ms |
| 1,000-message fixture | 3.5 ms |
| 18-session list | 56 ms |
| Real pi start | 2.06 s including installed packages |
| Real streaming prompt | Pass |
| Real plan mode | Pass; mutating tools blocked |
| Real smart approval | Pass; `rm -rf` asked, Deny blocked |
| Real trust flow | Pass; local extension loaded after trust |
| Login pty | Pass; prompt, input, echo, exit |
| Changes, diff, tree, search | Pass |
| DMG for 0.0.5 arm64 | 7.2 MB |
| DMG for 0.0.6 arm64 | 7.2 MB |
| DMG for 0.0.7 arm64 | 7.2 MB |
| DMG for 0.0.8 arm64 | 7.3 MB |
| DMG for 0.0.9 arm64 | 7.3 MB |
| DMG for 0.0.10 arm64 | 7.3 MB |

These numbers are historical. They describe the machine and build above. A build that bundles pi is about 35–50 MB larger. Re-run the gate and the relevant manual checks before a release.

Platform gaps:

- Windows and Linux runtime QA: skipped. No local machines.
- macOS amd64 runtime QA: skipped. The local host is arm64.
- Packaged WKWebView UI: manual check only.

## Performance checks

The performance budget is in ADR-013. The verification record above holds the last measurements.

Measure again when you change:

- Session first paint.
- Session list scan.
- Command palette search.
- Streaming text updates.
- Memory and scrolling in a long session.

The budget is not an automated test. When you measure, record:

- Data size.
- Machine and OS.
- Cold or warm cache.
- Command.
- Result.

## 0.0.30 checks

- `bun run check`: pass. Go format, build, vet, and tests; 111 frontend files lint and typecheck; bridge tests 42 pass; Vitest 39 tests in 10 files; frontend and docs builds. The docs build renders 38 pages.
- `PIS_INTEGRATION=1 go test ./internal/agent -run TestStartWithBundledBridge`: pass. It loads the bundled bridge into the installed pi with an isolated pi agent directory and finds `pis-plan` and `pis-review` in the command list.
- `internal/gitx`: staging, hunk patch, review diff, and temp-index commit tests use real Git repositories, including an escaping patch and a two-hunk partial stage.
- `internal/forge`: fake `gh` and `glab` executables cover detection, list, view, checks, diff, checkout, create, update, errors, and argument boundaries.
- `internal/agents`: definition validation, run lifecycle, nested depth, loopback token rejection, and steer/stop tests.
- `internal/memory`: append, update, forget, pin, search, malformed lines, and concurrent appends.
- ego-browser on the Vite preview: Changes shows file and hunk controls; Stage selected shows its toast; Commit shows staged and temporary-index modes; Review shows the target picker; Source control shows details, checks, and the new Edit form; Agents shows Runs and Definitions; Settings shows Models and roles, Usage and spend, and Memory.
- Real bridge load covers only the command list. No model call was made for review, agents, memory, LSP, or DAP.
- Release workflow `49264832503`: the first macOS job was cancelled while queued; `gh run rerun --failed` completed macOS, Linux, and verify. 23 assets are uploaded, `SHA256SUMS` covers the archives, and no delta files exist. The arm64 DMG is 40,736,256 bytes; the amd64 DMG is 46,287,360 bytes.
- Release `v0.0.30` is published as latest at 2026-12-14T10:53:06Z.

## 0.0.29 checks

- `bun run check`: pass (Go format, build, vet, tests, frontend checks, bridge tests, Vitest 34, frontend and docs builds).
- `internal/bridge`: 37 tests. Cases cover rule precedence, path and command globs, saved grants, read checks, interpreter code, script files, redirects, and the writable plan file.
- `internal/permissions`: 7 tests. Cases cover valid and invalid rules, duplicate rules, limits, and grants from a JSONL file.
- `internal/app`: `TestClearPermissionGrants` removes the file, and `TestSetPreferencesValidatesRules` rejects a bad line.
- Settings → Approvals in ego-browser: the policy rows, rules field, and saved grants list render. Clear saved grants removes the list and shows the toast.
- Desktop app: Settings → Approvals renders the rules field after selecting PiS. The dev app reported 0.0.28; the release build reports 0.0.29.
- Release workflow `49239610588` passed. `v0.0.29` has 23 assets and no delta files. `SHA256SUMS` covers every archive. The arm64 DMG is 40,483,840 bytes.
- Release `v0.0.29` is published as latest. The publication time is 2026-12-14T08:14:55Z.

## 0.0.20 checks

- `bun run check`: pass (Go format, build, vet, tests, frontend checks, bridge tests, Vitest 32, frontend and docs builds).
- `TestRevertRestoresBothSidesOfRename` stages a rename plus an edit, reverts the new path, and asserts the old path is back with its HEAD content. It fails without the fix (`old path was not restored`).
- `TestReadStderrKeepsDrainingAfterAnOversizedLine` feeds a 2 MB line then a normal one and asserts the tail holds the second line. Without the fix the tail is empty, because the Scanner gave up.
- The truncation note was checked in ego-browser by setting the mock transcript to `truncated: true`: the chat renders the note below the messages. The mock was restored afterwards with no diff.
- Release workflow `46566910451` passed. `v0.0.20` has 23 assets and no delta files. The arm64 DMG is 7,294,464 bytes.
- Release `v0.0.20` is published as latest.
- Update from 0.0.19: skipped. No installed previous version in this environment.

## 0.0.19 checks

- `bun run check`: pass (Go format, build, vet, tests, frontend checks, bridge tests, Vitest 33, frontend and docs builds).
- `bun test internal/bridge/bridge.test.ts`: 20 pass. Cases cover `sed` refusal, `find -fprint`/`-fls`/`-fprintf`, PowerShell `&&`, `&`, and `;` chains, `git -c`/`--config-env`, branch creation/rename/copy, `git branch` listing still allowed, and the goal command setting, clearing, and restoring `pis:goal`.
- Every bypass was first reproduced against the loaded bridge with `PIS_GUARD=off`, then confirmed blocked after the fix. `sed -n '/a/w out.txt' f` and `sed 's/a/touch x/e' f` really wrote and ran before the change.
- `internal/guard`: 9 tests. `Detected` recognises `pi-permission-system`, `@juicesharp/rpiv-permissions`, `pi-sandbox`, `pi-agent-sandbox`, and `pi-deltabox`; forks dedupe; an empty machine returns an empty slice, not nil.
- Goal detection: 5 tests. `GoalPackages` reads user and trusted project settings and `node_modules`, ignores unrelated `pi-goal-*` names, and returns an empty array rather than nil.
- Real packages: `pi-goal-x` 0.36.1 and `pi-codex-goal` 0.7.14. `/goal` and `/create-goal` are in the command list. The app inserts the matching command.
- Conflict: pi exits when both packages load. It reports `Tool "get_goal" conflicts with .../pi-codex-goal`. Settings → Goal shows the warning.
- Real machine: `guard.Detected(~/.pi/agent)` returns only `cc-safety-net`, matching `settings.json`.
- Settings → Approvals in ego-browser lists PiS built-in, each detected approval extension, and Allow all, each with a badge and a documentation button. Plan mode lists the built-in mode plus pi-plan-mode and Plannotator, with the uninstalled rows disabled. Sandbox lists the PiS boundary, each detected sandbox extension, and No sandbox.
- Settings → Goal lists PiS built-in, pi-goal-x, pi-codex-goal, and Off. The composer popover sets a goal, shows it above the composer, and clears it.
- A chat opened in ego-browser renders message, bubble, tool, and diff cards after the unused kit components were removed.
- `powershell` calls render on the shell card with the command as the target.
- Release workflow `46564290120` passed. `v0.0.19` has 23 assets and no delta files. The arm64 DMG is 7,292,928 bytes.
- Release `v0.0.19` is published as latest.
- Update from 0.0.18: skipped. No installed previous version in this environment.

## 0.0.18 checks

- `bun run check`: pass (Go format, build, vet, tests, frontend checks, bridge tests, Vitest 29, frontend and docs builds).
- `bun test internal/bridge/bridge.test.ts`: 14 pass, covering plan-mode allowlist shell, quoted operators, writing flags, git subcommands, PowerShell cmdlets, the single plan file, the completion tool, and tool activation.
- Probing the checker with 40 commands found real bypasses (`fd --exec`, `tree -o`, `git grep -O`, `git remote add`, `sed -i`/`--in-place`, `sort -o`, `date -s`, `git log --output`, `git branch -D`) and false positives (`grep "a > b"`, `git stash list`); all are fixed and covered by tests.
- `plan_mode_complete` verified against pi's `execute(toolCallId, params, …)`: returns `terminate` with a plan, refuses an empty plan, and stays in the active tool set after plan mode starts.
- Settings → Plan mode listed a fake plannotator + pi-plan-mode set in the mock and the Plan button inserted `/plannotator-plan-mode`. The real desktop window found no planning extension on this machine and fell back to the built-in mode, matching `~/.pi/agent/settings.json`.
- Approval dialog appears after a completed plan and does not reopen after Cancel, even when another store event arrives.
- Release workflow `46442599135` passed. Draft `v0.0.18` had 23 assets and no delta files. The arm64 DMG is 7,293,440 bytes.
- Release `v0.0.18` is published as latest.
- Update from 0.0.17: skipped. No installed previous version in this environment.

## 0.0.17 checks

- `bun run check`: pass (Go format, build, vet, tests, frontend checks, bridge tests, Vitest 29, frontend and docs builds).
- Browser preview on port 17033: project hover shows New chat, Select chats, and Remove project; the remove dialog names the project; select mode scopes checkboxes to one project; the search field, Projects label, and rows share the same left and right edges.
- Keyboard: Tab from a project name reaches the New chat button, and the action group becomes visible through `focus-within`.
- Preview settings: Add skill path, Add extension path, and Add package measure 32 px, equal to their inputs.
- Real desktop app from `bun run dev` on port 17033: the sidebar renders the same layout, and `PIS_OPEN` added a temporary project that the sidebar showed.
- `go test ./internal/app ./internal/gitx ./internal/sessions`: pass, including the Git subdirectory diff and revert case, the search byte budget, and a rename past the 4 MB title-scan limit.
- Release workflow `46400445159` passed. Draft `v0.0.17` had 23 assets and no delta files. The arm64 DMG is 7,286,784 bytes.
- Release `v0.0.17` is published as latest. `publishedAt` is 2026-11-30T10:36:37Z.
- Update from 0.0.16: skipped. No installed previous version in this environment.

## 0.0.16 checks

- `bun run check`: pass (Go format, build, vet, tests, frontend checks, bridge tests, Vitest 29, frontend and docs builds).
- Browser preview on port 17033 with a 5,000-entry mock tree: 24–25 rows in the DOM at a time, scroll height 220,082 px, scroll to the leaf, and the current marker on the last row. Deep indentation stopped at 200 px.
- Real desktop app started from `bun run dev` on port 17033: opened a real session and the Session tree dialog from `⌘⇧T`; rows rendered in the dialog.
- Release workflow `46369157933` passed. Draft `v0.0.16` had 23 assets and no delta files. The arm64 DMG is 7,288,320 bytes.
- Release `v0.0.16` is published as latest. `publishedAt` is 2026-11-30T06:57:15Z.
- Update from 0.0.15: skipped. No installed previous version in this environment.

## 0.0.15 checks

- `bun run check`: pass (Go format, build, vet, tests, frontend checks, bridge tests, Vitest 29, frontend and docs builds).
- `go test ./internal/...`: pass, including trusted `sessionDir`, canonical trust paths, and bounded session listing.
- `bun run test:bridge`: 6 pass, including long-form `git clean --force`.
- Browser preview on port 17033: right panel opens, the refresh tooltip uses the shared Tooltip, and the new port serves the app.
- Real desktop app started from `bun run dev` on port 17033 and loaded the pi configuration dialog and project tree.
- Release workflow `46344691505` passed. Draft `v0.0.15` had 23 assets and no delta files. The arm64 DMG is 7,287,808 bytes.
- Release `v0.0.15` is published as latest. `publishedAt` is 2026-11-30T03:10:12Z.
- Update from 0.0.14: skipped. No installed previous version in this environment.

## 0.0.14 checks

- `bun run check`: pass (Go format, build, vet, tests, frontend checks, bridge tests, Vitest 28, frontend and docs builds).
- Real desktop app with a fresh home directory: no project open, Manage MCP servers… shows user servers, adds a user-level server, and hides the Project-local option.
- Real desktop app with `PIS_OPEN_SESSION`: only the deep-linked session opens; the last-session restore does not add a second session.
- Browser preview: a stale command-palette session hit is cleared on the next keystroke, and Enter during the debounce leaves the palette open.
- Release workflow `46336274612` passed. Draft `v0.0.14` had 23 assets and no delta files. The arm64 DMG is 7,286,784 bytes.
- Release `v0.0.14` is published as latest. `publishedAt` is 2026-11-30T01:47:45Z.
- Update from 0.0.13: skipped. No installed previous version in this environment.

## 0.0.13 checks

- `bun run check`: pass (Go format, build, vet, tests, frontend checks, bridge tests, Vitest 28, frontend and docs builds).
- `go test -race ./internal/settings/ ./internal/agent/`: pass.
- `TestUpdateBacksUpCorruptFile` verifies the original bytes survive as `settings.json.corrupt-*` before the new settings are written.
- `TestCloseAndShutdownBeforeProcessStarts` verifies Close and Shutdown ignore a session whose process is not published yet.
- Attachment-only send was checked in the browser preview and in the real desktop app: attach `notes.txt`, leave the prompt empty, send, and see the `<file>` message plus a pi reply.
- Release workflow `46272401972` passed. Draft `v0.0.13` had 23 assets and no delta files. The arm64 DMG is 7,287,808 bytes.
- Release `v0.0.13` is published as latest. `publishedAt` is 2026-11-29T14:28:54Z.
- Update from 0.0.12: skipped. No installed previous version in this environment.

## 0.0.12 checks

- `bun run check`: pass (Go format, build, vet, tests, frontend checks, bridge tests, Vitest, frontend and docs builds).
- Browser preview (`bun run dev:web` with ego-browser): sidebar tree, search, tooltips, Appearance/Notifications split, pi-loaded sign-in providers, combobox field search without the empty gap, skills search and skills.sh, extension and package forms above lists, MCP documentation link, and the 10 px context badge with hover styling.
- Real desktop app (`bun run dev`): opened a real session and checked the sidebar tree and search, Settings sections, provider and model popups, the Models and providers sign-in entry, skills, extensions, packages, MCP documentation, and the context badge.
- Release workflow `45999293301` passed. Draft `v0.0.12` had 23 assets, including the six platform archives, `SHA256SUMS`, six update manifests, install scripts, and macOS/Windows installers. No delta files. The arm64 DMG is 7,286,784 bytes.
- Release `v0.0.12` is published as latest. `publishedAt` is 2026-11-27T12:37:53Z.
- Update from 0.0.11: skipped. No installed previous version in this environment.

## 0.0.11 checks

- `bun run check`: pass (Go format, build, vet, tests, frontend checks, bridge tests, Vitest 27, frontend and docs builds).
- Real desktop app: launched from source; a loaded session showed the context percentage and the transcript changes. The context panel and compact action were checked in the browser preview.
- Release workflow `45981606508` passed. Draft `v0.0.11` had 23 assets: the six architecture artifacts, `SHA256SUMS`, six update manifests, install scripts, and macOS/Windows archives. No delta files.
- Release `v0.0.11` is published as latest. `publishedAt` is 2026-11-27T10:34:29Z.
- Update from 0.0.10 and Windows/Linux runtime installs: skipped. No installed previous version or test machines in this environment.

## 0.0.10 checks

- `bun run check`: pass (Go format, build, vet, tests, frontend checks, bridge tests, Vitest, frontend and docs builds).
- Mock web UI: settings sections and search, provider-filtered model picker, Select/Combobox/Checkbox, narrow top bar, and clamped tool output.
- Release `v0.0.10` is published as latest; the release script verified the platform assets and `SHA256SUMS`.
- Update from 0.0.9: skipped. No installed previous version in this environment.

## CI

`.github/workflows/ci.yml` runs:

- Go format, build, vet, and tests.
- Six cross-compile targets.
- Frontend format, lint, type checks, bridge tests, Vitest, and build.
- Documentation build.
- macOS app package.

`.github/workflows/release.yml` runs the release flow. It does not publish a draft.

## Known gaps

- Windows and Linux lack full runtime QA.
- The packaged WKWebView has no automated UI test.
- The update install path needs manual verification.
- Component-level DOM tests are not set up.

Record a gap and its check scope in the pull request and the release checklist.

## Related

- [Local development](development.md)
- [Architecture and data flow](architecture.md)
- [Feature implementation](features.md)
- [Release](release.md)

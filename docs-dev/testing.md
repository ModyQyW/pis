# Testing

[English](testing.md) | [简体中文](testing.zh.md)

PiS has five test layers: frontend unit tests, bridge tests, Go tests, real pi tests, and manual QA.

Run the full gate before a commit or release:

```sh
bun run check
```

Narrower commands:

```sh
bun run test
bun run test:bridge
bun run check:web
bun run check:i18n
bun run check:docs
go test ./internal/...
go run . --self-check
```

## Layers

| Layer | Command | Coverage |
|---|---|---|
| Frontend unit | `bun run test` | Chat store, transcript, diff, review parsing, i18n, questions, todos, subagents, focus rings, session selection, keybindings, Vim |
| bridge | `bun run test:bridge` | Approval policies, rules and grants, plan mode, paths, goals, surfaces, review, memory, agent tool, LSP, DAP, workflows, structural editing, archives, SQLite |
| Go unit | `go test ./internal/...` | Services, settings, repository settings, session operations, profiles, Git, forge, guard, permissions, sandbox, memory, agents, auth, process, file formats, package catalog, Vibe, security scans, collaboration, diagnostics, session index |
| Runtime self-check | `go run . --self-check` | Settings, bridge, session index, security scan, collaboration, diagnostics without a window |
| Real pi | `PIS_INTEGRATION=1 ...` | RPC start, bridge load, state, session reads |
| Manual QA | `bun run dev` | Interface, tools, approvals, layout, and cross-platform behavior |

`bun run check` runs `scripts/check.sh`:

1. `gofmt` check on tracked Go files.
2. Go build, vet, and test, excluding packages in `node_modules`.
3. Translation key coverage and stale-entry check (`bun run check:i18n`).
4. Vite+ format, lint, and type checks (`bun run check:web`).
5. `bun run test:bridge`, which runs all test files under `internal/bridge`.
6. Frontend Vitest.
7. Production frontend build.
8. Markdown link and anchor check for relative and site-absolute targets (`bun run check:docs`).
9. User documentation build.

## Frontend unit tests

The config is `frontend/vitest.config.ts`. The environment is jsdom. Tests are in `frontend/src/**/*.test.{ts,tsx}`:

- `store/chat.test.ts`: draft restore after a failed send, close during start, late events after close, dialog dismiss.
- `lib/transcript.test.ts`: tool pairing, orphan tool results, live blocks, compaction, extension messages.
- `lib/diff.test.ts`: diff splitting, hunk selection, hunk labels and stats, line-number parsing, and comment formatting.
- `store/diff-comments.test.ts`: comment keys, session cleanup, queued comment clearing on send, and session key changes.
- `lib/review.test.ts`: verdict and finding parsing.
- `lib/i18n.test.ts`: translation fallback and interpolation.
- `lib/questions.test.ts`: question parsing and answer matching.
- `lib/todos.test.ts`: todo state extraction.
- `lib/subagents.test.ts`: subagent call and result pairing.
- `lib/session-selection.test.ts`: pruning bulk-delete selection.
- `lib/focus-ring.test.ts`: no `outline-none` with focus-visible outline classes in `.tsx`.
- `lib/keybindings.test.ts` and `lib/vim.test.ts`: shortcut matching and Vim prompt mode.
- `app/workspace-hooks.test.tsx`: trust prompts, session list refresh and paging, and workspace session start lifecycle.
- `components/ui/field-controls.test.tsx`: `Field` label association and `Select`/`Combobox` keyboard navigation.

Test at the behavior boundary, mock IPC, and cover failure and data-loss paths. Check full layout and visual rendering in a browser by hand.

## Bridge tests

`internal/bridge/bridge.test.ts` uses Bun and a fake `ExtensionAPI`. It must not load real pi. Coverage:

- Destructive shell, `git restore` and `git checkout` path changes, sensitive and protected reads, symlinked reads, globs, outside-workspace paths, inline interpreter code, script files, command substitution, destructive `find`/`fd`, and redirects. Write flags and `date --set` also ask in Smart mode.
- Rules and grants: deny > ask > allow, shell and path matches, case-insensitive matching, saved grants.
- Plan mode: allowed read-only shell, blocked mutations, writable plan file, plan completion.
- Goal state, goal budget and finish check, loops, prewalk, advisor, stream rules, compaction, and handoff.
- Computer and browser surface tools, review mode, memory tools, and the `pis_agent` tool.
- Structural editing tools: conflict blocks, notebook cells, AST edit, archive members, and read-only SQLite.

`internal/bridge/shell-parse.test.ts` runs property checks on shell quoting, escapes, comments, and `git` risk parsing. `internal/bridge/lsp.test.ts` and `dap.test.ts` use fake language servers and debug adapters. `bun run test:bridge` runs all bridge tests.

## Go tests

```sh
go test ./internal/...
```

Coverage by package:

- `agent`: delta coalescing, record limits, stderr drain, spend cap per run, session reuse by file, roles, usage ledger, extra roots, repository config trust, and detected-guard policy.
- `agents`: definition store and validation, handler token check, run settlement and process close.
- `app`: project path normalization, recent deduplication, trust storage, preferences validation, rule and grant handling, external URL schemes, discovery retry, guard policy, session operations, schedules, profiles, diagnostics, repository settings trust and relative roots, declared package modes, and security API.
- `auth`: pty input, output, UTF-8 handling, and exit.
- `bridge`: versioned extension files and source checks.
- `collab`: recording metadata, replay steps, token-protected viewer, and loopback or network share, including concurrent event and stop updates.
- `files`: file ranking, symlink boundaries, FIFO rejection, media, PDF, Office, archive, SQLite, web preview, and `testing.F` fuzz targets (`FuzzResolveFileConfinement`, `FuzzPreviewFormats`).
- `forge`: fake `gh` and `glab` executables for detect, list, view, checks, diff, checkout, create, update, and errors.
- `gitx`: status, rename stats, diff, revert, literal pathspecs, worktree lifecycle, staging, hunk patches, review targets, external-diff isolation, named-pipe rejection, temporary-index commit.
- `guard`: approval, plan, goal, surface, and declared-tool package detection, single-scan report, plus conflict disable.
- `jsonx`: JSONC parsing and regular-file checks.
- `mcp`: merge, override, add, enable, remove, unknown field preservation, duplicate name rejection.
- `memory`: append, update, forget, pin, search, malformed lines, torn tail, concurrent appends.
- `permissions`: rule parsing, limits, grants file.
- `piconf`: reads, key redaction, atomic writes, unknown field preservation, skill discovery, corrupt-file write refusal, npm catalog search, pi package command arguments, auth status parsing, and configuration fingerprints that track active resources and raw MCP entries.
- `piinfo`: version parsing, supported range, discovery order.
- `sandbox`: macOS profile rules and a real `/bin/sh` write inside and outside the project, plus Linux bubblewrap argument construction.
- `security`: local scan patterns, secret masking in all excerpts, scope boundaries, saved findings, dismiss metadata, and JSON, SARIF, and Markdown export.
- `sessions`: active branch, nested subagent exclusion, newest-window search, read budget, paging, persistent index, summary cache refresh, symlink-safe path checks, pack bounds and named-pipe rejection, unpack, redact, import, collect, and `FuzzSessionJSONL`.
- `settings`: defaults, damaged file backup, migration, validation, failed write isolation, roles, presets, spend, trust clearing on schema version 7, version 8 workflow settings, version 9 onboarding, version 10 web search, version 11 checkpoint mode, version 12 font families and text size, external source selectors, and surface switches, stream rule validation, keybinding validation, and repository config merge with untrusted security-field blocking.
- `shellpath`: login shell PATH lookup.
- `trust`: resource detection, repository config trust requirement, ancestor `.agents/skills`, user global skill exclusion, pi trust record, re-prompt after the resource set changes.
- `vibe`: worker range, parallel prompt start, review, steer behavior for active follow-ups, follow-up failure state, eviction cleanup, stop, and session cleanup.

Git tests need `git` on the machine and skip when it is missing. Sandbox tests use the host launcher and skip when it is absent.

## Real pi tests

Start and inspect real pi:

```sh
PIS_INTEGRATION=1 go test ./internal/agent -run TestStartAndInspectRealPi
```

The test starts a real pi process, reads state and commands, then closes the session. It sends no prompt and uses no model call.

Load the bundled bridge:

```sh
PIS_INTEGRATION=1 go test ./internal/agent -run TestStartWithBundledBridge
```

Read a real session:

```sh
PIS_SESSION_FILE=/path/to/session.jsonl go test ./internal/sessions -run TestReadRealSession -v
PIS_WORKSPACE=/path/to/project go test ./internal/sessions -run TestListRealWorkspace -v
```

These tests only read files. They do not change sessions.

## Manual QA

Use real pi and a disposable project. Check:

- Install, first start, pi discovery and version warning. A broken or unsupported installed pi falls back to the bundled copy. Use path, Use built-in, and Check work.
- Provider sign-in and a normal send.
- New, resume, rename, fork, clone, and session tree. A long tree renders only visible rows.
- Streaming text, thinking rows, code, Mermaid, math, and images.
- Tool cards: shell, read, edit, write, grep, find, ls, todo, subagent, question card, and `powershell` on the shell card.
- Approvals: allow once, allow for session, always allow, deny. Rules save, parse errors show, and saved grants list and clear.
- Plan mode: read-only shell runs, redirects and inline interpreters are refused, only the plan file is writable, and approval appears after plan completion. Goal set, show, and clear.
- Trust: deny, allow, and restart. Custom UI falls back to text honestly.
- Changes: diff line numbers, inline comment add/edit/delete, send comments to prompt, copy patch, revert, file and hunk staging, discard, commit staged or selected files, and review targets.
- Source control: list PRs/MRs and issues, details, checks, checkout, create and edit.
- Settings: all six categories and sections open; search finds sections across categories; comboboxes filter; Appearance and Notifications are separate; pi, models, skills, extensions, packages, and MCP write after user action and hide stored keys.
- Settings → Approvals, Plan mode, Goal, Prewalk, Advisor, Memory, Web access, Sandbox, Computer control, and Browser control list sources with badges, documentation links, and disabled unavailable rows. Detected declared-tool packages can be selected. Plan mode and Goal can be turned off. Prewalk, Advisor, and Memory can select an active external package and fall back to the built-in feature when it is inactive. Sandbox asks before it turns on and a new chat runs under `sandbox-exec`. Computer control and Browser control have Allow switches. Settings search finds the visible switch labels.
- Settings → Prewalk, Advisor, Voice, Compaction, Stream rules, Keybindings, and Profiles save and reload. Invalid stream patterns and keybindings show an error. Vim mode works in the composer. Dictation and spoken replies work when the webview supports the Web Speech API.
- Plan review: edit the plan, add comments, choose an implementation model, and start. Session actions: schedule a prompt, pack, redact, import, and archive old sessions. Profiles: switch the active profile and start a new session.
- Files: preview PDF, Office, archive, SQLite, image, video, and web page. Structural tools: notebook edit, conflict resolution, AST preview and apply, archive read, SQLite query.
- Agents: define, start in parallel, watch output, steer, stop. Memory: add, search, pin, edit, forget. Models and roles, and Usage and spend pages behave as labeled.
- Worktrees: create, open, remove, dirty-removal confirmation.
- Sidebar tree, search, hover-only project actions, chat selection controls, confirmations for project and chat deletion, bulk delete to Trash, and keyboard focus.
- Composer: attachment-only send, context panel, steer while streaming.
- Settings language follows or overrides the system; raw extension widgets ask before turning on; custom UI requests show the explicit text fallback; native menus follow Chinese mode.
- Vibe team: start 2 to 8 workers, read the review, follow up with one worker, and stop the run. Confirm workers have no approval prompts.
- Multi-root workspaces and repository settings: save `.pis/settings.json`, show effective values and sources, warn when the project is untrusted, add relative and absolute roots, and confirm an open unconfined session sees new roots while a sandboxed session keeps its start roots. Confirm repository theme, language, and send-key overrides apply to the active workspace and native menu.
- Security scan: run a workspace and file scan, dismiss a finding, and confirm the scope, file count, and truncation state stay visible. Export JSON, SARIF, and Markdown. Diagnostics: copy the report and save the zip; confirm logs are redacted.
- Live collaboration: record and replay a session, share on loopback, copy the token URL, open the viewer, and stop the share.
- First-launch checklist: shows project and sign-in steps, updates after sign-in, and stays dismissed after restart.
- Settings → Repository settings, Vibe team, Live collaboration, Security scan, Diagnostics, and the platform sandbox state show the expected values. On Linux, sandbox uses `bwrap` when installed.
- Sidebar paging loads more chats on scroll; search survives a restart through the session index.
- Quit guard while a session runs. Update check and Gatekeeper flow.

## Browser checks

For frontend-only changes, use `bun run dev:web`:

1. Text and inputs in Settings, including the fixed dialog height.
2. Text font family, text size, code font family, and code font size update the preview and apply at once.
3. Dialogs stay inside the window after interface scaling.
4. With Send on Enter off, Enter adds a line and `⌘Enter` sends.
5. Dark and light modes for each of the eight palettes; focus rings visible; 4.5:1 text contrast.
6. An unsaved pi executable path asks before a section switch or dialog close. Keep editing keeps the draft; Discard drops it.
7. In Settings → Updates, Download update turns into Restart to update when the download is ready.
8. At 900 px and below the sidebar overlays with a scrim; at 1100 px and below the right panel becomes a sheet.
9. Chinese interface has no obvious English leftovers.
10. Each checkbox aligns with the first line of its multiline label. Dialog footers stay visible while the body scrolls.
11. Settings shows six categories. Search opens a matching section in any category and matches visible switch labels such as Allow computer control and Enable web search.
12. Diff dialog shows old and new line numbers. A gutter click adds, edits, or removes a comment, and the comment list action adds comments to the composer draft.
13. Project row actions appear on hover and keyboard focus. Stop selecting appears before Delete selected chats. Dangerous actions ask for confirmation.
14. A role row toggle exposes its role name and expanded state. Closing a nested confirmation dialog with Escape keeps the parent dialog and its draft.

Browser mode uses mock data. It does not replace a real pi test.

## Release verification

Record the gate result and any skipped check for each release here and in the release checklist. Older records are in Git history.

### 0.0.40 (2026-12-19)

- `bun run check`: pass. Go format, build, vet, and tests; i18n coverage checks 119 files; Vite+ formats 157 files and lints 145 files; bridge 126 tests in 8 files; Vitest 72 tests in 13 files; 483 local links in 68 files; frontend and docs builds (38 pages).
- New tests cover external package integrations, per-session settings resolution, approval guard module imports, and computer and browser control switches.
- Browser checks with `bun run dev:web` and ego-browser covered Settings categories, search, switches, examples, section tooltips, project actions, and confirmation dialogs.
- Release workflow `50421899859`: all jobs passed (draft, quality, macOS, Linux, Windows, verify). Release `v0.0.40` is published and latest with 23 assets and no delta files. CI workflow `50421896182` for `bbb4766` passed.
- Manual desktop check: not run; the browser preview covered the UI changes.
- Update from 0.0.39, manual Windows/Linux desktop QA, and packaged desktop QA: skipped. No old installation or test machines are available.

### 0.0.38 (2026-12-16)

- `bun run check`: pass. Go format, build, vet, and tests; i18n coverage checks 105 files; Vite+ formats 136 files and lints 124 files; bridge 116 tests in 6 files; Vitest 59 tests in 12 files; 481 local links in 68 files; frontend and docs builds (38 pages).
- This release adds no unit tests. It changes UI presentation only. Browser checks with `bun run dev:web` and ego-browser verified checkbox rows, primary button colors, dialog footers, stream rule rows, and section labels in Settings, dialogs, and the composer Goal popover. `PlanReviewDialog` has no trigger in the mock preview. Typecheck and build passed.
- Release workflow `49710752973`: all jobs passed (draft, quality, macOS, Linux, Windows, verify). Release `v0.0.38` is published and latest with 23 assets and no delta files. CI workflow `49710203675` for `ee0d7a4` and CI workflow `49710747780` for `d0efe08` passed.
- Manual desktop check: not run; the change is layout-only, so `bun run dev:web` covered the browser check.
- Update from 0.0.37, manual Windows/Linux desktop QA, and packaged desktop QA: skipped. No old installation or test machines are available.

### 0.0.37 (2026-12-16)

- `bun run check`: pass. Go format, build, vet, and tests; i18n coverage checks 105 files; Vite+ formats 136 files and lints 124 files; bridge 116 tests in 6 files; Vitest 59 tests in 12 files; 481 local links in 68 files; frontend and docs builds (38 pages).
- New tests cover bridge shutdown and plan guards, DAP trust and start validation, LSP custom mappings and restart, memory prompt order and torn tails, archive and SQL boundaries, web output caps, and goal, loop, prewalk, advisor, and stream rule behavior.
- Release workflow `49701243051`: all jobs passed (draft, quality, macOS, Linux, Windows, verify). Release `v0.0.37` is published and latest with 23 assets and no delta files. CI workflow `49701238518` for `bfb7fd6` passed.
- Manual desktop check: not run; no UI changed. The docs build and frontend tests passed.
- Update from 0.0.36, manual Windows/Linux desktop QA, and packaged desktop QA: skipped. No installed previous version or test machines.

### 0.0.36 (2026-12-16)

- `bun run check`: pass. Go format, build, vet, and tests; i18n coverage checks 105 files; Vite+ formats 135 files and lints 123 files; bridge 91 tests in 5 files; Vitest 59 tests in 12 files; 481 local links in 68 files; frontend and docs builds (38 pages).
- New tests cover review metadata defaults, Codex multiline MCP strings, diagnostics credential redaction, embedded bridge imports, guard and sandbox detection, symlinked project settings rejection, and reloaded security scan metadata.
- Release workflow `49684985173`: all jobs passed (draft, quality, macOS, Linux, Windows, verify). Release `v0.0.36` is published and latest with 23 assets and no delta files.
- Manual check: `bun run dev:web` opened Settings, Worktrees, and Agents; field labels connect to their controls, the agent cost input accepts intermediate decimal text, and the layouts render. `bun run dev` opened the PiS window with the new frontend build. The Settings dialog click-through in the desktop window was not run; the mock web preview covered it.
- Update from 0.0.35, manual Windows/Linux desktop QA, and packaged desktop QA: skipped. No installed previous version or test machines.

### 0.0.35 (2026-12-16)

- `bun run check`: pass. Go format, build, vet, and tests; i18n coverage checks 105 files; Vite+ formats 135 files and lints 123 files; bridge 91 tests in 5 files; Vitest 58 tests in 12 files; 481 local links in 68 files; frontend and docs builds (38 pages).
- New tests cover child agent web tools and worktree cleanup, Codex MCP import fields and literal escaping, repository settings, security scans, session actions, MCP login and reload, extension toggles, and config import.
- Release workflow `49572702259`: all jobs passed (draft, quality, macOS, Linux, Windows, verify). Release `v0.0.35` is published and latest with 23 assets and no delta files.
- Plan review fresh-session model fallback: typecheck and build passed. A manual desktop click-through was not run because the flow needs a completed plan and a model call.
- Update from 0.0.34, manual Windows/Linux desktop QA, and packaged desktop QA: skipped. No installed previous version or test machines.

### 0.0.34 (2026-12-15)

- `bun run check`: pass. Go format, build, vet, and tests; Vite+ 134 files formatted and 122 linted; i18n coverage and 480 docs links; bridge 89 tests in 5 files; Vitest 58 tests in 12 files; frontend and docs builds (38 pages).
- New tests cover Vibe workers and follow-up, repository settings trust and roots, security scans and reports, diagnostics bundle redaction, collaboration recording and share auth, session paging and index cache limits, declared-tool package modes, auth status, and session search budgets.
- Release workflow `49489844482`: all jobs passed (draft, quality, macOS, Windows, Linux, verify). Release `v0.0.34` is published and latest with 23 assets and no delta files.
- Update from 0.0.33, manual Windows/Linux desktop QA, and packaged desktop QA: skipped. No installed previous version or test machines.

### 0.0.33 (2026-12-15)

- `bun run check`: pass. Go format, build, vet, and tests; Vite+ 126 files formatted and 114 linted; bridge 89 tests in 5 files; Vitest 58 tests in 12 files; frontend and docs builds (38 pages).
- New tests cover prompt recovery after a failed send, programmatic prompts that keep the draft, failed session cleanup, Vim word and line deletion behavior, and Chinese dynamic labels. The trust ancestor test now uses the `.pi/SYSTEM.md` resource path.
- Release workflow `49468152410`: all jobs passed (draft, quality, macOS, Windows, Linux, verify). Release `v0.0.33` is published and latest with 23 assets and no delta files.
- Update from 0.0.32, Windows/Linux runtime QA, and packaged desktop QA: skipped. No installed previous version or test machines.

### 0.0.32 (2026-12-15)

- `bun run check`: pass. Go format, build, vet, and tests; Vite+ 114 files; bridge 89 tests in 5 files; Vitest 53 tests in 12 files; frontend and docs builds (38 pages).
- New tests cover session pack, unpack, redact, import, collect, schedules, profiles, v8 settings migration, stream rule and keybinding validation, stream tool search-only behavior, workflow features, structural editing tools, file preview formats, and package catalog search.
- Release workflow `49459038944`: all jobs passed (draft, quality, macOS, Windows, Linux, verify). Release `v0.0.32` is published and latest with 23 assets and no delta files.
- Update from 0.0.31, Windows/Linux runtime QA, and packaged desktop QA: skipped. No installed previous version or test machines.

### 0.0.31 (2026-12-15)

- `bun run check`: pass. Go format, build, vet, and tests; Vite+ 111 files; bridge 46 tests; Vitest 39 tests in 10 files; frontend and docs builds (38 pages).
- New tests cover git literal pathspecs, spend cap reset, session reuse, guard autoload, rule case, search tail, FIFO rejection, memory append, auth UTF-8, and sandbox process wrapping.
- Release workflow `49443672190`: all jobs passed (draft, quality, macOS, Windows, Linux, verify). Release `v0.0.31` is published and latest with 23 assets and no delta files.
- Update from 0.0.30, Windows/Linux runtime QA, and packaged desktop QA: skipped. No installed previous version or test machines.

### 0.0.30 (2026-12-14)

- `bun run check`: pass. Bridge 42 tests; Vitest 39 tests in 10 files; docs 38 pages.
- `PIS_INTEGRATION=1 go test ./internal/agent -run TestStartWithBundledBridge`: pass.
- Release workflow `49264832503`: passed after a queued macOS rerun. Release `v0.0.30` published and latest with 23 assets and no delta files.
- Real bridge load checks only the command list. No model call was made for review, agents, memory, LSP, or DAP.

## Performance checks

The budgets are in ADR-013. Re-measure when you change session first paint, session list scans, command palette search, streaming updates, or long-session memory and scrolling. The budgets are not automated tests. When you measure, record the data size, machine and OS, cold or warm cache, command, and result.

## CI

`.github/workflows/ci.yml` runs:

- Go format, build, vet, and tests.
- Translation key coverage including stale entries, and Markdown link and anchor checks including site-absolute targets.
- Runtime self-check (`go run . --self-check`) on macOS, Windows, and Linux.
- Cross-compiles six targets (linux, windows, darwin; amd64 and arm64).
- Frontend format, lint, type checks, bridge tests, Vitest, frontend build, and docs build.
- macOS app packages for arm64 and amd64.

`.github/workflows/release.yml` creates a draft release, runs the quality gate, builds all platform artifacts, and verifies them. It does not publish the draft; `scripts/release.sh` publishes after verification.

## Known gaps

- Windows and Linux have a CI runtime self-check but lack full manual desktop QA.
- The packaged WKWebView has no automated UI test.
- `scripts/test-installed-update.sh` checks a local signed update, but an update from the previous public release still needs a machine with that release.
- Component-level DOM tests are not set up.
- PiS shows custom extension UI as a text fallback; it does not render arbitrary `ctx.ui.custom()` components.

Record a gap and its check scope in the pull request and the release checklist.

## Related

- [Local development](development.md)
- [Architecture and data flow](architecture.md)
- [Feature implementation](features.md)
- [Release](release.md)

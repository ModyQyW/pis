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
go test ./internal/...
```

## Layers

| Layer | Command | Coverage |
|---|---|---|
| Frontend unit | `bun run test` | Chat store, transcript, diff, review parsing, i18n, questions, todos, subagents, focus rings, session selection, keybindings, Vim |
| bridge | `bun run test:bridge` | Approval policies, rules and grants, plan mode, paths, goals, surfaces, review, memory, agent tool, LSP, DAP, workflows, structural editing, archives, SQLite |
| Go unit | `go test ./internal/...` | Services, settings, session operations, profiles, Git, forge, guard, permissions, sandbox, memory, agents, auth, process, file formats, package catalog |
| Real pi | `PIS_INTEGRATION=1 ...` | RPC start, bridge load, state, session reads |
| Manual QA | `bun run dev` | Interface, tools, approvals, layout, and cross-platform behavior |

`bun run check` runs `scripts/check.sh`:

1. `gofmt` check on tracked Go files.
2. Go build, vet, and test, excluding packages in `node_modules`.
3. Vite+ format, lint, and type checks (`bun run check:web`).
4. `bun run test:bridge`, which runs all test files under `internal/bridge`.
5. Frontend Vitest.
6. Production frontend build.
7. User documentation build.

## Frontend unit tests

The config is `frontend/vitest.config.ts`. The environment is jsdom. Tests are in `frontend/src/**/*.test.ts`:

- `store/chat.test.ts`: draft restore after a failed send, close during start, late events after close, dialog dismiss.
- `lib/transcript.test.ts`: tool pairing, orphan tool results, live blocks, compaction, extension messages.
- `lib/diff.test.ts`: diff splitting, hunk selection, hunk labels and stats.
- `lib/review.test.ts`: verdict and finding parsing.
- `lib/i18n.test.ts`: translation fallback and interpolation.
- `lib/questions.test.ts`: question parsing and answer matching.
- `lib/todos.test.ts`: todo state extraction.
- `lib/subagents.test.ts`: subagent call and result pairing.
- `lib/session-selection.test.ts`: pruning bulk-delete selection.
- `lib/focus-ring.test.ts`: no `outline-none` with focus-visible outline classes in `.tsx`.
- `lib/keybindings.test.ts` and `lib/vim.test.ts`: shortcut matching and Vim prompt mode.

Test at the behavior boundary, mock IPC, and cover failure and data-loss paths. There is no component DOM test framework; check interaction-heavy UI in a browser by hand.

## Bridge tests

`internal/bridge/bridge.test.ts` uses Bun and a fake `ExtensionAPI`. It must not load real pi. Coverage:

- Destructive shell, sensitive and protected reads, outside-workspace paths, inline interpreter code, script files, command substitution, destructive `find`/`fd`, and redirects.
- Rules and grants: deny > ask > allow, shell and path matches, case-insensitive matching, saved grants.
- Plan mode: allowed read-only shell, blocked mutations, writable plan file, plan completion.
- Goal state, goal budget and finish check, loops, prewalk, advisor, stream rules, compaction, and handoff.
- Computer and browser surface tools, review mode, memory tools, and the `pis_agent` tool.
- Structural editing tools: conflict blocks, notebook cells, AST edit, archive members, and read-only SQLite.

`internal/bridge/lsp.test.ts` and `dap.test.ts` use fake language servers and debug adapters. `bun run test:bridge` runs them with the main bridge tests.

## Go tests

```sh
go test ./internal/...
```

Coverage by package:

- `agent`: delta coalescing, record limits, stderr drain, spend cap per run, session reuse by file, roles, usage ledger.
- `agents`: definition store and validation, handler token check, run settlement and process close.
- `app`: project path normalization, recent deduplication, trust storage, preferences validation, rule and grant handling, external URL schemes, discovery retry, guard policy, session operations, schedules, and profiles.
- `auth`: pty input, output, UTF-8 handling, and exit.
- `bridge`: versioned extension files and source checks.
- `files`: file ranking, symlink boundaries, FIFO rejection, media, PDF, Office, archive, SQLite, and web preview.
- `forge`: fake `gh` and `glab` executables for detect, list, view, checks, diff, checkout, create, update, and errors.
- `gitx`: status, rename stats, diff, revert, literal pathspecs, worktree lifecycle, staging, hunk patches, review targets, temporary-index commit.
- `guard`: approval, plan, goal, and surface package detection.
- `jsonx`: JSONC parsing and regular-file checks.
- `mcp`: merge, override, add, enable, remove, unknown field preservation, duplicate name rejection.
- `memory`: append, update, forget, pin, search, malformed lines, torn tail, concurrent appends.
- `permissions`: rule parsing, limits, grants file.
- `piconf`: reads, key redaction, atomic writes, unknown field preservation, skill discovery, corrupt-file write refusal, npm catalog search, and pi package command arguments.
- `piinfo`: version parsing, supported range, discovery order.
- `sandbox`: profile rules and a real `/bin/sh` write inside and outside the project.
- `sessions`: active branch, nested subagent exclusion, newest-window search, summary cache refresh, pack, unpack, redact, import, and collect.
- `settings`: defaults, damaged file backup, migration, validation, roles, presets, spend, trust clearing on schema version 7, version 8 workflow settings, stream rule validation, and keybinding validation.
- `shellpath`: login shell PATH lookup.
- `trust`: resource detection, ancestor `.agents/skills`, user global skill exclusion, pi trust record, re-prompt after the resource set changes.

Git tests need `git` on the machine and skip when it is missing. Sandbox tests skip off macOS.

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
- Changes: diff, copy patch, revert, file and hunk staging, discard, commit staged or selected files, and review targets.
- Source control: list PRs/MRs and issues, details, checks, checkout, create and edit.
- Settings: all sections search and open; comboboxes filter; Appearance and Notifications are separate; pi, models, skills, extensions, packages, and MCP write after user action and hide stored keys.
- Settings → Plan mode, Goal, Approvals, Sandbox, Computer control, and Browser control list sources with badges, documentation links, and disabled uninstalled rows. Sandbox asks before it turns on and a new chat runs under `sandbox-exec`.
- Settings → Prewalk, Advisor, Voice, Compaction, Stream rules, Keybindings, and Profiles save and reload. Invalid stream patterns and keybindings show an error. Vim mode works in the composer. Dictation and spoken replies work when the webview supports the Web Speech API.
- Plan review: edit the plan, add comments, choose an implementation model, and start. Session actions: schedule a prompt, pack, redact, import, and archive old sessions. Profiles: switch the active profile and start a new session.
- Files: preview PDF, Office, archive, SQLite, image, video, and web page. Structural tools: notebook edit, conflict resolution, AST preview and apply, archive read, SQLite query.
- Agents: define, start in parallel, watch output, steer, stop. Memory: add, search, pin, edit, forget. Models and roles, and Usage and spend pages behave as labeled.
- Worktrees: create, open, remove, dirty-removal confirmation.
- Sidebar tree, search, project actions, bulk delete to Trash, and keyboard focus.
- Composer: attachment-only send, context panel, steer while streaming.
- Settings language follows or overrides the system; raw extension widgets ask before turning on.
- Quit guard while a session runs. Update check and Gatekeeper flow.

## Browser checks

For frontend-only changes, use `bun run dev:web`:

1. Text and inputs in Settings, including the fixed dialog height.
2. Code font size affects Markdown code, diff, tool output, and previews.
3. Dialogs stay inside the window after interface scaling.
4. With Send on Enter off, Enter adds a line and `⌘Enter` sends.
5. Dark and light modes for each palette; focus rings visible; 4.5:1 text contrast.
6. At 900 px and below the sidebar overlays with a scrim; at 1100 px and below the right panel becomes a sheet.
7. Chinese interface has no obvious English leftovers.

Browser mode uses mock data. It does not replace a real pi test.

## Release verification

Record the gate result and any skipped check for each release here and in the release checklist. Older records are in Git history.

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
- Cross-compiles six targets (linux, windows, darwin; amd64 and arm64).
- Frontend format, lint, type checks, bridge tests, Vitest, frontend build, and docs build.
- macOS app packages for arm64 and amd64.

`.github/workflows/release.yml` creates a draft release, runs the quality gate, builds all platform artifacts, and verifies them. It does not publish the draft; `scripts/release.sh` publishes after verification.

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

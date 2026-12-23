English | [简体中文](README.zh.md)

<p align="center"><img src="resources/icon.png" alt="PiS icon" width="120" height="120"></p>

Default mark uses a white background. The black-background variant is
[`resources/icon-dark.png`](resources/icon-dark.png).

# PiS

A desktop coding agent built on [mygo](https://mygo.run) with
[pi](https://pi.dev) as the engine. The S stands for strong.

![PiS empty state](docs-user/public/images/empty.png)

PiS is a small native shell around a rich web UI. It runs pi over RPC. PiS
ships pi's standalone package, so a new install starts a session without a
separate pi setup, and models, credentials, sessions, skills, prompt templates,
packages, and extensions stay in pi. A compatible installed pi starts first;
the bundled copy is the fallback. PiS keeps no second agent runtime and, by
default, no second configuration. An optional named profile keeps a separate
pi agent folder. It writes pi's `settings.json`, `models.json`, and `mcp.json`
only after an explicit action in the app. Explicit import and resource toggles
can write project `.pi` files. It writes a new session file for unpack, import,
redact, or move to worktree, and pi starts a new session file when you clear
context.

## Status (2026-12-23)

V1 is implemented and packaged for macOS arm64 validation; the release workflow
builds macOS, Windows, and Linux artifacts for both amd64 and arm64. CI runs a
runtime self-check on macOS, Windows, and Linux. Core sessions, streaming
Markdown, extensions, approvals, plan mode, review, source control, changes,
model roles, usage, agents, memory, code intelligence, MCP configuration,
worktrees, session search, workflow features, session operations, multi-root
workspaces, security scans, diagnostics, collaboration, and the desktop shell
work.
Current public release: **[0.0.48](https://github.com/ModyQyW/pis/releases/tag/v0.0.48)**.
The update feed resolves to `0.0.48`. The release and
update feed are public. The default macOS build is ad-hoc signed, so Gatekeeper
requires a one-time approval; set the signing secrets to publish a signed and
notarized build. English is the default. Chinese is available in Settings.
See [`docs-dev/testing.md`](docs-dev/testing.md) for evidence and
[`docs-dev/history.md`](docs-dev/history.md) for the project history.

## What works

- **Real pi sessions**: start, resume, rename, fork, clone, tree navigation,
  export HTML, delete to Trash, and multiple concurrent sessions.
- **Streaming chat**: Streamdown Markdown with GFM tables, Shiki code, KaTeX
  math, Mermaid diagrams, CJK line breaking, thinking blocks with an
  approximate duration, images, tool cards, live shell output, diffs,
  compaction, retries, usage and cost.
- **Tool cards** for `bash`, `read`, `edit`, `write`, `grep`, `find`, `ls`,
  `todo`, `ask_user_question`, subagents, and any extension tool (generic card).
  Long output starts at a fixed height with Show all and Show less controls.
- **Composer**: `@file` search, pi slash commands, image paste/drop, text
  attachments, per-session drafts, model and thinking pickers, and Settings
  controls for code/interface size and Enter-to-send.
- **Extensions**: existing pi extensions load unchanged; RPC dialogs appear in
  an inline dock; statuses and widgets are shown quietly; extension errors are
  visible. Shipped bridge adds tree navigation, plan mode, goals, review,
  named agents, memory, LSP and DAP tools, and optional smart approvals under
  `pis-*` names only.
- **Project trust**: explicit dialog before project-local pi resources load;
  pi's own trust store is read, never written.
- **Approvals**: optional Smart / Ask all / Allow all policy, once, session, and
  saved grants, and per-tool allow/ask/deny rules, no auto-deny. When an
  approval guard such as `cc-safety-net` or
  `@gotgenes/pi-permission-system` is detected, PiS's guard stays off unless
  you enable it. A sandbox such as `pi-sandbox`, `pi-agent-sandbox`, or
  `pi-deltabox` is detected separately: it limits reach but does not decide, so
  approvals stay on. Packages such as `pi-web-access` are not approval guards.
- **Plan mode**: read-only exploration and a plan; common mutating tools and
  shell commands are blocked until you turn it off. It is a workflow guardrail,
  not a sandbox. Settings can disable plan mode. Plan review can refine the
  plan, or implement it in the same context, after compaction, or in a fresh
  session.
- **Goal**: one standing objective per session, kept in the system context and
  shown above the composer. Settings selects the built-in goal, a detected
  `pi-goal-x` or `pi-codex-goal` package, or Off. The two packages cannot run
  together. A built-in goal can have a token budget, a shell finish check,
  prompt loops, ratchet and autoresearch loops.
- **Workflow**: prewalk model handoff, an advisor reviewer, stream rules with
  examples, compaction thresholds and mid-turn checks, focused compaction,
  handoff checkpoints, bulk content drop, plan review with comments and an
  implementation model, voice dictation and spoken replies, custom keybindings,
  and Vim prompt mode. Settings can select external packages for prewalk,
  advisor, memory, and web access; the built-in feature stays off only while
  the selected package is active.
 - **Session operations and profiles**: schedule prompts, pack, unpack, redact,
  import Claude or Codex sessions, archive old sessions, and keep named
  profiles with separate pi agent folders. Pin sessions, clear context, and
  move a session to a new worktree.
- **Vibe mode**: send one prompt to a team of 2 to 8 parallel persistent
  workers, read a review of their outputs, follow up with any worker, and stop
  the run.
- **Live collaboration**: record a live session and replay its readable steps,
  or share a token-protected read-only viewer on loopback or the local network.
- **Multi-root workspaces and repository settings**: add extra roots to one
  session, merge `.pis/settings.json` with user settings, and show which source
  supplied each effective value.
- **Security scans and diagnostics**: scan a project or scope for common risky
  patterns, optionally review the working diff with the review model, dismiss
  findings, export JSON, SARIF, or Markdown, and save one diagnostics zip with
  redacted logs and configuration.
- **First-launch checklist**: shows project open and pi sign-in steps until the
  user signs in or dismisses it.
- **Read formats and editing tools**: preview images, audio, video, PDF text,
  Office text, archive entries, SQLite tables, and public web pages. The bridge
  adds notebook cell edit, conflict resolution, AST edit, archive read, and
  read-only SQLite query tools. Agents can fetch public pages, read project PDF
  and Office documents, and search the web when Web access enables search.
- **Computer and browser control**: detect `@amaster.ai/pi-computer-use`,
  `@nredd/pi-computer-use`, `@amaster.ai/pi-browser-use`, `pi-browser-use`,
  and `pi-browser-use-lite`. Settings lists each package with a documentation
  link and has Allow computer control and Allow browser control switches. Smart
  approvals ask before a call that changes a screen or a browser; plan mode
  blocks that call and keeps read-only calls active.
- **Changes and files**: Git branch/status, per-file unified diff, copy patch,
  per-file and hunk stage, hunk discard, per-file revert-to-HEAD with
  confirmation, commit of staged files or selected files through a temporary
  index, reveal, file list, and read-only preview.
- **Review**: review a working tree, one commit, changes since a branch, or a PR/MR diff
  without edits. Findings carry a path, line, severity, priority, and confidence.
  The bridge drops noise paths, and review cards can hide low-confidence findings;
  the run ends with a verdict. The commit dialog can draft a message with the
  `commit` role.
- **Source control**: read pull and merge requests and issues, show checks,
  check out a PR branch, create and edit a PR, and start a review through the
  signed-in `gh` or `glab` CLI. PiS stores no token.
- **Model roles, presets, and usage**: assign models to default, plan, task,
  review, and other roles with fallbacks; save picker presets; cap the cost of
  one run; read today's cost, tokens, and runs and a 30-day history from a
  local ledger.
- **Named agents**: define instructions, tools, a model, a cost limit, and
  worktree isolation; run agents in parallel; watch output, steer, and stop; a
  run can start its own agents. Child sessions and Vibe workers inherit
  permission rules and protected-path checks.
- **Memory**: optional local notes are injected at session start and can be
  added, searched, pinned, or forgotten from Settings or the prompt. Settings
  also supports `pi-hermes-memory` (recommended) and `pi-memory` (not
  recommended because it needs manual updates) as external sources.
- **Code intelligence**: LSP definition, references, rename, and diagnostics,
  plus a DAP debugger tool, when the matching server or adapter is installed.
- **Extension catalog**: search the npm registry for pi packages and skills,
  install or remove a package through pi, and update all packages.
- **Pi configuration**: review the defaults, custom providers and models,
  skills, extensions, packages, and MCP servers pi loads, and confirm them when
  they change. Edit startup defaults, compatible providers and their models,
  skill and extension paths, and package sources. Enable or disable discovered
  skills and extensions, and import project config from Claude, Codex, or
  OpenCode. Settings has six categories with accent bars, section info
  tooltips, preview cards, switches, and search across all categories. The
  provider and model fields are searchable, and the model popup filters by
  provider. Writes go to pi's own files only when you save; stored API keys are
  never read back.
- **MCP and worktrees**: manage user/project MCP entries (add, enable, remove,
  sign in, test, reload; advanced fields stay in `mcp.json`), and
  list/create/open/remove/move-to Git
  worktrees. Removal refuses a worktree with uncommitted files; forcing asks a
  second time.
- **Session search and plans**: full-text search across session branches from
  the command palette; Plan and Agents tabs read pi's todo state, and named
  agent runs appear in the Agents dialog; `ask_user_question` renders as an
  inline card with the selected answer.
- **Notifications and language**: native completion notifications when a
  background run finishes, a Settings test button, and an English/Chinese UI
  switch.
- **Appearance and text**: eight color palettes with live previews, theme cards,
  language selection, text and code font families, text and code sizes, and
  interface scaling. Unsaved pi executable paths ask before you leave the tab
  or close Settings.
- **Release plumbing**: GitHub CI for Go/frontend/cross-build/package,
  versioned release workflow, optional signing/notarization, and the mygo
  updater window. Settings can check, download, restart into a ready update,
  and open the release page; it also sets the check interval, automatic
  downloads, and a top-bar restart button. Updates use the public GitHub
  Releases feed.
- **Providers**: in-app pty terminal running `pi auth login`; no credential
  storage or logging by the app. Custom provider keys go to pi's `models.json`
  through the Pi configuration dialog and are never returned to the UI.
- **Native shell**: hidden inset title bar, native menus, macOS appearance,
  quit guard for running sessions, single small binary.

More screenshots: [chat](docs-user/public/images/chat.png),
[approval](docs-user/public/images/approval.png),
[plan mode](docs-user/public/images/plan.png),
[trust](docs-user/public/images/trust.png),
[session tree](docs-user/public/images/session-tree.png),
[diff](docs-user/public/images/diff.png),
[login](docs-user/public/images/login.png),
[MCP](docs-user/public/images/mcp.png),
[worktrees](docs-user/public/images/worktrees.png),
[Chinese shell](docs-user/public/images/zh-chat.png),
[Chinese settings](docs-user/public/images/zh-settings.png).

## Requirements

- macOS, Windows, and Linux. CI runs runtime self-checks on all three systems.
- Go 1.27.3+ and Bun for building.
- A provider signed in once for pi. PiS uses a compatible installed pi, or the
  bundled copy when none is installed. To pin another pi, set its path in
  Settings; it must be **>= 1.6 < 2**. Use `pi auth login` (also available in
  the app) to connect a provider.

Pi is bundled. The arm64 DMG is about 41 MB and includes pi. An installed pi
starts first; the bundled copy is the fallback. The bundled copy updates with
PiS; `pi update` does not change it.

## Run from source

```sh
bun install
bun run dev        # mygo dev: app window + Vite live reload
```

Useful environment variables during development:

| Variable | Purpose |
|---|---|
| `PIS_PI` | explicit pi executable |
| `PIS_OPEN` | open a workspace on launch |
| `PIS_OPEN_SESSION` | open a session file on launch |
| `PIS_DEV_PROMPT` | send a prompt after the deep-linked session opens |
| `PIS_GUARD_OVERRIDE` | force `off`, `smart`, `ask`, or `allow` for a test |

## Build

```sh
bun run build
open "build/darwin-arm64/PiS.app"
```

Release builds are ad-hoc signed and not notarized when the macOS signing
secrets are unset. In that case macOS may require System Settings → Privacy &
Security → Open Anyway. Published artifacts are on
[GitHub Releases](https://github.com/ModyQyW/pis/releases). The signed and
notarized path uses the `MACOS_SIGNING_*` and `MACOS_NOTARY_*` repository
secrets documented in `docs-dev/release.md`.

## Verify

Before committing, format and run the full gate:

```sh
bun run format
./scripts/check.sh
```

`bun run format` only formats: `go fmt` on module packages and Vite+'s `vp fmt`.
`./scripts/check.sh` runs Go formatting/build/vet/tests, i18n coverage,
Vite+ format/lint/typecheck, bridge and frontend tests, the frontend build,
docs link checks, and the docs-user build. `bun run check` is the same gate. `bun install` installs a Vite+
pre-commit hook that runs `./scripts/check.sh`. Vite+ is a project dependency;
no global `vp` install is required. A real-pi integration
test is opt-in:

```sh
PIS_INTEGRATION=1 go test ./internal/agent -run TestStartAndInspectRealPi
```

## Architecture

```
mygo window (Go, system webview)
  ├─ typed IPC services: Desktop, Agent, Sessions, Files, Git, Auth
  ├─ one `pi --mode rpc` process per open session
  ├─ fast session JSONL reader for first paint
  ├─ bundled `pis-bridge` pi extension (tree nav, plan, goals, approvals)
  └─ React 19 frontend (Vite, Tailwind, Base UI/shadcn,
     Streamdown code/Mermaid plugins, TanStack Virtual)
```

Decisions and tradeoffs are in [`docs-dev/decisions.md`](docs-dev/decisions.md).
The current architecture is in [`docs-dev/architecture.md`](docs-dev/architecture.md).

## Known limits

- macOS arm64 is runtime-validated; Windows and Linux have CI runtime
  self-checks, but full manual desktop QA is still limited.
- PiS does not auto-install pi. An installed compatible pi starts first; the bundled copy is the fallback.
- RPC supports extension dialogs, statuses, and widgets, but not
  `ctx.ui.custom()` TUI components or custom editors/themes. Some extensions
  degrade or offer text fallbacks; PiS does not fake them.
- Auto-update uses GitHub Releases and an Ed25519 update key. The signed
  0.0.1 → 0.0.2 update was verified. The public `0.0.4` manifest and
  `0.0.2 → 0.0.4` delta were verified. Delta files are no longer published;
  updates download the full archive. Use `scripts/test-installed-update.sh` to
  run a local installed update. A signed and notarized macOS build needs the
  Apple signing secrets; without them the build is ad-hoc signed, and
  Gatekeeper requires a one-time Open Anyway approval.
- Custom extension UI requests open in the dialog dock as an explicit text
  fallback. PiS still does not render arbitrary `ctx.ui.custom()` components.
- Markdown images from remote URLs load automatically, so model output or an
  imported session can cause network requests. Links still open only after a
  click. See ADR-019 in [`docs-dev/decisions.md`](docs-dev/decisions.md).
- Smart approvals and plan mode are heuristics, not a sandbox. Use the OS, a
  container, or pi's own isolation when you need a real boundary.
- PiS does not record which lines the agent wrote. Select hunks yourself before
  a partial commit.
- Model roles are stored in PiS settings, not pi settings, so the pi TUI does
  not share them. Default, plan, task, review, smol, advisor, and commit are
  active; vision and judge are stored for later routing.
- The spend cap uses the cost pi reports. It does not read provider plan
  limits, reset times, or accounts, and the ledger starts at zero on this
  release.
- Named agents and Vibe workers start with approvals off, because a child has
  no approval surface. They inherit deny, ask, and protected-path rules; other
  risky calls need an allow rule or a saved grant. Start them only on trusted
  work.
- Memory is a plaintext JSONL file in the PiS data folder. It enters the prompt
  at session start and is not encrypted.
- LSP and DAP are not bundled. The tools work only when the matching language
  server or debug adapter is installed. DAP covers launch, breakpoints,
  continue, stack, variables, and stop; it is not a full IDE debugger.

## Documentation

- **User guide:** [`docs-user/en/`](docs-user/en/) and
  [`docs-user/zh/`](docs-user/zh/), built with
  [Rspress](https://rspress.rs/) and published at
  <https://pis.modyqyw.top>. It covers installation, the window, projects,
  sessions, the composer, changes, approvals, models, MCP, worktrees,
  extensions, settings, and troubleshooting in English and Chinese.
- **Developer docs:** [`docs-dev/`](docs-dev/), starting with
  [`docs-dev/README.md`](docs-dev/README.md). It covers architecture,
  feature implementation, UX, development, testing, release, the docs site,
  decisions, pitfalls, and the project history. Main guides have English and
  Chinese versions.
- **Changelog:** [`CHANGELOG.md`](CHANGELOG.md) and
  [`CHANGELOG.zh.md`](CHANGELOG.zh.md).

The Rspress source lives in `docs-user/`; the build output is
`docs-user-build/` and is not committed.

```sh
bun run docs:dev
bun run docs:build
bun run docs:preview
```

The user guide is deployed with Cloudflare Pages at
<https://pis.modyqyw.top>. Deployment steps are in
[`docs-dev/docs-site.md`](docs-dev/docs-site.md).

## License

MIT. The icon includes a silhouette adapted from Noto Emoji; see
[`NOTICE.md`](NOTICE.md) and [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt).

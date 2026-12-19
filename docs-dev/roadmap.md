# Roadmap and requirements

[English](roadmap.md) | [简体中文](roadmap.zh.md)

This page records the capability gaps against omp and the improvements PiS needs. Requirements are sorted by priority, then by impact. The page holds requirements only. Implementation phases and designs come in a separate pass. Accepted tradeoffs are in [Decisions](decisions.md). The competitor background is in [Research](research.md).

## Scope and method

Comparison date: 2026-12-18 (PiS 0.0.39). Requirements R-01 to R-09 and R-11 to R-32 are implemented and listed below. R-10 is not planned. The 0.1.0 stabilization plan below compares PiS against pi-kit, omp, Claude Code desktop, OpenAI Codex CLI/app, and Google Antigravity. Sources:

- pi-kit: <https://pi-kit.dev/> and <https://pi-kit.dev/docs>.
- omp documentation: <https://omp.sh/docs> and its full text at <https://omp.sh/llms-full.txt>.
- pi documentation: <https://docs.pi.dev/latest>.
- Claude Code desktop (2026 redesign), OpenAI Codex CLI/app (0.169.x), and Google Antigravity (2.0).
- PiS: `README.md`, [Feature implementation](features.md), `docs-user/en/`, `ego-browser` UI audit, and the source.

"PiS has no X" means that a search of the source and the docs found no X. A capability can exist in pi or in an uninstalled pi extension and still appear here.

Layer values:

- **PiS**: the Go app, the bridge extension, or the frontend can add it.
- **pi**: pi must provide the mechanism first.
- **both**: pi provides part, and PiS provides the rest.
- **service**: it needs an external service or a product decision first.

## Priorities

| Priority | Meaning |
|---|---|
| P0 | A daily-use gap for most users. |
| P1 | Adds leverage for specific work. |
| P2 | Serves teams or narrow flows. |

Priority is not a schedule.

## Completed requirements

No P0, P1, or P2 requirement is open. This table records how R-01 to R-09 and R-11 to R-32 are implemented.

| ID | Requirement | Implementation and limits |
|---|---|---|
| R-01 | Review mode | Reviews a working diff, a commit, a branch range, or a PR/MR diff. Review mode blocks edits, requires findings on changed lines, and records a verdict. Findings carry severity, priority, and confidence. The bridge drops noise paths, and review cards can hide low-confidence findings. Findings stay in the transcript and are not posted to the forge. `internal/bridge/bridge.ts`, `frontend/src/components/ReviewDialog.tsx`, `frontend/src/components/ToolCard.tsx` |
| R-02 | Commit and staging | File and hunk staging, hunk discard, and a commit dialog. The commit dialog can draft a message with the `commit` model role. Commit uses the real index or a temporary index for selected files, so other staged and unstaged work remains. PiS does not track which lines the agent wrote; select hunks. `internal/gitx`, `frontend/src/components/DiffDialog.tsx`, `frontend/src/components/CommitDialog.tsx` |
| R-03 | GitHub and GitLab | Source control lists issues and PRs/MRs, shows details and checks, checks out a PR, creates and edits a PR, and starts a review of a PR diff through the user's `gh` or `glab` sign-in. It does not create issues or start CI. `internal/forge`, `frontend/src/components/ForgeDialog.tsx` |
| R-04 | Model roles and presets | Ten roles with fallback chains and picker presets. Default, plan, task, review, smol, advisor, and commit are routed; vision and judge are stored for later routing. `/pis-prewalk` and `/pis-prewalk @role` can select any role that has a model. `internal/settings`, `internal/agent`, `internal/bridge/bridge.ts`, `frontend/src/components/SettingsDialog.tsx` |
| R-05 | Cost and plan usage | Per-run cost cap and a local ledger for today's cost, tokens, and runs. Settings shows daily usage history. pi reports cost and does not provide plan limits, reset times, speed tiers, or accounts, so PiS does not show or switch them. `internal/agent`, `frontend/src/components/SettingsDialog.tsx` |
| R-06 | Subagent control | Named agents with instructions, tools, a model, a cost limit, and optional worktree isolation; parallel runs with output, steer, stop, and nested runs through `pis_agent`. Child sessions run with approvals off because they have no approval surface, but they inherit deny, ask, and protected-path checks. `internal/agents`, `internal/app/agents_api.go`, `frontend/src/components/AgentsDialog.tsx` |
| R-07 | Memory | One local JSONL store with session-start injection, the `pis_memory_*` tools, and Settings add, search, pin, edit, and forget. No alternate backend and no semantic index. `internal/memory`, `internal/bridge/bridge.ts` |
| R-08 | Language servers and debug adapters | Bridge tools for LSP definition, references, rename, and diagnostics, and DAP start, breakpoints, continue, stack, variables, and stop. Servers and adapters must be installed; PiS bundles none and has no code-intelligence UI. `internal/bridge/lsp.ts`, `internal/bridge/dap.ts` |
| R-09 | Approval rules | Per-tool allow/ask/deny rules with shell and path globs, saved exact grants, protected paths, and the matched rule in each prompt. Child sessions and Vibe workers inherit deny, ask, and protected-path checks. Folder limits use path rules; saved grants are exact tool plus command or path, not folder grants. `internal/permissions`, `internal/bridge/bridge.ts` |
| R-11 | Goal budgets and loops | A goal has a token budget and a shell finish check. `/pis-loop` repeats a prompt by count, time, or condition; `/pis-ratchet` and `/pis-autoresearch` add gate and metric loops. `internal/bridge/workflows.ts` |
| R-12 | Prewalk | After a planning turn, the model switches after the first successful edit. The target is a role or model; the default is `smol`. `internal/bridge/workflows.ts` |
| R-13 | Advisor | A reviewer model reads the last 20 messages and an optional `WATCHDOG.md`. It runs each turn or at agent end and sends at most two notes. It does not edit files. `internal/bridge/workflows.ts` |
| R-14 | Voice | Dictation and spoken replies use the Web Speech API. The dictation key and voice are settings. Support depends on the webview. `frontend/src/lib/voice.ts` |
| R-15 | Plan review | The plan approval dialog edits the plan, adds comments, and chooses the implementation model. Comments join the implementation prompt. `frontend/src/components/PlanReviewDialog.tsx` |
| R-16 | Structural edits | Bridge tools edit notebook cells, resolve numbered conflict blocks, and run `ast-grep` search or replace. `pis_archive` and `pis_sqlite` read archives and databases. `internal/bridge/tools_extra.ts` |
| R-17 | Read formats and preview | Preview shows images, audio, video, PDF text, Office text, archive entries, SQLite tables, and web page text. Web preview allows HTTP(S) and public addresses only. Agent tools read PDF, Office, and EPUB files inside the session workspace and fetch public URLs. `internal/files/formats.go`, `internal/app/local_tools.go`, `internal/bridge/tools_web.ts` |
| R-18 | Compaction control | Compact with focus text; `/pis-handoff` saves a structured checkpoint; `/pis-shake` drops bulk output, images, or thinking without a model call. Threshold and mid-turn checks are settings. `internal/bridge/workflows.ts` |
| R-19 | Stream rules | Text and tool rules send a reminder or abort the run and send the rule message. One leading `(?i)` is allowed. `internal/settings`, `internal/bridge/workflows.ts` |
| R-20 | Session operations | Schedule prompts, archive old sessions, keep named profiles, pack, unpack, redact, and import Claude or Codex sessions. Pin a session, clear its context, and move it to a new worktree. Profiles keep separate pi agent folders. `internal/sessions/ops.go`, `internal/app/session_ops.go`, `internal/app/session_extras.go` |
| R-21 | Extension ecosystem | Browse the npm registry for packages and skills, install or remove packages through pi, and update all packages. Enable or disable discovered skills and extensions, import config from Claude, Codex, or OpenCode, and keep pi configuration authoritative. `internal/piconf/catalog.go`, `internal/piconf/packages.go`, `internal/piconf/piconf.go`, `internal/app/config_import.go` |
| R-22 | Keybindings | Remap app shortcuts in Settings and use Vim normal and insert modes in the prompt. Overrides need a primary modifier. `frontend/src/lib/keybindings.ts`, `frontend/src/lib/vim.ts` |
| R-23 | Vibe mode | One prompt starts 2 to 8 parallel persistent pi workers, then a reviewer session compares their outputs. Follow up with one worker or stop the run. Worker sessions run with approvals off and inherit deny, ask, and protected-path checks. `internal/vibe`, `internal/app/vibe_api.go`, `frontend/src/components/VibeDialog.tsx` |
| R-24 | Multi-root workspace | Extra roots are saved in `.pis/settings.json`, passed to a live session through a roots file, and allowed in approvals and the sandbox. Changes apply on the next tool call. `internal/agent`, `internal/bridge/bridge.ts`, `internal/sandbox`, `frontend/src/components/WorkspaceRootsDialog.tsx` |
| R-25 | Security scans | A local pattern scan checks common secret, unsafe sink, and shell patterns. An optional model review of the working diff uses the `review` role and merges findings. It stores findings, lets the user dismiss them, and exports JSON, SARIF, or Markdown. It is not a dependency or binary audit. `internal/security`, `internal/app/security_api.go`, `frontend/src/components/SecurityDialog.tsx` |
| R-26 | Diagnostics | Settings saves one zip with versions, paths, redacted logs, settings, diagnostics JSON, and live pi stderr tails. `internal/app/diagnostics.go`, `frontend/src/components/SettingsDialog.tsx` |
| R-27 | Live collaboration | A session recording stores events and replays readable steps. A token-protected read-only viewer streams events on loopback or the local network. It is not a remote hosted service. `internal/collab`, `internal/app/collab_api.go`, `frontend/src/components/CollabDialog.tsx` |
| R-28 | Per-repository settings | `.pis/settings.json` overrides theme, palette, language, send key, sandbox, permission policy and rules, extra roots, model roles, prewalk, compaction, and stream rules. Settings shows the effective value and source. `internal/settings/repo.go`, `internal/app/repo.go`, `frontend/src/components/RepositorySettings.tsx` |
| R-29 | Agent web and document access | Child agents can fetch a public URL, search the web when the setting is on, and read PDF, Office, or EPUB files inside the session workspace. Every tool route requires an open session. There is no API key for search. `internal/app/local_tools.go`, `internal/bridge/tools_web.ts` |
| R-30 | Agent worktree isolation and MCP controls | Agent definitions can limit cost and start a run in a linked worktree. The worktree and branch stay after the run ends for review. MCP servers support OAuth sign-in, connection test, and session reload through pi. `internal/agents`, `internal/mcp`, `frontend/src/components/MCPDialog.tsx` |
| R-31 | Plan implementation modes | Settings chooses the implementation behind the Plan button: PiS built-in, Plannotator, or pi-plan-mode. `internal/settings`, `internal/app`, `frontend/src/components/SettingsDialog.tsx` |
| R-32 | Extension controls and config import | Settings enables or disables discovered skills and extensions, shows usage history, and imports config from Claude, Codex, or OpenCode into pi settings. `internal/piconf`, `internal/app/config_import.go`, `frontend/src/components/SettingsDialog.tsx` |

## 0.1.0 stabilization plan

PiS already covers core pi desktop workflows (R-01 to R-32). Before tagging `v0.1.0` and promoting publicly, focus on closing daily-use gaps, keeping the desktop shell lean by externalizing non-UI tools, fixing measured UI/UX defects, and splitting overgrown source files.

### Additions

0.0.39 ships A-01, U-01 to U-06, C-01 for `SettingsDialog.tsx` and `bridge.ts`, and C-02. 0.0.40 adds external package sources, surface control switches, and UI readability updates. A-02, A-03, A-04, U-07, and C-03 to C-06 remain open for 0.1.0.

| ID | Priority | Item | Layer | Target | Why |
|---|---|---|---|---|---|
| A-01 | P0 | Inline line-comment diff review | PiS | Pre-0.1.0 | Claude Code desktop lets reviewers comment directly on changed diff lines and feed those comments into the next prompt. PiS has hunk staging and Review mode, but lacks line-level comment drafting. |
| A-02 | P0 | First-class worktree session workflow and parallel status inbox | PiS | Pre-0.1.0 | pi-kit, Claude Code, and Codex treat git worktrees as the primary unit for parallel work. PiS supports moving a session to a worktree, but needs a visible status inbox across active sessions and one-click worktree create/compare/cleanup. |
| A-03 | P0 | Turn-level file checkpoints and rollback | both | Pre-0.1.0 | Users experimenting with edits need safe undo per agent turn without relying on manual `git checkout`. Add snapshot/diff/restore at turn boundaries. |
| A-04 | P0 | Cross-platform install and update verification | PiS | Pre-0.1.0 | Verify clean install, launch, and in-app update paths on macOS (signed/notarized if certs exist), Windows, and Linux before announcing 0.1.0. |
| A-05 | P1 | Structured deliverables/artifacts browser | PiS | Post-0.1.0 | pi-kit and Antigravity surface generated files, previews, and screenshots in a dedicated deliverables view separate from raw workspace browsing. |
| A-06 | P1 | Scheduled task notifications and run history | PiS | Post-0.1.0 | Codex and Antigravity expose recurring/scheduled agent runs with clear status history and quiet-hours notifications. |
| A-07 | P1 | `AGENTS.md` / repo setup quick-check (`/init` equivalent) | PiS | Post-0.1.0 | Codex's `/init` helps new users bootstrap instructions cleanly. Surface a guided action when a repository has no `AGENTS.md` or `.pis/settings.json`. |
| A-08 | P2 | Multi-backend thread switching and remote/mobile companion | service | Post-0.1.0 | pi-kit supports switching between pi, Claude Code, and Codex plus mobile/cloud review. Keep PiS pi-first and local-first until 0.1.0 proves demand. |

### Subtractions and externalization

Keep PiS focused on being a fast, calm desktop shell for pi. Move non-UI domain logic out of the core bundle so CLI and GUI users can share the same packages.

| ID | Area | Action | Rationale |
|---|---|---|---|
| S-01 | LSP and DAP bridge tools (`internal/bridge/lsp.ts`, `internal/bridge/dap.ts`) | Extract to optional pi package(s) | Protocol clients for language servers and debug adapters are heavy, language-specific, and useful in the TUI too. Keep PiS focused on detection and UI surfacing. |
| S-02 | Extended file/AST/archive/SQLite tools (`internal/bridge/tools_extra.ts`) | Extract to optional pi package(s) | Non-UI agent tools belong in reusable pi extensions rather than inflating PiS's built-in bridge. |
| S-03 | Web fetch and search tools (`internal/bridge/tools_web.ts`, `internal/app/local_tools.go`) | Extract behind an optional pi package or explicit toggle | Keep core bridge surface small and auditable; let users install or disable web tooling uniformly across pi CLI and PiS. |
| S-04 | Goal loops, prewalk, advisor, and stream rules (`internal/bridge/workflows.ts`) | Consider extracting to a companion pi package | These workflow engines are valuable in headless/CLI runs too. Keep lightweight UI bindings in PiS once extracted. |
| S-05 | Local pattern security scanner (`internal/security`) | Narrow scope or externalize | Pattern-based secret/sink scanning risks false confidence versus dedicated scanners (`gitleaks`, `semgrep`). Keep diff-review UI and integrate external scanners if installed. |
| S-06 | Vibe parallel orchestrator (`internal/vibe`) and Web Speech voice (`frontend/src/lib/voice.ts`) | Keep minimal or move behind explicit feature flags/extensions | Both add maintenance surface relative to core single- and subagent workflows. Document browser/webview limits clearly before 0.1.0. |

### UI/UX optimizations

Measured on 2026-12-18 (PiS 0.0.38) against `dev:web` using `ego-browser` (`1800×1054`) and `react-doctor`. 0.0.39 fixes U-01 to U-06.

| ID | Priority | Area | Change |
|---|---|---|---|
| U-01 | P0 | Right panel header clipping (`RightPanel.tsx`) | At fixed `360px` (`--right-width`), four tabs plus refresh and close buttons compress refresh to `13px` and clip close off the right viewport edge. Make the panel wider or responsive, shorten tab labels, or collapse secondary actions into an overflow menu. |
| U-02 | P0 | Settings navigation density (`SettingsDialog.tsx`) | 30 flat sections (25 general + 5 pi) mix everyday preferences with advanced bridge hooks. Group sections into 5–6 top-level categories (General, Appearance, Models, Agents & Tools, Safety & Sandbox, Advanced) and keep search prominent. |
| U-03 | P0 | Hover-only action visibility | Six action bars rely solely on `group-hover:opacity-100` (`AssistantMessage.tsx`, `RightPanel.tsx`, `SessionTranscript.tsx`, `Sidebar.tsx`). Add `group-focus-within:opacity-100` and `focus-visible:opacity-100` for keyboard and touch accessibility. |
| U-04 | P1 | Image layout stability (CLS) | Five `<img>` elements lack explicit width/height or aspect-ratio reservation. Add dimensions or aspect classes to prevent layout shift. |
| U-05 | P1 | Tight container padding and nested cards | Four containers use padding smaller than `8px`, and two dialogs nest bordered cards inside bordered cards. Tighten spacing scale and flatten nested surfaces. |
| U-06 | P1 | Diff view readability and keyboard flow | Ensure duplicate hunk headers or cramped line-number gutters do not crowd narrow viewports; prepare inline comment gutters for A-01. |
| U-07 | P2 | First-run clarity and surface restraint | Keep the onboarding checklist crisp and surface clear limits for optional features (voice, unsigned builds, external CLIs). |

### Repository and code structure

| ID | Priority | Area | Change |
|---|---|---|---|
| C-01 | P0 | Monolith decomposition | Split oversized files into focused modules: `frontend/src/components/SettingsDialog.tsx` (~2,257 lines), `frontend/src/App.tsx` (~78 KB), `internal/bridge/bridge.ts` (~75 KB), `internal/bridge/dap.ts` (~38 KB), `internal/bridge/workflows.ts` (~40 KB), `frontend/src/lib/i18n.ts` (~70 KB), and `frontend/src/lib/api.ts` (~43 KB). |
| C-02 | P0 | Bridge version/hash automation | Replace manual bridge version bumps with automatic SHA-256 content-hash checks so stale embedded bridge scripts cannot drift from Go code. |
| C-03 | P0 | Unify `internal/app` responsibilities | Group `internal/app` handlers by domain (sessions, repo/git, tools, settings, diagnostics) instead of accumulating flat files in one package. |
| C-04 | P1 | Cross-platform CI gates | Expand CI beyond `--self-check` on Windows/Linux to run relevant Go unit tests and smoke-check frontend builds and packaging scripts on all three OSes. |
| C-05 | P1 | Deduplicate frontend plumbing | Consolidate repeated dialog shells, icon buttons, and IPC error-handling wrappers across `frontend/src/components/`. |
| C-06 | P1 | Release hygiene and doc drift checks | Keep `CHANGELOG.md` / `CHANGELOG.zh.md` curated for `0.1.0`, remove stale version references in `docs-dev/`, and automate checking internal package list coverage in `development.md`. |

### 0.1.0 release exit criteria

Do not tag `v0.1.0` or begin public promotion until every item below passes:

1. `bun run check` (including `check:web`, `check:i18n`, `check:docs`, Go tests, and `test:bridge`) passes cleanly.
2. Pre-0.1.0 P0 UI/UX fixes (U-01, U-02, U-03) are verified visually with `ego-browser` on desktop and narrow window widths.
3. Pre-0.1.0 P0 additions (A-01 to A-04) are either shipped and smoke-tested or explicitly deferred with documented scope in `CHANGELOG.md`.
4. At least the highest-churn monoliths (`SettingsDialog.tsx`, `bridge.ts`) are split without regressions.
5. Clean install, launch, pi detection, first-session run, and update flow are verified on macOS, Windows, and Linux (with signing/notarization status documented accurately in release notes).
6. Public docs (`README.md`, `README.zh.md`, `docs-user/`, `CHANGELOG.md`, `CHANGELOG.zh.md`) match the exact shipped 0.1.0 feature set and known limits.

## Completed improvements

| ID | Requirement | Implementation and limits |
|---|---|---|
| O-01 | Windows and Linux runtime checks, macOS signing | CI runs `go run . --self-check` on macOS, Windows, and Linux. The release workflow imports a signing certificate and notarization credentials when secrets exist; otherwise it builds an ad-hoc signed app. Full manual desktop QA on Windows and Linux is still limited. `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `selfcheck.go` |
| O-02 | Installed update test | `scripts/test-installed-update.sh` builds an update from signed local builds and runs the install path. A real update between two public releases still needs a machine with the previous release installed. `scripts/test-installed-update.sh`, `selfcheck.go` |
| O-03 | Custom extension UI and menu language | A `custom` UI request opens in the dialog dock with an explicit text fallback. Native menus follow the app language. `frontend/src/store/chat.ts`, `frontend/src/components/DialogDock.tsx`, `main.go` |
| O-04 | Guard detection and conflicts | Guard, goal, and plan detection reads declared tools when package files exist. Settings lists shared tool conflicts and can mark one package inactive without uninstalling it. `internal/guard/declared.go`, `internal/guard/goal.go`, `internal/guard/plan.go`, `frontend/src/components/SettingsDialog.tsx` |
| O-05 | Linux sandbox | Linux uses bubblewrap (`bwrap`) with a read-only root and writable bind mounts. macOS keeps the seatbelt profile. Both include extra roots. macOS still depends on `sandbox-exec`. `internal/sandbox/sandbox.go` |
| O-06 | Session paging and index | The sidebar loads pages of 80 sessions and loads more on scroll. A persistent index caches summaries and search text until a session file changes. `internal/sessions/index.go`, `internal/app/sessions.go`, `frontend/src/components/Sidebar.tsx` |
| O-07 | Pinned pi check | `scripts/check-pi-version.sh --strict` runs in `scripts/release.sh` before a release. `scripts/check-pi-version.sh`, `scripts/release.sh` |
| O-09 | Translation coverage | `bun run check:i18n` reports missing or extra Chinese keys and runs in the full gate. `scripts/check-i18n.mjs`, `frontend/src/lib/i18n.ts` |
| O-10 | Documentation links | `bun run check:docs` checks local Markdown links and anchors and runs in the full gate. `scripts/check-docs-links.mjs` |
| O-11 | First-launch checklist | The empty state shows project open and pi sign-in steps. It uses `pi auth check` and stores dismissal in settings. `internal/piconf/auth_status.go`, `frontend/src/components/OnboardingChecklist.tsx` |

## Not worth doing

These omp features have no PiS plan. The reason is a boundary, a duplicate of pi, or a risk with no user control.

| Feature | Decision |
|---|---|
| Terminal UI, Tern, and terminal-only surfaces | PiS is a desktop window and has no terminal panel. |
| omp CLI, SDK, RPC, ACP, and a second agent loop | pi provides the runtime and interfaces. PiS is a pi client, not a second runtime. |
| Credential store, account picker, subscription limits, and speed tiers | pi owns authentication and does not expose these plan fields. |
| Secret redaction proxy, environment-secret loader, and offline mode (R-10) | Filtering model traffic duplicates pi and can hide failures. |
| Cloud sync, hosted collaboration, and shared team memory | It needs a service beyond the desktop app. Local recordings and viewer cover the offline case. |
| Semantic memory index and multiple memory backends | One local JSONL store is predictable, inspectable, and private. |
| Bundled LSP or DAP servers and automatic adapter installs | Servers depend on each project and platform. Users install and trust them. |
| Default browser and computer control packages | Installed pi packages supply these tools. PiS keeps plan-mode and approval checks for their tool names. |
| Line-level agent authorship tracking and automatic commits | Diffs and hunk selection are reliable. Line ownership would need an editor integration. |
| Full IDE gutter diagnostics and hover cards | Chat tool output covers the workflow. A full editor is a separate product. |
| Auto-install or auto-update pi and a background daemon | PiS starts the pi the user selected and does not change it. It runs only with the app. |
| Delta update archives | Full archives are simpler to verify. A delta path multiplies release checks. |

## Non-goals

- Terminal UI, Tern, and other terminal-only omp surfaces. PiS is a desktop window.
- omp CLI, SDK, RPC, and ACP. pi already provides these interfaces. PiS is a client of pi, not a second runtime.
- Storing credentials in a second store or keeping a second session database. Profiles use pi's own agent directories. See [Decisions](decisions.md).
- Installing or updating an installed pi. PiS starts it but never changes it.
- Secret redaction, environment-secret loading, credential encryption, and offline mode (R-10). PiS keeps credentials in pi. Filtering model traffic would duplicate pi's responsibility.

## Open questions

1. Should model roles move to pi settings so the TUI shares them, or stay in PiS settings?
2. Which optional pi packages should be published first when extracting `internal/bridge/lsp.ts`, `dap.ts`, `tools_extra.ts`, and `tools_web.ts` (S-01 to S-03)?
3. Should A-01 (inline diff comments) and A-03 (turn checkpoints) both block `0.1.0`, or ship `0.1.0` as soon as U-01 to U-03 and A-04 pass?
4. Is `gh` and `glab` the accepted GitHub and GitLab path? It avoids token storage.

## Related

- [Research](research.md): competitor lessons and measured facts.
- [Feature implementation](features.md): the current feature map.
- [Decisions](decisions.md): accepted tradeoffs.

# Roadmap and requirements

[English](roadmap.md) | [简体中文](roadmap.zh.md)

This page records the capability gaps against omp and the improvements PiS needs. Requirements are sorted by priority, then by impact. The page holds requirements only. Implementation phases and designs come in a separate pass. Accepted tradeoffs are in [Decisions](decisions.md). The competitor background is in [Research](research.md).

## Scope and method

Comparison date: 2026-12-15 (PiS 0.0.31). Requirements R-01 to R-09 are implemented and listed below. R-10 is not planned. Sources:

- omp documentation: <https://omp.sh/docs> and its full text at <https://omp.sh/llms-full.txt>.
- pi documentation: <https://docs.pi.dev/latest>.
- PiS: `README.md`, [Feature implementation](features.md), `docs-user/en/`, and the source.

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

No P0 requirement is open. This table records how R-01 to R-09 are implemented.

| ID | Requirement | Implementation and limits |
|---|---|---|
| R-01 | Review mode | Reviews a working diff, a commit, a branch range, or a PR/MR diff. Review mode blocks edits, requires findings on changed lines, and records a verdict. Findings stay in the dialog and are not posted to the forge. `internal/bridge/bridge.ts`, `frontend/src/components/ReviewDialog.tsx` |
| R-02 | Commit and staging | File and hunk staging, hunk discard, and a commit dialog. Commit uses the real index or a temporary index for selected files, so other staged and unstaged work remains. PiS does not track which lines the agent wrote; select hunks. `internal/gitx`, `frontend/src/components/DiffDialog.tsx`, `frontend/src/components/CommitDialog.tsx` |
| R-03 | GitHub and GitLab | Source control lists issues and PRs/MRs, shows details and checks, checks out a PR, creates and edits a PR, and starts a review of a PR diff through the user's `gh` or `glab` sign-in. It does not create issues or start CI. `internal/forge`, `frontend/src/components/ForgeDialog.tsx` |
| R-04 | Model roles and presets | Ten roles with fallback chains and picker presets. Default, plan, task, and review are routed; the other roles are stored but not routed. `internal/settings`, `internal/agent`, `frontend/src/components/SettingsDialog.tsx` |
| R-05 | Cost and plan usage | Per-run cost cap and a local ledger for today's cost, tokens, and runs. pi reports cost and does not provide plan limits, reset times, speed tiers, or accounts, so PiS does not show or switch them. `internal/agent`, `frontend/src/components/SettingsDialog.tsx` |
| R-06 | Subagent control | Named agents with instructions, tools, and a model; parallel runs with output, steer, stop, and nested runs through `pis_agent`. Child sessions run with approvals off because they have no approval surface. `internal/agents`, `internal/app/agents_api.go`, `frontend/src/components/AgentsDialog.tsx` |
| R-07 | Memory | One local JSONL store with session-start injection, the `pis_memory_*` tools, and Settings add, search, pin, edit, and forget. No alternate backend and no semantic index. `internal/memory`, `internal/bridge/bridge.ts` |
| R-08 | Language servers and debug adapters | Bridge tools for LSP definition, references, rename, and diagnostics, and DAP start, breakpoints, continue, stack, variables, and stop. Servers and adapters must be installed; PiS bundles none and has no code-intelligence UI. `internal/bridge/lsp.ts`, `internal/bridge/dap.ts` |
| R-09 | Approval rules | Per-tool allow/ask/deny rules with shell and path globs, saved exact grants, protected paths, and the matched rule in each prompt. Folder limits use path rules; saved grants are exact tool plus command or path, not folder grants. `internal/permissions`, `internal/bridge/bridge.ts` |

## P1 requirements

| ID | Feature and description | Reference | Layer | PiS today |
|---|---|---|---|---|
| R-11 | **Goal budgets and loops.** Give a goal a token budget and a finish check. Repeat a prompt by count, time, or condition. Run ratchet and autoresearch loops. | `omp.sh/docs/goal` | PiS | One goal per session. No budget. `internal/guard/goal.go` |
| R-12 | **Prewalk.** A strong model plans the task and makes the first edit. The session then switches to a cheaper model. | `omp.sh/docs/prewalk` | PiS | Nothing. |
| R-13 | **Advisor.** Attach a reviewer model that reads the live run and writes notes. Control when it speaks and what it watches. | `omp.sh/docs/advisor` | PiS | Nothing. |
| R-14 | **Voice.** Talk to the agent, dictate a prompt, and play replies. Choose the dictation key and voice. | `omp.sh/docs/voice` | PiS | Nothing. |
| R-15 | **Plan review.** Comment on and edit a plan before approval. Choose the model that implements the plan. | `omp.sh/docs/plan` | PiS | Plan mode keeps a plan file and asks before the session runs it; the plan is read-only in the transcript. No comments, edits, or implementation model choice. `internal/bridge/bridge.ts`, `frontend/src/app/App.tsx` |
| R-16 | **Structural edits.** Search and replace by syntax shape. Edit notebook cells. Read archives and databases. Resolve conflicts through numbered blocks. | `omp.sh/docs/editing` | pi | Text edit cards and diffs. |
| R-17 | **Read formats and preview.** Read and preview PDF, office files, archives, images, video, SQLite, and web pages. | `omp.sh/docs/files` | both | Text preview only. `internal/files` |
| R-18 | **Compaction control.** Compact with focus text. Take a structured handoff checkpoint. Drop bulk output without a model call. Set thresholds and mid-turn checks. | `omp.sh/docs/context` | PiS | A Compact action, an automatic compaction switch, and a context split panel. No focus text, handoff, bulk drop, thresholds, or mid-turn checks. `frontend/src/components/Composer.tsx`, `frontend/src/components/ModelPickerDialog.tsx` |
| R-19 | **Stream rules.** Interrupt the stream when the model drifts. Rules watch text or tool calls and can remind or block. | `omp.sh/docs/ttsr` | PiS | Nothing. |
| R-20 | **Session operations.** Schedule a prompt for later. Collect old sessions. Keep named profiles. Move a session between machines, redact it, and import sessions from other agents. | `omp.sh/docs/sessions` | PiS | Search, export HTML, and delete to Trash. |
| R-21 | **Extension ecosystem.** Browse and install plugins and skills in the app. List every loaded resource with its source. | `omp.sh/docs/plugins`, `omp.sh/docs/skills` | PiS | Settings lists the skills, extensions, and pi packages pi loads, with path and source, and adds a path or package as text. No browsing, install, update, or removal of installed files. `frontend/src/components/PiConfigDialog.tsx` |
| R-22 | **Keybindings.** Change shortcuts. Use Vim keys in the prompt. | `omp.sh/docs/keybindings` | PiS | Fixed native menus. |

## P2 requirements

| ID | Feature and description | Reference | Layer | PiS today |
|---|---|---|---|---|
| R-23 | **Vibe mode.** Run a team of parallel persistent workers from one prompt, then review their output. | `omp.sh/docs/vibe` | PiS | Nothing. |
| R-24 | **Multi-root workspace.** Add a second workspace root to one session. | `omp.sh/docs/files` | PiS | One folder per session. |
| R-25 | **Security scans.** Scan a scope for vulnerabilities, track findings, and export them. | `omp.sh/docs/security` | service | Nothing. |
| R-26 | **Diagnostics.** Collect one bundle with versions, logs, and configuration for a bug report. | `omp.sh/docs/troubleshooting` | PiS | Settings → Diagnostics copies the app version, platform, data and settings paths, and pi path and version. No log bundle. `internal/app/service.go` |
| R-27 | **Live collaboration.** Share a live session, stream it, record it, and replay it. | `omp.sh/docs/collab` | PiS | Nothing. |
| R-28 | **Per-repository settings.** Merge a repository config with user settings and show which value wins. | `omp.sh/docs/settings` | PiS | Global app settings only. `internal/settings/settings.go` |

## Improvements to existing features

| ID | Priority | Problem | Requirement | Evidence |
|---|---|---|---|---|
| O-01 | P0 | Windows and Linux builds have no runtime QA. macOS is ad-hoc signed and not notarized. | Runtime QA on both platforms. A signed and notarized macOS build. | `README.md` known limits |
| O-02 | P1 | The installed-app update path was never run. Only full archives are published. | Test one installed update from the current release to the next. | `README.md` known limits |
| O-03 | P1 | Extension custom UI falls back to text. Native menu labels stay English in Chinese mode. | Map custom UI to the dock or show an explicit fallback. Localize the menus. | `README.md` known limits |
| O-04 | P1 | Guard detection matches fixed package names. Two goal packages only warn. | Detect declared tools, not names. Offer to disable one conflicting package. | `internal/guard` |
| O-05 | P1 | The sandbox is macOS-only and uses the deprecated `sandbox-exec`. The UI states the macOS limit. | Add a Linux boundary, or keep the stated limit and replace `sandbox-exec` before Apple removes it. | `internal/sandbox`, `frontend/src/components/SettingsDialog.tsx` |
| O-06 | P1 | A project lists up to 80 sessions. Search reads the newest 2 MB per session (32 MB total). No cleanup exists. | Add collection, paging, and an index. | `frontend/src/app/App.tsx`, `internal/sessions` |
| O-07 | P2 | The bundled pi is a fallback pinned by `scripts/fetch-pi.sh`, and it updates only with PiS. | Check the pinned version at each release, or download a managed copy to user data. | `internal/piinfo`, `scripts/fetch-pi.sh` |
| O-09 | P2 | A missing translation falls back to English without a signal. | Add a key coverage check to the gate. | `frontend/src/lib/i18n.ts` |
| O-10 | P2 | Three doc sets exist in two languages. The gate builds the user docs but checks no links. | Add a link and anchor check to the gate. | `scripts/check.sh` |
| O-11 | P2 | A new user must sign in once before the first session. | Add a sign-in checklist on first launch. | `internal/app`, `frontend/src` |

## Non-goals

- Terminal UI, Tern, and other terminal-only omp surfaces. PiS is a desktop window.
- omp CLI, SDK, RPC, and ACP. pi already provides these interfaces. PiS is a client of pi, not a second runtime.
- Storing credentials or keeping a second session store. See [Decisions](decisions.md).
- Installing or updating an installed pi. PiS starts it but never changes it.
- Secret redaction, environment-secret loading, credential encryption, and offline mode (R-10). PiS keeps credentials in pi. Filtering model traffic would duplicate pi's responsibility.

## Open questions

1. Should model roles move to pi settings so the TUI shares them, or stay in PiS settings?
2. Which extension packages must PiS detect for LSP and DAP servers, and should it install or only detect them?
3. Is `gh` and `glab` the accepted GitHub and GitLab path? It avoids token storage.

## Related

- [Research](research.md): competitor lessons and measured facts.
- [Feature implementation](features.md): the current feature map.
- [Decisions](decisions.md): accepted tradeoffs.

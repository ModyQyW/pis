# Roadmap and requirements

[English](roadmap.md) | [简体中文](roadmap.zh.md)

This page records the capability gaps against omp and the improvements PiS needs. Requirements are sorted by priority, then by impact. The page holds requirements only. Implementation phases and designs come in a separate pass. Accepted tradeoffs are in [Decisions](decisions.md). The competitor background is in [Research](research.md).

## Scope and method

Comparison date: 2026-12-10. Sources:

- omp documentation: <https://omp.sh/docs> and its full text at <https://omp.sh/llms-full.txt>.
- pi documentation: <https://docs.pi.dev/latest>.
- PiS: `README.md`, [Feature implementation](features.md), `docs-user/en/`, and the source.

"PiS has no X" means that a search of the source and the docs found no X. A capability can exist in pi or in an uninstalled pi extension and still appear here. The reference column names the omp page that describes the feature.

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

## P0 requirements

| ID | Feature and description | Reference | Layer | PiS today |
|---|---|---|---|---|
| R-01 | **Review mode.** Review a working diff, a commit, or a pull or merge request. List only bugs the change introduced, tie each finding to a line, and give a verdict. Do not edit files. | `omp.sh/docs/review` | PiS | Nothing. |
| R-02 | **Commit and staging.** Commit only the lines the agent wrote, and leave the user's staged and unstaged work alone. Stage and discard hunks in a git view. | `omp.sh/docs/commit` | PiS | Git is read-only. `internal/gitx/gitx.go:2` |
| R-03 | **GitHub and GitLab.** Read issues and pull requests, check out a PR, create and update PRs, and watch CI through the user's `gh` or `glab` sign-in. | `omp.sh/docs/github` | PiS | Nothing. |
| R-04 | **Model roles and presets.** Assign models to roles such as default, fast, deep reasoning, plan, task, commit, and review. Save presets. Fall back through a chain when a model fails. | `omp.sh/docs/roles` | PiS | One model picker and a thinking picker. `frontend/src/components/ModelPickerDialog.tsx` |
| R-05 | **Cost and plan usage.** Show plan limits and reset times, set a spend cap per run, switch provider speed tiers, and rotate accounts. | `omp.sh/docs/usage` | PiS | Per-message usage and cost only. `frontend/src/components/AssistantMessage.tsx` |
| R-06 | **Subagent control.** Define named agents with instructions, a tool set, and a model. Start them in parallel, watch them, steer them, and stop them. Let them start their own agents. | `omp.sh/docs/subagents` | both | An Agents tab and tool cards. No definition, model, or steering. |
| R-07 | **Memory.** Carry decisions, conventions, and preferences across sessions with a chosen backend. Show, correct, and forget entries. | `omp.sh/docs/memory` | both | Nothing. |
| R-08 | **Language servers and debug adapters.** Answer definition, reference, rename, and diagnostic questions from the project's LSP servers. Attach a debugger and read live program state. | `omp.sh/docs/code-intelligence` | pi | Nothing. |
| R-09 | **Approval rules.** Set a mode and rules per tool, bash patterns, and restricted folders. Remember a grant across sessions. Show the rule that matched before a prompt. | `omp.sh/docs/approvals` | PiS | 0.0.29 adds per-tool allow/ask/deny rules, persistent grants, and protected paths. No restricted folders. `internal/permissions`, `internal/bridge/bridge.ts` |
| R-10 | **Secret redaction and offline mode.** Redact secrets before they reach a model or a shared session, load `.env` values, encrypt stored credentials, and run with no outbound requests. | `omp.sh/docs/secrets`, `omp.sh/docs/privacy` | both | Keys are never stored. No redaction and no offline mode. |

## P1 requirements

| ID | Feature and description | Reference | Layer | PiS today |
|---|---|---|---|---|
| R-11 | **Goal budgets and loops.** Give a goal a token budget and a finish check. Repeat a prompt by count, time, or condition. Run ratchet and autoresearch loops. | `omp.sh/docs/goal` | PiS | One goal per session. No budget. `internal/guard/goal.go` |
| R-12 | **Prewalk.** A strong model plans the task and makes the first edit. The session then switches to a cheaper model. | `omp.sh/docs/prewalk` | PiS | Nothing. |
| R-13 | **Advisor.** Attach a reviewer model that reads the live run and writes notes. Control when it speaks and what it watches. | `omp.sh/docs/advisor` | PiS | Nothing. |
| R-14 | **Voice.** Talk to the agent, dictate a prompt, and play replies. Choose the dictation key and voice. | `omp.sh/docs/voice` | PiS | Nothing. |
| R-15 | **Plan review.** Comment on and edit a plan before approval. Choose the model that implements the plan. | `omp.sh/docs/plan` | PiS | Plan mode writes a plan file only. `internal/bridge/bridge.ts` |
| R-16 | **Structural edits.** Search and replace by syntax shape. Edit notebooks, archives, and databases. Resolve conflicts in a dedicated view. | `omp.sh/docs/editing` | pi | Text edit cards and diffs. |
| R-17 | **Read formats and preview.** Read and preview PDF, office files, archives, images, video, SQLite, and web pages. | `omp.sh/docs/files` | both | Text preview only. `internal/files/files.go:228` |
| R-18 | **Compaction control.** Compact with focus text. Take a structured handoff checkpoint. Drop bulk output without a model call. Set thresholds and mid-turn checks. | `omp.sh/docs/context` | PiS | A Compact button and a context split panel. |
| R-19 | **Stream rules.** Interrupt the stream when the model drifts. Rules watch text or tool calls and can remind or block. | `omp.sh/docs/ttsr` | PiS | Nothing. |
| R-20 | **Session operations.** Schedule a prompt for later. Collect old sessions. Keep named profiles. Move a session between machines, redact it, and import sessions from other agents. | `omp.sh/docs/sessions` | PiS | Search, export HTML, and delete to Trash. |
| R-21 | **Extension ecosystem.** Browse and install plugins and skills in the app. List every loaded resource with its source. | `omp.sh/docs/plugins`, `omp.sh/docs/skills` | PiS | Text fields and skills.sh links. |
| R-22 | **Keybindings.** Change shortcuts. Use Vim keys in the prompt. | `omp.sh/docs/keybindings` | PiS | Fixed native menus. |

## P2 requirements

| ID | Feature and description | Reference | Layer | PiS today |
|---|---|---|---|---|
| R-23 | **Vibe mode.** Run a team of parallel persistent workers from one prompt, then review their output. | `omp.sh/docs/vibe` | PiS | Nothing. |
| R-24 | **Multi-root workspace.** Add a second workspace root to one session. | `omp.sh/docs/files` | PiS | One folder per session. |
| R-25 | **Security scans.** Scan a scope for vulnerabilities, track findings, and export them. | `omp.sh/docs/security` | service | Nothing. |
| R-26 | **Diagnostics.** Collect one bundle with versions, logs, and configuration for a bug report. | `omp.sh/docs/troubleshooting` | PiS | The stderr tail. |
| R-27 | **Live collaboration.** Share a live session, stream it, record it, and replay it. | `omp.sh/docs/collab` | PiS | Nothing. |
| R-28 | **Per-repository settings.** Merge a repository config with user settings and show which value wins. | `omp.sh/docs/settings` | PiS | Global app settings only. `internal/settings/settings.go` |

## Improvements to existing features

| ID | Priority | Problem | Requirement | Evidence |
|---|---|---|---|---|
| O-01 | P0 | Windows and Linux builds have no runtime QA. macOS is ad-hoc signed and not notarized. | Runtime QA on both platforms. A signed and notarized macOS build. | `README.md` known limits |
| O-02 | P1 | The installed-app update path was never run. Only full archives are published. | Test one installed update from the current release to the next. | `README.md` known limits |
| O-03 | P1 | Extension custom UI falls back to text. Native menu labels stay English in Chinese mode. | Map custom UI to the dock or show an explicit fallback. Localize the menus. | `README.md` known limits |
| O-04 | P1 | Guard detection matches fixed package names. Two goal packages only warn. | Detect declared tools, not names. Offer to disable one conflicting package. | `internal/guard` |
| O-05 | P1 | The sandbox is macOS-only and uses the deprecated `sandbox-exec`. | State the macOS limit in the UI. Add a Linux boundary or remove the claim. | `internal/sandbox` |
| O-06 | P1 | A project lists up to 80 sessions. Search reads 2 MB per session. No cleanup exists. | Add collection, paging, and an index. | `frontend/src/app/App.tsx`, `internal/sessions` |
| O-07 | P2 | The bundled pi is a fallback, and it updates only with PiS. A newer installed pi starts first. | Choose a managed download to user data, or check the bundled version at each release. | `internal/piinfo`, `scripts/fetch-pi.sh` |
| O-08 | P2 | Context categories are estimates. | Label each estimate at its display. | `frontend/src/components/Composer.tsx` |
| O-09 | P2 | A missing translation falls back to English without a signal. | Add a key coverage check to the gate. | `frontend/src/lib/i18n.ts` |
| O-10 | P2 | Three doc sets exist in two languages. The gate builds the user docs but checks no links. | Add a link and anchor check to the gate. | `scripts/check.sh` |
| O-11 | P2 | A new user must sign in once before the first session. | Add a sign-in checklist on first launch. | `internal/app`, `frontend/src` |

## Non-goals

- Terminal UI, Tern, and other terminal-only omp surfaces. PiS is a desktop window.
- omp CLI, SDK, RPC, and ACP. pi already provides these interfaces. PiS is a client of pi, not a second runtime.
- Storing credentials or keeping a second session store. See [Decisions](decisions.md).
- Installing or updating an installed pi. PiS starts it but never changes it.

## Open questions

1. Which gaps can ship as PiS bridge tools, and which need a pi core change? LSP, DAP, subagents, and memory are not part of pi's documented core.
2. Do model roles and presets live in pi settings files so the TUI shares them, or in PiS settings?
3. Does secret redaction and offline mode need pi support, or can the bridge filter events?
4. Is `gh` and `glab` the accepted GitHub and GitLab path? It avoids token storage.
5. Which P0 requirement starts the first implementation phase?

## Related

- [Research](research.md): competitor lessons and measured facts.
- [Feature implementation](features.md): the current feature map.
- [Decisions](decisions.md): accepted tradeoffs.

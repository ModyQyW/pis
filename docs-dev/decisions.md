# Decisions

[English](decisions.md) | [简体中文](decisions.zh.md)

Status: accepted.

Format is a lightweight ADR: context, decision, consequences, alternatives. The Q6 extension-conflict constraint applies to ADR-008, ADR-009, and ADR-010.

---

## ADR-001 — Talk to pi over RPC, not the SDK

**Context.** We need real extension/package/skill compatibility and process
isolation. The SDK is TypeScript-only and requires reimplementing pi's resource
loader, auth, and extension UI bridge. RPC is documented and stable within pi 1.x.

**Decision.** Spawn `pi --mode rpc` per open session. Speak strict JSONL over
stdin/stdout. Correlate commands by ID. Treat stderr as diagnostics only.

**Consequences.** Existing pi extensions load exactly as in the CLI. A pi crash
does not kill the app. RPC's UI subset is a hard limit; we surface it. We depend
on a compatible pi. ADR-023 ships a tested copy with the app, and ADR-024
prefers an installed pi.

**Alternatives.** SDK in a bundled Node process (pi-agent-desktop, ThinkRail);
rejected for version coupling, process weight, and extension UI duplication.
Reimplementing pi (rejected outright).

---

## ADR-002 — mygo webview shell, not native UI

**Context.** The product needs Markdown, syntax highlighting, diffs, virtualized
transcripts, accessible dialogs, and rapid UI iteration. mygo can host a web
frontend in the system webview with a ~10 MB binary, or draw native UI in Go.

**Decision.** Use mygo's webview window with a Vite/React frontend. Use a hidden
inset title bar and native menus. Use mygo's native APIs for dialogs, menus,
notifications, shell integration, and window chrome.

**Consequences.** Small shell, no bundled browser, web ecosystem available.
Total footprint includes WKWebView helpers. We must sanitize all rendered
Markdown and never load third-party HTML into a trusted page.

**Alternatives.** mygo native UI (too much bespoke UI work; no web ecosystem);
Electron (heavy); Tauri (not the requested framework).

---

## ADR-003 — One pi process per open session, kept alive

**Context.** Users expect parallel chats and background work. pi sessions are
cheap to resume but expensive to cold-start (1.5 s with many extensions).

**Decision.** Spawn one pi process per open session. Keep it alive while the app
runs. Switching chats never stops a run. A "Sleep" action stops one; closing the
app stops all. A session file has one live process: a resume of an open file
returns the live session.

**Consequences.** Memory grows with open sessions (pi is the heavy part). Background
completions and approvals work. We must handle process exit and resume carefully.

**Alternatives.** One active process (loses background work); one process per
workspace (pi has no multi-session runtime in one RPC process).

---

## ADR-004 — App-owned project trust before spawn

**Context.** In RPC mode pi's trust context has `hasUI: false`; project-local
extensions/settings do not load and no prompt appears. Reproduced.

**Decision.** The app reads pi's `trust.json` and detects trust-requiring
resources. If undecided and resources exist, show a native/web trust dialog
listing what will load. Persist the app's decision. Pass `--approve` only when
trusted; otherwise pass nothing. Never write pi's `trust.json`. Store the
fingerprint of the confirmed resource set with the decision; if the set changes,
ask again.

**Consequences.** Trust is explicit and visible. A project trusted in the CLI is
honored; a project trusted in our app is not written back to pi's store. A new
or removed trust-requiring resource needs a new decision. Settings version 7
clears earlier decisions because they recorded no resource set. The app must
restart a session after a trust change.

---

## ADR-005 — pi owns data; app owns UI state

**Context.** pi session JSONL, auth, models, settings, and packages are shared
with the CLI. Writing them behind pi's back risks corruption and incompatibility.

**Decision.** Do not edit pi session JSONL in place, and never write
`auth.json` or `trust.json`. Use pi commands for live session mutation (prompt,
fork, rename, compact, auth). Read session JSONL as a display cache. App state
lives in `PathUserData` (recent workspaces, trust decisions, UI preferences,
permissions, agent data, schedules). ADR-020 allows explicit user actions in
PiS to write pi's `mcp.json`, `settings.json`, and `models.json`; pi installs
packages and loads the result. ADR-028 allows explicit user session actions to
write new session files: unpack, import, redact copies, and archives. The
source session stays unchanged, except for Trash deletion and the archive
move.

**Consequences.** CLI and app stay compatible. Some actions require a session
restart. Delete session via trash after closing the process.

**Alternatives.** Direct JSONL editing (fragile, breaks branch/compaction
invariants); direct auth writes (security and format risk).

---

## ADR-006 — Fast transcript from JSONL, pi as authority

**Context.** `get_messages` for a 243-message session was 566 KB and took ~1.5 s
including pi startup. Blocking first paint on it feels slow.

**Decision.** On open, read the session file's active branch in Go and send a
display transcript immediately. Start pi in parallel. Live events update the
display. `get_messages`/`get_state` reconcile model, usage, and any divergence.
The display cache is never used for model context.

**Consequences.** Sub-150 ms transcript paint for typical sessions. We must
implement branch/compaction-aware display parsing and tolerate partial data
while pi starts. Divergence is corrected by pi's authoritative messages.

**Alternatives.** Wait for `get_messages` (simple, slow); parse only on demand
(slow first scroll).

---

## ADR-007 — Delta-only streaming with a 16 ms coalescer

**Context.** Sending cumulative assistant snapshots per token is O(n²) in bytes
and CPU (PI-Desktop ADR 0242). Token rates can exceed display frame rates.

**Decision.** In Go, coalesce `message_update` text/thinking deltas per message
and content block, flush at most every 16 ms, and flush immediately before tool
events, message end, abort, and error. Send only deltas plus authoritative
`message_end`. The UI appends to the live message and replaces it at end.

**Consequences.** Linear wire cost, smooth rendering, order preserved. The
frontend must handle reset/replacement events (provider retries/edits).

**Alternatives.** Coalesce in the renderer (too late; serialization already
happened); send full snapshots (rejected).

---

## ADR-008 — Bundled bridge extension, namespaced and CLI-loaded

**Context.** RPC lacks tree navigation, a plan-mode switch, and a place to make
approval decisions. Loading our logic as a project extension would require trust
and pollute the user's package list.

**Decision.** Ship a small `pis-bridge` pi extension embedded in the app binary,
written to app data on version change, loaded with `-e` for every pi process.
It registers namespaced commands (`pis-navigate`, `pis-plan`), listens to
`tool_call` for approvals, and publishes usage/status via `setStatus`. It never
writes pi data. Project trust remains app-owned.

**Consequences.** Fills RPC gaps without installing anything globally. The
bridge must track pi's extension API within the supported version range and
degrade gracefully if a feature is missing.

**Conflict rules (Q6).** Commands are namespaced `pis-*`; the bridge never
registers a `todo`, `ask_user_question`, `plan`, or `subagents` tool/command.
It must not remove or rewrite user packages. If an existing plan command is
detected, the app surfaces it rather than claiming ownership.

**Alternatives.** Install a global package (visible/persistent, harder to
version with the app); fork pi (unmaintainable).

---

## ADR-009 — Plan mode as a first-class app mode

**Context.** Claude Code/Codex users expect a plan-first workflow. pi omits plan
mode by design; extensions exist but are not installed for everyone.

**Decision.** A composer toggle enters Plan mode. The bridge extension switches
the active tool set to read-only built-ins (plus read-only extension tools where
known), injects plan instructions through `before_agent_start`, and blocks
mutating tools. The model writes the plan in chat. "Approve plan" exits plan
mode and sends an execution instruction. Mode persists in a custom session entry
and is reflected in the UI.

**Consequences.** Safe exploration and explicit approval. Bash is still powerful;
in Plan mode mutating bash commands are denied/asked. Plan mode is not a security
boundary; approvals and the OS remain the boundary.

**Conflict rules (Q6).** Our command is `pis-plan`, not `plan`. If `get_commands`
shows an installed plan-mode command, the UI offers that instead of pretending
our toggle controls it. We never disable the other extension.

**Alternatives.** No plan mode (parity gap); a separate planner agent/model
(heavy, contrary to pi's one-session model).

---

## ADR-010 — Smart approvals, optional and extension-aware

**Context.** pi has no built-in permissions. Users may already run a guard
extension (this machine has `cc-safety-net`). Asking twice is bad UX; asking
never is unsafe.

**Decision.** Offer three policies: Smart (default), Ask all, Allow all.
Smart auto-allows read-only tools and edits/writes inside the workspace; asks
for destructive/out-of-workspace/privileged bash, sensitive paths, and unknown
risky tools. Requests stay pending until answered (no auto-deny). Grants can be
once or for the session. Detect known guard extensions and offer to disable our
guard for that setup. The policy is enforced by `pis-bridge` in pi, not by the
renderer.

**Consequences.** Useful safety without constant prompts. Heuristics are not a
sandbox; document that clearly. Users can opt out. We must not double-prompt
existing guard setups.

**Conflict rules (Q6).** Detect known guard packages/commands at session start.
When one is present, the app guard defaults to off for that workspace and the
UI says which guard is active. Enabling ours is explicit. Our bridge does not
block a call another guard already blocked, and it does not duplicate a prompt
for the same tool call.

**Alternatives.** Pi-native autonomy (no prompts); ask-for-everything (noisy);
OS sandbox only (out of scope for v1).

---

## ADR-011 — Frontend stack

**Context.** We need a polished, accessible, high-performance UI with a small
team-sized codebase.

**Decision.** React 19 + TypeScript + Vite. Tailwind CSS v4 with design tokens.
**Base UI** primitives, styled with generated shadcn-style components; AI
Elements message/trace/attachment/marker components adapted to Base UI. Zustand
for session/UI state. `@tanstack/react-virtual` for the transcript, with dynamic
row measurement and a pinned-end scroll model. **Streamdown** for Markdown with
its code (Shiki), KaTeX math, and CJK plugins, plus the Pele-backed
`streamdown-pele` Mermaid plugin (ADR-018). `diff` for patch parsing. Lucide
icons.

**Consequences.** Fast iteration, accessible primitives, good ecosystem. The
Markdown renderer and syntax chunks load on demand. Production builds omit
source maps. The transcript is memoized per row and virtualized; streaming
Markdown is deferred so token updates do not force a full re-render.

**Alternatives.** Radix plus a second primitive layer (rejected: two design
systems); hand-rolled Markdown (rejected: table/math/diagram/code maintenance);
Svelte/Solid (smaller runtime, smaller ecosystem); native UI (rejected);
Electron renderer conventions (not applicable).

---

## ADR-012 — Local-first persistence, JSON not SQLite

**Context.** App state is small: recent workspaces, trust decisions, UI prefs,
permission policy, window layout. Session history belongs to pi.

**Decision.** Store app state in versioned JSON files under `PathUserData` with
atomic writes and a file lock. Cache session index metadata keyed by file
mtime/size. No database dependency in v1.

**Consequences.** Easy to inspect and back up; no migration framework needed. Rewriting the whole file is fine at this size. A corrupt file falls back to defaults and is reported. The next save renames it to `settings.json.corrupt-<timestamp>` before writing, so the original bytes survive.

**Alternatives.** SQLite (extra dependency for little gain); pi's settings
(mixing app and agent config).

---

## ADR-013 — Performance budgets are acceptance criteria

**Context.** "Performance excellent" is not testable as an adjective.

**Decision.** Budgets:

| Metric | Budget |
|---|---|
| Window visible (warm launch) | < 700 ms |
| First transcript paint, 1k-message session | < 150 ms |
| Streaming UI frame cost | < 8 ms typical, no full-transcript re-render |
| Idle app footprint excluding pi | < 120 MB physical |
| Idle CPU | ~0% |
| App bundle excluding pi | < 30 MB |
| Session switch (cached) | < 100 ms |

Measured on the delivery machine; re-measure when a change affects a budget.

**Consequences.** Drives architecture (fast JSONL, delta coalescing,
virtualization). We measure before claiming.

**Alternatives.** "Best effort" (rejected; not verifiable).

---

## ADR-014 — macOS-first, cross-platform code

**Context.** The delivery machine is macOS arm64. mygo supports macOS, Windows,
Linux. Full QA on three platforms is out of scope for the first version.

**Decision.** Ship and verify macOS arm64. Keep all platform-specific code behind
small helpers (paths, login shell, open/reveal, trash). Keep Windows/Linux builds
compiling when practical, document them as untested. No macOS-only assumptions in
the frontend beyond modifier keys.

**Consequences.** A credible first version without pretending cross-platform QA.
Windows/Linux get a follow-up hardening pass.

---

## ADR-015 — English default, Chinese UI available

**Context.** The product is open source and aims beyond one user; the requester
writes Chinese. Claude Code/Codex are English-first.

**Decision.** Ship English as the default and a Chinese locale (`zh`) selected
in Settings. Keep the main shell/dialog strings in `lib/i18n.ts`, keyed by the
English source text, with a `t()` lookup and `{name}` placeholders. The root
subscribes to locale changes so non-React memoization does not freeze copy.
Native shell/updater language follows the same setting via
`mygo.App.SetLocale`. App name "PiS" (repo `pis`).

**Consequences.** Chinese users get a translated shell, settings, onboarding,
MCP/worktree managers, and extension dialogs. Tool output, server names, model
names, and code remain as the tool produced them. Native macOS menu labels stay
English. The dictionary is additive; new English copy falls back safely.

**Alternatives.** Chinese-first (narrower); English-only hardcoded strings (makes
later i18n expensive); a full message-catalog build step (overkill for one
additional locale).


---

## ADR-016 — One visual system from AI Elements and shadcn, not two

**Context.** The first UI was a set of bespoke React components. It looked
coherent but reimplemented message bubbles, attachments, collapsibles, menus,
dialogs, and toasts, and it had no Markdown table/math/Mermaid support. Adding
shadcn's registry components alongside the handwritten layer would create two
design systems and duplicate primitives.

**Decision.** Adopt the shadcn generated component surface on top of Base UI,
and use AI Elements composition for messages, bubbles, traces, attachments, and
markers. Keep one token vocabulary: app foreground (`fg`), secondary text
(`subtle`), tertiary text (`faint`); shadcn's `muted` is a surface, never text.
Use Streamdown for prose with its code (Shiki), math, and CJK plugins, plus the
Pele-backed `streamdown-pele` Mermaid plugin (ADR-018). Keep custom surfaces
only where they carry product-specific behavior (tool cards, diff view,
approval dock, changes panel).

**Consequences.** Consistent accessibility and focus behavior; fewer bespoke
components. The generated registry files are app code and are reviewed like it.
The Markdown chunk and its plugin dependencies are lazy; Shiki grammar chunks
load on demand. `components.json` is not used because the components are
copied, not generated at build time.

**Alternatives.** Keep the bespoke layer (more code, weaker accessibility);
Radix (a second primitive runtime next to Base UI); replace every component
including tool cards (would erase product-specific density and behavior).

---

## ADR-017 — TanStack Virtual for the transcript; exact latest dependencies

**Context.** The transcript uses dynamically sized rows: Markdown tables, code
blocks, tool output, images, and streaming text change height after mount.
`react-virtuoso` handled this, but the project standardizes on TanStack for
virtualization and the dependency needed to be removed. The repository pins
direct dependencies exactly and had no git history.

**Decision.** Use `@tanstack/react-virtual` with `useVirtualizer`:
`measureElement` for dynamic row heights, `getItemKey` tied to transcript IDs,
`overscan: 8`, and `paddingStart`/`paddingEnd` for the old header/footer
spacing. Keep the reader pinned to the end while they have not scrolled away;
`ResizeObserver` catches late Markdown/Shiki/image growth. Appended rows use
`followOnAppend: "smooth"`; content growth in the last row scrolls after layout.
Scrolling up past 100 px releases the pin and shows the jump-to-latest button.

Direct dependencies are pinned to exact versions in `package.json`; the lockfile
is committed. Updating a direct dependency updates the lockfile and requires a
typecheck, tests, production build, and the relevant browser surface check.
KaTeX is a direct dependency only for its CSS, while `@streamdown/math` resolves
its own KaTeX; the two-version split is accepted because both render correctly,
and math is part of the browser smoke.

**Consequences.** The transcript renders only the visible window plus overscan
(300-row harness: 16 mounted rows, bottom distance 0), so long sessions no longer
mount every row. The app keeps its existing streaming behavior without
Virtuoso. The package no longer ships `react-virtuoso`.

**Alternatives.** Keep Virtuoso (rejected: requested removal and two
virtualization stacks); hand-roll windowing (rejected: dynamic measurement and
scroll anchoring are hard to make reliable); fixed-height rows (breaks Markdown,
images, and tool output).

---

## ADR-018 — Streamdown code plugin and Pele-backed Mermaid plugin

**Context.** The Markdown surface needs syntax highlighting and Mermaid
diagrams. Streamdown publishes `@streamdown/code` with lazy grammar loading and
a tested integration surface. For diagrams, `@streamdown/mermaid` bundles
Mermaid.js, which is much heavier and slower than Pele. `streamdown-pele` is a
published Streamdown diagram plugin backed by Pele. It loads `pele/lazy` on the
first diagram render, keeps Streamdown's Mermaid controls, and themes diagrams
through CSS variables. Maintaining a custom Pele wrapper duplicates that work.

**Decision.** Use `@streamdown/code` for syntax highlighting and
`streamdown-pele` for Mermaid in the Streamdown `plugins` map. Import
`streamdown-pele/styles.css`. Map `--chart-1` through `--chart-8` to PiS
palette tokens so diagram series follow the active palette. Map `--pele-surface`
to `--surface-2` and `--pele-surface-alt` to `--surface-3` to keep distinct
surface tiers. Map `--pele-border` to `--control` to keep diagram outlines and
lifelines at 3:1 contrast. Map `--pele-accent`, `--pele-critical`,
`--pele-error`, `--pele-font`, and `--pele-font-mono` to PiS brand, danger, and
code font tokens. Map `--pele-series-6` through `--pele-series-8` to
`--chart-6` through `--chart-8`. Pass the current `--font-mono` stack through
`createPelePlugin({ renderOptions })` and re-render diagrams when the code font
setting changes so Pele measures text with the active font. Use
`createMathPlugin({ singleDollarTextMath: true })` and `@streamdown/cjk` as
before. Do not maintain a custom Mermaid renderer or code highlighter.

**Consequences.** Code grammars and the diagram renderer stay lazy: `pele/lazy`
loads diagram types on demand. The bundle no longer includes Mermaid.js.
Diagrams use CSS variables, so palette and dark-mode switches apply without
re-rendering. The Pele render wrapper adds inline CSS-variable fallbacks to the
root SVG, so exported SVG and PNG files keep the active theme. Pele reads
Mermaid 12.1 syntax but does not support JavaScript click callbacks or Mermaid
plugins.

**Alternatives.** `@streamdown/mermaid` (Mermaid.js: larger bundle and slower
renders); custom Pele wrapper (duplicates the published plugin); custom Shiki
highlighter (smaller grammar set but unsupported and more code); no
highlighting (worse readability).

---

## ADR-019 — Remote Markdown images load in the transcript

**Context.** Assistant output and imported sessions can contain Markdown images.
Streamdown hardens raw HTML, `javascript:` links, `data:` images, and `file:`
images, but it loads `http(s)` and protocol-relative image sources directly.
Blocking them would break screenshots, diagrams, and provider-hosted images that
users expect to see; proxying them would add a network service to a desktop app.

**Decision.** Keep remote image loading. Do not add an image proxy or a
per-image prompt. Links still require a click because the app intercepts anchor
navigation, but images are not links. `data:` and `file:` images stay blocked by
the renderer; tool and attachment images are separate, trusted `data:` elements.

**Consequences.** A model reply or a transcript from another machine can make
the webview request a remote URL, which reveals the user's IP and can probe
services reachable from the machine (for example `http://127.0.0.1:...`). This
is an accepted usability tradeoff, not a sandbox guarantee. Users who need a
strict network boundary must use the OS, a container, or a VM. Record new image
behaviors here before changing the renderer.

**Alternatives.** Block remote images (breaks common screenshots and provider
URLs); proxy every image (new service and attack surface); render images as
links (extra click for every diagram).

---

## ADR-020 — Write pi's configuration from the GUI

**Context.** PiS inherited models, providers, skills, extensions, packages, and
MCP servers by running pi, but the user could only see the parts already shown
in a session. The only way to change defaults, add a compatible provider, or
review discovered resources was to edit pi's JSON files or run pi's terminal
`config` UI. The previous boundary said PiS never writes pi's model
configuration. Users asked for the same configuration workflow in the app.

**Decision.** Let PiS read pi's user configuration and write `settings.json`
and `models.json` only after an explicit save in the Pi configuration dialog.
`mcp.json` keeps its existing flow. Writes are atomic, keep fields PiS does not
edit, and run only on user actions. Defaults, custom providers and models,
skill and extension paths, and package sources are editable. Package sources
are declarations; pi installs them at session start. Stored provider keys are
written to `models.json` and never returned to the page; `Inspect` reports only
whether a key exists. PiS still never writes `trust.json`, `auth.json`, or
session content.

A fingerprint of the user-level configuration drives a confirmation banner.
Saving a change records the new fingerprint, so the banner does not repeat
until an external edit changes the configuration.

**Consequences.** The write boundary is wider than before and must stay
explicit: every new write needs a user action, a copy-safe merge, and a test.
Project-local declarations are listed but not read, edited, or walked from
PiS before project trust; they still load only after trust. A custom provider key passes through the
renderer once when the user types it. That is unavoidable for a GUI form; the
key is never stored in PiS settings, returned by `Inspect`, or logged.

**Alternatives.** Stay read-only and deep-link to the files (rejected: no GUI
configuration); embed pi's terminal `config` UI (rejected: interactive TUI
inside a webview adds a terminal emulator for one screen); let users edit JSON
in the app (rejected: validation and scoped writes are harder to get right).

---

## ADR-021 — OS write sandbox for pi processes

**Context.** Smart approvals check commands and paths by rule. A rule check
does not stop a script that writes outside the project, and users asked for a
harder boundary without a container. macOS ships `sandbox-exec` (seatbelt),
which wraps any process in a kernel policy without extra dependencies.

**Decision.** Add an opt-in Sandbox setting. When it is on, every new pi
process starts under a seatbelt profile that allows everything, denies
`file-write*`, then allows writes in the project, pi's agent directory, the
session directories, the plan file, `TMPDIR`, `/dev`, and the build caches
under `~/Library/Caches`, `~/.bun`, and `~/go`. Reads, credentials, and the
network stay open. The profile is written to a temp file and removed when the
process exits or fails to start. The setting is refused where no sandbox
exists, and an open chat keeps the boundary it started with. ADR-027 adds deny
rules after the allow list for program folders that run outside the sandbox and
starts `/usr/bin/sandbox-exec` by absolute path.

**Consequences.** A stray write outside the project fails with `Operation not
permitted`. A build that writes a cache outside the allow list also fails, so
the setting is per-project choice, not a default. `sandbox-exec` is deprecated
by Apple but still shipped; a future removal means moving to an app sandbox
entitlement or a container, which needs a packaging decision. This is a write
boundary only: it does not decide approvals, and it does not hide credentials
from the model or the network.

**Alternatives.** Docker per session (heavy, needs a daemon, and re-plumbs
credentials); App Sandbox entitlements (breaks arbitrary user projects);
rules only (rejected: the bypass already documented in ADR-010).

---

## ADR-022 — Guard installed desktop and browser packages

**Context.** Users asked for computer and browser control. Five packages
already provide it for pi: `@amaster.ai/pi-computer-use`,
`@nredd/pi-computer-use`, `@amaster.ai/pi-browser-use`, `pi-browser-use`, and
`pi-browser-use-lite`. PiS has no desktop or browser tools of its own. A native
implementation would add accessibility permissions, platform helpers, and a
second tool surface to maintain.

**Decision.** PiS detects the known packages and leaves the tools to them.
`internal/guard/surface.go` reads pi's `settings.json` files and the installed
`node_modules` folders, and returns the packages in two lists. The bridge
recognizes their tool names. In plan mode it keeps the read-only observation
tools active and blocks the changing tools. Smart approvals ask before a
changing call. Settings lists each known package, its install state, and a
documentation link. PiS does not install, remove, or switch off a package.

**Consequences.** The guard works with any of the packages, and PiS gains no
permission prompts of its own. The tool names come from the packages, so an
upstream rename needs a bridge update. Two browser packages share the
`browser_` prefix, and Settings warns when both are installed. The name check
is a heuristic, not a contract.

**Alternatives.** Ship native desktop and browser tools (rejected: a second
large surface and its permissions); detect the packages and only show them
(rejected: the tools would stay outside plan mode and smart approvals); block
every surface call in plan mode (rejected: an agent must still observe the
screen or the page to plan).

---

## ADR-023 — Ship pi with the app; an external pi is an option

**Context.** A new user had to install pi and sign in before PiS could start a
session. pi publishes a standalone package for each platform: one executable
with its own Bun runtime, 46–62 MB compressed and about 100 MB unpacked.

**Decision.** Download the standalone package for each build platform and ship
it in the app's resource directory as `pi/`. Discovery used it after `PIS_PI`
and before `PATH`. ADR-024 changed the order: the bundled copy is now the
fallback. An explicit path in Settings still wins. The executable and runtime
files are unmodified; the build removes upstream documentation files. PiS
starts it with the same RPC arguments as any other pi (ADR-001).

**Consequences.** PiS starts a session without a separate pi install. Each
installer grows by about 35 MB on macOS, and each update carries the same
weight. The bundled version follows the PiS release; `pi update` does not change
it. ADR-024 prefers an installed pi, so this copy serves users without a
compatible one. ADR-013 budgets exclude pi, so the app budget stays. ADR-001
still holds: the app talks to pi over RPC. `macos.helperEntitlements` gives the
bundled executable the JIT entitlements it needs under the hardened runtime. A
signed build that starts pi is not yet tested.

**Alternatives.** Download pi on first run (rejected: the first launch needs
network access and a long download); keep an external install only (rejected:
the install step is the cost this decision removes).

---

## ADR-024 — Prefer an installed pi; keep the bundled copy as a fallback

**Context.** ADR-023 put the bundled pi before `PATH`. An installed pi then
never started. A user who ran `pi update` or installed a newer pi still got the
older copy from the PiS release. Both versions read and write the same agent
directory. A bundle pinned to the PiS release can fall behind by many minor
versions.

**Decision.** Discovery order: the path in Settings, `PIS_PI`, a compatible pi
on `PATH`, a compatible pi in a common install location, the bundled copy. An
installed pi that cannot run or is outside `>= 1.6 < 2` does not block the
fallback. `Use built-in` stores `piBundled` and forces the bundled copy; an
explicit path and `PIS_PI` still win. The build removes upstream documentation
files from the package. The executable and runtime files stay unmodified.

**Consequences.** A new user still starts a session without a separate install.
A user who already runs pi gets the version that the terminal uses, so the GUI
and CLI do not mix versions. The bundled copy is a known fallback. `Use
built-in` is a stored choice, not a side effect of an empty path. The bundle
remains about 100 MB. Updates still download the full archive because deltas
are off. A newer bundled version needs a PiS release, or a future managed
download. A signed build that starts the bundled pi is still not tested.

**Alternatives.** Keep the bundled copy first and show a notice when a newer
installed pi exists (rejected: most users keep the older copy, and the version
skew stays); remove the bundled copy (rejected: the first-run install cost
returns, and ADR-023 documents that cost); download pi on first run now
(deferred: it removes the bundle size and version lock, but needs network
access, integrity checks, and a download UI).

---

## ADR-025 — Add explicit rules, read checks, and saved grants

**Context.** Smart approvals were a fixed heuristic list. Two gaps were real:
plan mode removed `write` and `edit`, so the plan file could not be written,
and the `read` tool bypassed every path check. oi, omp, Claude Code, and Codex
each add a different permission layer. oi uses rules plus a reviewer model, omp
uses tool tiers and persistent grants, Claude Code uses ordered rules and a
classifier, and Codex uses OS-enforced filesystem and network profiles.

**Decision.** Keep the three policies. Add a line-oriented rule text
(`allow|ask|deny tool(match)`) with deny > ask > allow. Rules run before the
policy and apply while PiS approvals are on. Add Always allow grants stored in
`permission-grants.jsonl`; the bridge appends an exact tool and command or path.
Add Smart checks for sensitive and protected reads, searches outside the
workspace, inline interpreter code, script files, command substitution,
destructive `find` and `fd` actions, and write redirects. Keep `write` and
`edit` active in plan mode and limit them to the plan file.

**Consequences.** Users can name exceptions and denials without a new mode.
Grants survive a session but are exact. Smart still does not parse every shell
construct and does not restrict network access. The bridge reads rules at
start, so edits apply to new sessions. The rules live in app data, not project
data, so a project cannot loosen the policy.

**Adopted from the comparison.** Ordered actions and globs (oi, Claude Code),
persistent grants (omp, Claude Code), protected paths and read checks (Claude
Code, Codex), and rule-first evaluation (all four).

**Not adopted.** A reviewer or classifier model (oi, Claude Code): cost,
latency, and a second model to trust. Tool tiers (omp): three policies and
rules cover the common cases with fewer settings. OS-enforced filesystem and
network profiles (Codex): a large cross-platform sandbox, not a bridge change.
Managed policy (Claude Code, Codex): PiS has no administrator channel.

**Alternatives.** Fix only the two bugs (smaller, still not configurable); add a
full policy language with a form editor (more UI and more ways to misconfigure);
rely on another guard extension (not available to every user).

---

## ADR-026 — Workflow services stay in Go or the bridge, not a second runtime

**Context.** 0.0.30 adds review, staging and commit, forge access, roles, spend tracking, named agents, memory, and LSP/DAP. These features cross the app, pi, and installed CLIs. A separate local service would add a runtime, a second configuration store, and another failure surface.

**Decision.** Keep each capability at the smallest existing layer:

- Git writes and forge calls are Go services in `internal/gitx` and `internal/forge`. Forge uses the user's `gh` or `glab` sign-in and stores no token.
- Review, memory tools, LSP, and DAP are bundled bridge tools. Review runs inside the current pi turn and blocks edits; LSP and DAP start child processes only when used.
- Roles, presets, spend caps, memory settings, workflow settings (prewalk, advisor, voice, compaction, stream rules, keybindings, profiles), and agent definitions live in the PiS settings or data folder. They do not write pi configuration.
- Named agents are ordinary pi processes started by the app. A loopback HTTP endpoint with a per-process token lets the bridge start, steer, and stop them. Child sessions run with approvals off because they have no approval UI.
- Staging supports a file or selected hunks through `git apply --cached`. Commit can use a temporary index so unselected work stays staged or unstaged. PiS does not record which lines the agent wrote.
- Structural editing and archive/database reads are bundled bridge tools: `pis_ast_edit` wraps `ast-grep`, `pis_notebook` edits notebook JSON, `pis_conflicts` reads and resolves conflict blocks, `pis_archive` reads zip and tar members, and `pis_sqlite` runs read-only queries.
- Session operations live in `internal/sessions` and `internal/app`: schedules, profiles, collect, pack, unpack, redact, and import.

**Consequences.** No new runtime or credential store. The features work offline except forge calls and model requests. The bridge grows, so its tests and tool names stay namespaced. Roles are not shared with the pi TUI. Spend tracking depends on pi's reported cost and starts from a local ledger. Named agents are powerful and bypass per-call approval; the UI and docs state this.

**Alternatives.** A local daemon (new runtime and port); pi extensions for every feature (more install steps, and Git/forge need app state); hunk-level staging through a custom patch engine (rejected: `git apply` already provides it); storing roles in pi settings (not a documented pi schema).

---

## ADR-027 — Keep each safety boundary at its owner

**Context.** The 0.0.30 review found paths where the write boundary, the guard, or a file owner could be bypassed: git pathspec matching, a sandbox rule that allowed writes to program folders, a spawn endpoint that accepted a workspace, a spend cap that stayed set after the first abort, and session files with two processes.

**Decision.**

- Git write commands use `--literal-pathspecs`. A file name is one file.
- The sandbox adds deny rules after its allow list for folders that hold programs executed outside the sandbox, and starts `/usr/bin/sandbox-exec` by absolute path.
- The agent HTTP endpoint takes the workspace from the parent session. The caller cannot send a workspace.
- A session file has one live process. A settle or a run eviction closes the child process.
- The spend cap resets at `agent_settled`. One run has one cap.
- The bridge protects reads of the pi agent directory and matches permission rules without regard to case.

**Consequences.** A user sees an error where a bypass used to succeed. The sandbox blocks builds that write into program folders; turn the sandbox off for those projects. A settled agent run can start again only as a new run. No new setting.

**Alternatives.** Prefix each path with `:(literal)` at each call site (more edits and easy to forget); rely on git path validation (git applies wildcard matching to `--` paths); keep the global token and add a workspace check in the bridge (the bridge runs in the sandboxed process, so the check must stay in the server).

---

## ADR-028 — Session operations write new files; profiles select pi folders

**Context.** 0.0.32 adds session schedules, archive collection, named profiles, session pack, unpack, redact, and import, plus file previews for more formats, structural editing tools, and an extension catalog. Session operations cross the ADR-005 boundary because they write files in pi's session directory. Profiles cross it because each profile has its own pi configuration and credentials.

**Decision.**

- Session operations never edit the source session file in place. `Pack` writes an archive; `Redact` writes a redacted copy; `Unpack` and `Import` write a new session file with a fresh UUID in the session directory; `Collect` moves old closed sessions to `<agentDir>/archive/sessions/<encoded-workspace>/` in the active pi agent folder. Unpack and import require a known workspace.
- A named profile sets `PI_CODING_AGENT_DIR` to `<data>/profiles/<name>/agent/`. PiS applies it at launch and when the user switches it. New sessions use the active profile; open sessions keep the profile they started with. Profile names are limited to lowercase letters, numbers, `_`, and `-`.
- File previews read a fixed limit per type. Web preview fetches only HTTP(S) URLs and rejects loopback and private addresses after DNS resolution. SQLite preview opens the file with `-safe -readonly`.
- Structural editing runs inside pi: `pis_notebook` edits notebook JSON, `pis_conflicts` reads conflict markers, `pis_ast_edit` wraps `ast-grep` and previews unless `apply` is true, `pis_archive` reads archive members, and `pis_sqlite` runs queries with `-safe -readonly`.
- Stream rules must compile as Go `regexp` and as a JavaScript `RegExp` subset with one leading `(?i)`. The settings validator rejects other Go-only syntax before the bridge loads the rule.
- Package install, update, and removal call `pi install`, `pi update`, and `pi remove` after an explicit user action. The catalog search reads the npm registry. PiS does not change installed package files.

**Consequences.** PiS writes more than pi's configuration files, but only after user actions and only to new files, its own archive folder, or its own profile folders. The default profile stays pi's standard agent folder. A redacted copy can miss a secret that the rule list does not know; review the copy before sharing. A profile switch needs a new session to take effect.

**Alternatives.** In-place JSONL edit (breaks pi invariants); a separate PiS session database (second store, denied by ADR-005); profiles as app-level settings only (cannot hold separate pi sign-in); allow all regex syntax (Go and JavaScript disagree, so rules fail at session start).

---

## ADR-029 — Child sessions keep rule checks; local tools bind to the session workspace

**Context.** 0.0.35 adds web and document tools to child agents and Vibe workers, and child sessions run with approvals off because they have no approval surface. A child could otherwise bypass a deny rule or read outside its project through the new tools. The web fetch and document tools also need a server process because trusted URL checks and PDF or Office parsing do not belong in a sandboxed pi process.

**Decision.**

- Child agents and Vibe workers set `PIS_ENFORCE_RULES=1`. Deny and ask rules block a call. Risky shell commands, writes outside the workspace, debugger state changes, and desktop or browser changes need an allow rule or a saved grant. Safe reads and writes inside the workspace stay allowed.
- `internal/app/local_tools.go` serves `/web/fetch`, `/web/search`, and `/document/read` over a token-protected loopback endpoint. The request carries the open session ID in `X-Pis-Session`; the server resolves the workspace from that session and rejects requests without an open session. The request body cannot choose a workspace.
- URL reads use the same public-address transport as preview. Document reads use `files.ReadDocument` with workspace boundary and size limits. Web search is opt-in through the `webSearch` setting. The server refuses search when the setting is off, and queries go to DuckDuckGo.
- The MCP dialog runs `pi mcp login`, `pi mcp list`, and `/reload` through pi. PiS keeps no credentials and no server connections.

**Consequences.** A deny rule still holds in child sessions. A user who wants a child exception adds an allow rule, which also applies to the parent chat. Web and document tools need a loopback connection to PiS; a pi process started outside the app does not get these tools. Search sends query text to DuckDuckGo.

 **Alternatives.** Allow all child calls (a deny bypass); send the workspace in the request body (the sandboxed process could choose another folder); parse documents inside the bridge (larger extension code and no shared boundary checks); store MCP tokens in PiS (duplicates pi).

---

## ADR-030 — Review fixes enforce boundaries at real paths and owners

**Context.** The 0.0.36 review found bypasses and state bugs across shell path checks, LSP rename, plan files, project settings writes, MCP runs, diagnostics, file previews, session paths, and frontend session state. Many checks compared text, not the path the tool used, and several operations crossed a symlink or kept stale state.

**Decision.**

- The bridge splits shell text into quoted words, checks environment assignments, rejects process substitution, and covers destructive Git flags. `pis_lsp_rename` uses the same write policy as other edits. Plan mode permits only the plan file.
- Project `.pis` and `.pi` settings writes reject symbolic links. Diagnostics read only regular log files and redact token, JWT, Authorization, bearer, credential assignment, and URL userinfo shapes.
- Untrusted MCP runs use a neutral folder and `--no-approve`. Worktree copies keep untracked symbolic links as links and do not follow them.
- Allowed session paths include every profile agent directory. `Collect` counts only sessions for the target workspace. Security scan metadata persists across restarts. File previews, web search, and SQLite use fixed limits and timeouts.
- The frontend keeps drafts and attachments across failed sends, gives each session start a unique key, preserves removed attachments on retry, and validates labels and translated text.

**Consequences.** A symlink or quoted shell token can no longer redirect a path check to another file. Open sessions stay usable after a profile switch. Some malformed config files now return an error instead of being updated through a link. The bridge version increments because its source changes.

**Alternatives.** Keep text-only checks and add more patterns (still bypassable by quoting or links); allow project config symlinks (lets a repository write outside the workspace); store scan metadata only in memory (loses scope and counts after restart).

---

## ADR-031 — Lifecycle and state fixes stay at the bridge owner

**Context.** The 0.0.37 review found lifecycle and state bugs in the bridge, LSP and DAP clients, memory reads, structural tools, and workflow state. A shared client could leave a crashed server in the map, a failed debug start could stop the active session, and some tool and workflow checks missed boundary cases.

**Decision.**

- An LSP caller waits for a shared start. An exited server is removed, and the next call starts a new server. Custom server entries accept string extensions with a top-level `languageId` or object mappings with `extension` and `languageId`.
- Project `.pis/dap.json` needs project trust. A `pis_debug` start prompt shows the resolved adapter command. An invalid start request keeps the active session. Plan and review modes allow only stack and variable reads.
- The bridge anchors relative path rules that start with `**` to the workspace. It checks short-option writers, `date --set`, archive member paths, and files returned by `pis_ast_edit` that the caller did not request. Child sessions need an allow rule to write memory.
- Memory prompt lines are flattened. Pinned notes come first, then recent notes. An oversized note is skipped. A bridge write starts a new line after a torn tail.
- Notebook cells drop code fields when they change type. Archive reads accept only listed exact members. SQL statement checks ignore strings, comments, and bracket identifiers. Web output stays within the cap including the truncation suffix.
- Aborting a run stops an active loop. A count above the default cap runs all iterations unless `--max` sets a cap. The advisor interval continues across runs. Paused goals do not add tokens. A goal with a budget continues after a run. Editing the plan file does not trigger prewalk. A blocked tool stream rule aborts the run and sends the rule message.
- LSP servers and debug adapters stop on `session_shutdown`.

**Consequences.** A failed or invalid operation no longer destroys working state. Several calls that previously ran now need a rule, trust, or an explicit path. No new setting or dependency.

**Alternatives.** Keep default loop caps and tell users to pass `--max` (a count is already explicit); accept wildcard archive members and trust listing output (the shell tools expand patterns and names can differ); rely on the text `;` check (quoted semicolons fail valid queries).

---

## ADR-032 — Derive the bridge extension version from a SHA-256 content hash

**Context.** `internal/bridge/bridge.go` uses a manually incremented `const Version = "12"` to build the extracted directory name `pis-bridge-<Version>`. Developers and automated agents forget to bump `Version` when editing `bridge.ts`, `lsp.ts`, `dap.ts`, `workflows.ts`, `tools_extra.ts`, or `tools_web.ts`. Even when `writeFile` updates modified files in place, keeping the same version string hides stale-directory bugs and makes bridge-split PRs harder to audit.

**Decision.**

- Replace the manually bumped `Version` constant with a deterministic `Version()` function (or `var Version = contentHash()`) computed at runtime in `internal/bridge/bridge.go` from the embedded `files` map.
- Sort the map keys alphabetically (`slices.Sort`) before hashing so the digest is independent of Go map iteration order.
- For each key, feed `key`, a NUL byte (`0x00`), the file content length as decimal bytes, a NUL byte, and the raw file bytes into `crypto/sha256`.
- Encode the first 6 bytes (12 lowercase hex characters) of the digest as the version string (for example, `a1b2c3d4e5f6`).
- Keep `extensionPrefix = "pis-bridge-"` and `legacyExtensionPrefix = "mygo-bridge-"`. `cleanupOld` already deletes every sibling directory matching either prefix except `keep`, so old numeric and old hash directories are both cleaned up automatically.
- Add a unit test in `internal/bridge/bridge_test.go` that verifies: (1) `Version` is 12 lowercase hex chars, (2) two calls return the identical string, and (3) changing any single byte in a copy of `files` changes the hash.

**Consequences.** Editing any embedded bridge file automatically rotates the extracted directory name on next launch without a manual version bump. `TestEnsureWritesVersionedExtension` continues to work unchanged because it references `Version`. No external tool or code-generation step is required.

**Alternatives.** Keep a manual integer `Version` and add a CI check (still creates merge conflicts and extra commits); run `go generate` to write the hash (adds a generated file that drifts if a contributor skips `bun run generate`).

---

## ADR-033 — Keep inline diff comment drafts and turn checkpoints out of the pi session store

**Context.** A-01 (inline diff comments) and A-03 (turn checkpoints) are high-value 0.1.0 candidates modeled on Claude Code desktop and Codex. ADR-005 forbids a second session database or credential store, and PiS must not mutate pi's own session JSONL schema.

**Decision.**

- **A-01 (inline diff comments):**
  - Comment drafts live strictly in frontend chat/UI state (`frontend/src/store/`), keyed by `(sessionKey, filePath, side, lineNumber)`.
  - Clicking a diff line gutter opens a lightweight inline textarea to add, edit, or delete a comment.
  - When the user clicks "Send comments to next prompt", the frontend formats the pending comments as a compact Markdown block (file path, line number, quoted snippet, comment text), appends it to the composer draft, and clears the sent comment state only after the send succeeds (preserving drafts on failure per ADR-030).
  - Do not persist diff comments to disk or add a new backend database table in `0.1.0`.

A-03 ships manual file checkpoints in 0.0.47. The Checkpoints settings section selects the built-in Git tags, an installed or declared checkpoint package, or off. See [Feature implementation](features.md).

- **A-03 (file checkpoints):**
  - Do not invent a custom snapshot directory or database. Store tracked working tree snapshots as annotated Git tags under `refs/pis/checkpoints/<sessionID>/<id>`.
  - Creating a checkpoint must never alter `HEAD`, the active branch, or the index. Restore must require an explicit confirmation dialog and restore tracked files to the checkpoint. It does not remove untracked files.
  - When a checkpoint package is selected, the Checkpoints action inserts `/rewind` instead of opening the built-in dialog.

**Consequences.** Zero new databases and zero changes to pi's JSONL format. Draft comments behave like ordinary composer text and work offline. Non-Git directories stay honest about lacking checkpoint support.

**Alternatives.** Write comments to a sidecar SQLite database (violates ADR-005 and adds migration overhead); copy the entire workspace directory per turn (slow and fills disk on large repositories).

---

## ADR-034 — Contract for externalizing optional bridge modules

**Context.** `internal/bridge/` bundles LSP (`lsp.ts`), DAP (`dap.ts`), extra structural/archive/SQLite tools (`tools_extra.ts`), web/document tools (`tools_web.ts`), and workflows (`workflows.ts`). Moving non-UI tooling to optional pi packages (S-01 to S-04) reduces PiS maintenance burden and lets pi CLI and desktop users share the same tools, but deleting code blindly would break existing users.

**Decision.**

- **No removal before `0.1.0` without a replacement package:** Do not delete `lsp.ts`, `dap.ts`, `tools_extra.ts`, `tools_web.ts`, or `workflows.ts` in `0.1.0` unless the corresponding standalone pi package is published and installable.
- **Detection + graceful degradation contract:** Whenever a module is extracted, PiS keeps only:
  1. Package/capability detection in `internal/guard/` (already the pattern for `plannotator` and `pi-plan-mode`).
  2. A clear UI toggle/status badge showing whether the optional package is installed.
  3. A non-destructive disabled hint linking to installation docs when the package is absent.
- **First modular step (safe before `0.1.0`):** Splitting `internal/bridge/bridge.ts` into cohesive internal helper files (C-01) does not change runtime behavior or remove tools, and prepares the clean seam for later extraction.

**Consequences.** Existing features remain intact through `0.1.0`. Future extraction PRs have a single, auditable seam and follow the same pattern as existing optional packages.

**Alternatives.** Delete the files immediately and tell users to install unbuilt packages (causes regressions); keep all optional tooling permanently inside PiS's built-in bridge (grows surface area and diverges from the pi CLI).

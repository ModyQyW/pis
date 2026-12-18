# Settings

PiS stores settings in its application data directory. Changes apply immediately and remain after a restart.

Open Settings:

1. Click Settings at the bottom of the sidebar.
2. Or press `⌘,` (`Ctrl+,` on Windows and Linux).

![Settings panel](/images/settings.png)

The dialog has a section list on the left, grouped into six categories:
General, Appearance, Models, Agents & tools, Safety & sandbox, and Advanced.
Click a section to show only that section. The search field filters section
titles, setting names, and keywords across all categories. The first match
opens at once, so you do not need to switch categories or scroll through the
whole dialog.

## Appearance

The theme mode has three choices:

- System: follow the operating system.
- Light.
- Dark.

### Palette

Four palettes are available:

- Amber (default): warm neutral surfaces with an amber accent.
- Graphite: cool neutral surfaces with a steel blue accent.
- Teal: cool neutral surfaces with a deep teal accent.
- Ink: neutral gray surfaces with a near-black accent.

A palette applies to both light and dark mode. It changes surfaces, the brand accent, and focus rings; layout and text sizes stay the same. Primary actions stay near-black in every palette.

![Palette picker](/images/palettes.png)

Existing settings keep Amber after an upgrade. If an older settings file has no palette, PiS also uses Amber. The palette is saved in `settings.json` as `palette` with the values `amber`, `graphite`, `teal`, or `ink`.

### Language

Language has three choices:

- Automatic (default): follow the system language at launch. English and Chinese are supported; another system language uses English. Native menu labels stay in English.
- English.
- 中文 (Chinese).

The setting is saved in `settings.json` as `language` with the values `auto`, `en`, or `zh`. The PiS window follows the app language. Native menu labels stay in English.

Chinese interface example:

![Chinese settings panel](/images/zh-settings.png)

Show raw extension widgets controls extension widgets.

- The default is off.
- When it is on, an expandable widget area appears above the composer.
- Widgets are drawn for a terminal. They can render incorrectly, overlap the interface, or break the app.
- Turning it on asks for confirmation. Turn it off again in the same section.

## Notifications

Notifications controls system notifications when a background run finishes.

- The Test notification button checks permission.
- The switch has no effect when the system does not allow notifications.
- PiS sends a completion notification only when PiS is not in the foreground.

## Text and input

Code font size affects:

- Markdown code blocks.
- The diff dialog.
- Tool output.
- File previews.
- The sign-in terminal.

The default is 13 px. The selectable range is 10 px to 20 px.

Interface size scales the whole window, including dialogs. The default is 100%.

Send on Enter controls the send key.

- On: Enter sends, and Shift+Enter adds a new line.
- Off: Enter adds a new line, and `⌘Enter` (`Ctrl+Enter` on Windows and Linux) sends.

The composer shows the current key hint at the bottom right.

## Pi configuration

The pi configuration sections are in two categories. Models has Defaults,
Models and providers, Models and roles, and Usage and spend. Agents & tools
has Skills, Extensions, and MCP servers. The sections that read pi's files are
Defaults, Models and providers, Skills, Extensions, and MCP servers. They show:

- Default provider, model, and thinking level.
- Custom providers and models from `models.json`.
- Skills that pi discovers and the paths configured in `settings.json`.
- Extension files, configured paths, and package sources.
- MCP servers from `mcp.json`.

Every section that reads pi files shows the pi agent directory and the full
paths of `settings.json`, `models.json`, and `mcp.json`. It also shows the
project `.pi` paths when a project is open. Reveal pi config folder selects
that directory in the file manager.

Reload pi configuration reads pi's files again. It also refreshes the detected
approval, plan, goal, computer, and browser sources. Use it after you install,
remove, or edit a pi package in a terminal.

The default provider and model fields are searchable. Open the dropdown and
type; the current label is selected, so typing replaces it and filters the
list. The model list shows only the
selected provider. When the provider is Automatic, the model popup has a
provider list on the left; select a provider there to filter the models.

Sign in in Models and providers selects a provider from the list that pi
reports. PiS runs pi's own sign-in and does not store or log the credentials.
See [Models and sign-in](/guide/models).

The Skills section puts Add skill path above the list and filters the list as
you type. The skills.sh link opens the public skills directory. The Extensions
section puts the path and package forms above their lists and has Import from other agents. Both lists have an eye icon to enable or disable a discovered item. The MCP servers section links to pi's MCP documentation.

Changes write pi's files directly. PiS writes pi's `settings.json` and
`models.json` only when you save, and it preserves fields it does not edit.
Resource toggles and import can write project `.pi` files after an explicit action.
The Open MCP servers button in the MCP servers section opens the MCP dialog; see
[MCP servers](/guide/mcp). If a trusted project sets its own startup model,
the Defaults section shows a note; the project value wins for new sessions in that project.

When pi's configuration changed since your last confirmation, a separate Pi
configuration dialog opens at launch. Review the list and click Use this
configuration.

PiS does not write pi's `auth.json` or `trust.json`. It writes a new session file for unpack, import, redact, or move to worktree; clear context uses pi's new session command. See [Sessions](/guide/sessions).

## pi executable

PiS uses a compatible installed pi. Without one, it starts the bundled copy. The bundled copy needs no separate install.

Search order:

1. The path in Settings.
2. `PATH` and common install locations:
   - `<agent-dir>/bin/pi`, default `~/.pi/agent/bin/pi`
   - `$BUN_INSTALL/bin/pi`, default `~/.bun/bin/pi`
   - Homebrew directories
   - npm, pnpm, and Volta global directories
3. The login shell `PATH`.
4. The bundled pi.

An installed pi that cannot run or has an unsupported version does not block the bundled copy.

The official pi installer puts its launcher in `<agent-dir>/bin`. That launcher adds its own Node to `PATH`. PiS uses `PI_CODING_AGENT_DIR` for `<agent-dir>` when that variable is set.

When you start PiS from Finder or a desktop launcher, PiS reads the login shell `PATH`. This lets a pi script installed by bun or npm find node. The first read can wait on a macOS permission prompt when your shell files live in iCloud or another cloud folder; PiS keeps checking, at most once a minute, and updates the status when the shell answers.

Actions:

- Enter an absolute path, then click Use path. The path becomes the only source.
- Click Check to run detection again.
- Click Use built-in to force the bundled pi. To return to automatic detection, clear the path and click Use path.

The status line shows the version and the source. A copy outside `pi >= 1.6 < 2` shows a warning and starts no session.

When a chosen path does not run, PiS shows the error for that path and does not switch to another installation.

The bundled pi updates with PiS. `pi update` does not change it.

## Approvals

The section lists every approval source on this machine, with an Active, Off, or Installed badge:

- **PiS built-in**: the Smart and Ask all policies. Selecting it forces PiS approvals on, even when another approval extension is installed.
- **Each detected approval extension** (`cc-safety-net`, `pi-permission-system`, and similar): installed and asking on its own. Selecting one turns PiS approvals off. PiS cannot switch the extension off.
- **Allow all**: turns PiS approvals off. Rules and saved grants do not run.

While PiS built-in is active, the PiS policy row chooses Smart or Ask all. Smart covers destructive shell commands, sensitive reads and writes, protected paths, out-of-workspace paths, interpreter code, and edits outside the workspace. It is a rule check, not a sandbox.

While PiS built-in is active, the Rules field accepts one rule per line:

```text
allow bash(git status*)
ask edit(src/**)
deny read(auth.json)
```

Rules apply to new sessions. The field reports a line that PiS cannot parse. See [Trust, approvals, and plan mode](/guide/approvals) for the action order and match syntax.

Saved grants from Always allow appear below the Rules field. Clear saved grants removes them for new sessions. Open sessions keep the grants they started with.

The open-documentation button beside a source opens its repository, or the PiS approvals page for the built-in source, in your browser.

See [Trust, approvals, and plan mode](/guide/approvals).

## Web access

The Web access section controls tools in new chats:

- `pis_web_fetch` and `pis_read_document` are always available. They read public HTTP(S) pages and PDF, Word, PowerPoint, Excel, and EPUB files inside the project.
- Enable web search adds `pis_web_search`. It searches DuckDuckGo and sends queries from this computer to that service.

Local and private network addresses are refused for web fetch. Web and document tools apply the same project workspace rules as other tools. Changes apply to new chats.

## Sandbox

The section lists the sandbox sources:

- **PiS sandbox**: the built-in write boundary described below.
- **Each detected sandbox extension** (`pi-sandbox`, `pi-agent-sandbox`, `pi-deltabox`): runs inside pi; PiS cannot switch it on or off.
- **No sandbox**: turns the built-in boundary off.

The PiS sandbox confines each new pi process to the project folder and extra workspace roots.

- A command that writes outside the project and extra roots fails.
- pi can still write its own configuration and sessions, the plan file, and temporary storage.
- A command cannot write to program folders that run outside the sandbox: `~/.bun/bin`, `~/.bun/install/global`, `~/go/bin`, `~/.local/bin`, package-manager bin folders, and `<pi-agent-dir>/bin`. macOS uses `/usr/bin/sandbox-exec`; Linux uses bubblewrap (`bwrap`).
- Reads, credentials, and the network stay open.
- The setting applies to new chats. An open chat keeps the boundary and roots it started with.
- A build that writes a cache outside these folders fails. Turn the sandbox off for that project.

The sandbox needs macOS with `sandbox-exec` or Linux with bubblewrap (`bwrap`). PiS shows the setting as unavailable on other systems. The sandbox is a write boundary; it does not replace approvals.

The PiS sandbox and an installed sandbox extension are independent. Enabling one does not disable the other: the extension runs inside pi, while the PiS sandbox wraps the pi process.

## Plan mode

Plan mode keeps planning read-only: it writes one plan file, then asks for approval. The section lists PiS built-in, `pi-plan-mode`, and Plannotator. An option that is not installed is disabled. The Plan button uses only the selected source; other planning extensions stay installed and keep their own commands.

The open-documentation button beside an option opens its repository, or the PiS approvals page for the built-in source, in your browser.

See [Trust, approvals, and plan mode](/guide/approvals).

## Goal

This section selects the goal source.

- **PiS built-in**: PiS keeps one objective in the session system context. You send each turn.
- **`pi-goal-x` and `pi-codex-goal`**: PiS detects these packages. Select one to change the command that the Goal button runs. The package adds its own goal loop and dashboard.
- **Off**: PiS hides the Goal button and adds no goal.

The two goal packages declare the same tools. pi does not start when both are enabled. Remove one with `pi remove` before you select a source.

The Goal button below the composer sets the objective or clears it. PiS shows the objective above the composer. The objective stays in the session until you clear it.

The document button opens the package repository, or this page for the built-in source.

![Goal source settings](/images/goal.png)

See [Composer](/guide/composer) for the Goal button.

## Prewalk

Prewalk starts a task with a strong model, then switches after the first successful edit.

- Turn on Prewalk.
- Enter a role name (for example `smol`) or a `provider/model[:thinking]` target. Empty uses `smol`.
- Click Save prewalk.

The model plans, writes a todo list, and starts the first edit. After that edit succeeds, the session uses the target model. In a session, run `/pis-prewalk off` to cancel or `/pis-prewalk restart` to arm it again.

## Advisor

The advisor is a second model that reviews the live conversation.

- Turn on Run an advisor model.
- Enter a role name or a model reference. Empty tries the `advisor` role, then `slow`.
- Choose the review time: `turn` reviews after each turn; `agent-end` reviews when the run ends.
- Set the interval in turns, from 1 or more, and optional watch text.
- Click Save advisor.

The advisor reads the last 20 messages and `<workspace>/WATCHDOG.md` when that file exists. The interval continues across separate runs. It does not edit files, and its errors do not stop the run. It sends at most two notes with `nit:`, `concern:`, or `blocker:`.

## Voice

Voice uses the browser speech engine. Support depends on the webview.

- Turn on Enable dictation and spoken replies.
- Set an optional dictation shortcut, such as `Mod+Shift+D`.
- Turn on Spell replies to read assistant replies aloud.
- Enter an optional system voice name. Empty uses the default voice.
- Click Save voice.

The composer shows a microphone button. PiS adds speech text to the end of the draft. Dictation stops when you switch chats or turn off Voice. A reply is read after it finishes.

## Compaction

Compaction controls when PiS asks pi to compact the context.

- Set a token threshold. Zero turns the threshold check off.
- Turn on Mid-turn checks to check the threshold after each tool call too.
- Click Save compaction.

Automatic compaction in pi still works. The session actions menu also has:

- Compact with focus…: compact with instructions about what to keep.
- Handoff checkpoint…: compact into a structured handoff and save it under the PiS data folder `handoffs/`.
- Drop bulk output…: run `/pis-shake` to drop large tool output, images, or thinking blocks from the active context without a model call.

## Stream rules

Stream rules watch assistant text or tool calls.

- Add a rule with a name, pattern, scope, action, and message.
- Scope is `text`, `tool`, or `tool:<name>`.
- Action is `block` or `remind`.
- A `block` rule stops the run and sends the message as the next user message. A `remind` rule adds a visible note.
- Click Save stream rules.

Patterns use JavaScript-compatible regular expressions. PiS accepts one leading `(?i)` for a case-insensitive match. Rules apply to new sessions.

## Keybindings and Vim

Settings → Keybindings changes page shortcuts.

- Each override needs a modifier (`Mod`, `Ctrl`, `Alt`) and one key, for example `Mod+Shift+K`.
- An empty field keeps the default shortcut.
- Click Save keybindings.

Turn on Vim keys in the prompt to use normal and insert modes in the composer. Press `Esc` to enter normal mode and `i` to return to insert mode. Normal mode supports `h`, `j`, `k`, `l`, arrows, `0`, `$`, `w`, `b`, `x`, `D`, `dd`, `i`, `a`, `I`, `A`, `o`, and `O`.

See [Keyboard shortcuts](/guide/shortcuts).

## Profiles

Settings → Profiles keeps separate pi agent folders.

- Select a profile to make it active.
- Type a new name and click Create to add one.
- Profile names use lowercase letters, numbers, `-`, and `_`.

A profile has its own sessions, credentials, and pi settings. Open sessions keep the profile they started with; new sessions use the active profile. The `default` profile uses pi's standard agent folder.

## Computer control

PiS has no desktop tools. A pi package adds them. This section lists the known
packages:

- `@amaster.ai/pi-computer-use`
- `@nredd/pi-computer-use`

PiS shows an Installed badge when it finds a package in pi's configuration or
its install folder. The documentation button opens the package repository.

When PiS approvals are on, a tool call that changes the screen asks first. Plan
mode blocks that call. Read-only calls, such as a window observation, run
without a prompt and stay active in plan mode.

PiS cannot switch a package off. To remove one, run `pi remove <source>` in a
terminal. Then open Settings and click Reload pi configuration.

See [Trust, approvals, and plan mode](/guide/approvals).

## Browser control

PiS has no browser tools. A pi package adds them. This section lists the known
packages:

- `@amaster.ai/pi-browser-use`
- `pi-browser-use`
- `pi-browser-use-lite`

PiS applies the same approval and plan-mode rules as for computer control.

`@amaster.ai/pi-browser-use` and `pi-browser-use` both use the `browser_` tool
prefix. Do not enable both. PiS shows a warning when it finds both.

See [Trust, approvals, and plan mode](/guide/approvals).

## Updates

The section shows the installed version and the update state.

Buttons:

- Check for updates…: open the update window and check now.
- Download update: download a new version without a restart.
- Release page: open the GitHub Releases page in your browser.

The top bar shows a Restart to update button when an update is ready. Select it
to restart PiS into the new version.

Options:

- Check for updates automatically: run a background check.
- Check every: the interval, from 30 minutes to 24 hours. The new interval
  applies after a restart.
- Download updates automatically: install a new version in the background. It
  starts at the next launch.
- Show a restart button in the top bar: show or hide the button.
- Continue the chat after a restart: reopen the active chat after PiS starts
  again.
- Do not update while a chat is running: PiS does not check, download, or
  restart until the run stops.

Updates come from public GitHub Releases. An Ed25519 key signs the update archives.

The macOS build uses an ad-hoc signature. Gatekeeper can ask again after an update.

A build that cannot update itself, such as a development build, shows a message.
Use the release page to download a new version for that build.

## Security scan

Open Security scan… from the command palette. Enter a relative file or folder, or leave Scope empty for the whole project. Select Scan.

Findings show severity, file, and line. Select Dismiss to hide one. Turn on Show dismissed to show it again. Export JSON, Export SARIF, and Export Markdown save a report.

The scan checks local risky patterns, secrets, and unsafe sinks. It stops at the file and finding limits and shows a warning. It is not a dependency audit or a full security review.

## Diagnostics

Diagnostics shows:

- App version.
- Platform and architecture.
- Data directory.
- Settings file path.
- pi path and version.
- Settings load error, if any.

Save diagnostics bundle… saves one zip file with app and pi versions, paths, redacted logs, settings, and live pi stderr tails. Logs redact common token, JWT, Authorization, bearer, credential assignment, and URL credential shapes. Diagnostics does not contain prompts, credentials, or session content.

Buttons:

- Copy report: copy the diagnostic text to the clipboard.
- Save diagnostics bundle…: save the zip file.
- Reveal data folder: open the PiS application data directory.

Check the report and bundle for private paths before you send them.

## Data directory

macOS:

```text
~/Library/Application Support/PiS/
```

Contents:

```text
settings.json           PiS settings
window-state.json       window position and size
extensions/             built-in bridge extension
```

For other systems, use the path in Diagnostics.

pi data is in the pi directory:

```text
~/.pi/agent/
```

PiS does not copy pi's sessions or credentials by default. A named profile keeps its own pi agent folder under `<data>/profiles/<name>/agent/`. PiS writes pi's `settings.json`, `models.json`, and `mcp.json` only when you save a change in the app.

PiS local state also includes:

- Drafts and the last session with the `pis:` prefix.
- These values are in WebView local storage.

## Reset settings

If settings are damaged:

1. Quit PiS.
2. Find the data directory.
3. Move the whole directory to a backup location.
4. Start PiS again.

PiS creates new default settings.

Do not delete `~/.pi/agent`. Deleting it removes pi sessions and sign-in state.

## Next

- [Keyboard shortcuts](/guide/shortcuts): see all shortcuts.
- [Data, security, and privacy](/reference/data): learn where data is stored.
- [Troubleshooting](/reference/troubleshooting): solve settings and update problems.

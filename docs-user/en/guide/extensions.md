# Extensions

PiS uses the pi extension system. pi loads extensions, and PiS displays their interface and results.

## Extension locations

Common pi locations:

```text
~/.pi/agent/extensions/     user level
<project>/.pi/extensions/   project level
```

You can also install extensions with pi package management. See the pi documentation for the install method.

A project extension triggers project trust before it loads. Load only code you have checked. Before trust, the Pi configuration dialog lists project-configured paths but does not read them.

Extensions have the same system permissions as pi. Read the source or the release notes before you install one.

## Review and add extensions

Open Settings → Agents & tools → Extensions. The section lists:

- Extension files in pi's user folder. After you trust a project, its
  extension files are listed too. pi discovers `.ts` and `.js` files and
  package directories with `index.ts`, `index.js`, or a `package.json`
  `pi.extensions` entry.
- Paths configured in `settings.json`.
- Package sources from `settings.json`.

pi's built-in extensions (`builtin:...`) are not listed as files.

You can:

- Add an extension file or folder path. PiS writes the `extensions` list in
  pi's user `settings.json`.
- Add a package source. PiS writes the `packages` list. pi installs the
  package at the next session start.
- Remove a path or package source that you configured.
- Enable or disable a discovered extension with the eye icon. PiS writes an exact `-path` exclusion or `+path` inclusion to the settings file. A project entry needs project trust.
- Show an item in the file manager.
- Import project configuration from Claude Code, Codex, or OpenCode. The button copies project skills from all three tools, commands from Claude Code and OpenCode, and MCP servers from all three tools into `.pi`. It needs a trusted project and keeps existing files and names. For package resources, use `pi config` in a terminal.

PiS does not delete extension files. Toggle a discovered extension to change whether pi loads it.

## Load extensions

pi loads extensions when a session starts.

After you change an extension, close the session and open it again. The specific load behavior depends on the extension documentation.

PiS does not keep a second extension list. Settings → Agents & tools → Extensions and Skills have **Browse packages** and **Browse skill packages**. The browser searches the npm registry. **Install** runs `pi install`, **Remove** runs `pi remove`, and **Update packages** runs `pi update`. pi changes the installed files; PiS reloads pi configuration after each action.

See [Skills](/guide/skills) for skill folders.

## Extensions with specific support

PiS has specific display code for these extension APIs. Other extensions use
the generic tool card and RPC dialog path.

| Extension | What PiS shows | Limit |
|---|---|---|
| `pi-subagents` | Agents tab and subagent cards, from `subagent` tool calls and results | The optional host component protocol is not implemented |
| `@juicesharp/rpiv-ask-user-question` | Inline question card with options and selected answers | Uses the tool's RPC fallback |
| `@juicesharp/rpiv-todo` | Plan tab reads `rpiv-todo-state` custom entries | Read-only view |
| `cc-safety-net`, `@gotgenes/pi-permission-system`, `@juicesharp/rpiv-permissions` | Detected as an existing approval guard; PiS approvals stay off by default | Their rules run inside pi and are not shown in PiS |
| `pi-sandbox`, `pi-agent-sandbox`, `pi-deltabox` | Sandbox source rows with Active, Installed, or Not installed badges; PiS approvals stay on | PiS cannot switch a package on or off |
| `pi-goal-x`, `pi-codex-goal` | Detected as goal packages; the Goal button inserts their command when selected in Settings | Their goal loop, dashboard, and controls stay inside pi |
| `@oisin-ee/pi-prewalk` | Prewalk source row; PiS turns its built-in handoff off while selected | Configure the target in `prewalk.json` inside pi |
| `pi-advisor-flow`, `@juicesharp/rpiv-advisor` | Advisor source rows; PiS turns its built-in advisor off while selected | Configure the package inside pi or with its commands |
| `pi-hermes-memory`, `pi-memory` | Memory source rows; PiS turns local memory and notes off while selected. `pi-memory` shows a not-recommended note | Configure the package inside pi; `pi-hermes-memory` is recommended |
| `pi-web-access` | Web access source row; PiS does not list it as an approval guard | Configure providers in `web-search.json` inside pi |
| `pi-powerline-footer`, `pi-rewind`, `pi-background-tasks` | Not approval guards; their tool hooks do not turn off PiS approvals | Shown through their own tools and extension UI |
| `powershell` tool | Shell card, like `bash` | Windows only |
| `pi-lens`, `pi-open-artifact`, and other tools | Generic tool cards; statuses, widgets, and dialogs from RPC | No custom `ctx.ui.custom()` components |

The two goal packages declare the same tools. pi does not start when both are enabled. Settings shows a warning. Remove one with `pi remove`.

The bundled `pis-bridge` adds only `pis-*` commands and namespaced tools:
session tree, plan mode, goals, budgets, loops, prewalk, advisor, stream rules,
compaction checks, review, named agents, memory, LSP, DAP, structural editing,
archive and SQLite reads, and approvals. It does not take a common command name.

If a selected external prewalk, advisor, or memory package stops loading, PiS
falls back to the built-in settings for that feature. Install and enable the
package in pi before you select it again.

This table lists the integrations that PiS handles by name. It is not a
compatibility guarantee for every extension version. Read the release notes
when an extension changes its RPC interface.

## Extension interface

PiS supports the interface that pi RPC provides:

| pi capability | PiS display |
|---|---|
| Tool calls and results | Tool cards |
| `select` | Inline select dialog |
| `confirm` | Inline confirm dialog |
| `input` | Inline input box |
| `editor` | Inline multiline editor |
| `notify` | Toast notification |
| `setStatus` | Status rail above the composer |
| `setWidget` | Expandable widget area when the setting is on |
| `set_editor_text` | Write to the composer |

Extension dialogs appear above the composer. They do not cover the transcript.

![Extension dialog example](/images/approval.png)

## Unsupported interface

The pi RPC mode does not support some terminal interface features:

- `ctx.ui.custom()` custom components.
- Custom editors and terminal input.
- Terminal theme switching.
- Terminal header, footer, and working message.
- `setTitle`: PiS stores the extension title, but the current interface does not display it.
- Some TUI-only features.

PiS does not fake these features. An extension must detect the runtime and provide a text or RPC fallback.

If an extension provides only `custom()`, it may have no interface in PiS. Read the extension documentation.

## Built-in bridge

PiS includes a small bridge extension that fills RPC gaps.

File location:

```text
~/Library/Application Support/PiS/extensions/pis-bridge-<version>/index.ts
```

It registers only `pis-*` names and namespaced tools:

- `/pis-navigate`: session tree navigation.
- `/pis-plan`: plan mode.
- `/pis-review`: review mode.
- `/pis-goal`: goal mode, including `budget` and `check`.
- `/pis-prewalk`: model handoff after the first edit.
- `/pis-loop`, `/pis-ratchet`, and `/pis-autoresearch`: prompt loops.
- `/pis-handoff` and `/pis-shake`: handoff checkpoint and bulk content drop.
- `review_complete`, `pis_agent`, `pis_memory_save`, `pis_memory_search`, `pis_memory_forget`, `pis_lsp_definition`, `pis_lsp_references`, `pis_lsp_rename`, `pis_lsp_diagnostics`, `pis_debug`, `pis_conflicts`, `pis_notebook`, `pis_ast_edit`, `pis_archive`, `pis_sqlite`, `pis_web_fetch`, `pis_web_search`, and `pis_read_document`.
- `pis:plan`, `pis:guard`, `pis:review`, `pis:prewalk`, `pis:advisor`, and `pis:loop`: status keys.

It does not take common names from other extensions. It will not hide an extension you installed.

PiS removes old bridge files and folders during an upgrade. Do not load an unknown bridge by hand.

## Memory

Settings → Memory turns on local memory and lists the notes. When memory is on, pinned and recent notes enter the system prompt at the start of a session.

The model can add, search, and forget notes with `pis_memory_save`, `pis_memory_search`, and `pis_memory_forget`. In Settings you can:

- Add a note with tags and an optional pin.
- Search notes.
- Pin or unpin a note.
- Edit the text and tags.
- Forget a note.

Memory is a plaintext `memory.jsonl` file in the PiS data folder. It is not encrypted and is not written to the project. Notes can contain secrets; do not save credentials there. A named agent can write memory only when an `allow` rule permits the call.

## Code intelligence

The bridge also provides language-server and debugger tools. They work only when the matching server or adapter is installed. See [Code intelligence](/guide/code).

## Extension conflicts

- When another guard extension is present, PiS turns off built-in approvals by default.
- When a planning extension is installed, Settings → Plan mode chooses whether the Plan button uses it or the built-in mode.
- Extension errors appear in the session and are not dropped.

## Tool cards

Built-in tools have dedicated cards:

- shell
- read
- edit
- write
- grep
- find
- ls
- todo
- ask_user_question
- subagent
- `review_complete`
- agent, memory, LSP, and DAP bridge tools

Other extension tools use a generic card. The generic card shows the tool name, arguments, result, and error state.

## Status and widgets

An extension can set status text.

- The status appears above the composer.
- PiS shows up to 6 status entries.
- ANSI color codes are removed.
- Widgets are off by default. You can turn them on in Settings.

Widgets use a terminal layout. They can take a lot of space.

## Extension errors

When an extension throws an error, the session shows the source and the message.

Steps:

1. Check whether the extension supports pi RPC mode.
2. Check the extension version.
3. Close the session and open it again.
4. Reproduce the problem in pi's terminal mode.

## Next

- [Trust, approvals, and plan mode](/guide/approvals): control extension tool permissions.
- [Settings](/guide/settings): turn on widgets and notifications.
- [Troubleshooting](/reference/troubleshooting): solve extension load problems.

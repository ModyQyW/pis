# Composer

The composer sends messages and selects files, models, and work modes.

![Composer and transcript](/images/chat.png)

## Send a message

With the default settings:

- Press Enter to send.
- Press Shift+Enter for a new line.

If you turn off Send on Enter:

- Press Enter for a new line.
- Press `⌘Enter` (`Ctrl+Enter` on Windows and Linux) to send.

The setting is in Settings > Text and input. The composer shows the current key hint at the bottom right.

While pi runs, Enter adds the message to the current run. The hint shows "Enter queues · Esc stops".

## Vim prompt mode

Turn on Vim keys in the prompt in Settings → Keybindings to use Vim modes in the composer.

- Press `Esc` to enter normal mode. The composer shows Normal.
- Press `i` to return to insert mode.
- Normal mode supports `h`, `j`, `k`, `l`, arrows, `0`, `$`, `w`, `b`, `x`, `D`, `dd`, `i`, `a`, `I`, `A`, `o`, and `O`.

Esc in normal mode stays in the composer and does not stop the run.

## Dictation and spoken replies

Turn on Voice in Settings to use the system speech engine through the desktop webview. Support and voices depend on the platform.

- Click the microphone button, or press the dictation shortcut, to start dictation.
- Speak the prompt. PiS adds the recognized text to the end of the draft.
- Click the button again to stop dictation. Dictation also stops when you switch chats or turn off Voice.
- When Spell replies is on, PiS reads each finished assistant reply aloud.

See [Settings](/guide/settings).

## Stop a run

A running session shows a square stop button.

- Click the stop button to stop the current run.
- Press Esc to stop. When an inline dialog is open, Esc does not stop the run.

Stop affects only the current session. Other sessions keep running.

## Drafts

Each session keeps its own draft.

- Switching sessions keeps the draft.
- Closing PiS keeps the draft in local storage.
- When a send fails, the message and attachments return to the composer.

Drafts stay on this computer. They do not enter the pi session file.

## Insert a project file

Type `@` to search project files.

1. Type `@` in the composer.
2. Type part of a file name or path.
3. Select a file in the suggestion list.

Controls:

- `↑` and `↓` move the selection.
- Enter or Tab inserts the file.
- Esc closes the suggestion list.

The composer inserts `@path`. pi reads the file with its own file tools.

The file list comes from Git. Without Git, PiS walks the project directory. It skips common build and dependency directories.

## Use pi commands

Type `/` at the start of the composer to list pi commands.

Commands come from:

- Commands registered by pi extensions.
- Prompt templates.
- Skills.

Select a command to insert `/command`. pi runs it after you send the message.

PiS also has commands that start with `pis-`, for example `/pis-plan`. The interface usually calls these commands. You do not need to type them.

## Add attachments

The composer accepts images and text files.

- Click the paperclip button, then select a file.
- Paste an image.
- Drag a file into the composer.

Limits:

| Type | Limit |
|---|---|
| Image | 10 MB per file |
| Text | 512 KB per file |
| Binary | Not supported |

Images are sent as image attachments for the message. Text is appended to the message inside a `<file>` tag. A message can contain only a file attachment; you do not need to type prompt text.

Attachments appear above the composer. Click the delete button on an attachment to remove it.

## Select a model and thinking level

The composer shows the current model.

- Click the model name to open the model picker.
- After you select a model, PiS asks pi to switch the model for the current session.
- The model sets the available thinking levels. pi provides the levels.
- The model picker also turns automatic context compaction on or off.

The model list comes from pi configuration and sign-in state. If no model is available, the composer shows a sign-in prompt.

## Context usage

The bottom right of the composer shows the context usage percentage. Click it to see the used and total token counts, an estimated split by system prompt, tools, skills, project context, and messages, the free space, and a Compact context button.

- The percentage comes from pi session statistics.
- pi can compact the context automatically near the limit.
- You can turn off automatic compaction in the model picker, or compact manually from the menu.

After compaction, the transcript shows a summary. Old messages stay on disk. pi uses the summary for the older context.

The session actions menu also has:

- Compact with focus…: enter instructions about what to keep, then compact.
- Handoff checkpoint…: compact into a structured handoff checkpoint and save it under the PiS data folder `handoffs/`.
- Drop bulk output…: drop large tool output, images, or thinking blocks from the active context without a model call. The last four messages stay unchanged.

Settings → Compaction sets a token threshold and mid-turn checks.

## Plan toggle

The Plan button below the composer switches plan mode.

In plan mode:

- pi keeps the read-only tools and allows `edit` and `write` only for the plan file. Every shell command must be a known read-only command.
- Only the plan file may be written.
- The model finishes with `plan_mode_complete`, and PiS asks before implementation starts.

Click the button again to turn plan mode off.

If you installed a planning extension, Settings → Plan mode decides whether the
button drives it or the built-in mode.

Plan mode is not a sandbox. See [Trust, approvals, and plan mode](/guide/approvals).

## Goal toggle

The Goal button sets one objective for the session.

- With PiS built-in, the objective stays in the session system context. PiS shows it above the composer. You send each turn.
- With `pi-goal-x` or `pi-codex-goal`, the button inserts the package command. The package runs the goal loop.
- With Off, the button is not shown.

Open the button to read the objective, replace it, or clear it.

For the built-in goal, you can type these commands in the composer:

- `/pis-goal budget <tokens|off>` sets a token budget. A goal with a check or budget continues after each run until it completes or pauses. At the budget, pi sends a wrap-up turn.
- `/pis-goal check <command|off>` sets a shell finish check. When the check exits 0 at the end of a run, the goal completes.
- `/pis-loop [--count N] [--max N] [--for 1h] [--until <cmd>] [--while <cmd>] <prompt>` repeats a prompt. `--count` sets the run count, and `--max` sets the cap. `/pis-loop off` stops it.
- `/pis-ratchet <gate command> [prompt]` repeats until the gate exits 0.
- `/pis-autoresearch <benchmark command> [prompt]` repeats while the numeric benchmark result improves.

## Prewalk and advisor

Prewalk switches to a cheaper model after the first successful edit. Editing the plan file does not count as the first edit. Start with the Prewalk setting or `/pis-prewalk`; stop with `/pis-prewalk off`.

An advisor can review the run and add short notes in the transcript. Turn it on in Settings → Advisor.

## Send button

The round button on the right sends the message.

The send button is disabled when:

- pi is not available or the version is not compatible.
- The session is loading.
- The composer is empty and has no attachments.

When pi is not available, the composer shows "Connect a provider to start". Sign in first.

## Next

- [Changes and files](/guide/changes): review changes from tools.
- [Models and sign-in](/guide/models): manage models and providers.
- [Keyboard shortcuts](/guide/shortcuts): see all shortcuts.

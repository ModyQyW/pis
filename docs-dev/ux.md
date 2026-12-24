# UX and visual direction

[English](ux.md) | [简体中文](ux.zh.md)

PiS is a calm, fast, native-feeling coding agent. It is not an IDE and not a chat toy.

![PiS main window](../docs-user/public/images/chat.png)

## Principles

1. The work is the interface. The transcript, tool activity, and changes dominate. Chrome recedes.
2. One primary action per state: send, stop, answer, approve, or choose.
3. State is legible without opening a menu: project, session, model, mode, run state, and pending input.
4. No surprise interruptions. Streaming does not steal scroll. Dialogs queue. Approvals stay pending. Background completions notify instead of stealing focus.
5. Fast is a feature. No spinner for a local operation. Skeletons only for real waits. Transitions under 200 ms. No layout jump while text streams.
6. Native where it counts: traffic lights, menus, shortcuts, notifications, file dialogs, Trash, and window restore. Web only where it buys richness.
7. State limits honestly. TUI-only extension UI, unsigned builds, untested platforms, and heuristics are documented.

## Layout

```text
┌───────────────┬──────────────────────────────────────────────┬───────────────┐
│ sidebar       │ top bar: project / session / run state        │ right panel   │
│  new chat     │                                              │  Changes      │
│  projects     │  transcript (centered column, max 860 px)     │  Files        │
│   sessions    │                                              │  Plan         │
│  settings     │                                              │  Agents       │
│               │  interaction dock (question/approval)         │               │
│               │  composer (model, mode, context, send)        │               │
└───────────────┴──────────────────────────────────────────────┴───────────────┘
```

- Sidebar: 280 px fixed, collapsible. A search field filters projects and chats; projects expand into their sessions as a tree.
- Right panel: 420 px fixed, collapsible. Changes first, then Files. Four tabs, Refresh, and Close fit without clipping.
- Both widths are tokens in `styles.css`. There is no drag handle; changing them means editing the token.
- Chat column: max 860 px. Code and diff can use the full column.
- Empty home: product mark, open project, new chat, recent projects, and three concrete starters. No marketing copy.
- Composer sits at the bottom on a subtle surface. It is not a large card.
- Narrow windows: the right panel becomes a sheet; the sidebar overlays.

## Visual system

Appearance has two independent choices: mode (System, Light, Dark) and palette. Eight palettes ship: Amber (default), Graphite, Teal, Ink, Rose, Olive, Plum, and Forest. Each palette has tuned light and dark values, never inverts, and stores with the other settings. Appearance uses cards with live previews. Text and input uses one card per setting and shows a font preview above the cards.

Primary actions use the near-black primary surface, not the brand color. The brand color marks identity, active state, and focus. Status colors are independent of the palette. Tool rows are compact and expand on demand; code and diffs use `--code-font-size`. Motion uses the 120/160/200 ms scale with ease-out and respects `prefers-reduced-motion`. Icons are Lucide at 11–15 px.

Tokens, palettes, type scale, shadows, and accessibility floors are in [Design system](design-system.md).

## Components

- Base UI primitives with the shadcn-style component surface.
- Button variants are primary, secondary, outline, ghost, destructive, and quiet. Button sizes are xs, sm, md, lg, icon, icon-xs, icon-sm, and icon-lg.
- Dialogs use one shared surface, header, and footer. The widths are 440, 600, 720, and 900 px. The body scrolls, and the footer stays in place.
- Fields share one control style with linked labels and a 3:1 boundary. Status pills, section labels, and keyboard keys are shared primitives, so state reads the same everywhere.
- Single-choice controls expose `aria-pressed`; inputs keep labels and placeholders distinct.
- Product surfaces stay bespoke: tool cards, diff view, approval dock, extension status rail, changes panel.
- Markdown uses Streamdown with code, math, CJK, and `streamdown-pele` Mermaid plugins. The plugins own loading and errors. App CSS imports `streamdown-pele/styles.css` and maps Pele surface, border, accent, and series tokens to the active palette.
- Prompt, approval, and settings dialogs share one visual language.
- Right panel tabs: Changes, Files, Plan, Agents. Plan is a quiet checklist with completed items struck through and the active item marked "now". It reads pi todo state.
- MCP and worktree managers are dialogs, not new top-level pages. They show source (`user` / `project`) and put destructive actions behind confirmation. The MCP dialog works without a project: it lists and edits user servers and hides the project-local option.
- Per-file revert is a hover action with a danger confirmation. It is never the default action. Hover-only action rows also appear on keyboard focus and focus within.
- Project rows keep New chat, Select chats, and Remove project hidden on desktop pointers until hover or focus. In chat selection mode, Show selecting stays beside Select all and Delete selected chats.
- Images in the transcript, composer, and tool cards set width and height attributes. Their CSS preserves aspect ratio and maximum size.

## Settings

- Settings uses a section list on the left, grouped into six categories: General, Appearance, Models, Agents & tools, Safety & sandbox, and Advanced. Category labels have an accent bar. Each section renders alone, and the surface keeps a fixed height (`min(760px, calc(100dvh - 64px))`) so the list does not move.
- Section headings use the larger title style with an info icon that explains the task and scene. Boolean settings use switches; numeric settings explain thresholds with examples. Section groups use clearer spacing and dividers.
- The search field matches section titles, setting names, and keywords in all categories in the current language and opens the first match. Category sections do not limit the search results.
- Dropdowns use the shared Base UI Select or Combobox. Combobox fields are searchable: opening selects the current label, and typing filters the list.
- When the default provider is Automatic, the model popup shows a provider rail that filters the list to one provider.
- Appearance and Notifications are separate sections; provider sign-in lives in Models and providers.
- Approval, Plan mode, Goal, Prewalk, Advisor, Memory, Web access, Sandbox, Computer control, and Browser control list each source with a badge, documentation link, and disabled unavailable rows. Prewalk, Advisor, and Memory can select an active external package; PiS disables its built-in controls and falls back to them when the package is not active. Turning Sandbox on or enabling raw extension widgets asks once. The built-in goal has a popover to set, show, or clear the objective; an active goal shows in the status rail. Details are in [Feature implementation](features.md#approvals-plan-mode-and-goals).
- Language offers Automatic, English, and Chinese. In Chinese, uncommon terms show the English name in parentheses.

## Transcript

- Messages use a readable column. User messages are muted bubbles; assistant messages are open text.
- Tool calls appear as compact single-line cards. Output is hidden until the card is expanded; diff, images, and arguments appear there too. Long output starts at a fixed height with a Show all control; Show less collapses it.
- Thinking blocks are collapsed and quiet; the title shows the approximate assistant message duration. Intermediate text that belongs to a tool step folds into the thinking row, so the last answer reads alone. A stopped run shows the stop reason.
- Question cards page one question at a time when the tool asks more than one.
- Message footers show local time. Assistant model, token, cost, and duration details appear on hover or keyboard focus.
- Diff views show aligned old and new line numbers and hunk headers. Each line gutter opens a comment editor. Comment drafts stay in the frontend store and can be appended to the composer draft.
- Compaction and branch summaries appear as separators, not messages.
- The scroll position is respected. New tokens do not pull a reader who scrolled up. A "scroll to latest" button appears when needed.
- Long sessions use TanStack Virtual. Rows measure themselves.

![Diff and changes panel](../docs-user/public/images/diff.png)

## Composer

- The composer shows the model, thinking level, plan mode, context usage, and send/stop action. Click the context percentage to open a panel with the exact used and total tokens, an estimated split by system prompt, tools, skills, project context, and messages, the free space, and a Compact context action. The percentage uses the 10 px nano badge and gains a surface and border on hover. Category values are estimates.
- Attachments and file suggestions appear above the input, not in a separate page.
- The send key follows the setting: Enter sends, or Enter adds a line and `⌘Enter` sends.
- Failed sends restore the draft and attachments.

## Interaction dock

- Approval and extension dialogs appear above the composer. They do not cover the transcript.
- The dock shows one request at a time. The rest queue.
- A request shows the tool, command or path, risk reason, and options.
- A timeout dismisses the dock; pi resolves the request on its side.

## Status and notifications

- Extension statuses appear above the composer. PiS caps them at six and strips ANSI.
- Widgets are off by default.
- Background task completion appears as a compact transcript notice with its status and error.
- Background completion sends a system notification only when PiS is not in the foreground.
- Toasts report short successes and errors. They do not replace an error banner in the session.

## Empty and error states

- The empty page explains what PiS is and offers three concrete starts.
- A missing pi shows a banner with Locate pi and Install guide.
- No model shows a banner with Connect.
- A session error shows a dismissible banner with the message.
- An exited session stays visible with its last content.

## Keyboard

- `⌘K` command palette.
- `⌘N`, `⌘O`, `⌘W`, `⌘,`.
- `⌘B` sidebar, `⌘⇧G` right panel.
- `⌘⇧T` session tree, `⌘⇧C` compact, `⌘⇧M` model.
- `Esc` stops a run when no dialog is open.

The full list is in the [user guide](https://pis.modyqyw.top/guide/shortcuts).

## Tone

- Plain and factual. No hype and no exclamation marks.
- Say what happened and what to do next.
- State limits. Do not hide an unsupported TUI feature or an unsigned build.

## Related

- [Design system](design-system.md)
- [Feature implementation](features.md)
- [Testing](testing.md)

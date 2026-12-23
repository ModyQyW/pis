# Sessions

A session is a pi session file. PiS does not keep a separate session database.

One project can have many sessions. Each open session has its own pi process and does not block the others.

## Create a session

Use one of these methods:

1. Hover a project in the sidebar and click New chat.
2. Press `⌘N` (`Ctrl+N` on Windows and Linux).
3. Select File > New chat from the menu.

Open a project first. If the project needs trust, PiS shows the trust dialog first.

After creation, the pi process starts in the background. The transcript shows "Starting pi…" until pi is ready, then shows Ready.

A new session uses the default model and pi configuration of the project. You can change the model at any time.

## Resume a session

The project tree in the sidebar shows open and recent sessions for each project. Click a project chevron to show its chats, then click a chat to resume it.

PiS first reads the pi session JSONL file and shows the history. The pi process then starts and takes over new messages.

The sidebar shows the session title and update time. A session without a title uses the first user message as the title.

## Search sessions

Use the sidebar search field to filter projects and chats in the tree. It matches project names, project paths, and chat titles.

Press `⌘K` to open the command palette, then type at least two characters.

The palette searches:

- Session titles.
- User and assistant messages in recent sessions of the current project.
- PiS commands and settings.

Results appear as rows. Click a result to open the session.

Search reads session files. It does not change them. For each session, search reads the newest 2 MB of the file.

## Pin a session

Hover a chat in the sidebar and click the pin icon. Pinned chats appear first in their project. Click the icon again to unpin the chat. PiS stores pinned paths in `session-pins.json` in the app data folder.

## Rename a session

Open the session actions menu at the top right, then select Rename session….

Enter a new name. pi saves the name. The sidebar and top bar update.

## Fork a session

Fork starts a new session from a user message.

1. Move the mouse over a user message.
2. Click Fork from here.
3. pi creates a new session and switches to it.

The original session stays on disk. You can open it again from the sidebar.

A fork keeps the content before the user message. Messages after the fork point do not enter the new session.

## Clone a branch

Clone copies the current active branch.

Open the session actions menu, then select Clone branch. pi creates a new session at the current position and switches to it.

Fork and clone differ in one way:

- Fork starts from a user message.
- Clone starts from the current active leaf and keeps the full branch.

## Session tree

The session tree shows the branches of the current session.

![Session tree](/images/session-tree.png)

Press `⌘⇧T`, or select Session tree… from the session actions menu.

The tree lists all nodes:

- User messages.
- Assistant messages.
- Compaction summaries.
- Branch summaries.
- Other pi entries.

The active node has a Current label.

Click a node to move the active leaf there. New messages continue from that node. The old branch stays on disk.

The bottom of the tree has two options:

- Summarize the branch I leave: ask pi to summarize the abandoned branch before the switch.
- Clone branch: copy the current branch without switching the original session.

## Export a session

Open the session actions menu, then select Export as HTML….

pi writes an HTML file next to the session file. PiS shows the export path.

The session must be open and the pi process must be available.

## Reveal the session file

Select Reveal session file. PiS opens the folder that contains the session file.

pi manages the session file. Do not change it by hand while pi runs.

## Close a session

Select Close session, or press `⌘W` (`Ctrl+W` on Windows and Linux).

Closing stops the pi process. It does not delete the session file. Open the session again to resume it.

## Delete a session

Single session:

1. Move the mouse over the chat row in the sidebar.
2. Click the trash icon.

You can also select Delete session… from the session actions menu.

Several sessions:

1. Move the mouse over the project in the sidebar.
2. Click the Select chats button.
3. Check the sessions to delete.
4. Click Delete.
5. Confirm the deletion.

PiS closes open sessions, then moves the session files to the system Trash.
Your project files are untouched. You can restore the files from the system
Trash. PiS has no separate undo.

## Schedule a prompt

Open the session actions menu and select Schedule prompt….

1. Type the prompt.
2. Type the due time in local `YYYY-MM-DDTHH:MM` form.
3. Click Schedule.

The session must be saved and open. PiS checks schedules every 2 seconds and sends the prompt when the session is open and idle. The dialog lists saved schedules; click Cancel to remove one. PiS stores schedules in `schedules.json` in the app data folder.

## Clear context

Open the session actions menu and select Clear context. pi starts a new pi session in the same window and workspace with an empty conversation. The old session file stays on disk.

## Copy or move a session

Open the session actions menu:

- **Pack session…** writes a `.tar.gz` archive with the session file to the location you select.
- **Redact session copy** writes a copy with known secret shapes and sensitive JSON keys replaced by `[REDACTED]`. The source session stays unchanged. The rule list cannot find every secret; review the copy before you share it.

Open the command palette (`⌘K`) for these actions:

- **Unpack session archive…** installs a PiS session archive as a new session in the open project.
- **Import session from another agent…** reads a Claude or Codex session file and creates a new pi session in the open project.
- **Archive old sessions** moves sessions older than 30 days that are not open to `<agentDir>/archive/sessions/<encoded-workspace>/` in the active pi agent folder. The newest five sessions of the project and open sessions stay in place.

PiS writes a new session file for unpack and import. It does not edit the source archive or the imported file. Move to worktree also writes a new session file for the new workspace. See [Worktrees](/guide/worktrees).

## Profiles

Settings → Profiles keeps separate pi agent folders. Each profile has its own sessions, credentials, and pi settings.

- The `default` profile uses the standard pi agent folder.
- A named profile uses `<data>/profiles/<name>/agent/`.
- Profile names use lowercase letters, numbers, `-`, and `_`.

Select a profile to make it active. New sessions use the active profile. An open session keeps the profile it started with. A new pi process uses the active profile after you switch it.

## Record and share a session

Open Live collaboration… from the command palette while a session is active.

- Record session saves the session event stream. Stop recording, then select Replay to read the saved entries. If a recording hits the 64 MB limit or fails to write, PiS saves the error with the recording and shows it in the dialog.
- Share live session opens a token-protected read-only viewer on loopback. Turn on Share on local network to let other devices on the same network open it. Stop sharing closes the viewer.

The link contains the access token. Give it only to people who may read the session.

## Multiple sessions

PiS can open multiple sessions. Each session has its own pi process.

When more than one session is open, the sidebar shows an Active sessions list. Each row shows a state: Needs input, Working, Starting pi…, Stopped, or Open. Click a row to switch to that session.

PiS can send a system notification when a background run finishes. The setting is in Settings.

If sessions are running, PiS asks before you quit. Quit and stop stops all sessions.

## Next

- [Composer](/guide/composer): send messages and use attachments.
- [Changes and files](/guide/changes): review pi changes.
- [Trust, approvals, and plan mode](/guide/approvals): control tool calls.

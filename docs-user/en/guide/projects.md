# Projects

A project is a working directory for PiS. A project is usually a Git repository, but it can be any folder.

## Open a project

Use one of these methods:

1. Click Open a project folder in the sidebar.
2. Press `⌘O` (`Ctrl+O` on Windows and Linux).
3. Select File > Open project… from the menu.

After you select a directory, PiS adds it to the project list and makes it the current project.

The project name is the directory name. PiS does not change project files and does not create its own database.

## Switch projects

Click a project in the sidebar to switch the current project.

After a switch:

- The top bar shows the new project name.
- The project tree shows sessions for the new project.
- The composer uses the new project as its working directory.

Open sessions stay open. Each session has its own pi process and working directory.

## Recent projects

The sidebar lists projects by last opened time and expands each project into its open and recent chats. PiS keeps up to 20 recent projects.

On the next launch, PiS restores the last project and the last opened session.

If the last project was moved or deleted, opening a session can fail. Open the project directory again.

## Project trust

PiS shows a trust dialog the first time you open a project with project-level pi resources.

Project-level resources include:

- `.pi/settings.json`
- `.pi/mcp.json`
- `.pi/extensions`
- `.pi/skills`
- `.pi/prompts`
- `.pi/themes`
- `.pi/SYSTEM.md`
- `.pi/APPEND_SYSTEM.md`
- `.agents/skills` in the project root or an ancestor directory

Select Trust project to let pi load these resources. Select Don't trust to let pi skip them.

PiS stores the decision per project. An open session keeps the trust state from its start. To change the trust scope, close the session and open a new one.

See [Trust, approvals, and plan mode](/guide/approvals) for the full trust dialog.

## Repository settings and extra roots

Repository settings live in `.pis/settings.json`. Open Settings → Repository settings to edit them. The table shows each effective value and its source. Select Manage roots or use Workspace roots… in the command palette to add or remove extra roots.

After you trust the project, repository sandbox, approval, root, and workflow overrides apply to new sessions. Workflow overrides cover model roles, prewalk, compaction, and stream rules, and use JSON in the Workflow overrides field. Theme, palette, language, and send-key overrides apply to the active workspace immediately. A sandboxed session keeps the roots from its start; open a new chat to apply root changes. An untrusted project does not apply repository overrides.

## Worktrees

Git worktrees let one repository have multiple checkouts.

PiS can list, create, open, and remove worktrees. You can open a worktree directory as a normal project.

See [Worktrees](/guide/worktrees) for the full use.

## Project files

PiS reads project files. It writes `.pis/settings.json` only when you save repository settings. It writes `.pi/settings.json` when you enable or disable a project resource in Pi configuration. Import from other agents copies project skills and MCP servers from Claude Code, Codex, and OpenCode, and commands from Claude Code and OpenCode, into `.pi`. PiS refuses a config folder or settings file that is a symbolic link. PiS does not change other project files.

pi can run commands and change files in the project. The result depends on the tools you allow and the approval policy.

## Next

- [Sessions](/guide/sessions): create and resume sessions.
- [Composer](/guide/composer): send messages.
- [Worktrees](/guide/worktrees): check out one repository in parallel.

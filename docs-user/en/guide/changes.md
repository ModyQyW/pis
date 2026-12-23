# Changes and files

The right panel shows project changes, files, plans, and subagent activity.

![Right panel and diff dialog](/images/diff.png)

## Open the right panel

Use one of these methods:

1. Click the button at the right of the top bar.
2. Press `⌘⇧G` (`Ctrl+Shift+G` on Windows and Linux).
3. Select View > Toggle changes panel from the menu.

The panel has four tabs: Changes, Files, Plan, and Agents.

The top of the panel shows the current Git branch and the number of commits ahead of or behind the remote.

The refresh button at the top right rereads Git status and the file list.

## Changes

The Changes tab lists changes in the working tree.

Each file shows:

- A status letter: `M` modified, `A` added, `D` deleted, `R` renamed, `C` copied, `U` untracked or conflicted. Untracked files show a green `U`; conflicts show a gray `U`.
- The file path. A renamed file also shows the old path.
- Added and deleted line counts.
- A staged marker. A blue dot means the file has staged content.

Without a Git repository, the panel shows "Not a git repository".

Without changes, the panel shows "No changes".

### View a diff

Click a file name to open the diff dialog.

- The diff compares the working tree with `HEAD`.
- It includes staged and unstaged changes.
- An untracked file appears as a full addition.
- A binary file has no text diff.

The diff shows old and new line numbers and hunk headers. Click the comment
button in a line gutter to add, edit, or delete a comment. Comment drafts stay
in app memory. PiS does not write comments to a separate file or the session
file. When you add comments to the prompt, the formatted block becomes part of
the chat draft and uses normal draft persistence.

The Send comments to prompt button in the dialog header appends pending
comments as a Markdown block to the active chat draft. The button is enabled
when the dialog has an active chat and one or more comments. Sent comments
clear after the message sends. A failed send keeps the comments.

The dialog can copy the patch. You can send the patch to other tools or save it.

The Reveal button opens the file with the default system application.

## Stage and commit

The Changes tab can compose a commit from part of the working tree.

### Stage a file or hunk

- Move the mouse over a file row and click the stage button. A staged file shows a blue dot and the button unstages it.
- PiS passes each file path to Git as a literal path. A file named `a[1].txt` does not also select `a1.txt`.
- Click the file name to open the diff. The dialog lists the unstaged hunks with checkboxes.
- Select one or more hunks, then click Stage selected. The hunks enter the index; the worktree is not changed.
- Select Discard selected to remove the hunks from the worktree and the index. PiS asks for confirmation. This cannot be undone unless the lines are stored elsewhere.
- A file with only staged changes shows a notice instead of hunk checkboxes. Unstage the file to edit its hunks.

The hunk controls use `git apply`. A patch that does not apply exactly is rejected; PiS does not guess.

### Commit

Click Commit above the file list. The dialog has two modes:

- Commit staged changes commits the real index.
- Commit selected files builds a temporary index from HEAD plus the checked files. Staged or unstaged work you do not select stays where it is.

Enter a message, choose the files if needed, and click Commit. The dialog shows the new commit hash. If nothing is staged, the staged mode is disabled.

PiS does not record which lines the agent wrote. Select the hunks yourself when a commit must contain only part of the agent's work.

## Review a change

Click Review in the Changes toolbar, or open Source control and click Review diff on a pull request.

The review dialog chooses the target:

- Working tree: all tracked changes against HEAD, plus new files.
- One commit: a SHA, branch, or tag. HEAD reviews the latest commit.
- Changes since a branch: the commits after the base branch, up to HEAD.

A pull request review uses the diff that `gh` or `glab` prints for that request.

While review mode is on, the session reads code and reports findings. It cannot edit files. A finding names a path, a line, a severity, a priority, a confidence, a title, and a body. The bridge drops known noise paths. Review cards show the priority and confidence, and you can hide low-confidence findings. The run ends with a verdict: approve, comment, or request changes. PiS shows the findings and the verdict in the transcript, then turns review mode off so you can act on the result.

A large diff is cut at a line boundary and marked truncated. Review the cut scope before you treat the verdict as complete. PiS does not post the findings to the forge.

## Source control

Click Pull requests in the Changes toolbar. The dialog uses the signed-in `gh` or `glab` CLI. PiS stores no token and reads no credential file.

The dialog lists pull or merge requests or issues with their state. Select an item to see its title, number, author, branches, body, and checks. A pull request also shows its diff actions.

Available actions:

- Open: open the item in the browser.
- Check out: check out the PR/MR branch in the workspace.
- Review diff: start a review of the PR/MR diff in the current chat.
- New pull request: create a PR/MR with a title, body, base branch, and draft state.
- Edit: change the title or body of the selected PR/MR.
- Refresh: read the list and checks again.

The dialog reads 30 items. Use the CLI for a larger list, labels, assignees, comments, or CI reruns.

## Revert a file

Move the mouse over a file row, then click the revert button on the right. PiS passes the path as a literal path, so a revert changes only the selected file.

PiS shows a confirmation dialog. After you confirm:

- The file returns to the `HEAD` content.
- Staged and unstaged changes are discarded.
- PiS has no undo.

An untracked file has no `HEAD` version and cannot be reverted.

A renamed file is one change with two paths. Reverting it restores both: the old path comes back and the new path is removed. Content written after the rename is discarded.

Revert only files you have checked. Revert changes the working tree directly.

## Checkpoints

A checkpoint saves the tracked working tree state in an annotated Git tag. It does not change `HEAD`, the index, or the working tree.

1. Open the session actions menu and select Checkpoints….
2. Enter an optional label and click Save checkpoint.
3. To compare, click Diff on a checkpoint. The diff shows changes from the checkpoint to the current working tree.
4. To restore, click Restore and confirm. PiS restores tracked files to the checkpoint and overwrites uncommitted changes to tracked files.

Untracked files stay in the workspace. The list shows checkpoints for the current session. A clean working tree saves the `HEAD` commit.

Select the checkpoint source in [Settings](/guide/settings). When you select `pi-rewind` or a detected package, the Checkpoints action runs its `/rewind` command instead.

## Files

The Files tab lists project files.

- The search box at the top filters by path.
- Click a file to open a read-only preview.

The preview shows file content. Text files can be copied.

- Text files are limited to 512 KB; a larger file is truncated.
- Images, audio, and video display inline up to 25 MB.
- PDF files show extracted text when `pdftotext` is available. A PDF with no text layer shows a notice that it may be scanned.
- Office files (`.docx`, `.xlsx`, `.pptx`) show extracted text.
- An archive lists its entries; click a text member to read it.
- A SQLite database lists its tables and sample rows. The file opens read-only.
- Other binary files show only their size.
- The Open button opens the file with the default system application.

To read a web page, open the command palette (`⌘K`) and select **Preview web page…**. Enter an `http` or `https` URL. PiS fetches public addresses only and shows the title and text. It refuses loopback and private network addresses.

The file list comes from Git. Without Git, PiS walks the project directory and skips common build and dependency directories.

The list shows up to 300 files. Use the search box to narrow a large project.

## Plan

The Plan tab shows the pi todo list.

- A completed step has a check mark.
- The current step is highlighted and has a Current label.
- The tab shows the completed count and total count.

The plan comes from pi todo state. PiS reads it and does not change it.

## Agents

The Agents tab opens named agent runs. A run is a child pi session with its own instructions, tools, and model. It can work in parallel with the current chat and with other runs.

The dialog has two views:

- Runs: start a run, select one, read its output, steer it, or stop it.
- Definitions: create or edit a name, instructions, tool list, model, thinking level, and enabled state.

A run can start its own agents through the `pis_agent` bridge tool. Child sessions have approvals off because they have no approval dialog. Start them only on work you trust.

The tab also lists subagent tool calls from pi and other extensions. The older Agents tab cards and the named runs share this surface.

See [Agents](/guide/agents) for the full workflow.

## Refresh timing

The right panel refreshes automatically when:

- You switch sessions.
- The session produces a new message.
- The run state changes.
- You click the refresh button.

Git commands run on this computer. The first read can be slow in a large repository.

## Next

- [Agents](/guide/agents): run named child agents.
- [Trust, approvals, and plan mode](/guide/approvals): control change permissions.
- [Worktrees](/guide/worktrees): work in parallel directories.
- [Troubleshooting](/reference/troubleshooting): solve Git and file problems.

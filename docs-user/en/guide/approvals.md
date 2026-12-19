# Trust, approvals, and plan mode

Three features control different scopes:

| Feature | Scope |
|---|---|
| Project trust | Whether project-level pi resources load |
| Approval | Whether one tool call runs |
| Plan mode | Whether the current session can change files |

None of them replaces system isolation.

## Project trust

pi can load project-level resources. These resources can contain executable code:

- `.pi/settings.json`
- `.pis/settings.json`
- `.pis/dap.json`
- `.pi/mcp.json`
- `.pi/extensions`
- `.pi/skills`
- `.pi/prompts`
- `.pi/themes`
- `.pi/SYSTEM.md`
- `.pi/APPEND_SYSTEM.md`
- `.agents/skills` in the project root or an ancestor directory

PiS shows a trust dialog the first time you open a project with these resources.

![Project trust dialog](/images/trust.png)

The dialog lists the detected resources. Check the paths and content, then select:

- Trust project: pi loads these resources.
- Don't trust: pi skips them.

PiS reads pi's trust record but does not write to it. PiS stores its own decision in its settings. If the project gets a new trust-requiring resource, PiS asks again before it starts a session. A project `sessionDir` is used only after you trust the project; untrusted projects list sessions from the user and standard pi directories.

An open session keeps the trust state from its start. After you change trust, close the session and open it again.

Trust only a project you have checked. Extensions and skills can change model behavior. Extensions can also run code.

## Approval

An approval decides whether one tool call runs.

PiS has three policies:

| Policy | Behavior |
|---|---|
| Smart | Ask before destructive commands, sensitive files, and operations outside the workspace |
| Ask all | Ask for every tool call that needs approval |
| Allow all | Do not show built-in approvals |

### What Smart checks

Smart checks these cases unless a rule decides first:

- Destructive shell commands, for example recursive deletion (`rm -r`, `rm -R`, `rm --recursive`), forced or mirror pushes, pushes that delete a remote branch, `git clean --force`, `git restore .`, `git checkout .`, branch and stash deletion, system changes, and package installs in short or long form (`npm i`, `npm ci`, `npx`).
- Paths outside the workspace in shell commands, edits, writes, and searches, including absolute paths, `../` paths, and `$HOME` paths. Smart does not ask before reading an ordinary file outside the project.
- Sensitive files, for example `.env`, SSH private keys, npm and PyPI credentials, and `auth.json`. A name is checked with or without a path, so `cat id_rsa` asks too.
- Edits or writes to files outside the workspace.
- Reads of a sensitive file, or of agent configuration such as SSH, cloud credentials, and pi's agent folder, including `models.json` that holds provider API keys.
- Writes to protected paths, for example `.git`, `.pi`, `.agents`, `.claude`, `.codex`, and shell startup files.
- Searches that start outside the workspace.
- Extension tools whose names look like tools that change files.
- Calls from a detected computer-control or browser-control package that change
  the screen or a browser.
- Inline interpreter code (`python3 -c`, `node -e`, `sh -c`), script files, shell command substitution, destructive `find` and `fd` actions, and writes outside the workspace through a redirect or `tee`. A redirect matches with or without a space before `>`.

Smart uses heuristics. It does not parse every shell construct, and an approved script can write files. Use a container, a VM, a restricted user, or pi's own isolation when you need a hard boundary.

### Approval dialog

![Approval dialog](/images/approval.png)

The dialog shows:

- The tool name.
- The command or file path.
- The reason for the approval.
- Three options.

Options:

| Option | Result |
|---|---|
| Allow once | Allow this call |
| Allow for this session | Do not ask again for the same operation in this session |
| Always allow | Save this tool and command or path for new sessions |
| Deny | Block the call and return the result to the model |

PiS does not auto-deny. The request waits until you choose. Always allow is offered for Smart and Ask all prompts. An ask rule does not offer it.

### Rules

Rules add explicit decisions. Settings → Approvals holds one rule per line.

```text
allow bash(git status*)
ask edit(src/**)
deny read(auth.json)
```

A rule has an action, a tool, and an optional match:

- `allow`: run without a policy prompt. A deny rule still wins.
- `ask`: always ask. Only Allow once and Deny are offered.
- `deny`: block the call and return the reason to the model.

PiS checks rules in this order: deny, ask, allow. The first action that matches decides. Rules run before Smart and Ask all, so an allow rule can skip a Smart prompt.

- A rule without a match covers the whole tool. `allow *` covers every tool.
- A shell match is a glob on the full command. `*` matches any text.
- A path match is a glob. `*` matches inside one path segment. `**` matches across segments. A pattern without a slash matches the file name. `~` is the home folder. A relative path starts at the project. A path match ignores letter case.
- PiS stores actions and tool names in lowercase. The bridge matches them without regard to case.
- Rules apply to new sessions. They apply only while PiS approvals are on. Allow all and another approval extension turn them off.

A rule is a match, not a sandbox. A rule can name a tool that PiS does not know, but a match works only for shell tools and file tools.

### Saved grants

Always allow saves one tool and one command or path. PiS stores the grant in its application data folder. The grant applies to new sessions. Settings → Approvals lists the saved grants and can clear them.

A saved grant is exact. A different command or path asks again. An explicit deny or ask rule still wins over a saved grant.

### Other guard extensions

PiS detects other extensions that react to tool calls, and treats two kinds differently.

| Kind | Packages | Effect on PiS approvals |
|---|---|---|
| Approval | `cc-safety-net`, `@gotgenes/pi-permission-system`, `@juicesharp/rpiv-permissions` | Off by default; the other extension asks |
| Sandbox | `pi-sandbox`, `pi-agent-sandbox`, `pi-deltabox` | Stay on; a sandbox limits reach, it does not decide |

Packages such as `pi-web-access`, `pi-powerline-footer`, `pi-rewind`, and
`pi-background-tasks` are not approval guards. PiS ignores their tool hooks
when it looks for approval extensions.

An approval extension can replace PiS's prompts. PiS turns its own approvals off by default when it detects one, so the other extension asks. Settings → Approvals selects one source. Choosing PiS built-in forces PiS approvals on even when an approval extension is installed; the other extension stays active and can ask again for the same call. PiS never disables or edits the other package. Rules and saved grants belong to PiS; when another approval extension takes over, PiS rules do not run.

A sandbox restricts what a command may read, write, or reach on the network. A command that stays inside the project still runs, so PiS approvals remain useful for destructive commands.

PiS also has its own write boundary in Settings → Sandbox. It keeps a command inside the project folder. Read [Settings](/guide/settings) before you turn it on.

Detection never disables or edits the other package. It reads pi's `settings.json` and the installed package list, and matches the package name, so a pinned version and a scoped fork are found too.

### Desktop and browser packages

PiS also detects computer-control and browser-control packages. These packages
add tools that read or change a desktop or a browser.

- Smart approvals ask before a call that changes the screen or a browser.
- A read-only call, such as a window or page observation, runs without a prompt.
- Plan mode blocks a changing call and keeps the read-only calls active.

The package adds the tools. PiS adds only these guard rules. Settings lists the
known packages and shows which one is installed.

Settings → Computer control and Settings → Browser control have Allow switches.
When a switch is off, PiS removes that control's tools from new sessions and
blocks every call with that control's tool prefix or known tool name in new
chats. The package stays installed. PiS cannot switch an installed package off;
remove it with `pi remove`.

## Plan mode

Plan mode switches the session to read-only exploration and ends only when you
approve the finished plan.

![Plan mode](/images/plan.png)

To turn it on:

1. Click Plan below the composer.
2. The button shows Planning while plan mode is on.

Plan mode:

- Keeps read-only tools active and keeps `edit` and `write` for the plan file.
  Other file edits are blocked. Read-only observation tools from a
  computer-control or browser-control package stay active.
- Allows exactly one writable file: the plan file, stored in PiS's own data folder.
- Runs a shell command only when every part of it is a known read-only command.
  Pipes between read-only commands are allowed; an interpreter, a downloader, a
  redirect, or an unknown binary is refused.
- Blocks `git` subcommands that change the repository, such as `commit`, `push`,
  `checkout`, and `stash`.
- Limits `pis_debug` to stack and variable reads. Other debugger actions are
  blocked.
- Asks the model to keep the plan in the plan file and to finish with the
  `plan_mode_complete` tool.

When the plan is complete, PiS opens **Review the plan**. You can:

- Edit the plan text.
- Add comments for the implementation.
- Choose an implementation model, or keep the current model.
- Choose the implementation context: Keep context uses the planning chat, Compact context compacts it first, and Fresh session starts a new chat with only the plan.
- Select Refine plan to send the edited plan and required comments back to the planning chat. Plan mode stays on.

Choose Implement plan to leave plan mode, apply the selected model, and send
the plan and comments in the selected context. Choose Cancel to keep planning
read-only.

Closing plan mode restores the original tool set. PiS stores plan mode in the
session and restores it when you open the session again.

### Limits of plan mode

Plan mode is a workflow guard, not a security boundary.

The shell check reads the command text. An approved read-only command can still
write caches or build output, and a project can define hooks that run during
`npm test` or `go build`.

Use a read-only file system, a container, or a restricted account when you need
strict read-only behaviour.

### Choosing the plan implementation

PiS ships its own plan mode. If you installed a planning extension, open
Settings → Plan mode and choose which one the Plan button uses:

- **PiS built-in**: the mode described above.
- **Plannotator** (`@plannotator/pi-extension`): the Plan button inserts
  `/plannotator-plan-mode`.
- **pi-plan-mode** (`@narumitw/pi-plan-mode`): the Plan button inserts its own
  `/plan` command.
- **Disable plan mode**: PiS hides the Plan button and adds no planning mode.

Only the chosen implementation runs from the Plan button. Other installed
extensions stay loaded and keep their own commands. PiS never disables or edits
a package you installed.

## Markdown images

Markdown images in a session load directly, including `http(s)` URLs.

Model output or an imported session can reference a remote image. Loading the image makes a network request. It can reveal your IP address and can reach services on this computer.

Links still open only after a click. The renderer blocks `data:` and `file:` images.

This behavior is intentional. See ADR-019 in the repository. Use a sandbox when you need a strict network boundary.

## Next

- [Models and sign-in](/guide/models): sign in to a provider.
- [Settings](/guide/settings): change the approval policy and notifications.
- [Troubleshooting](/reference/troubleshooting): solve trust and approval problems.

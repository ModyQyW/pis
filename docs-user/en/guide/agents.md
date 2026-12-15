# Agents

A named agent is a child pi session with its own instructions, tool list, and model. PiS can run several agents in parallel while the main chat keeps working.

## Open agents

Use one of these methods:

1. Open the right panel, then select the Agents tab.
2. Click the Agents button in the Changes toolbar.

The dialog has two views.

## Runs

The Runs view starts and watches agents.

1. Select an agent.
2. Enter the task.
3. Click Start agent.

The run appears in the list. Select it to read its output and status. The status is running, complete, error, or stopped.

While a run is active:

- Steer sends a message to the child session as it works.
- Stop ends the run.
- Refresh reads the run list again.

A run starts in the current project folder. It has the same file access as pi. It does not open a second project or a second window. The agent endpoint takes the folder from the parent session; a child cannot select another folder. When a run settles, PiS closes its pi process. The output stays in the run list.

## Definitions

The Definitions view creates and edits agents. Each definition has:

| Field | Meaning |
|---|---|
| Name | Display name. Required. |
| ID | Stable id for tools and records. Generated from the name when empty. |
| Instructions | Extra text appended to the child system prompt. |
| Tools | Comma-separated pi tool names. Empty inherits pi's defaults. |
| Provider and model | The model for this agent. Empty inherits the session model. |
| Thinking | Thinking level. Default uses pi's choice. |
| Enabled | Whether the agent appears in the run picker. |

Save agent writes the definition to the PiS data folder. It does not change pi settings. Delete removes the definition; existing runs can stay in the list.

## Nested agents

The bridge exposes `pis_agent` to every child session. An agent can therefore start its own agent with the same definitions and endpoint.

A nested run appears in the same list and has the same controls. The default depth is bounded by the app; a child cannot start an unbounded chain.

## Approval limit

A child session has no approval dialog. PiS starts it with approvals off, because a prompt could not reach you. The agent can run shell commands, edit files, and use tools that the parent would ask about.

Start named agents only on work you trust. If you need per-call approval, run the task in the main chat or set the parent policy so the work does not need an agent.

## Vibe mode

Open Vibe team… from the command palette. Enter a prompt and select 2 to 8 workers. Each worker is a persistent pi session in the workspace. When all workers finish, a review session compares their outputs. Send a follow-up to one worker or stop the team.

Vibe workers run with approvals off, like child agents. Use Vibe mode only for work you trust. Workers can edit the same workspace files at the same time.

## Data

Definitions are in `agents.json` in the PiS data folder. A run is a normal pi session under pi's session folder; PiS keeps its live status and output in memory until the app quits. Run data is not sent to a provider except as part of the child prompt.

The agent control endpoint listens on a random loopback port. A random token is passed to the parent pi process in its environment. Other programs cannot use the endpoint without the token.

## Next

- [Changes and files](/guide/changes): review, stage, and commit agent work.
- [Trust, approvals, and plan mode](/guide/approvals): control the main session.
- [Data, security, and privacy](/reference/data): where the run records live.

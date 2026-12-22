# Ranchr

Ranchr is a Herdr App layout for keeping track of coding agents across local
and remote machines. See who needs an answer, pick up finished turns for
review, and jump to the right terminal.

![Pi reviewing CSV import tests, with other agents grouped under Web app and Docs in the sidebar.](../../../../docs/assets/ranchr-pi.png)

## Get started

1. [Install the Herdr package](../../../../docs/app.md#install). Stow `bin` too
   for the built-in Todo source.
2. Press `Ctrl+Shift+L` to cycle to Ranchr, or run
   `herdr-app do layout.switch '{"name":"ranchr"}'`.
3. Expand a space in the sidebar and click an agent to focus its terminal.

## Triage agents

Open **Board** from the tab bar to see agents by lane. Use **This space** or
**All** to set its scope. Click an agent to return to its terminal.

![The same Web app and Docs agents on the Board, grouped by lane instead of by space.](../../../../docs/assets/ranchr-board.png)

| Lane | What it means |
| --- | --- |
| **Needs you** | The agent can't continue until you answer. |
| **Review** | The agent finished a turn. A filled diamond means you haven't looked yet; an outline means you've looked but haven't made a decision. |
| **Running** | Agents at work or waiting for their first turn. |
| **Parked** | You've set the work aside. |
| **Done** | You've accepted the work, not just seen the agent finish. |

Ranchr fills the first three lanes automatically. To **Park**, mark **Done**,
or **Reopen**, click the status mark or right-click the card. A new turn
normally clears your decision. A blocked agent takes precedence.

## Find your agents

- **Switch spaces:** Click a space name. Its chevron shows or hides agents
  without switching spaces.
- **Narrow the sidebar:** Filter by machine or use the toolbar pin to show
  only pinned agents. The Board and space badges stay unchanged.
- **Reconnect:** If a machine says **Need login**, click the key icon and
  complete the prompt in the **SSH login** tab.

<img src="../../../../docs/assets/ranchr-sidebar.png" width="290" alt="Sidebar close-up with Reading list spaces on two machines and a remote agent marked Needs you.">

## Keep the work beside the terminal

- **Files** and **Changes** open in the side panel from the tab bar.
- **Todo** reads the shown repository's `todo/TODO.md` by default. Use
  **Details** for the full checklist and notes, or **Work item** for the linked
  record. Todo doesn't edit the checklist.

## Reference

- [Ranchr configuration and source API](../../../../docs/ranchr-reference.md): agent titles, custom lanes, Todo and board sources, and mod troubleshooting.
- [Jira board setup](../../../../docs/ranchr-jira.md): bring Jira Cloud issues into the Board.

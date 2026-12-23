# Ranchr configuration and source API

Start with the [Ranchr README](../.config/herdr-app/mods/ranchr/README.md) if you want to use the layout as shipped.

- [Configuration files](#configuration-files)
- [Agent titles and lanes](#agent-titles-and-lanes)
- [Card sources for Todo](#card-sources)
- [Board sources](#board-sources), including [Jira setup](ranchr-jira.md)
- [Sidebar and Board behavior](#sidebar-and-board-behavior)
- [Editing and troubleshooting](#editing-and-troubleshooting)

## Configuration files

| File in `~/.config/herdr-app/` | Purpose |
| --- | --- |
| `ranchr.json` | [Shared defaults](../.config/herdr-app/ranchr.json), installed by Stow. |
| `ranchr.local.json` | Local overrides. Keep work systems and account details here, outside Git. |

Entries in `sources` and `boards` merge by `id`. Set `"enabled": false` on an entry to turn it off. A valid local `board` list replaces the shared lane list. `agent` is the command run by **Start agent** (the default is `["claude"]`). Ranchr rereads the config every 30 seconds.

## Agent titles and lanes

### Titles

| Agent | Core terminal label | Override |
| --- | --- | --- |
| Pi | `pi.title`, published by `herdr-jd.ts` | `/summary <text>`; `/summary clear` removes it. |
| Antigravity | `antigravity.title`, published by `herdr-summary` | `/rename <text>` |

Both labels contain JSON with a `title` field and don't expire. Missing or invalid values show **Awaiting summary**. Other agents use their session titles.

After updating the Pi bridge, run `/reload` in existing Pi sessions to publish their stored titles without regenerating them. The label survives Pi's exit; a new or resumed session replaces it or clears it if it has no title.

### Lane settings

Copy the `board` array from the [shared defaults](../.config/herdr-app/ranchr.json) into `ranchr.local.json` to customize it. The list order applies to the sidebar and the Board.

| Lane field | Meaning |
| --- | --- |
| `id` | Required. What the label stores. |
| `label` | The lane's name. |
| `auto` | Herdr statuses this lane collects, one or a list: `working`, `blocked` (needs you), `new` (idle, never given a turn), `finished` (done or idle, with no call of yours). A lane without `auto` is yours: agents get there only from a button or a label. |
| `action` | The button that puts an agent in a lane of yours, such as "Park". Defaults to the label. |
| `icon` | An SVG in this folder, without `.svg`, that marks the lane's cards and header. On a `finished` lane, `<icon>-unseen.svg` marks a turn you haven't seen. |
| `strip` | Draw the lane as a narrow column of one-line rows. |
| `sticky` | Keep agents moved here after they start another turn. |
| `tone` | The mark's color: `blocked`, `working`, `done`, `idle`, `accent`, `muted` or `dim`. |

### Terminal labels

`cardfile.lane` and `cardfile.turn` record your decision on the Core terminal. The names stayed the same when Card File became Ranchr. The decision survives restarts and works on remote terminals. It normally clears when the turn advances; a blocked agent takes precedence when a blocked lane is configured.

```sh
hc label t3 cardfile.lane=done cardfile.turn=6   # until turn 7 starts
hc label t3 cardfile.lane=parked cardfile.turn=  # until changed
hc label t3 cardfile.lane= cardfile.turn=        # reopen
```

A worker can mark itself Done after handing back its result. An agent working directly with a person should leave its lane alone unless asked. Use Parked only when the person asks.

```sh
t=$HC_TERMINAL_ID
hc label "$t" cardfile.lane=done cardfile.turn="$(hc get "$t" | jq .turn)"
```

## Card sources

A card source is a command that prints JSON for the **Todo** panel. This entry runs the built-in helper in the shown space's folder:

```json
{
  "sources": [
    { "id": "todo", "label": "Todo", "run": ["~/bin/ranchr-todo"], "where": "space", "every": 60 }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `id` | Required. Unique source ID. |
| `run` | Required. Program and arguments. A leading `~/` expands to your home folder. |
| `label` | Section name unless the program returns a `title`. |
| `where` | `"space"` (default): run in the shown space's working folder and refresh when it changes. `"home"`: run in your home folder. |
| `every` | Refresh interval in seconds (default 120, minimum 15). Use **↻** to refresh now. |
| `timeout` | Timeout in seconds (default 20, range 1–120). |
| `max` | Maximum cards to display (default 50). |

### Program input

Ranchr sets `RANCHR_SOURCE` (source ID), `RANCHR_SPACE` (space name), and `RANCHR_FOLDER` (working folder). The program runs on the local machine, even when the space is remote.

### JSON output

```json
{
  "title": "Todo · Dotfiles",
  "empty": "Nothing open.",
  "cards": [
    {
      "id": "PROJ-123",
      "title": "Fix the login redirect",
      "lines": ["Next: reproduce on staging", "context: medium"],
      "tag": "P2",
      "tone": "accent",
      "progress": [3, 8],
      "url": "https://example.atlassian.net/browse/PROJ-123",
      "file": "/abs/path/to/work/README.md",
      "task": "Fix the login redirect described in PROJ-123"
    }
  ]
}
```

Only `cards` and each card's `title` are required. If the program fails, Ranchr keeps its last cards and shows the last line of the error above them.

| Card field | Meaning |
| --- | --- |
| `id` | Stable id, so the card keeps its place between refreshes. |
| `title` | Wraps in Todo cards and the details header. |
| `lines` | Up to three lines. The first may wrap to two. |
| `tag` | A short chip before the title: a priority, a ticket key. |
| `tone` | Colors the tag and the line under the title: `blocked`, `working`, `done`, `idle`, `accent` or `muted`. |
| `progress` | `[done, total]`, drawn as a small bar. |
| `markdown` | Optional full item body. Clicking the card or **Details** opens it in a scrollable, read-only dialog. |
| `index` | Optional source TODO path; adds **Open TODO file** to details. |
| `links` | Optional `[{ "label", "file" }]` work-record links, shown as **Open work item** actions in details. |
| `file` | Opens as Markdown when no inline body is provided; **Work item** opens it directly from the card. |
| `url` | Clicking opens this link only when there is no `markdown` or `file`. Otherwise **Link** opens it from the card or details. |
| `task` | Adds **Start agent**, which opens a tab in the shown space running `agent` with this as its first message. |

### Built-in Todo source

`ranchr-todo` includes the whole inline item, with nested checkboxes, completed
steps and supporting notes. It supplies explicit work-record actions for Markdown
links on the parent or its children, resolved relative to the TODO index. The
preview still shows only the next open step and progress. This view does not edit
checkboxes or task files.

## Board sources

A board source supplies lanes and cards to **Board**. Add an entry to `boards`; the Board header then lets you switch between **Agents** and the source.

```json
{
  "boards": [
    { "id": "issues", "label": "Issues", "run": ["~/.local/bin/my-board"], "every": 120, "timeout": 60 }
  ]
}
```

Board sources use the same program settings and environment as [card sources](#card-sources), with three differences:

- The working directory defaults to home. Use `"where": "space"` for the shown space's folder.
- The minimum refresh interval is 30 seconds. The default card limit is 500.
- If the program supplies `views` as `[{ "id", "label" }]`, Ranchr shows a view switch and passes the selected ID as `RANCHR_VIEW` when fetching the board.

### Commands and responses

| Invocation | Response |
| --- | --- |
| `my-board` | JSON with `lanes`, `cards`, and optional `views`, `view`, `title`, `empty`, and `show`. |
| `my-board moves <card id>` | `{ "lanes": ["lane-id"] }`: destinations allowed for this card. |
| `my-board move <card id> <lane id>` | Any valid JSON on success, such as `{}`. Exit nonzero and put the reason on the last error line to reject the move. |

A lane has `id`, `label`, `tone`, and an optional `note` below its name. A board card adds `lane` (the lane ID) and `meta` (a footer line) to the card source fields. Its `tag` appears in the footer.

**Move** shows only destinations returned by `moves`. Ranchr refreshes the board after a move.

### Card details and editing

Return `"show": true` in the board response to open cards in a drawer. Ranchr restores the open drawer after a reload. Successful comment, title, and description commands must print valid JSON, such as `{}`.

| Capability | Invocation | Contract |
| --- | --- | --- |
| Details | `my-board show <card id>` | Return the card fields plus `fields` (`[{ "label", "value" }]`), `markdown` (the body), and `lanes` (`[{ "id", "label" }]`, to name available moves). |
| Comments | `my-board comment <card id> <text>` | Enable with `"comment": true` in the detail response. **Post** or Cmd+Enter submits; Enter inserts a line break. On failure, Ranchr keeps the draft and shows the error. |
| Title | `my-board title <card id> <text>` | Enable with `"edit": true`. The pencil opens an editor; **Save** or Enter commits, **Cancel** or Esc discards. |
| Description | `my-board describe <card id> <text> <was>` | With editing enabled, return `description` as editable Markdown. Compare `<was>` with the current description to reject stale edits. Use `descriptionNote` for limitations such as formatting loss. |

The drawer can refresh the card, open its `url`, or open it in its own tab. A card with `task` offers **Start an agent on this**.

## Sidebar and Board behavior

- Spaces start collapsed and remember their expansion state. The bulk fold buttons apply to shown machines without switching panes.
- Drag spaces to reorder them on the same machine. Right-click a space or press `Shift+F10` to rename it.
- The machine **+** starts a new space. Manage connections in **Settings → Machines**. The machine picker shows all machines by default and groups spaces under machine headings when more than one machine is selected.
- Hover over a space row or Tab to its **Add to space** button to reveal the row **+**. Choose **New tab**, **Split right**, or **Split down**, then choose **Terminal** or an installed agent. A split targets a pane in the tab selected in that space when the menu opened. The agent list and launch commands come from Herdr's program settings for the target machine.
- Pins sort first in their space or Board lane. Review sorts longest-waiting first after pins. Hover over a title to see reported activity and running helpers; Parked and Done omit those details.
- `agent.next` and `agent.prev` follow visible cards, then cards in collapsed spaces, then filtered-out cards.
- Open a card, switch tabs or panes in the current space, or press the Board's **×** to return to terminals. Switching spaces keeps the Board open.

## Editing and troubleshooting

### Reload the mod

Herdr may keep the old code when you edit the checkout behind a Stow symlink. Touch the symlink, then switch away from Ranchr and back if needed.

```sh
touch -h ~/.config/herdr-app/mods/ranchr/main.js
herdr-app check ~/.config/herdr-app/mods/ranchr
```

Use **Copy error** for sidebar render errors Ranchr catches. For errors Herdr shows itself, run `herdr-app status`. Check error details for local paths before sharing them.

The mod keeps its JavaScript in one file because Herdr refuses imports that resolve outside the mod folder through Stow symlinks.

### Tab bar attribution

`ranchr-tabs` adapts the [Herdr App v0.1.20 tab bar](https://github.com/herdrdev/herdr-app/blob/v0.1.20/defaults/mods/tabs/main.js) and only affects layouts that use it. See the [Apache-2.0 license](licenses/herdr-app-LICENSE).

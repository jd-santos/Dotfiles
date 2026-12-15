# My Pi setup

[Pi](https://pi.dev) is the terminal coding agent. This is the config I use on top of it: a custom prompt and footer, a permission gate, automatic formatting, code navigation, web research, and bounded subagent runs.

The files are managed with GNU Stow. Shared defaults live here; account details and machine-specific settings stay local.

## What I change from stock Pi

| Change | Why I use it |
| --- | --- |
| **A more useful prompt** | Directory, branch, permission mode, model, and thinking level stay next to the input. The footer shows context (with the auto-compact point marked), cost, Codex allowance, and a short session summary, and opens the shelf: a drawer of session detail below the editor. Each prompt gets a timestamped rule, each finished run a one-line receipt, and the spinner shows live generation speed. |
| **Permission controls** | Routine inspection and edits inside the working directory don't interrupt me. Other operations get a confirmation prompt, with one-time or session-scoped approval. `/readonly` blocks changes. |
| **Formatting after edits** | Prettier, Ruff, gofmt, or gdformat runs after Pi writes a supported file. |
| **Code navigation and diagnostics** | Pi Lens adds symbol search, module outlines, AST search, and LSP checks so the agent can inspect code without reading whole files. |
| **Context-aware work sizing** | The agent gets a capacity advisory at each prompt. It starts wrapping up at 50%; a separate extension requests compaction after a turn reaches 80%. |
| **Delegation with Pi or Herdr** | Use native Pi subagents for bounded work that reports back to the parent, or named Herdr tabs and panes for work you want to steer or take over. [How to choose](docs/reference.md#choosing-between-pi-and-herdr) |
| **Research and delivery workflows** | Parallel supplies web tools and longer research jobs. Shared skills handle planning, task tracking, reviews, and shipping; `/ship` is the entry point for delivery. |

## Demo session

![Pi with staged reading-list code, review notes, prompt borders, and session telemetry.](docs/assets/pi-demo.png)

*Pi 1.6.1, cropped from a live Herdr capture. Content and test results are dummy
data, not a real implementation or validation run. The demo loads the tracked
prompt, footer, and shelf extensions without MCP or provider-usage lookups.*

## The prompt

![Recreation of the Pi prompt: directory, Git branch, and permission mode above the input; model and thinking below it; context, Codex allowance, output, cost, and the shelf button on the first footer row, and the session summary under them.](docs/assets/prompt.svg)

*Recreation in Catppuccin Mocha, not a live screenshot. Paths, task text, and usage values are examples.*

The top border answers **where am I working, on which branch, and with what permissions?** The bottom border answers **which model is running, and how much thinking is enabled?** The footer keeps session telemetry separate from both.

- `/shell details` adds input and cache totals, rule counts, and completed usage scans. `/shell compact` hides that extra detail. The choice survives reload and resume.
- Context turns yellow at 50% and red at 80%, and a `┃` marks the 80% point where automatic compaction runs. An unavailable reading is labeled, not treated as zero.
- Both prompt borders take the accent colour while a run is in progress.
- A rule labelled with the send time (`── 14:32 ────`) sits above each prompt, and each finished run ends with a dim receipt: `✓ 42s · 3.1k out · 61 t/s · $0.210 · ctx 31%`. Both are session entries the model never sees.
- Model and thinking colors indicate rough expense tiers, not live prices.
- The footer holds two rows (three with `/shell details`). On narrow terminals its fields drop instead of wrapping: the cache timer first, then output tokens, Codex limits, running agents, cost, and the shelf button. Long paths shorten before the current directory. Diagnostic and subagent widgets sit below the input without separating it from its borders.
- On `openai-codex` models the footer shows Codex allowance as `5h 12%  7d 34%`, yellow at 50% and red at 80%, refreshed at most every five minutes after a turn. A toast appears once when a window reaches 80%.

## The shelf

`shelf ▸` at the right of the footer opens a drawer below the editor; `/shelf` and `Option+s` do the same, and the footer button reads `shelf ▾` while it is open. Clicking anywhere else on the footer's first row also opens it. The drawer stays open or closed across reload and resume. It uses at most 40% of the terminal's height, capped at 12 rows, and leaves eight rows for the rest of the shell.

At 110 columns and wider, sections form two columns. Shorter screens show compact headline figures instead of mostly headings and overflow notices; spare rows show up to two preview lines per section.

Use `/shelf details` for full detail, or `/shelf cache` to go directly to a section. `/shelf details <section-id>` also works, including ids named `open`, `close`, or `details`. Left/right or Tab switches sections; up/down, Page Up/Down, and Home/End scroll. Esc returns to the editor. In fullscreen, clicking an overview section opens it, and the detail view supports wheel scrolling. Wide detail views include a clickable section list.

The overview previews these sections; their complete bodies remain available in the detail view:

| Section | Shows |
| --- | --- |
| Agents | Running subagents, then finished ones with cost |
| Last turn | Model, time, output, speed, cost, and context at the end of the last run |
| Context | The context meter, tokens used, window, and how much room is left before automatic compaction |
| Cache | Prompt-cache reuse and the warm/cold countdown |
| Usage | Session input, output, cache read and write, cost, and model-issued tool calls by tool |
| Limits | Codex allowance bars with reset times (on `openai-codex` models) |

Any extension can add a section through `lib/shelf.ts`. [Shelf reference](docs/reference.md#shelf)

Catppuccin Mocha is the default. Latte, Frappé, Macchiato, Dracula, and the quieter `quiet-ink` palette are available through `/settings`. [Shell details](docs/reference.md#footer) · [Read previews and command hints](docs/reference.md#ui-read-preview-and-slash-shortcuts)

## Read long replies in Herdr

Press **Cmd+R** in a local Pi pane on macOS to open the latest reply without
resizing your panes. Use the toolbar to copy the Markdown or move the reply
into a split or tab. Use `/reader off` to disable automatic opening for the
current session.

![A floating Pi reply over Ranchr, with icons for Copy Markdown, Open in Pane, Open in Tab, and Close.](../herdr/docs/assets/pi-reply-float.png)

*Herdr App 0.1.21 with the Ranchr layout and staged terminal and reply text.*

[Setup and split view](../herdr/docs/app.md#markdown-reader) · [Reader reference](docs/reference.md#herdr-markdown-reader)

## The permission gate

![Permission gate recreation with local hotkeys for allow once, session YOLO, deny, and More options, plus a narrower session-scope picker.](docs/assets/permission-gate.svg)

*Recreation with an example command. The second panel shows More options → Allow for this session. Icons and spacing vary by terminal.*

The default isn't “ask before everything.” Writes and edits inside the working directory and recognized inspection commands can run without a prompt. That includes plain Git status and diff checks using either system or Homebrew Git. Pi's shared instructions keep inspection separate from Git changes and remote operations, so the checks don't get pulled into an approval prompt.

At a TUI permission prompt, `a` allows once, `y` enables YOLO for this session, `d` denies once, and `m` opens More options. Selecting YOLO is the confirmation, with no second dialog. `v` toggles the full bash command and `n` adds a note. Arrow keys and Enter also work, with Allow once selected by default; Esc denies once. These hotkeys apply only while the permission prompt is open.

More options keeps narrower session allow/block rules available, with just the relevant directory instead of a parent-directory ladder. Canceling a scope picker returns to the main prompt without approving anything. Rules reset between sessions. Run `/reload` to load the updated gate.

| Command | Effect |
| --- | --- |
| `/readonly` | Toggle read-only mode: block writes and edits, restrict bash to safe inspection |
| `/yolo` | Toggle auto-approval for ordinary operations |
| `/rules` | Show session rules |
| `/reset-rules` | Clear rules and return to default mode |

Recognized inspection can reference system directories without a prompt, including `ls /opt/homebrew/lib` and `git -C /private/tmp/example status`. In YOLO, a system path in a Bash argument does not by itself trigger approval. Direct `write` and `edit` calls still check protected paths; a successful standalone `mktemp -d` call registers a session-owned scratch directory for those tools. Other temporary paths aren't automatically trusted; scratch scope rejects symlink escapes and resets with `/reset-rules` or a fresh extension instance.

Sensitive Bash reads stay blocked. The gate still asks for one-time confirmation for recognized high-risk commands, including deletion, permission changes, and direct `ssh`, `scp`, and `sftp` calls. So do `git reset --hard`, non-dry-run `git clean`, force pushes (including `--force-with-lease` and `+` refspecs), and remote deletion or mirror pushes. Normal pushes remain ordinary operations. Permission prompts can also trigger a desktop notification where supported.

This is a consent layer, **not a sandbox**. Extensions and child Pi processes run with my user permissions. The shell scanner isn't a complete parser. [Rules, command handling, and notification support](docs/reference.md#permission-gate)

## What the components are for

### Local extensions

These live in [`.pi/agent/extensions/`](.pi/agent/extensions/). The UI extensions own the layout; other extensions publish status into it.

| Component | Job |
| --- | --- |
| `ui-read-and-shortcuts.ts` + `footer.ts` | Prompt borders, five-line read previews, shortcut hints, telemetry, and terminal title. Shared layout helpers live in `lib/shell-layout.ts`. |
| `shelf.ts` | The shelf drawer and its Last turn, Context, and Usage sections; the section contract is `lib/shelf.ts` |
| `codex-limits.ts` | Codex allowance in the footer, the shelf's Limits section, and the 80% toast |
| `cache-tracker.ts` | Prompt-cache reuse, warm/cold state, rewrites with their likely cause, and cost against uncached, per model, in the footer and the shelf's Cache section. Rules live in `lib/cache-rules.ts`. |
| `subagent-shelf.ts` | The shelf's Agents section: running subagents with their task and elapsed time, then the session's finished count and cost |
| `permission-gate.ts` | Tool approval, session rules, read-only/yolo modes, and permission notifications |
| `format-on-save.ts` | Format successful writes and edits; formatter failures don't stop the session |
| `context-planner.ts` + `auto-compact.ts` | Prompt-time capacity guidance and model-aware, end-of-turn compaction |
| `conversation-summary.ts` | Short footer summary, session name, and Herdr title; `/summary` can override it |
| `tps-tracker.ts` | Live generation speed in the working spinner and an end-of-run receipt in the transcript |
| `usage.ts` | `/usage` for deduplicated Pi, child-agent, and Codex CLI usage plus Codex subscription allowance. The allowance lookup is shared with `codex-limits.ts` through `lib/codex-allowance.ts`. |
| `lg.ts` | Scripted Git change summaries, without asking the model to count lines |
| `btw.ts` | Side questions in an isolated overlay, with full context or `--last [N]`, direct send, and visible usage |
| `herdr-jd.ts` | Generated short titles for Herdr App's Ranchr via non-expiring Core terminal labels, plus the legacy TUI metadata transport. Run `/reload` in existing Pi sessions to restore stored titles. The separate `herdr-agent-state.ts` integration is generated locally by `scripts/setup-herdr`. |
| `herdr-markdown-reader.ts` | Read long replies in a floating Herdr App reader, or open Markdown in a split |
| `promptfoo-export.ts` | Export the active conversation branch as a promptfoo evaluation starter |
| `wakeup.ts` | Lets the agent wait for CI, reviews, or a timer without blocking: a wakeup starts a new turn when it fires. `/ship` uses it to watch a PR until it lands. |

`/usage` keeps transcript content local. It looks up pricing at `models.dev` and queries the local Codex app-server for subscription allowance; neither request sends transcript content. [Extension reference](docs/reference.md#format-on-save)

### Installed packages and MCP

Packages are listed in [`.pi/agent/settings.base.json`](.pi/agent/settings.base.json). MCP connects Pi to external tools; its tracked defaults are in [`.pi/agent/mcp.base.json`](.pi/agent/mcp.base.json).

| Component | Job |
| --- | --- |
| `pi-lens` | Code intelligence: ranked search, source outlines, AST operations, and LSP diagnostics |
| `pi-subagents` | Child Pi sessions, role-based models, worktree isolation, and FleetView |
| `@parallel-web/pi-extension` | Web search, page extraction, and research answers with sources |
| Svelte MCP | Svelte development tools via `npx -y @sveltejs/mcp` |
| Xcode MCP | Apple development tools via `xcrun mcpbridge` |
| Parallel Task MCP | Longer research and batch enrichment jobs; the Pi-specific `parallel-task-research` skill guides tool choice |

`pi-subagents` is pinned to `0.78.0`, which fixes background startup on Pi hosts that no longer ship `chord` and keeps Pi's host-provided `typebox` package as a peer dependency. Runs default to fresh context, with up to three parallel children and six launches per run tree. There is no cumulative launch limit per parent session. Scheduling and automatic missions are disabled. Substantial implementations get separate correctness and design reviews. Concurrent writers use separate Git worktrees.

The bundled researcher role requires `pi-web-access`, which isn't installed here. Web research uses the parent session's Parallel tools instead. [Subagent models and limits](docs/reference.md#subagents) · [MCP configuration](docs/reference.md#mcp)

### Instructions, skills, and prompts

These are different layers, not interchangeable names for extensions:

- **[AGENTS.md](.pi/agent/AGENTS.md)** is always-loaded policy: secret protection, task tracking, context limits, review requirements, and delivery safeguards.
- **Skills** are on-demand workflows. Shared skills come from [jd-santos/Skills](https://github.com/jd-santos/Skills), pinned as the `agents/.agents` submodule and installed at `~/.agents/skills`. Pi-specific skills live in [`.pi/agent/skills/`](.pi/agent/skills/).
- **Prompt templates** are slash-command entry points. [`/ship`](.pi/agent/prompts/ship.md) loads the shared shipping skill to review, commit, and push or open a PR. Direct pushes to `main` always need confirmation; branch/worktree cleanup needs separate authorization.

Planning uses the shared `work-routing` skill when a route is useful, not a separate planning command. Project-specific work worth keeping goes into the project's existing task queue; exploratory questions don't create tasks. [Planning policy](docs/reference.md#planning-and-task-records) · [Shipping workflow](docs/reference.md#ship-prompt)

## Commands I use

The permission commands are listed above. These are the other everyday entry points:

| Command | Use |
| --- | --- |
| `/model`, `Ctrl+P`, `/scoped-models` | Full model picker, cycle the shortlist, or change the shortlist |
| `/shell [compact\|details]` | Toggle or select footer detail |
| `/summary [text\|clear]` | Show, set, or clear the session summary |
| `/btw [--last [N]] question` | Ask a side question without steering the main agent; bare `--last` selects one exchange |
| `/read [path]` | Read the latest reply or a local Markdown file in a [Herdr App split](docs/reference.md#herdr-markdown-reader) |
| `/reader [on\|off]` | Open or focus the [floating reply reader](docs/reference.md#herdr-markdown-reader); `on` and `off` control automatic opening. `Cmd+R` on macOS (`Ctrl+Alt+R` elsewhere) opens or focuses it. `Esc` closes it while focused. Toolbar icons copy the Markdown or open the reply in a pane or tab. |
| `/lg [--staged\|--all]` | Unstaged + untracked changes by default; optionally staged or all changes against `HEAD` |
| `/shelf [open\|close]`, `Option+s` | Open or close the shelf; `/costs` also opens it |
| `/shelf details [section-id]`, `/shelf <section-id>` | Scrollable detail; for example `/shelf cache` or `/shelf agents` |
| `/usage` | Cross-session usage report |
| `/subagents-fleet` | Inspect, steer, or stop child runs. Select a running or queued background child and choose **View** for a read-only Herdr App pane. |
| `/subagents-doctor`, `/subagents-models [agent]` | Check the runtime or role-to-model mapping |
| `/promptfoo-export [name]` | Export an evaluation starter |
| `/ship [instructions]` | Review and deliver ready work, then watch the PR until it is merged or closed |
| `/wakeups [cancel [id]]` | List pending wakeups, or cancel one or all of them |
| `/reload` | Reload extensions, prompts, skills, and MCP configuration |

Type `/btw` to see its hint below the prompt. Add your question and press Enter to send it directly to the current model in a separate request. The main agent keeps working; Esc cancels only the side request. Full-context cache reuse is best effort, not a promised discount. API calls have conservative estimate budgets; Codex subscription quota impact remains unknown and is explicitly disclosed. [Scope, cost safeguards, and limitations](docs/reference.md#side-questions)

## Install and configure

With Pi and GNU Stow installed, run from the Dotfiles root:

```bash
cd ~/Dotfiles
stow pi
merge-settings
./scripts/setup-agent-skills
pi mcp list
```

Formatters need to be on `PATH`. Xcode MCP needs Xcode; Svelte MCP needs `npx`. Provider login and API access are configured locally, not in this repository.

| Files | Role |
| --- | --- |
| `.pi/agent/settings.base.json` + local `~/.pi/agent/settings.local.json` | Shared defaults plus machine-specific settings |
| `.pi/agent/mcp.base.json` + local `~/.pi/agent/mcp.local.json` | Shared MCP servers plus private/local overrides under `mcpServers` |
| `~/.pi/agent/settings.json` + `~/.pi/agent/mcp.json` | Generated files Pi reads. Don't edit them directly. |
| `.config/mcp/mcp.json` | Generic config for other clients. Pi doesn't read it. |

Run `merge-settings` after pulling changes, editing settings or MCP inputs, or updating Pi packages. Shared settings take precedence over stale local copies; put intentional machine-specific replacements under `localOverrides` in `settings.local.json`. A shortlist saved with `/scoped-models` keeps its selections and order. The merge updates only model IDs that have a tracked replacement. If a stowed base-file link is missing, the script uses the repo copy. It also patches installed manifests that still list Pi's host-provided `typebox` under `dependencies`, and applies the pinned `pi-subagents` FleetView patch for Herdr App.

Restart Pi for changes to launch-time environment or package versions; `/reload` handles extension changes. Lens's diagnostics widget is hidden by the tracked `.pi-lens/config.json`; `/lens-widget-toggle` shows it for the current session without disabling Lens tools. If it still appears after a restart, check that `~/.pi-lens/config.json` links to the tracked config. Pi's Stow ignore rules exclude other Lens runtime files from individual deployment.

The shared default is `openai-codex/gpt-6.2-sol` with medium thinking. Astra (`openai-codex/gpt-6.3-astra`) is also in the shortlist. OpenAI models use Codex, not OpenRouter. `Ctrl+P` cycles the configured shortlist. In `/model`, use `Tab` to switch between the shortlist and the full catalog. A resumed session can restore its old model: use `/new` or `pi --no-session` to start with the configured default. [Model list and wrapper behavior](docs/reference.md#settings)

The `~/bin/pi` wrapper keeps keys already in the environment and gives 1Password up to two seconds per OpenRouter or Parallel `op://` reference. If a key is unavailable, including when a compatible `timeout` is missing, the wrapper warns and launches Pi anyway. Keep `~/bin` ahead of Homebrew on `PATH` so child launches use it too. On macOS inside Herdr, it enables 1Password desktop prompts when `OP_BIOMETRIC_UNLOCK_ENABLED` is unset; an explicit value takes precedence. Restart Pi to pick up changes. Local settings, generated config, auth, sessions, run history (`run-history.jsonl`), and helper scripts are ignored by Git. Keep private server URLs and account information out of tracked files. [MCP overrides and verification](docs/reference.md#mcp)

## Keeping this page current

When a feature changes, update its description, commands, and any affected visual here. The [prompt recreation](docs/assets/prompt.svg) and [permission-flow recreation](docs/assets/permission-gate.svg) are editable SVGs with dummy data. Check layout and wording against the current extensions and theme; don't imply they're live screenshots.

Real screenshots are welcome if they're captured from a demo session and checked for private paths, account details, internal URLs, and conversation content before adding them to this public repo. Give each image a useful text description.

Keep the overview here and detailed behavior in [docs/reference.md](docs/reference.md). The [`add-pi-feature` skill](../agents/.agents/skills/add-pi-feature/SKILL.md) includes the documentation and visual maintenance checklist.

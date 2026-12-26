# Changelog

Notable changes to this dotfiles repository are recorded here, following [Keep a Changelog](https://keepachangelog.com/).

## Unreleased

### Added

- Let Pi load OpenRouter and Parallel keys from the macOS login Keychain without falling back to 1Password. Add an opt-in mode to defer OpenRouter lookup until Pi needs the key.
- Add an `antigravity` Stow package bringing Pi-inspired UI and guardrails to Antigravity CLI: a 2-row Catppuccin Mocha ANSI `statusline.mjs` footer (path, branch, model, 80%-marked context bar, transcript cache hit %, subagents, cost, and rolling summary), `herdr-summary` (detached rolling title/summary worker publishing `antigravity.title` to Herdr Core for Ranchr and updating `/resume` while respecting `/rename`), `turn-ux` (user-only previous-turn receipts, timestamped rules, and 50%/80% context-planning advisories), `format-on-save`, `safety-gate`, global `AGENTS.md` rules, and `settings.base.json` / `mcp_config.base.json` merged by `merge-settings`.
- Reconnect to a machine from Ranchr's sidebar. The key button opens a local **SSH login** tab when the machine needs login.
- Add a **+** to Ranchr space rows for opening a shell or starting an installed agent in a new tab or split pane.
- Select **View** in Pi's FleetView to open a background subagent's live status and recent transcript in a read-only Herdr App pane.
- Open Pi's latest reply or a local Markdown file in a proportional-font Herdr App pane with `/read [path]`. In Ranchr, Cmd-click a recognized local Markdown link to open the same reader.
- Read long Pi replies in a floating Herdr App reader without resizing your panes. Use `/reader` or Cmd+R on macOS to open it manually. Toolbar icons copy the full Markdown or move the displayed reply into a pane or tab, where you can select excerpts.

- Add a Ranchr layout for Herdr App: expandable spaces with agent cards; a framed drawer to the right of the terminals with Files, Changes and Todo tabs, plus a Todo button in the tab bar; and a warm gray theme with a blush accent. Todo cards come from card sources, small programs that print JSON, listed in `ranchr.json` with machine-only sources such as Jira in an untracked `ranchr.local.json`. `ranchr-todo` turns the shown repo's `todo/TODO.md` into cards with priority, next step, progress and a Start agent action.
- Add a board to the Ranchr layout: **Board** in the tab bar shows agents in lanes by your call on each, in place of the terminals. Needs you and Review fill themselves; **Park** and **Done** on a card put it in Parked or Done, and **Reopen** takes the call back; running agents sit in a narrow strip before Done. Your call holds while the agent keeps working and lapses when it starts another turn; only a blocked agent overrides it. A call is a label on the agent's terminal, so it survives restarts and an agent can set its own. Sidebar cards sort the same way, with a diamond for Review (filled for a turn you haven't seen), a bookmark for Parked and a check for Done; click a card's mark, or right-click the card, to change your call from a small menu. Agent cards no longer show how long the agent has been in its state. Lanes are configured in `ranchr.json`.
- Let the Ranchr board show other boards too: a board source is a program that prints lanes and cards and can move a card, listed under `boards` in `ranchr.json` or `ranchr.local.json`. The board's header switches between Agents and each source.
- Open a board source's card in a drawer on the Ranchr board, with its fields, the lanes it can move to and its description and comments as markdown; a button opens the same view as a tab.
- Comment on a board source's card from its drawer or tab: a text box under the card posts with Cmd+Enter or **Post**. Pencils beside the title and the description edit them in place.
- Add `ranchr-jira`, a Jira Cloud board source for Ranchr: it calls Jira's REST API directly with an API token read from an environment variable, the macOS keychain or 1Password, and turns a project into lanes and Mine and Team views. Moves follow the project's workflow, lanes can be limited to the issue's assignee, and comments and descriptions are converted between markdown and Jira's document format.

- Track Herdr App and Core in separate Stow packages: Dracula, silent alerts, 120% app zoom, and documented Core defaults, while retaining app-native shortcuts and the legacy TUI config. Bootstrap uses file-level symlinks to keep runtime state outside the checkout. Herdr App settings merge tracked defaults with app-saved settings and explicit local overrides; `merge-settings --herdr-app-only` safely migrates the previous settings symlink without touching other tools.

- Add Cargo and other rustup tools to `PATH` in zsh when `~/.cargo/env` exists.

- Open a side chat in Pi with `/btw`, or send a question directly with `/btw [--last [N]] question`. Ask follow-ups in the tinted overlay without interrupting the main agent. Press Ctrl+S to save the side chat as a separate local session, then open it with `/resume`. Side requests retain the API budget checks and usage receipts.

- Add a Stow-managed Herdr config with a tmux-like backtick prefix and Dracula theme.
- Add a portable Herdr setup with a committed manifest plus `scripts/setup-herdr` and `scripts/bootstrap` to reproduce integrations and plugins.
- Add a lazy-loaded Atlassian MCP server for optional local use through an
  `atlassian-mcp` wrapper on `PATH`, and document the existing Xcode MCP server.
- Add a Parallel Task server to Pi's native MCP configuration and a skill for
  approved research and data enrichment.
- Add Go binaries to `PATH` in zsh when Go is installed.
- Track cmux terminal config as a `cmux` stow package.
- Add the `shellfish` Claude Code mod and a local `dotfiles-mods` plugin marketplace under the `claude` stow package. The band above the prompt shows workspace, model, effort, a context bar coloured by category, rate-limit gauges, and estimated API cost; each turn's closing line becomes a receipt; the shelf pane shows subagents, context, turn, limit, and prompt-cache figures with a one-hour cache countdown and an opt-in `/keepalive` that re-reads the cache before it lapses; a per-turn usage log lands in `~/.claude/shellfish/`.
- Track shared Claude Code settings in `claude/.claude/settings.base.json`, which `merge-settings` merges into the machine-local `~/.claude/settings.json`: no commit or PR attribution, and the `dotfiles-mods` marketplace with `shellfish` enabled.
- Add Claude Code keybindings: `Shift+Tab` cycles effort, `Option+m` cycles permission mode, and `Option+.` / `Option+,` cycle a model shortlist, all for the current session only.
- Add the Pi shelf, a drawer below the editor toggled by `/shelf`, `Option+s`, or the footer's `shelf ▸` button, with Last turn, Context, Usage, and Codex Limits sections and a contract in `lib/shelf.ts` that other extensions use to add their own. Its open state survives reload and resume, and it takes at most 40% of the terminal's height.
- Show Codex subscription allowance in the Pi footer (`5h 12%  7d 34%`, yellow at 50% and red at 80%) while an `openai-codex` model is active, refreshed at most every five minutes after a turn, with a one-time toast when a window reaches 80%.
- Add a Pi cache tracker: the footer shows prompt-cache reuse and a warm/cold countdown (`cache 92% warm 3:12`), and the shelf's Cache section breaks down reuse, rewrites with their likely cause, input cost against uncached, and Pi's cache-warmer runs per model. Rules come from Pi's model data plus a small sourced table in `lib/cache-rules.ts`; unknown lifetimes show idle time instead of a guess.
- Add an Agents section to the Pi shelf that lists running subagents with their task, tokens, and elapsed time, and sums finished agents' count and cost for the session.
- Add a `herdr-jd` Pi bridge that publishes a conversation short title to the Herdr Agent sidebar, generated in the same summary model call.

### Changed

- Start interactive Pi and local native Pi subagents in YOLO for ordinary operations. Press Option+A on macOS or Alt+A elsewhere to switch the interactive session to Ask. Sensitive-access blocks and high-risk confirmations still apply.
- Update Pi's OpenRouter shortlist to DeepSeek V4.1 Flash 1214, Qwen4 35B A3B, and Kimi K3.1 Pro. DeepSeek Flash 1214 also handles conversation summaries and subagents without a role-specific model. Run `merge-settings` to update saved shortlists without changing their order or thinking levels. GPT-6.2 Sol remains the startup default.
- Pi and Antigravity now prefer GitHub Issues and one Project per repository for new tracking. Existing Markdown and external trackers stay in place.

- Replace GPT-6.2 Astra with GPT-6.3 Astra in Pi's Codex model shortlist. The default remains GPT-6.2 Sol.
- Group Ranchr's Files, Changes, Todo, and Board actions apart from the scrolling tabs. Show those actions as icons with hover labels.
- Narrow Ranchr's default sidebar. Keep agent titles full width, move activity to hover, and hide tab and turn counters. Align space names on the left, move chevrons to the right, and separate machines with a thin accent line.
- Rename the Card File mod, layout, theme, and source helpers to Ranchr. See the [upgrade steps](herdr/docs/app.md#ranchr-layout) for local config and custom sources.
- Keep Pi's conversation titles in Herdr App after Pi exits. A replacement session publishes its own title or clears the old one if it has none.
- Replace Ranchr's separate Spaces and Agents lists with one sidebar. Expand or collapse agents per space or in bulk, and use the toolbar pin to show only pinned agents. Space rows keep their attention counts even when agent cards are hidden. Machines appear as headings when several are shown, and spaces can still be reordered within each machine. Card titles wrap across the full width, with the agent icon and controls in the footer.
- In Pi's YOLO mode, a system path in a Bash argument no longer triggers approval by itself. Local Herdr jobs can use a system-path working directory without stopping. Direct protected edits and recognized high-risk commands still require approval.
- Have Pi recommend visible Herdr sessions for work you may want to steer and native subagents for bounded jobs that report back automatically. New visible workers launched by Pi use task-and-role names such as `auth-review` in Herdr and in messages.
- Update Pi's Codex subscription routes to GPT-6.2 Sol and Astra and GPT-6.1 Terra, including the default and Sol subagent assignments. Keep GPT-6 Luna, thinking levels, and non-OpenAI routes unchanged.
- Consolidate Herdr App, Core, and legacy TUI configuration into the `herdr` Stow package. Unstow `herdr-app` and `herdr-core` before updating an existing checkout, then restow `herdr` with `--no-folding`; home-directory config paths stay the same.
- Preserve OpenCode and cmux under `archive/` with restore instructions, and exclude them from bootstrap and the default install lists.
- Explain how Pi, Herdr Ranchr, Neovim, fzf, and shared settings fit together in the README, with Claude Code as the primary work agent. Add live Pi and Herdr screenshots with staged demo content.

- Let Pi inspect protected system paths without unnecessary approval prompts. In YOLO, successful standalone `mktemp -d` calls establish bounded scratch scope for ordinary writes and edits, with symlink-escape checks and no blanket trust of temporary directories.
- Wrap Ranchr Todo titles and footer actions, and add read-only details with the full inline checklist, notes, source TODO access, and links to parent and child work records.

- Make the Pi shelf adapt to terminal width and height: two columns on wide screens, compact figures on short ones, and scrollable section detail through `/shelf details` or `/shelf <section-id>`. Hidden body lines remain reachable without expanding the drawer over the transcript.
- Give Pi permission prompts local hotkeys for allow once, session YOLO, deny once, More options, full-command viewing, and notes. Allow once remains the default, YOLO needs an explicit selection, and risky operations still require one-time approval. Narrower session rules move under More options with one relevant directory instead of parent/grandparent choices; canceling a scope picker no longer approves the pending operation.
- Allow explicitly requested local Pi session-log analysis while keeping raw
  session content private and run history out of Git.
- Hold the Pi footer at a fixed height: on narrow terminals its fields drop (cache timer, then output tokens, limits, agents, cost, and the shelf button) instead of wrapping onto more rows, and plugin statuses share the summary row, collapsing to `+n` when they do not fit.
- Replace Pi's `/costs` widget with the shelf's Usage section, which adds cache reads and writes and counts tool calls from the session branch so the counts survive reload. `/costs` now opens the shelf. The Codex allowance lookup moves from `usage.ts` to the shared `lib/codex-allowance.ts`.
- Bring a few `shellfish` ideas to the Pi prompt: the context meter marks the 80% automatic compaction point with `┃`, both prompt borders take the accent colour while a run is in progress, each prompt gets a rule labelled with its send time, and each finished run ends with a one-line receipt (`✓ 42s · 3.1k out · 61 t/s · $0.210 · ctx 31%`) instead of a speed notification. Live generation speed moves from the footer into the working spinner, so the footer holds still while a response streams.
- Redesign the `shellfish` band: row 1 carries the session summary after the branch; row 2 labels each group (`ctx`, `cost`, `cache`), shows the 5-hour and 7-day rate limits as percentages instead of one-cell gauges, and separates groups with dim dividers. The shelf asks for a 52-column dock instead of half the screen. Running subagents get a row each under the band until they finish, and the shelf's Agents section is always present with a running count in its header. The permission-mode label now reads Claude Code's own footer mode indicator instead of a classic hook field that never arrived, so it no longer sits at `?`. The band's `shelf` button and `/shelf` toggle the shelf instead of only opening it. The context bar refreshes its categories when the conversation compacts, and falls back to a plain meter while a stale breakdown disagrees with the live percent.
- Give the `shellfish` mod's interface more structure: a rule now tops the band with the session summary set into it, turning the accent colour while a turn runs, so row 1 holds just the directory and branch (`Dotfiles on fix/footer`). Each prompt you type gets a rule above it labelled with the time you sent it. Shelf sections open with ruled headings that carry their headline figure at the right, the title takes the accent colour, the keep-warm control is a standard button instead of an inverse block, and a dotted rule sets off the log path, with a `🐚 shellfish 🐟 a Claude mod by JD Santos` sign-off under it.
- Make the `shellfish` band and shelf hold their shape when the Claude desktop app, VS Code, or mobile resizes. Off the terminal, bars are coloured boxes sized by `flexGrow`, rules are clipped runs that end at the window edge, band row 2 wraps instead of dropping figures, and hover cards sit on a solid fill; the terminal draws as before. On every surface, the shelf's Turns section is a table of the last five turns (time, output, cost, context, and tokens written to cache, with rewrites and their cause in yellow) instead of unlabelled charts, the cache section reports `Rewrites n of m turns`, and the empty Agents hint moves into a hover card on the heading.
- Alias `cat` to `bat` only when `bat` is installed. On a machine without it, every `cat` failed with "command not found: bat", which broke scripts and agent sessions.
- Slim `AGENTS.md` from 122 to about 40 lines, keeping only rules an agent would
  otherwise get wrong and merging the duplicated secrets guidance.
- Point Pi feature guidance at the `pi` stow package and drop the stale repo-local
  `.pi/` README row.
- Bump the skills submodule for modernized authoring skills, spec-compliant
  frontmatter, and the collection's move to Apache-2.0.
- Restructure the Pi README around setup differences and component roles, with editable prompt and permission-flow illustrations.
- Raise Pi's automatic compaction threshold from 70% to 80% of the configured model context window, without changing model limits or pricing tiers.
- Remove Pi's 20-launch subagent quota per parent session. Per-run and concurrency limits still apply.
- Switch Pi's default, scoped Sol routes, and Sol subagents to GPT-6.1 Sol while keeping GPT-6 Luna and GPT-5.6 Terra selectable.
- Switch Pi to native MCP support with tracked Svelte and Xcode defaults,
  private local server overrides, and generated MCP settings.
- Put Pi's glyph beside the location in Herdr's Agent sidebar and show the conversation title alone on the next row.
- Widen the Herdr sidebar to 40 columns and disable onboarding and automatic theme switching.
- Switch Pi's default and active Sol/Luna routes to GPT-6, prioritize Codex in the scoped model cycle, and route subagents to GPT-6 while retaining GPT-5.6 Terra as a selectable fallback.
- Keep Pi documentation and macOS metadata out of the Stow target so `stow pi` installs cleanly.
- Make `git pull` rebase and autostash by default, so a diverged branch with local edits pulls without extra flags.

### Removed

- Retire Pi's `/plan` prompt and mandatory two-round planning instructions. Pi's task-capture rules apply now; shared `work-routing` is available after pinning a Skills commit that contains it.
- Remove Pi's MCP adapter and the Brave Search server from the retained
  generic MCP config.
- Remove the hardcoded cua-driver `PATH` entry from zsh. A machine that installs cua-driver outside an existing `PATH` entry needs to add `$HOME/.local/bin` locally.

### Fixed

- Restore drag-to-reorder and the right-click **Rename** menu for spaces in Ranchr's combined sidebar.
- Fix Ranchr sidebar rendering when space rows need keyboard focus handles. Add **Copy error** for sidebar render failures Ranchr can catch.
- Apply tracked Pi model ID updates to saved shortlists when running `merge-settings`, without resetting model choices, order, or thinking levels. This updates Codex Astra from 6.2 to 6.3.
- Expand or collapse Ranchr spaces independently without switching the active space or pane.
- Pi now launches even when 1Password cannot supply the OpenRouter or Parallel key. Each lookup has a two-second deadline, and a failed lookup leaves any working key intact.

- Let Pi run read-only checks through the standard Homebrew Git path without an approval prompt. Git writes and remote operations keep their existing approval rules.
- Require one-time Pi approval for hard Git resets, non-dry-run clean, force/lease pushes, and remote deletion or mirror pushes, even under YOLO or an all-Git session rule. Block mutating Bash commands in read-only mode before offering approval. Keep `sed` inspection print-only and block explicit system authentication-store paths.
- Distinguish Herdr App/Core terminal detection from the legacy TUI flag in repository agent guidance.

- Show Pi's generated conversation titles in Herdr App's Ranchr instead of generic terminal titles. Put a larger agent logo beside the title, keep location and turn info in the footer, and update or clear titles with `/summary`. Existing Pi sessions need `/reload` to publish their stored titles.
- Recognize `/usr/bin/git` in Pi permission policies without false protected-path
  prompts, while retaining dangerous-command and protected-argument checks.
- Move the `shellfish` usage-log writers into its hooks module. Newer `claude plugin validate` builds refuse a module that passes `$` into a function imported from another file, so the mod failed validation for anyone on those builds.
- Stop tracking `lastChangelogVersion` in Pi's settings base so `merge-settings` no longer downgrades the version Pi writes at runtime, and clear the stale machine-local Pi defaults that predate the Codex routing.
- Use `openai-codex` for Pi's default and OpenAI subagent routes, remove OpenRouter OpenAI models from the shortlist, and add Codex Astra as a selectable model.
- Pin `pi-subagents` to `0.78.0` for the upstream background-startup fix on Pi hosts that no longer ship `chord`.
- Stow the `claude` package from `scripts/bootstrap` and the README install lists, and sync stale Pi permission, zsh, and shellfish docs with current behavior.
- Exclude Pi Lens runtime state from individual Stow links while deploying its shared config. A missing `~/.pi-lens/config.json` link leaves the diagnostics widget visible until the config is deployed and Pi restarts.
- Enable 1Password desktop prompts for Pi launched in Herdr on macOS unless
  explicitly overridden.
- Fall back to the Anthropic summary model when a Codex conversation-summary request fails, not only when Codex is unconfigured, and warn once per session when it happens.

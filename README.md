# JD's setup

These are my personal dotfiles managed with [GNU Stow](https://www.gnu.org/software/stow/).

## Overview

### At home: Pi inside Herdr

[Herdr App](herdr/README.md) is the workspace around
[Pi](pi/README.md), my primary coding agent at home. Herdr organizes spaces,
tabs, and panes; **Herdr Core** runs the terminals underneath them. Closing the
window doesn't stop the terminals or their agents.

Pi owns the coding-agent experience inside the terminal. Most of my customization
lives there: prompt and footer telemetry, a shelf of session details, permission
controls, code navigation, and bounded subagent runs. Herdr gives me the view
across those sessions rather than replacing Pi's own interface.

The **Ranchr** Herdr mod connects that workspace to the work:

- Pi and Antigravity publish short session titles through Core, so agent cards
  describe the work instead of just showing terminal names.
- Expand a space in the sidebar to see its agents. Filter by machine or pin,
  and see which spaces need attention even when their cards are folded. The
  board groups agents into lanes for a wider view.
- Files, Changes, and Todo sit beside the terminal. The Todo source reads the
  shown repository's `todo/TODO.md` through `~/bin/ranchr-todo`, including
  inline checklists and links to larger work records.

![Ranchr demo with agents nested under local and remote spaces, a terminal, and the Todo panel.](herdr/docs/assets/ranchr-demo.png)

[Ranchr quick start](herdr/.config/herdr-app/mods/ranchr/README.md).

### Editing and finding things

I use [Neovim](nvim/.config/nvim/README.md) to navigate and edit files in Herdr or other terminal apps.
fzf provides fuzzy finding in the shell,
and fzf-lua brings file, buffer, and text search into Neovim. Zsh and Starship
provide the shell and prompt underneath the agent and editor.

### At work: Claude Code

[Claude Code](claude/.claude/mods/shellfish/README.md) is my primary jobby job agent.
My standard Claude settings, keybindings, and custom UI mod (shellfish) are in here. Account details
and work-specific configuration stay local.

### Shared configuration

The [`agents`](agents/README.md) package keeps reusable skills in one shared
location rather than maintaining a separate copy for each agent. Pi's extensions,
Claude's mods, and Antigravity's plugins remain tool-specific.

GNU Stow links the configuration files into their expected home-directory paths.
For tools with shared and local settings, `merge-settings` generates the files
they actually read. That separates portable preferences from machine-specific
overrides. The package docs hold the detailed setup; the tables below are the
shortcut and installation reference.

## Keyboard Shortcuts

### Pi

On macOS the terminal must send Option as Alt for the shelf and permission shortcuts.

| Shortcut   | Description                                         |
| ---------- | --------------------------------------------------- |
| `Option+s` | Open or close the shelf below the editor (`/shelf`) |
| `Option+A` on macOS, `Alt+A` elsewhere | Switch Pi permissions from YOLO to Ask |
| `Cmd+R` on macOS, `Ctrl+Alt+R` elsewhere | Open or focus the [floating Pi reply reader](pi/README.md#read-long-replies-in-herdr) in Herdr App |

### Herdr App

Basic macOS defaults, kept below Pi because most of my customization is in Pi.
These are upstream defaults, not custom bindings.

| Shortcut                | Action                             |
| ----------------------- | ---------------------------------- |
| `Cmd+T`                 | New tab                            |
| `Cmd+D` / `Cmd+Shift+D` | Split right / down                 |
| `Cmd+Option+Arrow`      | Focus neighboring pane             |
| `Cmd+Shift+Enter`       | Zoom pane                          |
| `Cmd+1…9`               | Select tab                         |
| `Ctrl+1…9`              | Select space                       |
| `Cmd+Shift+P`           | Command palette                    |
| `Ctrl+Shift+L`          | Cycle layouts, including Ranchr |

[Settings, more shortcuts, and Ranchr setup](herdr/docs/app.md).

### Neovim (Leader: `Space`)

Custom keybindings on top of [LazyVim defaults](https://www.lazyvim.org/keymaps):

| Shortcut     | Description            |
| ------------ | ---------------------- |
| `jj`         | Exit insert mode       |
| `<leader>ff` | Find files             |
| `<leader>fg` | Find git files         |
| `<leader>fb` | Find buffers           |
| `<leader>fh` | Recent files           |
| `<leader>fw` | Grep word under cursor |
| `<leader>fs` | Live grep              |
| `<leader>fd` | Document diagnostics   |
| `<leader>fl` | LSP document symbols   |

**fzf-lua Navigation:** `Ctrl+d/u` for preview scroll, `Ctrl+f/b` for half-page scroll.

### Claude Code

Set in `claude/.claude/keybindings.json`. The effort and model keys are answered by the [`shellfish`](claude/.claude/mods/shellfish/README.md) mod and change only the current session.

| Shortcut    | Description                                       |
| ----------- | ------------------------------------------------- |
| `Shift+Tab` | Cycle effort: low, medium, high, xhigh, max       |
| `Option+m`  | Cycle permission mode (Claude Code's `Shift+Tab`) |
| `Option+.`  | Next model: sonnet, haiku, fable, opus            |
| `Option+,`  | Previous model                                    |

### Tmux (Prefix: `` ` ``)

| Shortcut                | Description                                      |
| ----------------------- | ------------------------------------------------ |
| `` ` ``                 | Tmux prefix (activates command mode)             |
| `` ` `` `` ` ``         | Send prefix to nested session                    |
| `F12`                   | Toggle nested-session mode                       |
| `Prefix` + `h/j/k/l`    | Navigate panes (vim-style)                       |
| `Prefix` + `H/J/K/L`    | Resize panes (repeatable)                        |
| `Option+1-9`            | Switch local window 1-9                          |
| `Option+Shift+1-9`      | Send window switch 1-9 to nested session         |
| `Option+z`              | Zoom or unzoom pane                              |
| `Option+d`              | Detach local session                             |
| `Option+n` / `Option+c` | New window in current path                       |
| `Option+w`              | Choose window                                    |
| `Option+[` / `Option+]` | Previous or next window                          |
| `Prefix` + `\|`         | Vertical split                                   |
| `Prefix` + `-`          | Horizontal split                                 |
| `Prefix` + `Ctrl+f`     | fzf file preview popup, opens selection in `vim` |
| `Prefix` + `x`          | Close pane                                       |
| `Prefix` + `r`          | Reload tmux config                               |

**Copy Mode (vi-style):** Press `Prefix` + `[` to enter, `v` to select, `y` to copy.

### Herdr TUI (Prefix: `` ` ``)

| Shortcut                     | Description                                |
| ---------------------------- | ------------------------------------------ |
| Backtick twice               | Send a literal backtick to the active pane |
| `Prefix` + `c`               | Create a tab                               |
| `Prefix` + `1-9`             | Switch tabs                                |
| `Prefix` + `h/j/k/l`         | Navigate panes                             |
| `Prefix` + `Shift+Backslash` | Split right                                |
| `Prefix` + `-`               | Split down                                 |
| `Prefix` + `x`               | Close pane                                 |
| `Prefix` + `z`               | Zoom or unzoom pane                        |
| `Prefix` + `[`               | Enter vi-style copy mode                   |
| `Prefix` + `r`               | Reload Herdr config                        |
| `Prefix` + `Shift+r`         | Enter resize mode, then use `h/j/k/l`      |
| `Prefix` + `q`               | Detach while leaving panes running         |

Use `herdr --remote <host>` to attach to a remote Herdr server over SSH.
That workflow does not need the tmux F12 nested-session toggle.

## Packages and repo-local files

| Package                                             | Description                                                                                                                             |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| [`agents`](agents/README.md)                        | AI agent skills ([Agent Skills](https://agentskills.io) standard)                                                                       |
| [`antigravity`](antigravity/README.md)              | [Antigravity CLI](https://antigravity.google/) plugins (`herdr-summary`, `turn-ux`, `format-on-save`, `safety-gate`), 2-row Catppuccin footer, global rules, and merged settings/MCP |
| `bin`                                               | User scripts installed to `~/bin`, including `merge-settings`, the Pi auth wrapper, and Ranchr's todo and Jira sources               |
| [`claude`](claude/.claude/mods/shellfish/README.md) | Claude Code keybindings, shared settings merged by `merge-settings`, skills link, and the `shellfish` mod in a local plugin marketplace |
| `docs/`                                             | Repo documentation and the Typst terminal workflow cheatsheet, not a stow package                                                       |
| `scripts/`                                          | Setup helpers (`setup-agent-skills`, `setup-herdr`, `bootstrap`), not a stow package                                                    |
| `todo/`                                             | Task workbench (P1-P5 priority index, work records, done map), not a stow package                                                       |
| `fzf`                                               | [fzf](https://github.com/junegunn/fzf) setup (PATH and shell integration)                                                               |
| `ghostty`                                           | [Ghostty](https://ghostty.org) terminal (Dracula theme, Nerd Font icons)                                                                |
| `git`                                               | Git config, global gitignore, LFS, [`~/.gitconfig.local`](git/.gitconfig.local.example) for machine-specific overrides                  |
| [`herdr`](herdr/README.md)                          | Herdr App, Ranchr mod, Core backend, and legacy TUI configuration                                                                    |
| `lint`                                              | Markdown lint rules (`.markdownlint.jsonc`)                                                                                             |
| [`nvim`](nvim/.config/nvim/README.md)               | Neovim (LazyVim, fzf-lua, tokyonight)                                                                                                   |
| [`pgcli`](pgcli/README.md)                          | [pgcli](https://www.pgcli.com/) PostgreSQL CLI (auto-completion, keyring, env var connection)                                           |
| [`pi`](pi/README.md)                                | [Pi](https://pi.dev/) coding agent (extensions, Catppuccin theme, work routing, MCP servers)                                            |
| `starship`                                          | [Starship](https://starship.rs/) prompt with Nerd Font icons                                                                            |
| `tmux`                                              | Tmux (backtick prefix, vim-style navigation, nested session support)                                                                    |
| `zed`                                               | [Zed](https://zed.dev/) editor settings merged by `merge-settings`                                                                      |
| [`zsh`](zsh/ALIASES_AND_FUNCTIONS.md)               | Zsh (aliases, functions, `extract`, `cdf`, gcloud SDK)                                                                                  |

## Installation

Uses **GNU Stow** to manage symlinks.

### Basic Usage

```bash
cd ~/Dotfiles
stow zsh          # Creates symlinks for all files in zsh/ to ~/
```

### Install Multiple Tools

```bash
./bin/bin/merge-settings --herdr-app-only
stow --no-folding herdr nvim git starship zsh
```

### Install Everything

Initialize the Skills submodule before stowing packages:

```bash
git submodule update --init --recursive
./bin/bin/merge-settings --herdr-app-only
stow --no-folding agents antigravity bin claude fzf ghostty git herdr lint nvim pgcli pi starship tmux zed zsh
merge-settings
```

To initialize, hydrate, and verify the agent skills in one command, run:

```bash
./scripts/setup-agent-skills
```

### Set Up a New Machine

Prerequisites: `git`, `stow`, `jq`, `python3` 3.11 or newer, and
[Herdr](https://herdr.dev/) installed. `bootstrap` stops with a clear error if
one is missing.

`bootstrap` runs the steps above in order, generates merged settings, then
reconciles Herdr integrations and plugins:

```bash
./scripts/bootstrap
```

Herdr App and `hc` are installed separately from the legacy TUI. Their configuration is included in the `herdr` package, but bootstrap still requires `herdr` for
the legacy integration setup below. It does not install or restart either app
or Core. Back up existing app/Core config files outside the checkout first;
Herdr App keeps its live `settings.json` local and merges shared defaults from
`settings.base.json`, with optional `settings.local.json` overrides. Bootstrap
migrates the previous settings symlink before Stow. See [Herdr App setup](herdr/docs/app.md)
and [Core setup](herdr/docs/core.md). Use `--no-folding` to keep generated files
and runtime state outside the versioned directories.

The legacy Herdr TUI registers plugins imperatively, so `scripts/setup-herdr` reads
`herdr/.config/herdr/herdr-setup.toml` and replays it. Re-run it after editing
the manifest, or pass `--refresh` to reinstall integrations after a Herdr
update. Pass `--allow-missing-herdr` to skip the Herdr step on a machine
without Herdr.

> **Trust:** plugin installation runs third-party code as your user, including
> any build commands the plugin declares. Review a plugin's source and
> `herdr-plugin.toml` before adding it to the manifest, and pin `ref` so a
> future run reproduces a known revision instead of whatever upstream HEAD has
> become.

`docs/` is not a stow package. Keep it in the repo unless you intentionally want those files linked into `$HOME`.

### Remove a Configuration

```bash
stow -D zsh         # Delete symlinks for zsh
stow --delete nvim  # Delete symlinks for nvim
```

### Restow (Update Symlinks)

```bash
stow -R zsh         # Restow (delete and reinstall) zsh
```

### Dry Run

```bash
stow -n zsh         # Preview changes (nothing applied)
stow --simulate nvim
```

### Stow with Confirmation

The `stowp` function (included in `.zshrc`) previews changes and prompts before applying:

```bash
stowp --no-folding agents antigravity bin claude fzf ghostty git herdr lint nvim pgcli pi starship tmux zed zsh
stowp nvim zsh     # Preview specific packages, then confirm
```

1. Runs `stow --simulate` to show what would change
2. Warns on conflicts
3. Prompts for `y` before executing

Useful when switching machines or stowing multiple packages at once.

### How It Works

- **Source:** Tool directories in your Dotfiles repo (e.g., `nvim/`, `zsh/`)
- **Target:** Your home directory (`~/`), where symlinks are created
- **Structure:** `nvim/.config/nvim/init.lua` becomes `~/.config/nvim/init.lua`

### Directory Structure

Each stow package contains the full path from `$HOME`:

```
Repository Layout                      → Target Location After Stowing
────────────────────────────────────────────────────────────────────
nvim/.config/nvim/init.lua             → ~/.config/nvim/init.lua
zsh/.zshrc                              → ~/.zshrc
git/.gitconfig                          → ~/.gitconfig
tmux/.tmux.conf                         → ~/.tmux.conf
starship/.config/starship.toml          → ~/.config/starship.toml
herdr/.config/herdr/config.toml          → ~/.config/herdr/config.toml
herdr/.config/herdr-app/settings.base.json → ~/.config/herdr-app/settings.base.json
herdr/.config/herdr-core/config.toml → ~/.config/herdr-core/config.toml
antigravity/.gemini/antigravity-cli/settings.base.json → ~/.gemini/antigravity-cli/settings.base.json
```

**Key Principle:** The directory structure _inside_ each package mirrors the path from `$HOME`.

**When creating new config files:**

1. Determine where the file should live (e.g., `~/.config/foo/bar.conf`)
2. Create a package directory (e.g., `foo/`)
3. Replicate the full path inside that package (e.g., `foo/.config/foo/bar.conf`)
4. Run `stow foo` to symlink it

**What NOT to do:**

- ❌ `nvim/init.lua` → Creates `~/init.lua` (wrong!)
- ✅ `nvim/.config/nvim/init.lua` → Creates `~/.config/nvim/init.lua` (correct)

### Common Issues

**Conflict: File already exists**

```bash
mv ~/.zshrc ~/.zshrc.bak    # Back up existing file
stow zsh                     # Then stow
```

**Stow not found**

```bash
brew install stow           # macOS
sudo apt install stow       # Ubuntu/Debian
```

See the [GNU Stow Manual](https://www.gnu.org/software/stow/manual/) for more.

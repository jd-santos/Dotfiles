# Antigravity CLI

Configuration, plugins, global rules, and MCP defaults for [Google Antigravity CLI](https://antigravity.google/) (`agy`), bringing the portable parts of my Pi setup to Antigravity and Herdr App.

## What's included

| Path | Purpose |
| --- | --- |
| `.gemini/antigravity-cli/statusline.mjs` | 2-row Catppuccin Mocha ANSI footer (workspace, git branch, model, context meter with 80% marker, cache hit %, subagents, cost on row 1; rolling summary on row 2) |
| `.gemini/antigravity-cli/settings.base.json` | Shared CLI settings (`statusLine`) merged into `~/.gemini/antigravity-cli/settings.json` by `merge-settings` |
| `.gemini/config/plugins/herdr-summary/` | Detached `SessionStart` + `Stop` plugin for rolling titles/summaries, Herdr Core `antigravity.title` labels for Ranchr, and `/resume` title updates |
| `.gemini/config/plugins/turn-ux/` | `PreInvocation` plugin (`invocationNum === 0`) for user-only previous-turn receipts, timestamped turn rules, and 50%/80% `<context-planning-advisory>` injection |
| `.gemini/config/plugins/format-on-save/` | `PostToolUse` plugin (`write_file|edit_file`) running Prettier, Ruff, `gofmt`, or `gdformat` when installed |
| `.gemini/config/plugins/safety-gate/` | `PreToolUse` plugin blocking secret file access (with `.env.schema` / `.env-schema` exceptions) and forcing confirmation on destructive shell/git commands |
| `.gemini/config/rules/AGENTS.md` | Always-on global agent rules (secrets, public repos, task tracking, context-aware planning, Herdr/subagent delegation, two-reviewer gate) |
| `.gemini/config/mcp_config.base.json` | Shared MCP server defaults (`svelte`, `xcode`, `parallel-task`) merged into `~/.gemini/config/mcp_config.json` by `merge-settings` |

## Plugins

### `herdr-summary`
Because Antigravity hooks run synchronously on the agent loop, `hook.mjs` immediately spawns `worker.mjs` detached and returns `{}`. The worker skips child subagents (`metadata.parentConversationId`), clears stale `antigravity.title` labels on fresh sessions, throttles summaries to every two assistant turns and 60 seconds (max 25 automatic updates per session), calls OpenRouter (`deepseek/deepseek-v4-flash`) with an OpenAI fallback (`gpt-6-luna`) and `op://` resolution, publishes to Herdr Core (`antigravity.title`) for [Ranchr](../herdr/.config/herdr-app/mods/ranchr/README.md), updates `annotations.title` for `/resume` (respecting manual `/rename` edits), and writes `<artifactDirectoryPath>/scratch/herdr-summary.json` for `statusline.mjs`.

### `turn-ux`
Runs on `PreInvocation` only when `invocationNum === 0`. Emits an inline user-only receipt for the previous turn (`elapsed · output tokens · cache % · ctx %`) and a local-time rule (`── HH:MM ──`) via `metadata.user_markdown` so the model never reads it, and injects a debounced `<context-planning-advisory>` system message when context usage reaches 50% or 80%.

### `format-on-save` & `safety-gate`
- `format-on-save` formats written/edited files via Prettier, Ruff, `gofmt`, or `gdformat` without invoking a shell and fails open if a formatter is missing or errors.
- `safety-gate` denies access to `.env*` (except `.env.schema` / `.env-schema`), credentials, keys, and tokens, and forces explicit approval (`force_ask`) on recursive `rm`, `chmod`/`chown`, `ssh`/`scp`/`sftp`, `git reset --hard`, non-dry-run `git clean`, and force/delete/mirror `git push`.

Toggle any plugin at any time with:

```bash
agy plugin disable <name>
agy plugin enable <name>
```

## Install

```bash
cd ~/Dotfiles
stow --no-folding antigravity
merge-settings
```

`merge-settings` preserves existing keys in `~/.gemini/antigravity-cli/settings.json` and `~/.gemini/config/mcp_config.json`, applies shared defaults from `*.base.json`, and layers optional overrides from `settings.local.json` and `mcp_config.local.json`.

## Optional environment overrides

| Variable | Purpose |
| --- | --- |
| `OPENROUTER_API_KEY` | Primary summary model key (plain key or `op://` 1Password reference) |
| `OPENAI_API_KEY` | Fallback summary model key (plain key or `op://` 1Password reference) |
| `AGY_SUMMARY_PRIMARY_MODEL` | Override primary OpenRouter model (default `deepseek/deepseek-v4-flash`) |
| `AGY_SUMMARY_FALLBACK_MODEL` | Override fallback OpenAI model (default `gpt-6-luna`) |
| `AGY_CONTEXT_WINDOW` | Override the context window token count used by `turn-ux` |
| `PARALLEL_API_KEY` | API key for the `parallel-task` MCP server |

## Tests

```bash
node --test antigravity/tests/*.test.mjs
```

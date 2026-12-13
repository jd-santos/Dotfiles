# Antigravity CLI

Configuration and plugins for [Google Antigravity CLI](https://antigravity.google/) (`agy`), mirroring Pi's rolling conversation summarizer and Herdr App integration.

## What's included

| Path | Purpose |
| --- | --- |
| `.gemini/config/plugins/herdr-summary/` | Global Antigravity plugin (`SessionStart` + `Stop` hooks) that generates rolling short titles and footer summaries |
| `.gemini/antigravity-cli/statusline.mjs` | Stacked `statusLine` script that displays the current 8–15 word summary below `agy`'s default footer |
| `.gemini/antigravity-cli/settings.base.json` | Shared CLI settings merged into `~/.gemini/antigravity-cli/settings.json` by `merge-settings` |

## How `herdr-summary` works

Because Antigravity hooks run synchronously on the agent loop, `hook.mjs` immediately spawns `worker.mjs` detached and returns `{}`.

The background worker:

1. Checks `ConversationService/GetConversation` and skips child/subagent conversations (`metadata.parentConversationId`) so they never overwrite the parent terminal's card.
2. On `SessionStart`, restores any cached title for the conversation or clears stale `antigravity.title` labels on the Core terminal so Ranchr shows **Awaiting summary**.
3. On `Stop` (normal `NO_TOOL_CALL` completions), reads user and assistant messages from `transcript.jsonl`, throttled to at most once every 2 assistant replies and 60 seconds (capped at 25 automatic updates per session).
4. Calls OpenRouter (`deepseek/deepseek-v4-flash`) with an OpenAI fallback (`gpt-6-luna`), resolving `op://` references via `op read` when needed.
5. Writes per-conversation state to `<artifactDirectoryPath>/scratch/herdr-summary.json` for `statusline.mjs`.
6. Publishes the short title to Herdr Core via `hc label "$HC_TERMINAL_ID" 'antigravity.title={"title":"..."}'` for [Ranchr](../herdr/.config/herdr-app/mods/ranchr/README.md).
7. Updates Antigravity's `annotations.title` via `ConversationService/UpdateConversation` so `/resume` shows the same rolling title. Manual `/rename` titles are detected and preserved.

## Install

```bash
cd ~/Dotfiles
stow --no-folding antigravity
merge-settings
```

`merge-settings` preserves existing keys written by `agy` in `~/.gemini/antigravity-cli/settings.json`, applies shared defaults from `settings.base.json`, and layers optional overrides from `~/.gemini/antigravity-cli/settings.local.json`.

Disable or re-enable the plugin at any time with:

```bash
agy plugin disable herdr-summary
agy plugin enable herdr-summary
```

## Optional environment overrides

| Variable | Purpose |
| --- | --- |
| `OPENROUTER_API_KEY` | Primary summary model key (plain key or `op://` 1Password reference) |
| `OPENAI_API_KEY` | Fallback summary model key (plain key or `op://` 1Password reference) |
| `AGY_SUMMARY_PRIMARY_MODEL` | Override primary OpenRouter model (default `deepseek/deepseek-v4-flash`) |
| `AGY_SUMMARY_FALLBACK_MODEL` | Override fallback OpenAI model (default `gpt-6-luna`) |

## Tests

```bash
node --test antigravity/tests/herdr-summary.test.mjs
```

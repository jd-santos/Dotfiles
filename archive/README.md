# Archived tools

OpenCode and cmux are not part of my current workflow. Their Stow packages are
preserved here rather than deleted. Bootstrap does not install them.

| Package | Preserved configuration |
| --- | --- |
| `opencode` | [OpenCode](https://opencode.ai/) assistant settings and local agent prompts |
| `cmux` | [cmux](https://github.com/manaflow-ai/cmux) settings and cmux-specific Ghostty UI overrides |

## Restore or remove

Run from the repository root. An explicit target is required because the Stow
directory is nested:

```bash
stow --dir=archive --target="$HOME" --no-folding opencode cmux
# Remove only their deployed links:
stow --dir=archive --target="$HOME" --delete opencode cmux
```

cmux's terminal chrome overrides live at
`~/Library/Application Support/com.cmuxterm.app/config.ghostty`.
Its native split-pane divider styling is not exposed in `cmux.json`.
Keep private settings outside this public checkout.

# Herdr

One Stow package covers the desktop app, persistent Core backend, and legacy
TUI. Each still uses its own configuration directory under `~/.config/`.

- [App setup, Card File, and macOS shortcuts](docs/app.md)
- [Core configuration](docs/core.md)
- [Card File mod](.config/herdr-app/mods/cardfile/README.md)
- Legacy TUI: `.config/herdr/config.toml` and `herdr-setup.toml`

![Card File showing demo agent cards and a Todo panel with inline checklist progress.](docs/assets/cardfile-demo.png)

*Herdr App 0.1.18 and Pi 1.6.1 in an isolated demo session. Project text,
test results, and agent states are staged examples, not validation evidence.*

## Install

From the repository root:

```bash
./bin/bin/merge-settings --herdr-app-only
stow --no-folding --target="$HOME" herdr
```

When upgrading from the previous split packages, unstow them **before pulling
the directory move**:

```bash
stow --no-folding --delete herdr-app herdr-core
# After updating the checkout:
stow --no-folding --restow herdr
```

Keep runtime state and local overrides outside Git. The package ignore rules
exclude generated App settings and type declarations. Do not use Stow's
`--adopt` to import the running app's whole configuration.

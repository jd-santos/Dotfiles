# Herdr

One Stow package covers the desktop app, persistent Core backend, and legacy
TUI. Each still uses its own configuration directory under `~/.config/`.

- [App setup, Ranchr, and macOS shortcuts](docs/app.md)
- [Pi reply reader setup and screenshots](docs/app.md#markdown-reader)
- [Core configuration](docs/core.md)
- [Ranchr mod](.config/herdr-app/mods/ranchr/README.md)
- Legacy TUI: `.config/herdr/config.toml` and `herdr-setup.toml`

![Ranchr with expanded spaces and agent cards on the left, a terminal in the center, and Todo checklist progress on the right.](docs/assets/ranchr-demo.png)

[See the sidebar up close](docs/assets/ranchr-sidebar.png). The **Documentation**
space is folded but still shows one reply ready for review. Both machines have
a **Reading list** space, so the machine headings distinguish them.

*Captured in Herdr App 0.1.21 with sample projects, machines, and agent states.*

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

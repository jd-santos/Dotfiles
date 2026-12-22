---
status: active
pr: https://github.com/jd-santos/Dotfiles/pull/77
---

# Unify the Ranchr sidebar

Show each space once, with its agents directly underneath. The old split
repeats the same groups and divides the available scroll area.

- [x] Replace the stacked lists with one space-first sidebar. Keep the machine
  filter, per-machine plus buttons, drag ordering, and the separate Board.
- [x] Add individual and bulk disclosure controls. Remember explicit choices by
  space ID. Bulk folding applies to shown machines and never switches the active
  pane. Show blocked and unseen-review counts on space rows.
- [x] Cover the new hierarchy, folds, navigation, and filter in regression tests.
- [x] Inspect the layout in an isolated Herdr window at 220 and 300 px with
  sample agents, same-named spaces on two machines, and an empty space. The
  narrow toolbar uses a machine icon to leave room for both fold buttons.
- [x] Address independent review findings: activate space titles by keyboard,
  keep filtered agents last in navigation, preserve space for toolbar controls
  at 160 px, and respect custom lane choices in attention counts.
- [x] Give the whole card header to the title, with no card-level line cap.
  Move the agent logo, status, and pin to the footer. Keep machine and pin
  filters together and use quieter, right-aligned bulk fold controls.
- [x] Narrow the default sidebar and simplify agent cards. Keep a full-width
  title, put the controls below it, and move activity to the title tooltip.
  Remove the tab and turn counters from the display without changing lane logic.
  Verified with sample cards at 160 and 240 px and 35 Ranchr JavaScript tests.
- [x] Decouple agent-card disclosure from the active space and stop disclosure
  clicks from propagating. Cover independent and bulk folds in regression tests.
- [x] Restore drag ordering on the space title and open Herdr's space menu by
  right-click or Shift+F10. Cover both drag directions with machine filtering,
  cross-machine rejection, and context menu targeting in regression tests.
- [x] Keep space focus handles out of render. Add a **Copy error** button for
  sidebar render failures Ranchr can catch.
- [ ] Ask Herdr upstream to add **Copy details** to its native mod error panel.
  That panel also covers failures Ranchr can't catch, such as mod load errors.
- [ ] Verify pointer and keyboard activation, fold controls, pinning, and drag
  ordering in Herdr with real agents on multiple machines. Check that **Rename**
  targets the space whose menu was opened, and check the machine picker's
  **Needs login** badge.
- [x] Add a compact key button for machines that need login. Verify it renders
  in Ranchr and that a local tab can launch `hc machine login` interactively.
  The launch check used a nonexistent machine and did not contact a remote host.

See the [full-window demo](../../../herdr/docs/assets/ranchr-demo.png) and
[sidebar close-up](../../../herdr/docs/assets/ranchr-sidebar.png) captured
with sample data for the README and PR.

Validation: 29 Ranchr JavaScript tests, including Antigravity titles, and
`herdr-app check` pass on the updated base. In the
isolated preview at 160, 220, and 300 px, the sample title wraps in full and
the bulk fold buttons stay at the right. Space labels and card metadata can
still truncate. These checks do not exercise real clicks or remote operations.

## Why machine headings are flat

[Apple's sidebar guidance](https://developer.apple.com/design/human-interface-guidelines/components/navigation-and-search/sidebars)
generally recommends at most two hierarchy levels. Machine identity still
matters, especially when two spaces share a name. When several machines are
shown, give each a heading and keep space rows at the same indent. When one
machine is shown, the picker provides that context. Only agents sit deeper
than spaces. [Apple's outline guidance](https://developer.apple.com/design/human-interface-guidelines/outline-views)
supports separate disclosure controls and remembering expansion choices.

Branch: `feat/ranchr-sidebar`.

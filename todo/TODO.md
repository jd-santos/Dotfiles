# TODO

## P1: Rush

## P2: High

- [ ] Fix Pi permission-gate allow-always handling for complex bash commands
  - [x] Escape regex-based command pattern rules
  - [x] Avoid pattern-scope options for heredocs and other complex bash commands
  - [x] Make deny rules block immediately instead of falling through to another prompt
  - [x] Smoke test longer complex bash command handling in helper logic
  - [ ] Smoke test Python/heredoc bash prompts and permission hotkeys in Pi after `/reload`
  - [x] Polish permission-gate prompt layout and add full-command toggle
  - [x] Add combined write + edit allow scope for write/edit prompts
  - [x] Analyze recent Pi bash tool calls without loading conversation content
  - [x] Expand static inspection policies for commands with predictable read-only behavior
  - [x] Keep interpreters, execution wrappers, package managers, network tools, and complex shell syntax behind prompts
  - [x] Require every command in a chain to be covered by static safety or session allow rules
  - [x] Add separate read-only Git and all Git session scopes
  - [ ] Smoke test the stowed Git gate after `/reload`: switch to Ask and verify bare and Homebrew Git status do not prompt, then deny a Git write at its prompt
  - [ ] After `/reload`, verify local Herdr `run` and `exec` with a system-path `--cwd` no longer prompt in YOLO, while direct protected edits and high-risk commands still do
  - [x] Add helper-level regression tests for command analysis and rule coverage
  - [x] Sync Pi README and reference documentation
  - [x] Default CWD write and edit operations to allow, while retaining delete-like and permission-changing safeguards
  - [x] Broaden bash permissions with a hybrid risk policy and preserve hard blocks for sensitive access
  - [x] Reorder permission scopes: exact session pattern, yolo, global write/edit, tool-specific choices, then directories
  - [x] Update Pi permission documentation and run focused regression checks
- [ ] Default ordinary Pi operations to YOLO
  - [x] Start interactive chat and local native children in YOLO; add Option+A (Alt+A outside macOS) to return to Ask
  - [x] Require the gate in foreground and detached child launch plans; preserve explicit parent restrictions with an inspection-only ceiling
  - [x] Test startup, overrides, and existing sensitive/high-risk behavior without launching a model or subagent
  - [x] Complete correctness and design review; pass 61 focused checks, including SDK typechecking and launch-plan tests
  - [ ] After deployment, smoke test the editor shortcut and native foreground/detached runs

## P3: Essential

- [ ] Add Pi analytics and git helper extensions
  - [x] Implement `lg.ts` as a scripted git summary command with `--staged` and `--all` modes
  - [x] Implement `tps-tracker.ts` with live footer status and final notification
  - [x] Implement `usage.ts` as a local Pi and Codex usage parser with a Markdown widget report
  - [x] Update Pi docs with the new commands and behavior
  - [ ] Smoke test in Pi with `/reload`, `/lg`, `/lg --staged`, `/lg --all`, and `/usage`
- [ ] [Herdr JD bridge and agent titles](work/herdr-jd-bridge/README.md)
- [ ] [Research and populate Pi cache rules by provider](work/pi-cache-rules/README.md) [context: medium]

## P4: Low

- [ ] Improve Ranchr separators
  - [x] Group tab actions
  - [ ] Verify tab actions in Herdr with a crowded tab strip and a narrow window

- [ ] View background Pi subagents in a Herdr App pane [context: small]
  - [x] Add FleetView **View** and reuse the standalone inspector with steer and stop disabled
  - [x] Verify `Enter` and `H` open the live read-only pane in Herdr App, and closing it leaves the child running
  - [ ] Verify a physical click on **View** in fullscreen Pi

- [ ] Read Pi replies and local Markdown links in Herdr App [context: small]
  - [x] Add `/read [path]` and a proportional-font Markdown pane with a Ranchr link handler
  - [x] Verify `/read` and `/read README.md` in live Herdr App; pass four Pi tests and the installed mod check
  - [ ] Cmd-click a returned local Markdown link in the Ranchr layout
  - [x] Add a native floating reader for completed long replies, with a keyboard shortcut, Escape when focused, and a session-level auto-open switch
  - [x] Pass the reader regression tests and isolated Herdr mod check; address correctness and design review findings
  - [ ] Verify Cmd+R and the text-width cap in Herdr App on macOS; check that auto-open leaves Pi focused, Escape preserves a draft, and changing panes dismisses the reader
  - [ ] Check the float border, Charter, and Copy Markdown in Herdr App
  - [x] Add icon actions to open the displayed reply in a pane or tab, with an in-memory handoff and no reply text in saved view props
  - [ ] Verify both actions in Herdr App: exact reply, correct destination and focus, and reply text isn't restored after restart
  - [x] Capture the float and split in a staged Ranchr workspace for the docs and PR
  - [ ] Clean up expired float feed files left by abrupt Pi termination; leave active requests untouched
  - [ ] Recheck float drag selection when Herdr supports a dedicated drag handle or fixes selection event routing; selection works in panes and tabs
  - [ ] Explore pane-anchored, per-pane readers using a Herdr App placement API rather than guessed window coordinates

- [ ] [Unify the Ranchr sidebar](work/ranchr-sidebar/README.md) [context: small]

- [ ] Launch a terminal or agent from a Ranchr space row [context: small]
  - [x] Add a hover and keyboard-accessible `+` with new tab, split right, and split down placement.
  - [x] Use Herdr's installed agent list and launch commands for the row's machine.
  - [ ] Verify live hover, keyboard activation, and launches in a non-active space.

- [ ] Improve Ranchr Todo readability and details [context: medium]
  - [x] Wrap titles and expose full inline checklists, notes and parent/child work-record links
  - [x] Correct local Herdr skill detection and add tracked App/Core guidance to root AGENTS.md
  - The shared Herdr skill is an ignored external install; its local correction is not included in this repository's commit.
  - [x] Run regression checks and correctness/design reviews
  - [x] Wrap footer actions at narrow widths and preserve Link access alongside inline details
  - Validation: 11 offline tests pass, Herdr App mod check passes, scoped diff check passes. Correctness review found no issues; design review notes addressed. Live title wrapping verified at the current panel width.
  - [ ] Visually verify wrapped footer actions, full details and work-record click-through in Herdr App

- [ ] [Make the Pi shelf responsive and deploy the hidden Lens widget config](work/pi-responsive-shelf/README.md) [context: medium]

- [ ] [Pi side questions with `/btw`](work/pi-btw/README.md) [context: medium]

- [ ] Keep personal `todo/` tracking from conflicting with work task systems [context: small]
  - Problem: Pi's global `AGENTS.md` and `todo-manager` default to a local `todo/` workbench, while work repositories track tasks in GitLab issues. An agent in a work repo could create or update `todo/` files instead of using GitLab.
  - [ ] Decide how a repository declares its task source, such as a line in each repo's `AGENTS.md`, so the global default only applies when nothing is declared
  - [ ] Keep work-specific GitLab details out of this public repo; put them in work repositories or a private skill overlay
  - [ ] Check that `todo-manager` and `repo-commit` closeout defer to a declared external tracker without creating local files

- [ ] Verify Pi Sol/Luna context limits before changing compaction policy [context: small]
  - [x] Create `investigate/pi-context-window` and trace footer, advisory, and automatic compaction
  - [x] Confirm bundled and cached Codex metadata reports 272,000 tokens; OpenRouter reports 1,050,000 for `gpt-6-luna` and `gpt-6.1-sol`
  - Findings: `footer.ts` and `context-planner.ts` use Pi's `getContextUsage()`, which takes the limit from model metadata. Model context definitions remain unchanged.
  - [x] Raise `auto-compact.ts` from 70% to 80%, or 217,600 tokens with the Codex default; sync Pi docs and verify all 9 compaction/advisory tests, LSP diagnostics, and `git diff --check`
  - Decision: retain Pi's configured model budgets while using more of the existing short-context window.
  - Evidence: [Pi Codex Sol catalog](https://pi.dev/models/openai-codex/gpt-6-1-sol), [Pi OpenRouter Sol catalog](https://pi.dev/models/openrouter/openai-gpt-6-1-sol). Catalog values do not prove the backend's maximum supported capacity.
  - [ ] Verify supported capacity on the ChatGPT Codex route and whether 272k is a conservative default before applying a provider-specific override

- [ ] Evaluate an explicit long-context pricing opt-in UI for Pi [context: medium]
  - [ ] Research provider-specific long-context input, cache, and output pricing tiers, including whether subscription routes follow the same policies
  - [ ] Design separate indicators for configured context budget, pricing boundary, and supported model capacity; offer a deliberate session-scoped opt-in with cost warnings and a return to conservative defaults
  - OpenAI reference: prompts above 272k can incur 2× input/cache and 1.5× output pricing for the whole request. Do not treat this as a cache invalidation boundary or assume the API rates apply to Codex subscription usage.
  - No pricing-tier UI or model-window overrides are implemented by the 80% compaction change.
- [ ] Validate the pinned `pi-subagents` upgrade on Pi 1.3.0 [context: small]
  - [x] Upgrade shared package pin to `0.76.1` and regenerate local settings
  - [x] Review and pin `0.78.0` for the upstream `chord` background-startup fix; sync Pi docs
  - Evidence: [0.78.0 release](https://github.com/nicobailon/pi-subagents/releases/tag/v0.78.0) fixes the host dependency check. Local startup has not yet been tested with the new version.
  - [ ] Run `merge-settings` and `pi update --extensions`, then restart Pi
  - [ ] Smoke test foreground/background children, completion notifications, cancellation, and subscription-backed model routing
- [x] Recheck the Parallel web extension for an upstream `typebox` peer
  dependency fix [context: small]
  - Finding: `@parallel-web/pi-extension@1.3.0` still declares `typebox` in
    dependencies. `merge-settings` patches the installed manifest until an
    upstream release fixes it.
- [ ] Document and investigate Parallel research completion and result access in Pi [context: medium]
  - [ ] Check existing Parallel extension support for background completion; design persistent run tracking, bounded status checks, result retrieval, and agent wake-up without an agent polling loop
  - [ ] Investigate why API-created research links do not open results or appear in the user's Parallel history; verify API versus web-app workspace visibility without accessing secrets
  - [ ] Provide a durable local report fallback and document retrieval, failure handling, and Pi usage in `pi/README.md` and `pi/docs/reference.md`
  - Evidence: the context-limit research completed and was retrieved successfully through `getStatus` and `getResultMarkdown`, but the returned platform URL was not usable for the user. API retrieval and browser visibility must be verified separately.
- [ ] [Pi permission prompt notifications](work/pi-permission-notifications/README.md)
- [ ] Revisit `commit-message-writer` skill for progressive disclosure and tone
- [ ] Evaluate a structured context-planning tool if prompt guidance does not produce consistent work sizing
- [ ] Consider an optional generated handoff prompt or user-triggered compaction helper after the advisory workflow is proven
- [ ] Research educational UX practices that could improve `shareable-doc-writer` output
- [ ] Extend `/usage` with cached pricing, JSON export, per-project filtering, and trend deltas

## P5: Minor

- [ ] Consider a richer `/usage` table renderer if the widget output is too dense

# Agent Instructions

## Secrets Protection

Never read files that may contain secrets. The only exception is Varlock schema files under the rules below.

Prohibited file patterns:

- `.env*` (all variants: `.env`, `.env.local`, `.env.production`, etc.), except `.env.schema` and `.env-schema`
- `*credentials*`, `*secrets*`, `*token*`, `*.key`, `*.pem`
- `.aws/credentials`, `.ssh/id_rsa*`, `.ssh/id_ed25519*`

Allowed schema exception:

- Varlock schema files named `.env.schema` or `.env-schema` may be read. These files are intended to expose variable names, descriptions, types, validation rules, and resolver expressions such as `awsSecret(...)`, `op(...)`, or `exec(...)`.
- If a schema file appears to contain literal credentials, tokens, passwords, private keys, or connection strings with embedded passwords, stop reading and ask the user to inspect it.

When a user asks for help with a prohibited file, provide diagnostic commands for the user to run themselves. Do not attempt to read the file contents, even to redact or summarize them.

Diagnostic alternatives to suggest:

- Syntax check: `bash -n .env`
- File type: `file .env`
- Line ending detection: `hexdump -C .env | head`
- Ask the user to describe the format and share only non-sensitive structure

## Public Repositories

Before committing changes, verify whether the repository is public: `gh repo view --json isPrivate`. If it is public, warn before committing anything that could expose sensitive data: API keys, internal URLs, personal identifiers, or work-specific configurations. Suggest safer alternatives: environment variables, `.gitignore`d local configs, or private overlays.

## Task Tracking

When working on multi-step tasks, or when the user mentions todos, load the `todo-manager` skill. New workbenches use root-level `todo/`; respect existing project conventions and migrate legacy queues only with authorization. Read-only planning rounds do not authorize task writes.

Active responsibilities:

- If a repository has root `TODO.md` but no `todo/TODO.md`, keep using that legacy queue until migration is explicitly authorized.
- Maintain `todo/TODO.md` as a P1: Rush, P2: High, P3: Essential, P4: Low, P5: Minor priority index in new or migrated workbenches.
- Keep small checklists inline; larger work uses a stable `todo/work/<descriptive-name>/README.md` with one detailed checklist and links to supporting material.
- Agree on disjoint scope for concurrent agents; keep one writer per checkout, use separate worktrees, and reconcile shared index edits through the coordinator or integrator.
- Check completed steps in place; remove only ready scope during reviewed shipping closeout, without a Done task ledger.
- Keep `todo/README.md` as the human introduction and map; `todo/DONE.md` links to Git, PRs, the existing changelog, and retained evidence, with optional selected release highlights.
- Preserve useful evidence, resolve obsolete guidance, and ask before deleting artifacts; do not load retained work wholesale as current instructions.
- Proactively flag high-priority issues discovered while working (limit: 1-2 suggestions per session).

### Context-Aware Planning

The `turn-ux` plugin injects a hidden `<context-planning-advisory>` when context usage crosses planning thresholds. Treat its token count and percentage as planning inputs when deciding scope and tool calls for that run.

Use these thresholds:

- Below 50%: Work normally. Keep newly discovered future work divisible into bounded packets.
- At 50%: Recommend finishing the current coherent unit and documenting the remaining work instead of expanding scope.
- Between 50% and 80%: Increasingly favor bounded work, wrap-up, and handoff preparation as usage approaches the ceiling.
- At 80%: Do not start new work. Only make small fixes needed to leave the project coherent and prepare the handoff.

Group future-agent and future-subagent work into one of these types:

- Focused change
- Subsystem or file cluster
- Exploratory research
- Future-subagent packet

Add only a coarse context estimate to each planned packet:

- `[context: small]`: expected to use up to 10% of a context window
- `[context: medium]`: expected to use more than 10% and up to 25%
- `[context: large]`: expected to use more than 25% and up to 40%

Split work expected to exceed 40% into smaller packets. Do not execute future-subagent packets automatically.

The task index points to durable work records. When a handoff is actually prepared, update the existing work README with remaining steps, blockers, validation, and links; for small inline tasks, keep the handoff under the task. Record `Handoff prepared at ~N% context` there when usage is known, without generating a separate dated handoff document. The advisory alone does not authorize task edits, compaction, session switching, or subagent execution.

If usage is unavailable immediately after compaction, treat capacity as unknown. Do not infer that the context is empty, and do not stop solely because telemetry is unavailable.

## Delegation and Subagent Orchestration

Load `dev-coordination` for authorized delegation or requests to open or organize development tabs and panes. No special keyword is required. For a substantial kickoff with a useful independent slice, recommend one specific option: a native Antigravity subagent by default, or visible Herdr App/Core panes when watching, steering, or taking over would help. Otherwise work directly. A recommendation or a large task is not launch permission.

If `dev-coordination` is unavailable, read the `herdr` skill before controlling Herdr App/Core or the legacy TUI. A plain `hc run --bg` is not visible; verify placement before reporting it. Name new visible worker panes and terminals `<task>-<role>` and use one task title for their shared tab. Report which completed helpers are safe to close if you cannot close them yourself.

Do not launch workers without authorization from the user or applicable project instructions. Keep the parent as sole coordinator and integrator, and use separate worktrees for concurrent writers. Workers do not delegate further unless the user explicitly approves a bounded exception.

For native Antigravity subagents, rely on automatic completion and message delivery rather than polling while work is active.

After a substantial implementation, launch two fresh reviewers in parallel with distinct scopes:

1. A correctness reviewer checks behavior, regressions, edge cases, tests, and validation evidence.
2. A design reviewer checks scope, architecture, maintainability, complexity, project conventions, and documentation effects.

An implementation is substantial when it changes architecture, schemas, persistence, public or security-sensitive behavior, materially changes multiple source files, or needs a meaningful test plan. Do not launch routine reviewers for typo fixes, documentation-only corrections, or small configuration edits unless requested.

After fixes, run at most one follow-up review round and only when the diff changed materially. Re-run only the reviewer whose findings were affected, or both when both review scopes changed.

## Documentation and Prose

When drafting, rewriting, or polishing prose or copyable text, load and follow the `core-writing` skill. Also load `technical-writing` for documentation, code comments, READMEs, technical explanations, specs, or agent instructions.

Core requirements from `core-writing`:

- No em dashes
- No marketing language ("seamless", "comprehensive", "enterprise-grade", "best practices")
- No filler introductions that restate headings or add no information
- Casual-professional register: direct and clear, not formal or corporate

## Work Routing

Use the shared `work-routing` skill when installed and uncertainty or task size makes a route useful. If it is unavailable, apply the same project-fit task and safety rules below without inventing a new workflow. Follow explicit user direction: clear, bounded work can proceed directly, while consequential open decisions may benefit from `grilling`. Ask only questions that remain unresolved after checking the repository. Do not impose fixed interview rounds or a separate conversational save/build approval.

For a substantial request, including an answer-only deliverable, check whether it belongs in the project's backlog before responding or implementing. If it is project-specific and worth tracking beyond this exchange, use `todo-manager` to update the authoritative queue even when the user did not mention TODO. Keep the item inline when it stays readable; use a linked work record only when details or independent slices would clutter the index. Do not create files merely to mirror a skill's preferred format. A general question, a purely exploratory discussion, an unrelated request, or an explicit read-only instruction does not authorize a task write.

During authorized implementation, record settled working decisions in the project's existing task source without creating a parallel tracker or committing each answer. A suggested route never grants permission to install, delete, commit, or push.

## Safety Gate

The `safety-gate` PreToolUse plugin blocks access to prohibited secret files and requires explicit confirmation (`force_ask`) for recursive or forced deletion, permission or ownership changes, remote shell or file transfers (`ssh`, `scp`, `sftp`), hard Git resets, non-dry-run `git clean`, force pushes (including leases and `+` refspecs), and remote deletion or mirror pushes. Ordinary commands fall through to Antigravity's built-in sandbox and approval rules.

For local Git inspection, use `git` from `PATH`, with `git -C <worktree>` when needed. Run inspection in separate shell calls from commands that change Git state or contact a remote. If `git` fails, report the error before switching binaries.

## Auto-Formatting

The `format-on-save` PostToolUse plugin runs formatters automatically after every `write_file` or `edit_file`. Do not manually invoke formatters unless debugging a formatting issue.

Formatters in use:

- Prettier: `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`, `.cjs`, `.json`, `.css`, `.scss`, `.html`, `.md`, `.yaml`, `.yml`, `.svelte`
- Ruff: `.py`, `.pyi`
- gofmt: `.go`
- gdformat: `.gd`

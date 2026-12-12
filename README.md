# pi-clean

Custom [pi](https://github.com/badlogic/pi) package collection.

## Install

```bash
pi install git:git@github.com:mtrenker/pi-clean.git
```

### Load skills directly from a checkout

For local development, point each harness at the same checkout. The examples below use
`/home/martin/code/pi-clean`; substitute your checkout path. Branch switches and edits then
change the source each harness reads. Restart the harness after setup to refresh discovery.

- **Pi:** include the checkout's absolute path in the `packages` array in
  `~/.pi/agent/settings.json`. Replace any Git-installed pi-clean entry to avoid loading it
  twice. Pi reads the extensions and skills declared in this checkout's `package.json`.
- **Claude Code:** set `env.CLAUDE_CODE_PLUGIN_DIRS` in `~/.claude/settings.json` to
  `/home/martin/code/pi-clean`, preserving any other configured plugin directories. Claude
  reads `.claude-plugin/plugin.json` and exposes the skills as `pi-clean:<name>`.
- **Codex:** add one bundle symlink under the existing global skills directory:

  ```bash
  mkdir -p ~/.agents/skills
  ln -sT /home/martin/code/pi-clean/skills ~/.agents/skills/pi-clean
  ```

  This adds the whole bundle without replacing other global skills or linking each skill
  separately. Newly added skill folders are included on discovery, and `_shared` resources
  remain in the checkout. Verified with Codex CLI 0.159.0: all seven skills resolve to checkout
  paths and appear as `pi-clean:<name>`. The command refuses to overwrite an existing destination.

Codex marketplace installation copies even local plugins into its cache. Use the bundle link
for live checkout development; `plugin.json` remains available for packaged distribution.
If migrating from the personal marketplace setup, run
`codex plugin remove pi-clean@martin-local` and remove its entry from
`~/.agents/plugins/marketplace.json`, preserving any other plugins. An empty marketplace file
can be removed. See the [Codex skill discovery documentation](https://learn.chatgpt.com/docs/build-skills)
and [plugin installation documentation](https://developers.openai.com/plugins/build/plugins).

## Extensions

### 🛡 [Agent Guard](extensions/agent-guard/README.md)

Adds focused guardrails for catastrophic shell commands, sensitive file paths, and secret-like tool output while preserving normal agent autonomy.

### ◩ [Visual Design Relay](extensions/visual-design/README.md)

Prototypes repo-native, Plate-compatible visual artifacts: select a stable design node in the browser, discuss it with Pi, and watch validated agent mutations or external file edits appear live. Start the included artifact with `/design designs/example.design.json`.

## Check a local web flow

With a local preview already running, give Pi a route, an action and the result you expect:

```text
/webcheck /settings Open keyboard shortcuts, press Escape and check that focus returns to the opener.
```

This [prompt template](prompts/webcheck.md) asks Pi to try the keyboard path, inspect screenshots
at several widths and report layout, console and network failures. Name the approved browser
tool in the project's preview instructions or tell Pi directly. If Pi cannot verify the preview,
data isolation or tooling, it should stop and tell you what's missing. Use a route without
credentials or tokens.

## Interactive delegation with Herdr

Pi-clean intentionally does not ship a subprocess delegation tool or duplicate Herdr command reference. Its `interactive-agent-sessions` skill maps short requests to predictable Claude and Codex launch profiles and placement; it reads Herdr's own skill from `herdr --skill` as the canonical guide to current pane, workspace, output, focus, and intervention commands.

Choose the delegation boundary by risk:

- Assign any product, UX, interaction, visual, architecture, API, or data-model design exclusively to Claude Opus 5.5. Fable may coordinate but must not implement code or delegate coding to another Fable unless Martin explicitly requests Fable implementation for that specific task. Use Opus or Codex as coding workers. Pi and Codex may investigate constraints, implement the durable Opus direction, and validate it, but must not originate or materially revise unresolved design.
- For bounded read-only investigation, split a pane in the current Herdr workspace only when sharing the checkout is safe.
- When delegating from inside an issue worktree, keep the delegate in that worktree's existing workspace as a sibling pane or a named tab. One worktree has one semantic workspace, so never open a second one for the same checkout.
- Keep one writer at a time in a shared worktree. Read-only delegates may run alongside the writer; a writing delegate takes that role exclusively while the coordinator holds still.
- For a new issue's implementation, or any mutation of another checkout, use `scripts/github-work.mjs start-issue` so the agent receives an isolated linked worktree and workspace.
- For independent pull-request review, use `scripts/github-work.mjs review-pr` so the reviewer receives a detached review worktree in a named tab of a workspace this repository already has.

Keep delegated agents visible. First observe the pane reach `working`; a pane that never does may not have launched correctly. After that, treat either `done` or `idle` as settled, read the pane output, and surface `blocked` for operator attention. Viewing a completed pane acknowledges Herdr's ephemeral unread `done` state and may change it to `idle`, so never wait only for `done`. The operator can focus the pane at any time to guide, interrupt, or resume the agent.

The `interactive-agent-sessions` skill defines the current version-verified non-prompting profiles: Claude bypasses permission prompts, while Codex suppresses approvals but retains an explicit read-only or workspace-write sandbox. These local profiles do not authorize publishing reviews, approving, merging, deleting remote branches, or any other protected remote mutation without explicit operator approval. Claude's bypass mode is not a host sandbox; the isolated worktree protects Git state, not the host, pending separate sandbox hardening.

## GitHub issue and pull request workflow

GitHub issues are the durable mental model for work. Each implementation uses one bounded issue, one managed worktree, one semantic Herdr workspace, and independent or human review. A review keeps its own detached checkout but lives in a tab of that workspace, so one issue stays in one place on screen. That worktree delivers one pull request, or a stack of layer pull requests when the change is worth reading in several units.

Agents stop for Martin's judgment at consequential UI/UX decisions and bring a running preview to the question, rather than presenting a finished surface at the end. An assigned task covers its commits, pushes, and ready pull request, where Martin reviews the code; merging stays a separate authorization, and saying "merged" lets the agent clean up once it has verified the work is preserved. See [Reviewable delivery](docs/reviewable-delivery.md).

The package includes reusable skills. Pi loads them through the package manifest, and Claude Code
loads the same directory as a plugin named `pi-clean` when `CLAUDE_CODE_PLUGIN_DIRS` in the personal
settings names the checkout, so a skill shows up as `pi-clean:<name>` in every Claude session:

- `experience-design-quality` for emotionally fitting, distinctive, accessible experience design across product contexts.
- `interactive-agent-sessions` for visible, focusable Claude, Codex, and Fable sessions with deterministic models, effort, permissions, prompts, and Herdr placement.
- `github-issues` for Projects, issue hierarchy, dependencies, milestones, grooming, and human/agent readiness.
- `github-pull-requests` for opening PRs, independent reviews, checks, merge preparation, and cleanup.
- `boyscout` for explicitly requested cleanup of one related finding during an existing task, without a separate ticket.
- `prose-quality` for direct, natural human-facing prose that keeps technical meaning exact.
- `proton` for Proton Pass CLI (`pass-cli`) work that keeps secrets out of agent context: session isolation, `run` and `inject` secret delivery, items, sharing, agent tokens, and the SSH agent. It covers pass-cli only.
- `react-composition-quality` for maintainable React composition, render-ready data, and simple UI contracts.

Invoke `/skill:boyscout` in Pi during an authorized task (`/reload` first in an already-running
session); it is never automatic. It reads the working repository's root `boyscout.md`, whose
entries need only a problem, affected paths and a validation check; see the
[entry example](skills/boyscout/SKILL.md#keep-findings-local).

The package also provides deterministic, read-only cross-repository issue grooming. User portfolio configuration lives in `~/.pi/agent/github-workflow.json` (override with `PI_GITHUB_WORKFLOW_CONFIG`); the package never creates it during inspection. Use `/github-add`, `/github-groom`, or `/github-daily`, or run:

```bash
node scripts/github-planning.mjs snapshot <portfolio> --format json
node scripts/github-planning.mjs groom <portfolio>
node scripts/github-planning.mjs daily <portfolio>
```

See [the deterministic issue-grooming guide](docs/github-planning.md) and its placeholder-only [configuration example](docs/github-workflow.example.json).

Issue implementation and independent reviews run in isolated worktrees. Inside Herdr, issue author worktrees use Herdr's native linked-worktree lifecycle:

```bash
node scripts/github-work.mjs start-issue 123
node scripts/github-work.mjs review-pr 456 --reviewer codex
node scripts/github-work.mjs status
node scripts/github-work.mjs cleanup-pr 456
node scripts/github-work.mjs finish-issue 123 --delete-branch
node scripts/github-work.mjs profiles
node scripts/github-work.mjs launch-command --profile codex-sol-read --prompt 'Investigate the parser.'
```

Issue authors and reviewers default to the `claude-opus` profile. `scripts/agent-profiles.mjs` holds every model, effort, permission, and delegation setting; `launch-command` prints the exact command so skills and recipes do not retype flags. See [Agent launch profiles](docs/agent-launch-profiles.md) for how a launch is rendered and [Model selection](docs/model-selection.md) for which model each profile pins.

Worktrees are stored outside project folders under `~/.local/share/agent-worktrees/github.com/<owner>/<repo>/`. Outside Herdr, `start-issue --agent none` retains a direct-Git fallback; Herdr-managed issue work requires native worktree support in Herdr 0.7.3 or newer.

Set `FLIGHTDECK_TELEMETRY_FILE` to emit compatible worktree and agent-start events to Flightdeck's JSONL telemetry input. Repository-specific policy remains in each project's `AGENTS.md`. See [the GitHub workflow guide](docs/github-workflow.md) for Project-based work admission, issue hierarchy, cognitive-budget limits, lifecycle, safety, Herdr, and Flightdeck details.

## Structure

```text
pi-clean/
├── extensions/agent-guard/ # Shell, path, and output safety guardrails
├── extensions/visual-design/ # PlateJS visual artifact relay
├── designs/                # Example repo-native visual artifacts
├── skills/                 # GitHub workflow, code-quality, and Proton Pass skills
├── .claude-plugin/         # Marks the checkout as a Claude Code plugin exposing skills/
├── scripts/                # GitHub issue/worktree helpers
└── prompts/                # GitHub issue grooming and local web checks
```

## License

MIT

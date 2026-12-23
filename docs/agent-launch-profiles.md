# Agent launch profiles

Owner: Claude Opus 5, recorded 2026-09-09 for issue #41. Model pins revised 2026-09-24 by Claude
Opus 5 for issue #45. This document is the durable design for how this repository starts
interactive Claude, Codex, and Pi sessions. Implementation follows it; when the two disagree, the
code is wrong until this document is revised.

Which model each profile names, and the evidence behind that choice, is decided in
[Model selection](model-selection.md).

## Problem

Launch settings were duplicated. `scripts/github-work.mjs` pinned Opus and Sol in
`managedAgentCommand`, the `interactive-agent-sessions` skill repeated the same flags as prose and
shell recipes, and `docs/github-workflow.md` still described the removed Codex `--full-auto` alias.
`start-issue` defaulted to `pi`, whose model, effort, and tool policy come from personal settings,
while the skill named Claude Opus 5 as the default development model. Nothing stated whether a
worker may spawn its own workers.

## Single source of truth

`scripts/agent-profiles.mjs` holds every executable launch setting: program, model, effort range and
default, permission or sandbox flags, and the native-delegation control. Nothing else may spell a
model name or a permission flag.

- `scripts/github-work.mjs` imports the module for managed issue authors and PR reviewers.
- Skill recipes and ad-hoc launches read the same strings through
  `node scripts/github-work.mjs launch-command --profile <id> [--effort <level>] --prompt <text>`,
  which prints one shell command on stdout.
- `node scripts/github-work.mjs profiles` prints the resolved table as JSON for inspection and for
  documentation checks.

A recipe that hand-writes `claude --model ...` is a defect, not a shortcut.

## Profiles and defaults

| Profile | Program | Model | Default effort | Execution | Native delegation |
| --- | --- | --- | --- | --- | --- |
| `claude-opus` | `claude` | `claude-opus-5-6` | `high` | `--permission-mode bypassPermissions` | disabled |
| `claude-fable` | `claude` | `claude-fable-5-2` | `high` | `--permission-mode bypassPermissions` | disabled |
| `codex-sol-write` | `codex` | `gpt-6.2-sol` | `high` | `--ask-for-approval never --sandbox workspace-write` | disabled |
| `codex-sol-read` | `codex` | `gpt-6.2-sol` | `medium` | `--ask-for-approval never --sandbox read-only` | disabled |
| `codex-astra-write` | `codex` | `gpt-6.3-astra` | `medium` | `--ask-for-approval never --sandbox workspace-write` | disabled |
| `pi-ambient` | `pi` | ambient | ambient | ambient | uncontrolled |

Helper defaults:

- `start-issue` defaults to `--agent claude`, which resolves to `claude-opus`. The previous `pi`
  default is now an explicit opt-in.
- `review-pr` keeps `--reviewer claude`, also `claude-opus`.
- `--agent none` still creates the worktree without starting an agent.
- Managed launches use the profile's default effort. For a different effort, create the worktree with
  `--agent none` and launch the root pane with `launch-command --effort <level>`.

`claude-fable` and `codex-astra-write` are reachable through `launch-command` only. Coordination is
a selective choice for parallel or long-running work, so no helper command defaults to Fable, and no
launch path assigns work to both vendors by default. `codex-astra-write` is the opt-in escalation to
OpenAI's frontier model for a task Sol has already failed or is plainly unsuited to; `--agent codex`
and `--reviewer codex` still resolve to Sol. See [Model selection](model-selection.md) for why Astra
is a profile rather than a default, and why its effort starts at `medium`.

Model and effort are pinned per launch. Fable is pinned to `claude-fable-5-2`; the bare `fable`
alias is rejected because it resolves differently through the apps gateway.

## Effort

Claude accepts `low`, `medium`, `high`, `xhigh`, `max`. Codex accepts those plus `ultra`. Pi is
ambient and takes no effort argument from this repository.

OpenAI documents `ultra` as maximum reasoning with automatic task delegation, which runs subagents,
and every Codex profile here disables native delegation. Do not select `ultra` for a Codex profile
until that contradiction is resolved in its own issue; the effort remains accepted so this refresh
changes no control. Reasoning efforts do not map exactly between model generations, so a level is a
starting point to adjust, not a constant across a model change.

The profile module validates the requested effort against the profile's own set and fails before
launch. Handling of an unrecognized value inside each CLI is version-dependent, so an unsupported
value never reaches it. Delegation settings do not vary with effort: the same control is applied at
`low` and at `ultra`.

## Native delegation

Managed sessions must not spawn their own hidden workers. Delegation stays visible in Herdr as
panes and tabs a human can read, interrupt, and resume, because operator repair time, not model
throughput, is the binding constraint. Use `--no-focus` for new delegates and report their location
without switching focus unless Martin explicitly asks.

`launchCommand` appends the delegation boundary to every prompt it renders, so the instruction
reaches ad-hoc `launch-command` launches and skill recipes, not only managed issue and review
prompts. The prompt is the binding rule; the flags below are a second layer.

Checked Claude Code 2.1.346, Codex CLI 0.177.3 and Herdr 0.9.5 on 2026-12-15 (#77):

- Codex: `--disable multi_agent --disable multi_agent_v2`. Local `features list` showed the
  deprecated switch on and the stable v2 switch off. With both overrides it reported both off.
  Pin both rather than rely on a changing default. Earlier CLIs may reject unknown switches.
- Claude: `--disallowed-tools Agent,Workflow`. The tools reference gives `Agent` as the canonical
  name of the tool that spawns a subagent and `Workflow` as the one that runs a script orchestrating
  many subagents in the background; both are the strings permission rules match. The permissions
  documentation states that rules evaluate deny first and that a bare tool name in a deny rule
  removes the tool from the model's context entirely, so this is tool removal rather than a prompt
  that `bypassPermissions` skips. A deny rule naming no known tool produces a startup warning, which
  is how a wrong name surfaces.
- Pi: none. Pi ships no built-in sub-agents, but it loads extensions from personal settings, and an
  extension can register a sub-agent tool. This repository does not control that surface, so
  `pi-ambient` reports its delegation as `uncontrolled` rather than disabled.

Every launch also ends its options with `--` before the prompt, so a prompt that starts with a dash
reaches the agent as text. Without it, `--prompt '-h'` made all three CLIs print help and exit.

### Enforcement limits

These are boundaries, not guarantees. State them this way in any report:

- The Claude and Codex flags were not verified end to end in a live session; the documented
  mechanisms and their visible failure modes are the evidence.
- The Claude rule covers the two documented spawning tools. Messaging tools such as `SendMessage`
  and `ListAgents` can still reach agents and sessions that already exist; this control is about
  spawning, not messaging, and it is not a capability audit.
- `pi-ambient` has no delegation control at all. Only its prompt carries the boundary.
- Every profile keeps a shell. Any of them could start another agent through `bash`, and no flag
  here prevents that.
- Codex `workspace-write` and Claude `bypassPermissions` limit prompting, not the host. A worktree
  isolates Git state, not the machine.
- Neither profile authorizes a remote mutation. Pushing a task's own branch and opening its pull
  request come from the assignment under [routine delivery](../skills/_shared/github-workflow.md#routine-delivery);
  publishing reviews, approving, merging, force-pushing, and deleting remote branches still need
  Martin's explicit approval.

## Instruction loading

Checked 2026-09-29 for issue #53 against Pi 0.87.1, Claude Code 2.1.283, and Codex CLI 0.157.1 on
this machine, using Pi's shipped documentation, strings in the Claude and Codex binaries, the
personal settings files (read, not changed), and the Claude session that did the check. Not
exercised in a live Pi or Codex session.

The managed prompt is the only channel that reaches every harness. `start-issue` writes the
increment rule and the update shape into the author's prompt, and `review-pr` asks the reviewer for
the same shape, with the verdict as Result and file and line evidence as Check, whichever agent runs. `launch-command`
appends only the delegation boundary, so an ad-hoc launch carries those rules only when its prompt
does; the handoff template in `interactive-agent-sessions` includes them for that reason.

| Harness (September 2026) | Context file | pi-clean skills | Gap |
| --- | --- | --- | --- |
| Pi | `AGENTS.md` or `CLAUDE.md` from the working directory and its parents, plus the agent directory, which has none | Listed by name and description from the package `~/.pi/agent/settings.json` declares, `../../code/pi-clean`: whatever branch the primary checkout has. The model reads a full `SKILL.md` only when it picks that skill | In another repository pi-clean's `AGENTS.md` is not loaded, so a manual session follows the rules only if it opens the relevant skill |
| Claude Code | `CLAUDE.md`, or `AGENTS.md` where a project has no `CLAUDE.md` (the default `claude-md-or-agents-md`); no `~/.claude/CLAUDE.md` exists | Listed as `pi-clean:<skill>` in every session once the checkout is loaded as a plugin: `.claude-plugin/plugin.json` marks the repository as one, and the personal setting `env.CLAUDE_CODE_PLUGIN_DIRS` (or a symlink to the checkout under `~/.claude/skills/`) points Claude at it. Read live from whatever branch is checked out; edits show after `/reload-plugins` or a new session. Verified on Claude Code 2.1.284 on 2026-09-29 | In another repository pi-clean's `AGENTS.md` is not loaded, so a manual session follows the rules only if it opens the relevant skill, as with pi. `--disallowed-tools Agent,Workflow` removes spawning tools and does not affect instructions |
| Codex | `AGENTS.override.md` or `AGENTS.md` from the project root and scoped directories, plus `~/.codex/AGENTS.md`, which does not exist | Not discovered. Codex reads `~/.codex/skills`, `~/.agents/skills`, and project `.agents/skills`, which hold only its system skills and `hf-cli` | Same as Claude Code |

That table describes the September setup. The current [checkout instructions](../README.md#load-skills-directly-from-a-checkout)
use a package for Pi, a plugin for Claude Code and a bundle symlink for Codex. The local link
was present on 2026-12-15. Discovery does not guarantee a model loads the right skill.

## Compatibility assumptions

- Claude Code 2.1.354 or newer for Opus 5.6 (see [model selection](model-selection.md)).
  The `verifiedClis` snapshot predates this model change.
- Codex CLI 0.177.3, Herdr 0.9.5, `HERDR_ENV=1`, and Herdr 0.7.3 or newer for
  the native worktree API.
- Herdr lifecycle commands used by recipes: `herdr pane current`, `pane split`, `pane rename`,
  `pane run`, `tab create`, `agent wait`, `agent read`, `agent prompt`. `herdr wait` no longer exists.
- Herdr's own skill is read from `herdr --skill` at session start. This repository ships no copy of
  it, and none is installed in a personal skill directory on this machine.
- Version drift is expected, and it fails visibly only where the CLI checks the input: a removed
  flag is an unknown argument, an unknown Codex feature name exits non-zero, and a deny rule naming
  no known tool warns at startup. A renamed tool or a silently accepted setting is not covered, so
  re-check the flags in this document when a CLI updates.

## Tradeoffs

- Defaulting `start-issue` to Opus buys a reproducible launch and design ownership in the same
  session. Its cost relative to the previous ambient Pi default is unknown, because that default's
  provider, model, and effort come from personal settings. Accepted; `--agent pi` remains.
- Pi stays supported but is marked ambient. Its model and effort come from personal settings, so its
  runs are not reproducible from this repository. Accepted rather than pinning Pi settings the
  repository does not own.
- Disabling native delegation removes parallel internal subagents, including read-only exploration,
  from managed sessions. Accepted: an invisible subagent produces work no human reviewed.
- `launch-command` adds a process call to each recipe. Accepted as the only way recipes and the
  helper share one source instead of two copies that drift.

## Non-goals

Benchmark campaigns, automatic model selection, and default promotions, including Astra, Sonnet,
and Terra/Luna. Host sandboxing. A scheduler, agent framework, schema ecosystem, or telemetry
service. Changes to personal settings or external skills. Non-interactive subprocess delegation.

## Acceptance criteria

1. One module holds every launch setting, and both the helper and the skill recipes read it.
2. `start-issue` and `review-pr` defaults are stated in the helper, this document, and the skill,
   and a test asserts the resolved command.
3. No active recipe or launch path invokes `--full-auto`, `danger-full-access`, `herdr wait`, or the
   bare `fable` alias. Naming them while documenting the migration is expected.
4. Rendered commands match the profile metadata that `profiles` reports, at every supported effort,
   asserted by test: a profile claiming a disabled control renders it, one that does not claim it
   does not, and the execution value is the one reported.
5. An unsupported profile, effort, or agent fails with a non-zero exit and a message naming the
   supported values.
6. Documentation describes delegation control as a boundary with named limits, never as a
   guarantee.

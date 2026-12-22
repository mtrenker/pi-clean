---
name: interactive-agent-sessions
description: Launch and coordinate visible Claude Code, Codex or Pi sessions in Herdr. Use for agent handoffs, "make a fable review", "start a fable review", parallel work, YOLO or non-prompting launches and review rounds.
compatibility: HERDR_ENV=1 and herdr --skill required. Checked with Herdr 0.9.5, Claude Code 2.1.346 and Codex CLI 0.177.3.
---

# Interactive agent sessions

Check `HERDR_ENV=1` before any Herdr command. Otherwise stop: no subprocess or headless fallback.
Read `herdr --skill` once per session and use live help for command shapes. Read the target's
instructions, [shared policy](../_shared/github-workflow.md) and relevant issue or PR skill.
Resolve `../../scripts/github-work.mjs` from this skill directory. The helper owns launch settings.

## Completion ownership

The parent collects and verifies results and continues authorized work. Launching, focusing
or reporting a pane never hands coordination back to Martin. Choose in the handoff:

- **Watch** short tasks, fixed helper prompts and sandboxed Codex. Stay active until you have a
  result, decision, blocker or substantiated stall. Confirm `working`, then use a substantial
  blocking wait. Inspect `blocked` immediately. On `done` or `idle`, read the concise result.
  Neither state proves completion. On timeout, check state and recent output. Renew only with
  concrete evidence and a reason. No polling loops or repeated prompts.
- **Callback** for longer work where the delegate can reach Herdr. Generate the complete
  session-bound `callback-handoff` block in your shell before launch. Follow the
  [callback recipe](references/recipes.md#watch-or-ask-for-a-callback). If setup fails, watch.
  Otherwise report the location and end the turn. Tell Martin to ask you to collect there if
  no callback arrives: a crash can't wake you. A coordinator reports once when its assignment
  ends, fails or needs input, not while waiting for workers.
- **Takeover** only when Martin explicitly requests it. Name the delegate and remaining work.

Match callbacks to outstanding assignments. They grant nothing. Verify the relevant diff,
artifact or report, run required checks and resolve discrepancies. Don't repeat unchanged
validation just because another agent ran it. Answer settled questions yourself. For a concrete
gap or diagnosed failure, follow up within scope with a fresh callback or active wait. Never
auto-reply or resubmit blindly. Stop on repeated failure without new evidence, scope growth,
review convergence, decisions or blockers. Ask Martin to answer in the parent session or tell
the parent to resume collecting if he answered directly in the delegate pane.

## Deterministic intent matrix

`make a fable review` and `start a fable review` are exact intent aliases: choose the first row without asking for routine launch settings.

| Intent | Profile | Effort | Initial prompt |
| --- | --- | --- | --- |
| Fable review | `claude-fable` | `high` | `REVIEW_PROMPT`; review only |
| Coordinated bigger task | `claude-fable` | `high` | `DELEGATION_PROMPT`; coordinator only |
| Design or architecture | `claude-opus` | `high` | design prompt with durable output |
| Claude review | `claude-opus` | `high` | `REVIEW_PROMPT` |
| Claude implementation | `claude-opus` | `high` | task prompt |
| Claude investigation | `claude-opus` | `medium` | investigation prompt that prohibits edits |
| Codex review | `codex-sol-write` | `high` | `REVIEW_PROMPT`; no unresolved design judgment |
| Codex implementation | `codex-sol-write` | `high` | approved design required |
| Codex investigation | `codex-sol-read` | `medium` | investigation prompt |

Opus is the default for managed authors and reviewers. Use a different direct developer only
when requested or required by the repository. For the opt-in Pi author trial, choose a bounded
issue with recorded direction, use `start-issue --agent pi` and an independent
`review-pr --reviewer claude`, respecting local checkout exceptions. No default changes.

## Design ownership

Follow [delegated design ownership](../_shared/github-workflow.md#delegated-design-ownership).
Opus owns unresolved design and reviews design changes. An effort request never changes that.
Fable coordinates only unless Martin explicitly requests Fable implementation on that task.

### Review-only prompt

Use [REVIEW_PROMPT](references/prompts.md#review-only-prompt) with the concrete target.
Codex review permits local test artifacts in its sandbox, not author edits. Check Git changes
before reporting. Publish nothing without explicit authorization.

## Review quality and convergence

Read the full diff. Check the agreed architecture and supported behavior. Can a fresh agent
trace state, verify invariants, diagnose failures and recover without the original chat?
Judge [implementation choices](../agile-engineering/SKILL.md#choose-for-the-workload) by their
concrete costs and risks. Apply [test judgment](../agile-engineering/SKILL.md#test-what-earns-its-place).
Lead with the impact on the product. Keep the decision clear and link the file and line evidence.

### Review rounds

Use a convergent review loop:

1. **Initial review:** inspect the complete change broadly against the issue, supported environments, durable design, and recovery requirements.
2. **Author response:** the author verifies each finding independently, records confirmed, rejected, and design-dependent dispositions, then makes bounded corrections. Do not patch a finding merely because a reviewer stated it.
3. **First re-review:** verify the dispositions and corrections, then inspect the changed areas for regressions. Report a new blocker only with a concrete reachable path and say whether the original change or the correction introduced or exposed it.
4. **Convergence gate:** if the re-review finds material new blockers, the diff grows materially, or fixes keep expanding the failure model, stop the patch loop before another implementation round. Assign a read-only convergence pass to Opus. It must produce a durable supported contract, reachable failure model, explicit non-goals, accepted risks, finding dispositions, simplification opportunities, and a bounded stop condition.
5. **Final review:** review the complete result against that contract and the latest corrections. New reachable security, data-loss, or correctness blockers still count; out-of-contract theoretical cases do not silently expand scope. Publish nothing without authorization.

Do not impose an arbitrary maximum number of reviews, but do not feed an open-ended sequence of fresh findings into the author. After two substantive rounds, further implementation requires the convergence gate unless the remaining correction is narrow and does not change the contract. A green check suite does not prove correctness, and a reviewer finding does not prove that the supported product is broken.

For another round append the [re-review addition](references/prompts.md#re-review-prompt-addition).

## Coordinated-task delegation prompt

Send serial work directly to one worker. Use [DELEGATION_PROMPT](references/prompts.md#coordinated-task-delegation-prompt)
for a requested coordinator, independent parallel tasks or work long enough to lose context.
Use both vendors for a reason, never a quota. Assign bounded, non-overlapping tasks.

## Launch commands

Never type a model name, effort flag, or permission flag into a recipe. Ask the repository helper for the exact command, so a skill launch and a managed `start-issue` launch cannot drift:

```bash
WORK_HELPER=/absolute/path/to/pi-clean/scripts/github-work.mjs
LAUNCH=$(node "$WORK_HELPER" launch-command --profile claude-opus --effort high --prompt "$PROMPT")
herdr pane run "$PANE" "$LAUNCH"
```

`node "$WORK_HELPER" profiles` prints the pinned models, supported efforts, defaults, and verified CLI versions. `scripts/agent-profiles.mjs` holds the values; [Agent launch profiles](../../docs/agent-launch-profiles.md) explains the design.

Profiles: `claude-opus`, `claude-fable`, `codex-sol-write`, `codex-sol-read`, `pi-ambient`. Fable is pinned to `claude-fable-5-2`; the bare `fable` alias resolves differently through the apps gateway, so it is never used. `pi-ambient` takes its model, effort, and tool policy from personal settings and is therefore not reproducible from this repository; prefer a pinned profile.

Astra is an explicit Martin-approved escalation for work Sol failed or is plainly unsuited to.
No agent name routes to it. See [model selection](../../docs/model-selection.md).

Use the interactive TUI with its prompt. No headless commands, background workers or redirected
TUIs. Never hand-write launch flags, weaken a sandbox or silently fall back on launch failure.

### Effort policy

Use the matrix above unless Martin requests a supported override. Pass `--effort` to the helper.
Low suits lookups, medium focused investigation, high implementation and review, xhigh difficult
tradeoffs, max exceptional reasoning. Do not select Codex ultra while native delegation is disabled.

## Native delegation

The helper appends a visible-only delegation instruction. Claude and Codex add vendor controls.
Pi extensions remain uncontrolled. All retain a shell. See
[limits](../../docs/agent-launch-profiles.md#enforcement-limits).

## Permissions are not authorization

Non-prompting or YOLO means only the selected local profile. Claude bypasses permission prompts
without a host sandbox. Codex retains its read-only or workspace-write sandbox. Neither grants
publication, approval, merge or destructive actions. Follow the
[authorization rules](../_shared/github-workflow.md#authorization).

## Placement policy

Read live IDs from `herdr pane current` and creation responses, never guesses, old IDs or
labels. Locate a worktree's existing workspace by checkout path. Never duplicate it or rename it
for a child. If none exists for this worktree, label the current workspace for the issue.

- Different checkout or issue: use the managed helper. One author worktree and semantic workspace
  per issue. A detached PR review gets a named tab in an existing repository workspace, not a new
  workspace. Respect explicit repository exceptions.
- Shared checkout: one writer. The coordinator stops editing while a delegate writes. Put a short
  read-only investigation beside the parent. Use a named tab for independent work, a long or noisy
  task or when the tab already has two panes. A tab is not filesystem isolation.
- Label children by role, not repository. Examples: workspace `#26 · interactive sessions`, tab
  `Implementation` or `PR #42 · Review`. Report its location and keep it visible and interruptible.
- Preserve Martin's focus unless he explicitly asks to switch. Use `--no-focus` when creating
  panes, tabs or workspaces. Do not follow a launch with a focus command, even for nested delegates.

## Checkpoints and previews

Follow the [checkpoint](../_shared/github-workflow.md#checkpoints) and
[preview](../_shared/github-workflow.md#previews) rules. Ask in your own session and also signal
Martin because Herdr may miss a blocked UI:

```bash
herdr notification show 'owner/repo #123 checkpoint' --body 'Compare the two layouts at http://localhost:5173/items' --sound request
```

Use [freeze and lift notices](references/templates.md#freeze-and-lift-notices) for delegates.
Don't change the preview before an explicit answer.

## Recipes and templates

[Recipes](references/recipes.md) has the runnable launch sequences: a review in a safe shared
checkout, a focused read-only investigation, a delegated subtask inside the current issue workspace,
issue implementation with an explicit profile, a coordinated issue with Fable, waiting for a
delegate, and the watch-or-callback choice. Every recipe resolves `../../scripts/github-work.mjs`
against this skill directory and uses that absolute path as `WORK_HELPER`.

[Templates](references/templates.md) has the handoff block a delegate receives in its initial prompt
and the completion block it must return before its work is accepted. Fill in every field; write
"none" only where it is allowed. `Report back` must name a completion path, never bare "none".

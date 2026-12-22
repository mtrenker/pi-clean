# Shared GitHub workflow policy

## Repository discovery

Check `gh auth status`, `gh repo view --json nameWithOwner,defaultBranchRef` and
`git status --short --branch`. Read the repository's `AGENTS.md`, issue forms and PR template.
Follow local instructions, including stricter grants and explicit checkout exceptions.
Inspect the relevant Project before planning, prioritizing or selecting work.

Issues hold scope and acceptance, native dependencies hold blocking order, Projects hold status
and priority, PRs hold the diff and review. Where gated, implement only unblocked Ready children
explicitly marked `agent-ready`. Never implement a parent, Inbox or Backlog item.

## Safety

Read-only `gh` and `git` checks need no confirmation. Before a database, service or shared
environment write, the writer verifies the effective account, tenant, database or endpoint
against the authorized target with a read-only check in the actual execution context and client
configuration. Recheck after a context or configuration change, including in delegates and service
processes. Environment variables and a parent's check aren't proof. Stop on ambiguity, never use
a test write, and keep credentials and connection strings out of reports.

Keep secrets, auth output, environment dumps, prompts, raw file contents and full command output
out of telemetry. Never remove a dirty worktree or use `rm -rf` for worktree cleanup.

## Delegated design ownership

Martin sets engineering direction and decides consequential tradeoffs. Agents handle
implementation and independent code review. Explain changes to shared patterns, system
boundaries or contracts in terms of their effects, without assuming Martin reads the diff.

Claude Opus 5.6 owns delegated product, UX, interaction, visual, architecture, API and data-model
design. Give Opus the whole task or have it record the direction, tradeoffs, constraints and
acceptance criteria in the issue, artifact or repository docs before dependent implementation.
Make that record an explicit dependency. Never assign Codex a combined design and build task.

Pi and Codex may investigate, implement an approved direction and validate. They must not
originate or materially revise unresolved design. Routine choices within the direction need no
new pass. On a material gap, pause that part for an Opus handoff. Fable coordinates and assigns
coding to Opus or Codex. Fable must not edit implementation files or assign another Fable to code
unless Martin explicitly asks for Fable implementation on that task.

## Reviewable delivery

A checkpoint is a decision, a preview is a running instance, a commit is a coherent local step,
and a layer is a separately reviewable PR in a stack. None grants the others. See the
[design record](../../docs/reviewable-delivery.md) for the reasoning.

### Authorization

Before a consequential action, show the proposed change and get confirmation unless the current
request already grants that action for the bounded task. This includes issue and Project changes,
publication, requesting or posting reviews, approval, deployment beyond normal CI/previews,
destructive actions, force-pushes and branch or worktree deletion. Verification is not permission.
Never merge without explicit authorization refreshed against live state immediately beforehand.

### Routine delivery

An assigned implementation task includes its coherent commits, pushing its own branch and opening
or updating its ready PR. Fix failing checks in scope. Don't pause for routine steps or show the
PR draft for approval. Commit only your work. Preserve unrelated changes without stashing them.
If publication is blocked, report the committed branch and proposed PR. A stricter local rule
wins. Routine delivery does not grant merge, review publication, approval, deployment beyond
normal CI/previews, destructive actions or scope growth.

### Shorthand and bundled grants

Ask once for all outstanding grants, listing the steps. Do not ask again for granted steps.

| Martin says | Grant |
| --- | --- |
| `status`, `where are we`, `what's the outcome` | Update only, using the shape below |
| `accept`, `ok`, `looks good` at a checkpoint | Continue in that direction under existing grants. No new commit, publication, merge or destructive grant |
| `go`, `proceed`, `do it` after a proposal | The whole listed sequence |
| `commit` | Commit the described step |
| `push it`, `open the PR`, `create the PR`, `ship it` | Commit, push and open the PR |
| `merge` | Merge after refreshing live state |
| `merged`, `merged, clean up` | Clean up this task, including force-deleting its own proven local branch only after [preservation checks](../github-pull-requests/SKILL.md#merge-and-cleanup) |

Do not infer other grants. Merge and destructive actions must be named.

### Increments and updates

Deliver the next useful increment through its PR, then stop. Finish the full task when explicitly
asked. Investigations, design and reviews end with a report. Include affected callers, tests,
fixtures and configuration; propose extra work separately.

Lead each update with **Result** (what someone can now do or what the finding means), **Check**
(command, route, file or link) and **Your turn** (one decision, outstanding grants or nothing).
Use plain words and titles, normally one screen. Keep failed or skipped checks and limitations.
Give your own conclusions, not a delegate transcript.

### Opt-in Boy Scout cleanup

Only an explicit [boyscout invocation](../boyscout/SKILL.md) allows one related, low-risk,
cheaply verified cleanup from the target's `boyscout.md` in the current task and PR without a
separate ticket. Zero is fine. No redesign, broader investigation or consequential decision.
Reading a list grants nothing. Repetition, sessions and layers don't reset the allowance. It
expires with the task. A coordinator may transfer it once to the sole writer by naming the
invocation and host task. Follow the skill's selection, validation, same-commit list removal and
PR reporting rules. All other gates, independent review and authorization still apply.

### Checkpoints

Pause early for a requested check, an unresolved design decision, a material deviation, or a
consequential or unspecified UI composition. This includes layout, grouping, hierarchy, states,
tokens, motion and form shape. Show a renderable slice before building out the surface. Don't
pause for another layer or routine changes within an accepted pattern. If significance is unclear,
state the assumption, continue and flag it at the next checkpoint or in the PR.

Ask in your session and send an operator-visible [Herdr signal](../interactive-agent-sessions/SKILL.md#checkpoints-and-previews).
Name the decision, reasonable options, recommendation and what is out of scope. Wait for an
explicit answer. Silence and timeouts are not acceptance. Freeze anything that could alter the
preview: no edits, data changes, checkout changes, installs, builds, restarts or tests
and tools that write. Read-only inspection is fine. Recheck state before resuming.

### Previews

For UI decisions, open the running route yourself and exercise the relevant interaction with
representative content. Give the URL, route or story, relevant viewports and themes, and what you
verified. Identify prototypes, fixtures, fakes and unverified behavior. Include the URL in the PR.

Use the repository's documented commands, port and data isolation, and teardown. Ask if missing.
Check the port is free. A worktree doesn't isolate ports or databases. Run each required process
in the foreground in a visible pane or tab of this worktree's existing Herdr workspace. All must
be up before asking. Stop only unshared processes you started before cleanup. Removing data is a
separate destructive action.

### Review capacity

Require an independent reviewer. For the opt-in Pi author trial, use an independent Claude
Opus reviewer: Pi's model and tool policy come from personal settings.

Count every waiting layer and flag a growing backlog, but don't
invent a PR cap, block requested work on count alone or keep ready changes in draft. Respect
explicit repository limits. One writer per checkout. Don't parallelize overlapping files or
architecture boundaries.

## Isolated work

Unless local rules override, use `scripts/github-work.mjs` from this package by absolute path:
`start-issue <n>` for one issue worktree and workspace, `review-pr <n>` for a detached review tab
in an existing workspace. Never modify the author's checkout during independent review. Follow
[placement](../interactive-agent-sessions/SKILL.md#placement-policy) and use `profiles` for
current launch settings. The helper owns worktree paths and stable work IDs. Flightdeck observes
only. Herdr IDs are never durable identity.

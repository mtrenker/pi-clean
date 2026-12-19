# Reviewable delivery: checkpoints, previews, and stacked pull requests

Design owner: Claude Opus 5, recorded 2026-09-21 for issue #43. This is the durable design record
that `AGENTS.md` requires before dependent implementation. It keeps the decisions, the reasons, and
the evidence. The rules themselves live in the skills, stated once, and the last section maps each
rule to its file. When this record and a skill disagree, the skill is what agents load and the
record is out of date.

Nothing here has been exercised in a live trial. Martin will try this branch from a consuming
repository before it merges.

## Problem

At the start of the trial, Martin reviewed most features as one large diff at the end. He wanted smaller review
units without splitting one coherent feature across several issues, a stop for his judgment at
consequential UI/UX decisions rather than at every change, and something running to look at whenever
an agent asks him about an interface.

This optimizes for his ability to understand and redirect work before facing the whole feature. It
costs wall-clock time and some of his attention on purpose. Diff size is the evidence behind it.
Merge timing says nothing about review quality and is not used as evidence anywhere in this work.

## Decisions

Each decision links to the file that carries its rule. The rules are not repeated here.

**Keep the checkpoint, the commit, and the pull request layer separate.** Conflating any two of them
produces either a workflow that pauses constantly or one that commits and publishes without
authorization. The concepts and their consequences are in
[the shared policy](../skills/_shared/github-workflow.md#reviewable-delivery).

**Keep design acceptance out of the authorization chain, without turning an authorized task into a
question per commit.** Accepting a design says the direction is right and says nothing about
publishing. Implementing a task you were asked to implement still includes committing its steps on
its branch; what needs a grant of its own is committing where the target repository requires
approval first, and that stricter rule always wins.

**Pause for a short, named list of decisions, and bring something running to each one.** A workflow
that pauses at every layer is worse than the problem it solves, so the list is deliberately short. It
includes an early renderable composition for consequential UI work, because redirecting is cheap
before the surface is built out and expensive afterwards.

**Let each target repository own its preview commands.** Start commands, port selection, data
isolation, and teardown depend on the repository. pi-clean owns the shape of the handoff, not the
commands. Managed worktrees isolate files, not ports or shared databases.

**Use GitHub's native stacked pull requests by hand, and automate nothing.** They have been in public
preview since 2026-07-30 and give one issue several small review units without splitting the feature
across issues. No stack manager, no new helper lifecycle commands, no `gh stack` install: the
workflow has to be exercised before anything is built on it. Layer branches take a flat suffix
because a nested name is impossible while the parent branch ref exists. On git 2.55.0,
`git branch issue/43-slug/layer2` fails with `cannot lock ref`, while `issue/43-slug--layer2`
succeeds.

**Keep the review backlog visible.** Include each layer awaiting review. There is no default PR-count
cap; splitting an issue into layers does not bypass explicit repository limits or admission gates.

**Keep one author worktree and one Herdr workspace per issue.** Layer branches live inside that
worktree, and independent review keeps using detached review worktrees. No helper behavior changed;
what `start-issue` and `finish-issue` do when a worktree holds several branches is recorded in
[the workflow guide](github-workflow.md#prerequisites).

## Amendment: where an independent review runs

Recorded 2026-09-21, after the first review of this work. Martin: "creating new workspaces for a
review of a worktree is wild for me to follow." A separate filesystem does not have to mean a
separate workspace, and treating it that way scattered one issue's work across the window.

An independent review keeps its own detached worktree. What changes is where its session lives: a
named tab inside a workspace that already belongs to this repository, with its working directory in
that detached checkout. Isolation stays a filesystem property, placement becomes a window property,
and the two stop being confused.

**Host selection, in order.** Each step uses live identity, not a stored registry:

1. `--workspace <id>` when given. It must exist and belong to this repository, or the command fails.
2. The caller's own workspace, when the caller runs in a Herdr pane whose workspace belongs to this
   repository. Running `review-pr` from an issue worktree puts the review beside that issue.
3. The repository's primary workspace, the one whose checkout is the repository root rather than a
   linked worktree.
4. Otherwise the command fails and names the candidates. There is no fallback that creates a
   workspace.

Herdr gives each workspace a `worktree` block with `repo_root`, `checkout_path` and
`is_linked_worktree`. Two workspaces belong to the same repository when their `repo_root` matches the
root `git rev-parse --git-common-dir` reports, which is what makes this deterministic without the
helper keeping state of its own.

**Recognising a review that already exists.** A review is identified by the working directory of a
pane, not by a label or a remembered ID. A pane whose directory is that review's worktree is that
review, wherever someone has since moved it. The helper reports that placement and does not create a
second one, which is also why a workspace whose own checkout is a review worktree, from before this
amendment, is recognised and left alone rather than migrated.

**Order of operations.** Placement and agent state are read before the worktree is touched. Checking
out a new head under a reviewer that is still working would change the tree it is reading, so an
active review refuses the refresh instead of refusing after it.

**Cleanup closes what it opened, and nothing else.** Review cleanup closes the panes whose directory
is that review's worktree, closes their tab only when the tab held nothing else, and closes a
workspace only when that workspace's own checkout is the review worktree. A host workspace, the
author's tab, another review, a preview, and any unrelated pane are never closed.

**Finishing an issue does not strand a review.** An issue workspace can now host review tabs, so
removing it would take live review sessions and their checkouts with it. `finish-issue` refuses while
a review checkout is hosted there and says which one to clean up or move first.

**Labels say what a child is, not which repository it belongs to.** The parent workspace already
carries the repository name, so repeating it in every child is noise. An issue workspace is
`#<number> · <short title>`, its author tab is `Implementation`, and a review tab is
`PR #<number> · Review`, with the reviewer added only when a second reviewer needs distinguishing.
Branches, worktree paths, work IDs and repository roots do not change; this is display only.

A compact label cannot identify anything, because `#43` means a different issue in a different
repository. Nothing the helper reuses or closes is selected by label. Reuse and cleanup match on the
repository root Herdr reports for a workspace and on the working directory of a pane, so a workspace
someone renamed, and one still carrying the old repository-prefixed label, both keep working.

The rules are in [the shared policy](../skills/_shared/github-workflow.md#reviewable-delivery) and
[`github-pull-requests`](../skills/github-pull-requests/SKILL.md#independent-review); the commands
are in `scripts/github-work.mjs`.

## Amendment: small increments and short updates

Recorded 2026-09-29 by Claude Opus 5.5 for issue #53. During a Yamiat trial Martin had to ask "so
whats the outcome of this worktree?" Agents delivered more than he could redirect, then buried the
outcome in long reports. Checkpoints catch UI/UX decisions, but not the size of an ordinary step or
the shape of a report.

**Direction.** One increment rule and one update shape, stated once in
[the shared policy](../skills/_shared/github-workflow.md#increments-and-updates) and carried by the
handoff and completion templates and the managed prompts.

- An increment is the next useful change the issue or request names. Finish it, show it, and stop
  before starting another. Routine edits need no approval; expanding scope does. An explicit request
  to finish a bounded task, such as a delegated handoff, runs to completion.
- Every update leads with Result, Check, and Your turn, normally within one screen. Failures and
  limitations stay, evidence is linked rather than pasted, and a coordinator reports its own
  conclusions instead of relaying worker reports.
- An issue names the outcome, the next increment and where it stops, how to check it, and what is
  left out, and links context instead of repeating it.

**Tradeoffs.** Stopping after each increment costs a round trip; accepted for the same reason
checkpoints were. Increments are coarser than commits, so no authorization rule changes and no
per-commit question appears. A short update can drop something a reader needed, so failures and
limitations are never cut. The completion block drops "Files and behavior changed", which the diff
shows, and folds "Needs operator authorization" into "Your turn", which must still name each push,
publication, merge, or deletion.

**Constraints.** No new skill, helper command, model or settings change. Required checks,
independent review, Opus design ownership, and authorization boundaries are unchanged.

**Acceptance criteria.**

1. The shared policy, issue guidance, handoff template, coordinator prompts, and managed issue
   prompt agree on the increment, the stopping point, and the explicit-completion exception.
2. Checkpoint, completion, grooming, and review reports lead with the outcome and the decision
   needed, name work in words rather than criterion codes, and link evidence.
3. [Agent launch profiles](agent-launch-profiles.md#instruction-loading) records how Pi, Claude
   Code, and Codex receive these rules and what gaps remain.
4. Review guidance no longer asks for content that pads a report. The diff reads in one sitting.
5. Tests assert that the managed issue prompt carries the increment rule and the update shape.

## Amendment: routine delivery and verified cleanup

Recorded 2026-10-16 by Claude Opus 5.5 for issue #63. At the time, Martin reviewed code in the pull
request. Agents waited for him between ordinary steps and asked again before pushing. After a
merge, cleanup either stopped at `git branch -d` or could not be trusted. This amendment supersedes
the publication half of #43 and the "show it and stop" pause from #53. The UI/UX checkpoints stay.

**Direction.** An assigned bounded task covers committing, pushing its own branch, opening a ready
pull request after validation and any checkpoints, and updating that pull request within scope. The
commits and the pull request show the increment. The agent pauses only at a listed stop condition:
an explicit UI/UX or manual checkpoint, an unresolved consequential decision, scope growth, a
genuine blocker, or a stricter repository rule. An ordinary failing test is work to do, not a reason
to ask. Merge, force-push, discarding work, remote branch deletion, publishing reviews, and deploys
beyond the CI and previews the repository already runs each need their own grant. When Martin says
"merged", that is the grant to clean up the task's worktrees, local branches, and the previews it
owns, once the evidence below holds. The rules are in
[the shared policy](../skills/_shared/github-workflow.md#authorization).

**Evidence that work is preserved.** A local commit is preserved when it is reachable from either:

- a commit GitHub reports now: `headRefOid` of a merged same-repository pull request for that branch,
  or of the pull request a review worktree belongs to;
- or the commit `git ls-remote` reports for the remote default branch at cleanup time.

Both are read from live remote state when cleanup runs. The helper checks preservation with
`git rev-list --count <tip> --not <those commits>`. Zero is proof; any other count, or a failed
command, refuses. These things are not evidence:

- a clean `git status`, which says nothing about commits;
- `--remotes` or any local tracking ref, including the `origin/pr/<n>` ref `review-pr` fetches: a
  tracking ref can be stale after the remote branch was deleted or rewritten, and then it vouches
  for commits the remote no longer has. A test rewrites `main` on the remote to pin this;
- `git branch -d`, which accepts a stale upstream.

If the remote cannot be reached, the check has no default-branch commit to test against, so it
refuses unless a merged pull request head covers the work. The helper fetches `pull/<n>/head` or the
default branch only to obtain missing objects. Neither ref is promised to last, so nothing relies on
them for recovery.

**Order.** Dirty state, preservation, a branch checked out elsewhere, hosted reviews, active agents,
and any pane in a workspace to be closed that works outside the checkout being cleaned up are all
checked before any pane, workspace, worktree, or branch is touched. The branch tip is
read again right before deletion, and deletion uses `-D` only for the tip that was proven. Ignored
files go with the worktree, as `git worktree remove` already does. The helper cannot tell build
output from local data, and data an agent made for a preview is that agent's to stop or keep under
[Previews](../skills/_shared/github-workflow.md#previews).

**Self-session handoff.** An author told "merged" in its own pane cannot remove its own workspace,
since that would end the session running the command. Instead, `finish-issue` runs every check,
treats only the calling pane's own `working` status as expected, and still refuses if any other pane
there is active. It then opens a visible `#<n> · Cleanup` tab in the repository's primary workspace.
That tab runs `herdr agent wait <caller> --until idle --until done` and then the same `finish-issue`
command, which repeats every check. Nothing hidden runs, no session is killed while it is working,
and Martin does not repeat himself. If no primary workspace exists, or the caller is not a Herdr
pane, the helper refuses and prints the command to run once the session has stopped. In the pi-clean
shared checkout nothing is removed, so the author verifies the same evidence by hand, switches to
main, and deletes the branch, as `AGENTS.md` says.

**Tradeoffs.** If Martin starts typing to the author after it goes idle, the waiting tab can still
close that session, unless it is `working` at the moment of the check, in which case the check
refuses. The wait times out after 30 minutes and removes nothing. None of this has run in a live
Herdr session; the tests use disposable Git repositories and a mocked Herdr.

## Amendment: agents review the code

Recorded 2026-12-19, following up on #53. Martin now judges engineering direction, patterns and
tradeoffs from the outcome and evidence. A review that assumes he will catch implementation
errors misses how the work gets done. Agents implement changes and an independent reviewer
reads the full diff. Delivery and merge permissions are unchanged.
See [Who decides what](../skills/agile-engineering/SKILL.md#who-decides-what).

## Tradeoffs

Rebase churn is the real cost of stacking. Every change to a lower layer forces the upper layers
forward, and bottom-up review contains that cost without removing it. If feedback routinely reworks
the bottom layer after the top exists, a stack will feel worse than one pull request. More pull
requests also mean more check runs and more merge-box states, and CI cost multiplies per layer where
a repository's `pull_request` workflows fire for layer branches.

A server-side rebase is the sharpest edge. It rewrites the remote layer branches, so the local
branches diverge and bringing them back into line becomes an operator step rather than a routine one.
Nothing about that requires pushing to the remote again; it requires someone deciding what the local
branches should hold.

The fallback is ordinary single-pull-request delivery. Checkpoints and previews are worth having on
their own and do not depend on stacking.

## Uncertainties carried into the trial

- Stacked pull requests are in public preview and subject to change.
- Whether reviews or approvals survive a stack rebase or an automatic retarget is not documented.
  Treat an approval on a layer above a changed layer as void until re-read.
- Whether a repository's `pull_request` workflows fire for layer pull requests depends on that
  repository's own trigger filters. There is no general rule.
- A stacks REST API appears in the `github/gh-stack` repository's own documentation rather than on
  docs.github.com. Its mutating endpoints were not exercised and are not a supported path here.
- Whether a Claude Code question in the TUI reliably raises Herdr's `blocked` state has not been
  observed end to end, which is why the contract also asks for an explicit signal.

## Trying this branch

Nothing below changes personal settings. The branch is
`issue/43-add-a-trial-workflow-for-stacked-prs-and-human-ui-` in the managed worktree:

```bash
BRANCH_PACKAGE=~/.local/share/agent-worktrees/github.com/mtrenker/pi-clean/issues/43-add-a-trial-workflow-for-stacked-prs-and-human-ui-
```

Skill source and helper path are separate choices.

Load the branch's skills for one pi run, from the consuming repository. pi 0.85.1 documents
`--skill` as a repeatable file or directory that stays additive under `--no-skills`, and finds
`SKILL.md` directories recursively; this command was checked for flag acceptance on pi 0.85.1, and
seeing the skills in a live session is the first trial step:

```bash
pi --no-skills --skill "$BRANCH_PACKAGE/skills" --prompt-template "$BRANCH_PACKAGE/prompts"
```

Drop `--no-skills` to keep the installed skills discoverable alongside the branch copies; expect two
copies of each skill if the released package is also installed.

The skills tell an agent to resolve `../../scripts/github-work.mjs` against the active `SKILL.md`, so
a session loaded this way also uses this branch's helper. To exercise the branch's managed prompts
without loading its skills, run the helper from the branch directly, in a checkout of the consuming
repository:

```bash
node "$BRANCH_PACKAGE/scripts/github-work.mjs" start-issue <number>
```

For Claude Code the checkout is also a plugin, so a session on the trial branch loads the trial
skills: `claude --plugin-dir "$BRANCH_PACKAGE"` for one session, or the personal
`CLAUDE_CODE_PLUGIN_DIRS` setting when it already points at this checkout and the branch is checked
out. The helper runs from the branch path above either way.

Installing the branch as a pinned git ref is the other way to reach it, and it writes settings. The
local trial does not need it, so it is left to pi's own packages documentation rather than written
out here as a recipe nobody has run.

Signals that the process is working: each diff is small enough to read in one sitting, every UI
question arrives with a preview already loaded, and nothing was committed, published, or merged
without a separate authorization. Signals to stop and fall back to a single pull request with
checkpoints only: reconciling a lower-layer fix keeps landing on the operator, upper layer diffs stop
being interpretable, more than two layers queue for review, CI cost is
disproportionate, or pauses arrive for decisions that were never consequential.

## Where each rule lives

| Rule | File |
| --- | --- |
| Concepts, authorization, increments and updates, checkpoint and preview contracts, review capacity | `skills/_shared/github-workflow.md` |
| Handoff and completion templates, coordinator reports | `skills/interactive-agent-sessions/SKILL.md` |
| Stacked pull request workflow, per-layer review, lower-layer fixes, cleanup limits | `skills/github-pull-requests/SKILL.md` |
| Preview and checkpoint placement, freeze, blocked signal | `skills/interactive-agent-sessions/SKILL.md` |
| When UI work needs an early renderable checkpoint | `skills/experience-design-quality/SKILL.md` |
| Layers within one issue, review capacity in issue selection | `skills/github-issues/SKILL.md` and its Project reference |
| Managed author and reviewer prompts, cleanup evidence and self-session handoff | `scripts/github-work.mjs` |
| Routine delivery grant and stop conditions | `skills/_shared/github-workflow.md` |
| Post-merge cleanup steps | `skills/github-pull-requests/SKILL.md` |

## Sources

Verified 2026-09-21 against docs.github.com: [about stacked pull requests](https://docs.github.com/en/pull-requests/get-started/about-stacked-prs),
[reference](https://docs.github.com/en/pull-requests/reference/stacked-pull-requests),
[creating](https://docs.github.com/en/pull-requests/how-tos/create-pull-requests/creating-stacked-pull-requests),
[managing](https://docs.github.com/en/pull-requests/how-tos/create-pull-requests/managing-stacked-pull-requests),
and [merging](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/merging-stacked-pull-requests).
Local tools checked the same day: git 2.55.0, gh 2.101.0 with `gh stack` not installed, herdr 0.9.1,
pi 0.85.1.

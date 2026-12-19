---
name: github-pull-requests
description: Create, inspect, review, update, and safely complete GitHub pull requests with the gh CLI. Use for opening PRs from issue worktrees, checking CI, independent model reviews, addressing feedback, or preparing an authorized merge.
compatibility: Requires git, an authenticated GitHub CLI (gh), and Herdr for managed agent workspaces.
---

# GitHub pull requests

Follow the [shared policy](../_shared/github-workflow.md) for authorization, checkpoints,
previews and isolation. Respect repository exceptions, including shared-checkout rules.

## Open a pull request

Check branch, status, commits and diff against the intended base, including `git diff --check`.
Run required validation. Push only the issue or layer branch. Use the repository template and
prefer `--body-file`. Lead with what changed for the user. Link the issue: `Closes #N` only for
full resolution, otherwise `Refs #N`. Explain any change to the architecture and its tradeoff
without a code walkthrough. Include meaningful deviations, checks and results (including
failures), limitations and preview evidence. Aim for one screen. Avoid repeating the issue.

Under [routine delivery](../_shared/github-workflow.md#routine-delivery) or an explicit grant,
open the ready PR without pausing. Otherwise show title, body, base and head and ask first.

## Stacked pull requests

Default to one PR per issue. For separately reviewable layers use the
[stack guide](references/stacked-pull-requests.md). Each layer counts in the review backlog.
Review each against its own base with the stack map for context. Cleanup only handles the
branch attached to the worktree.

## Independent review

Read the issue, accepted design, full diff, tests and checks. Don't rely on the PR description.
Unless local rules override, run `node <absolute-helper> review-pr <number>` with
`../../scripts/github-work.mjs` resolved from this skill. The reviewer gets a detached checkout
and a named tab in an existing workspace. Never edit the author's checkout.

The author cannot be the only reviewer. Opus judges new or materially revised design.
Other reviewers check fidelity and flag unresolved design for Opus. Check correctness, failure
paths, security, regressions, [workload tradeoffs](../agile-engineering/SKILL.md#choose-for-the-workload),
[maintainability](../agile-engineering/SKILL.md#who-decides-what), [test value](../agile-engineering/SKILL.md#test-what-earns-its-place)
and whether the change completes the supported contract without expanding it.
Run focused validation where practical. Lead with the verdict and decision. Separate reachable
blockers (file, line, failure and impact) from suggestions and open questions. State unverified
claims. Don't publish reviews or comments, approve or merge without explicit authorization.

## Address feedback

Verify findings independently in the original issue checkout. Green checks alone don't refute
a finding. Make focused corrections, rerun relevant checks and report dispositions with evidence.
For repeated reviews follow [review rounds](../interactive-agent-sessions/SKILL.md#review-rounds).

## Merge and cleanup

Merging always requires explicit user authorization. Immediately before merge, refresh PR state,
review decision, and checks. Follow repository merge strategy; do not bypass branch protection.

When Martin says a pull request merged, that is the grant to clean up its task without asking
again. After merge or intentional abandonment, clean review worktrees first and the issue worktree
last:

```bash
node /resolved/pi-clean/scripts/github-work.mjs cleanup-pr <pr-number>
node /resolved/pi-clean/scripts/github-work.mjs finish-issue <issue-number> --delete-branch
```

Before removing anything, both commands check that every local commit is in a pull request head
GitHub reports or in the remote default branch as `git ls-remote` reports it, so squash and rebase
merges clean up like merge commits. A clean status, a remote-tracking ref, and `git branch -d` are
not that evidence. `--delete-branch` then deletes the branch with `-D`, for the proven tip only, and
reports what preserved it. Each command refuses, having removed nothing, on local-only commits, a
dirty worktree, an active or blocked agent, a hosted review, a pane working outside the checkout in
a workspace it would close, or evidence it cannot obtain. Report a
refusal; do not work around it. [The design record](../../docs/reviewable-delivery.md#amendment-routine-delivery-and-verified-cleanup)
has the reasoning.

Run from the issue's own workspace, `finish-issue` cannot remove the session running it. It runs
every check, then opens a visible `#<n> · Cleanup` tab in the repository's primary workspace that
waits for your pane to settle and repeats the command. Report that tab and stop. Without a single
primary workspace it refuses and prints the command to run from the primary checkout once you have
stopped.

A shared checkout with no worktree, such as pi-clean's feature branch in the primary checkout, has
nothing for the helper to remove. Verify the same evidence, then return to the default branch:

```bash
gh pr view <number> --json state,headRefName,headRefOid,isCrossRepository  # MERGED, <branch>, false
TIP=$(git rev-parse --verify refs/heads/<branch>)        # the tip you prove, and the only one you delete
git fetch <remote> <default> pull/<number>/head          # objects for the check
git rev-list --count "$TIP" --not <headRefOid> "$(git ls-remote <remote> refs/heads/<default> | cut -f1)"  # 0, or stop
git switch <default> && git merge --ff-only <remote>/<default>
test "$(git rev-parse --verify refs/heads/<branch>)" = "$TIP" && git branch -D <branch>  # a moved branch stays
```

If `git switch` refuses because of uncommitted changes that are not yours, stop and report them. If
the last line deletes nothing, the branch moved after the check: report it and keep it.

`cleanup-pr` closes the panes whose directory is that review's worktree, closes their tab only when
it held nothing else, and closes a workspace only when that workspace's own checkout is the review
worktree. The host workspace, the author's tab, another review and any unrelated pane are left alone.
It refuses while a review agent is working or blocked. `finish-issue` refuses while its workspace
still hosts a review checkout, and names the review to clean up or move first.

Stop the preview and any dependency processes you started for it, and close their panes, before
cleaning up the worktree. The helper refuses a dirty worktree and a working or blocked agent; it says
nothing about other processes, and whether removing the worktree stops a process running in a pane is
not documented in `herdr worktree remove --help` and was not tested here. Confirm yours are gone, and
never stop a service you did not start or that something else shares.

The helper must refuse dirty worktrees. Remote branch deletion is a separate consequential action:
report a remote branch that is still there rather than deleting it.
`--delete-branch` handles one branch; a stack's other layer branches are removed deliberately, as
[the stacked pull requests reference](references/stacked-pull-requests.md#merge-and-clean-up-a-stack)
describes.

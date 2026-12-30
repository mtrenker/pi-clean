---
name: github-issues
description: Manage GitHub issues, Projects, dependencies, labels, milestones and agent readiness with gh. Use for grooming, backlog maintenance and turning findings into issues.
---

# GitHub issues

Follow the [shared policy](../_shared/github-workflow.md) for admission, safety, grants and
delivery. Apply [agile engineering](../agile-engineering/SKILL.md) to scope and prose.

## Inspect before mutation

For one status question, read the issue. Before creating, grooming or prioritizing, inspect
the repository's forms, labels, milestones, open work and relevant Project. Search for duplicates
with `gh issue list --state all --search` using title and behavior terms. Read likely matches
and comments. For Project work, readiness or prioritization use the
[Project reference](references/project-workflow.md). Prefer focused views over duplicate Projects.

## Create or groom

Start with the need and outcome. Name the smallest deliverable increment, a verifiable check,
where to stop, and any constraints or dependencies that change the work. Make it self-contained
without copying design documents. Follow the issue form and preserve useful context when editing.

Write [validation](../agile-engineering/SKILL.md#test-what-earns-its-place) as a complete
user journey and its observable result, or the caller contract where no journey applies.
Name risks the journey misses. Don't prescribe a test per layer, file or acceptance criterion.
Keep required checks explicit.

Use a parent for a broader outcome and children for independent deliveries. Don't split a small
change artificially. Use native blockers for ordering. Create only the first executable wave.
Milestones represent releases or concrete outcomes. Use only repository-defined labels.

Before mutation, show the proposed title, body, labels, assignees, parent, dependencies,
milestone and Project field changes unless explicitly authorized already. Prefer `--body-file`.
For a grooming pass use the [report format](references/grooming-report.md).

## Select work

Check scope, acceptance, non-goals, parent, blockers, architecture constraints and validation.
Where gated, select only unblocked Ready children explicitly marked `agent-ready`. A cold agent
must not have to reconstruct chat or guess unresolved product, architecture, visual, security
or migration decisions. Use `needs-human` where available for human judgment. Make substantial
unresolved design a blocking Opus task or explicit dependency. Never auto-promote issues.

## Start implementation

Respect repository checkout exceptions. Otherwise resolve `../../scripts/github-work.mjs`
against this skill directory and run `node <absolute-helper> start-issue <number>`.
Reuse the returned worktree and workspace, keeping the primary checkout for coordination.
The default is Claude. Use another agent only within the
[design ownership rules](../_shared/github-workflow.md#delegated-design-ownership).

Carry the assigned increment through its [PR](../github-pull-requests/SKILL.md). Code alone
doesn't close an issue: acceptance, required checks and merge policy must be satisfied.

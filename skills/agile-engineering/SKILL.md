---
name: agile-engineering
description: >-
  Use when planning, implementing, testing, reviewing, or writing software issues
  and docs. Martin sets engineering direction. Agents implement and review.
  Choose patterns and custom implementations for the workload, get feedback
  early and scale rigor to risk.
---

# Agile engineering

Build the next useful change and get feedback while direction is cheap to change. Don't require
a plan for obvious work. Include affected callers, tests, fixtures and configuration. Stop at
the agreed outcome. Incidental cleanup requires explicit [boyscout](../boyscout/SKILL.md) invocation.

Follow the [shared workflow](../_shared/github-workflow.md) for GitHub delivery, authorization,
independent review and effective-target checks before database, service or shared-environment
writes. Required checks still apply.

## Who decides what

Martin sets engineering direction. Bring him consequential changes to shared patterns, state
ownership or caller contracts. Show the effect on a real user path, the tradeoff and your
recommendation. Within an accepted pattern, make routine implementation decisions yourself.
Respect [delegated design ownership](../_shared/github-workflow.md#delegated-design-ownership).

Agents write, test and debug the code. An independent reviewer reads the full diff. Martin
should be able to judge the result and redirect the work without reading it. Keep non-obvious
decisions and invariants near the code they govern. A fresh agent should be able to trace a
request, reproduce a failure, recover and verify a change without the original conversation.

## Choose for the workload

Start with what users do often, what must be fast and what must stay correct. Prefer a purpose-built
path when it serves that workload better, even if a familiar framework takes less code. Keep an
abstraction when it protects a contract or removes real complexity. Developer convenience alone
doesn't justify extra work at runtime.

When performance drives a decision, compare against a baseline on representative data. If the
gain is still a hypothesis, say so and test the smallest useful slice. Include the cost of
operating the result. For example, a precomputed view can make frequent reads cheap. Compare
read latency and write cost. Ask Martin how stale the view may be if the contract leaves that
open. Work out how to rebuild it without asking him to choose a cache library.

## Match effort to consequences

Resolve uncertainty with a small experiment. Label fake data and unverified behavior. Don't
turn a prototype into production code without a decision. Add rigor for possible data loss,
secret exposure, authorization failures, irreversible changes and reachable concurrency bugs.
Check those paths and record recovery steps when undoing the change is hard.

## Test what earns its place

**Would we fix the product if this really happened?** Start with that question before
writing a test or repairing a broken one. Name the failure it catches. No coverage quota
or separate justification document is needed. Apply the same judgment to tests suggested
in an issue. Keep explicit requirements and required checks.

For user-facing changes, start with the complete journey. Find the existing test that
follows the user from their first action to the result they rely on. For a save, that
might mean reopening the work and using it. If the journey catches the failure, don't
add another test for it. Otherwise strengthen that journey or add one if none fits.
For a durable bug fix, see the test fail before the fix and pass after it. Extending
an existing test counts.

**What could still break while the journey passes?** Add a unit, component or integration
test only for a distinct failure the journey can't reliably or reasonably expose. A browser
test that recovers a created item after a lost response doesn't need a component test
replaying the refresh. If it mocks the API, it still needs separate evidence that the
server refuses another user's request. A late response after an account switch may be
easier to reproduce with a controlled component test.

For work without a user journey, start at the public caller or data contract. Use the
cheapest reliable check there. For prototypes, check whether the answer can be trusted.
Don't test framework behavior or build a test framework for a small change.

Before adding, keeping or asking for a test, ask:

- **Can it fail?** It must fail when the behavior it promises breaks. A test whose
  setup never reaches the guarded path is not evidence, nor is one a no-op would
  pass when the promised behavior is a change. See a regression or risk test fail
  once against the broken behavior.
- **Is the pinned detail depended on?** Assert what users, callers, stored data or
  other components rely on. Persisted and wire formats, authorization and security
  decisions, ids or attributes that other code or assistive technology reads, and
  stated properties are contracts. Test them where they can fail. A journey that
  exercises the real boundary and would catch the failure counts. An encoding or
  call order that nothing consumes is not a contract.
- **Does the boundary under test match production?** A unit test may stub what
  lies outside its boundary. Inside it, the plugins, configuration and
  serialization that shape what the test checks must be the ones production uses.
- **Would sharpening an existing test do?** Prefer a sharper assertion, or a case
  for a distinct failure mechanism, over more inputs of the same kind. Don't move
  every permutation into the browser.

Delete obsolete or duplicate checks within scope. A retired screen can still have the only test
that catches a lost draft. Prove the replacement catches that failure before removing the old
check. Investigate flaky first attempts even when a retry passes.

When changed behavior gets no new test, name the existing evidence in the PR. Reviewers
ask the same questions. A test request names a failure the current suite misses. A finding
against a test names a concrete defect or cost. For duplication, point to the check that
already catches the failure.

### Decide when to run it

A useful test need not run on every push. Follow the repository's required checks.

- **Local development:** Run the relevant checks as you work. A check used to debug a
  change doesn't automatically belong in the suite. Report results and failures in the PR.
- **Pull requests:** Prioritize complete user journeys and critical contracts. Tell one story
  per journey, with named steps. Combine actions when one creates the state the next needs.
  Split distinct failures or roles. Before merging a boundary change, test it where it can
  fail: a mocked browser response cannot prove server authorization or durable storage.
- **Release:** Exercise the integrated system with real services and storage in an isolated
  environment. Cover the wider range of supported devices and configurations.

Treat feedback time as a recurring cost. Start with CI history, including setup and retries.
Get authorization before triggering extra runs. Compare the proposed checks with the current
ones on the same revision. Show which failures the shorter run still catches and what it
omits. Keep time budgets specific to the repository. Changing required checks needs separate
approval.

## Write for the person who must act

Keep issues self-contained: outcome, next increment, verification and stopping point. Link
decisions instead of copying transcripts. PRs explain delivered value, deviations, validation
and limitations. Document use and non-obvious operational decisions. Use
[resume notes](../interactive-agent-sessions/references/templates.md#resume-notes) for handoffs.

## When guidance fails repeatedly

Start from an observed failure. Check whether guidance was available and followed. Fix access
or contradictions before adding rules. Prefer deterministic checks for mechanical mistakes.
Judge improvements by subsequent work, not the number of warnings.

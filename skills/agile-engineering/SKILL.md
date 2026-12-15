---
name: agile-engineering
description: >-
  Use when planning, implementing, testing, reviewing, or writing software issues
  and docs. Build the smallest useful increment, get feedback early, and scale
  rigor to real risk. Keep code, tests, plans, docs and issues as small as possible
  and as complete as needed. Agile engineering, not Scrum or ceremonies.
---

# Agile engineering

Build the next useful change and get feedback while direction is cheap to change. Don't require
a plan for obvious work. Include affected callers, tests, fixtures and configuration. Stop at
the agreed outcome. Incidental cleanup requires explicit [boyscout](../boyscout/SKILL.md) invocation.

Follow the [shared workflow](../_shared/github-workflow.md) for GitHub delivery, authorization,
independent review and effective-target checks before database, service or shared-environment
writes. Required checks still apply.

## Match effort to consequences

Resolve uncertainty with a small experiment. Label fake data and unverified behavior. Don't
turn a prototype into production code without a decision. Add rigor for possible data loss,
secret exposure, authorization failures, irreversible changes and reachable concurrency bugs.
Check those paths and record recovery steps when undoing the change is hard.

## Test what earns its place

- Choose checks by changed behavior and credible failure, not a coverage quota.
  Be able to say what regression or risk each new test catches; no separate test
  justification document is needed.
- For durable bug fixes, add a focused regression test. Cover the important user
  path and meaningful failure boundaries, rather than every helper or permutation.
- Prefer the cheapest reliable evidence: a focused unit test, integration check
  or hands-on run, depending on the uncertainty. Prototype checks must establish
  whether its answer can be trusted, not cover code that will be discarded.
- Avoid assertions that merely restate implementation, duplicate the same evidence
  at every layer, or test framework behavior. Do not build a test framework for a
  small change. Run required repository checks and report failures honestly.

Before adding, keeping or asking for a test, ask:

- **Can it fail?** It must fail when the behavior it promises breaks. A test whose
  setup never reaches the guarded path is not evidence, nor is one a no-op would
  pass when the promised behavior is a change. See a regression or risk test fail
  once against the broken behavior.
- **Is the pinned detail depended on?** Assert what users, callers, stored data or
  other components rely on. Persisted and wire formats, authorization and security
  decisions, ids or attributes that other code or assistive technology reads, and
  stated properties are contracts: test them directly. An encoding or call order
  that nothing consumes is not.
- **Does the boundary under test match production?** A unit test may stub what
  lies outside its boundary. Inside it, the plugins, configuration and
  serialization that shape what the test checks must be the ones production uses.
- **Would sharpening an existing test do?** Prefer a sharper assertion, or a case
  for a distinct failure mechanism, over more inputs of the same kind.

No new test, a sharper existing assertion, and removing a test whose failure
another test still catches are normal outcomes. When changed behavior gets no new
test, name the existing evidence in the pull request's validation notes. Reviewers
ask the same questions: a request for a test names the failure it would catch, and
a finding against a test names its concrete defect or cost, such as that it cannot
fail, pins nothing depended on, or duplicates other evidence. Neither is a default
finding.

## Write for the person who must act

Keep issues self-contained: outcome, next increment, verification and stopping point. Link
decisions instead of copying transcripts. PRs explain delivered value, deviations, validation
and limitations. Document use and non-obvious operational decisions. Use
[resume notes](../interactive-agent-sessions/references/templates.md#resume-notes) for handoffs.

## When guidance fails repeatedly

Start from an observed failure. Check whether guidance was available and followed. Fix access
or contradictions before adding rules. Prefer deterministic checks for mechanical mistakes.
Judge improvements by subsequent work, not the number of warnings.

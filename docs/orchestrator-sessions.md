# Orchestrator sessions

Design owner: Claude Opus 5.5, for issue #81, the first increment of #80. Martin accepted the
direction at the checkpoint on 2026-12-22: `/orchestrate` turns it on, Pi's current model acts
as coordinator only, orchestrator sessions get their own compaction, and the grant rules below
apply. This is the durable record that `AGENTS.md` requires before dependent implementation.

## Problem

One project conversation spanned 41 pull requests. It compacted 29 times, and each compaction
still left about 117k tokens of context. Pi's default summary rewrites the previous summary and
only grows. In the last one, the accumulated file lists took 134k characters (1,838 paths),
`### Done` took 96k and `## Critical Context` took 58k. The parts that mattered for the next step
(in progress, blocked, next steps) took about 12k. Starting a new session to escape that breaks
the Herdr callbacks bound to the original conversation (see
[delegate reporting](herdr-delegate-reporting.md)).

## Direction

One package extension, `extensions/orchestrator/`, that does nothing until `/orchestrate` runs in
a session.

### Turning it on and keeping it scoped

`/orchestrate` appends a custom entry `pi-clean.orchestrator` with `{ enabled: true, sessionId }`
to the current branch. `/orchestrate off` appends `{ enabled: false, sessionId }`. A session is an
orchestrator session when the latest such entry on the active branch is enabled and its
`sessionId` matches the current session. `/orchestrate status` reports the current state.

| Situation | Result |
| --- | --- |
| Compaction, restart, `/resume` of the same session | The entry is on the branch, so the role stays |
| `/new`, `/resume` of another session | That session has no entry: default behavior |
| `/tree` to a point before `/orchestrate` | The entry is off the branch: default behavior |
| `/fork`, `/clone` | The copied entry names the old session ID: default behavior and a notice to run `/orchestrate` there if wanted |

Custom entries never reach the model, so the entry itself changes nothing for an ordinary
session. Without the entry, every handler returns without changing anything.

### The role reaches the model

`before_agent_start` adds an `orchestrator_role` system prompt section while the session is
active, following Pi's `prompt-customizer` example. Pi rebuilds the sections for every run and
persists the difference as a system-message patch, and each compaction entry stores a complete
system checkpoint. The role therefore survives compaction and resume, and a run in a session that
no longer qualifies patches it out. The footer shows `orchestrator` while active.

The section is short. It binds the model to coordinating only, points at the existing
`interactive-agent-sessions` skill and shared workflow policy by absolute path for the
procedures, and states the status, decision and authority rules below. It adds no tools and
removes none. Coordinator-only is an instruction, as it is for a Fable coordinator today, not a
permission change.

### Routing, decisions and status

These come from existing guidance, not new mechanisms:

- A bounded task goes to one visible worker from the intent matrix, with watch or callback.
  Several coordinated issues go to a `claude-fable` coordinator with `DELEGATION_PROMPT` and a
  callback block. Unresolved design goes to Opus.
- A `needs-input` callback becomes a decision for Martin in this conversation: the decision, its
  consequences, a recommendation and what is out of scope. His answer goes back to the delegate
  word for word with a fresh callback block or an active wait, as completion ownership allows.
- For "Where are we, and what needs me?" the model first rechecks live state: GitHub issue and PR
  state, `herdr pane get` for each outstanding assignment, and the affected checkouts. Then it
  answers in Result / Check / Your turn form. A ledger line does not prove an agent is running.

### Ledger compaction

`session_before_compact` replaces the summary in orchestrator sessions only. The summary is a
ledger with these sections:

1. Goal
2. Outstanding assignments
3. Pending decisions
4. Active work
5. Carried routine grants
6. Needs Martin's confirmation again
7. Decisions that still apply, with reasons
8. Completed, as references (issue, PR, commit, report path)
9. Next actions

It has no file lists and no debugging history, and it states that it is evidence, not authority.

**How it is built.** The current model gets the span being summarized (Pi's
`serializeConversation`, which truncates tool results), the previous ledger from the last
compaction's `details`, Martin's latest 60 messages before the kept range with their entry IDs,
the open assignments, and any `/compact` instructions. It returns JSON. The extension then applies deterministic rules and renders the
Markdown itself:

- **Assignments.** It scans the whole branch for `Report back (assignment <id>)` in tool output,
  which `callback-handoff` prints, and for `Delegate callback · assignment <id> · <status>` user
  messages. An issued assignment stays listed until a `completed` or `failed` callback arrives,
  whatever the model returned. A latest status of `needs-input` also adds a pending decision. A
  callback for an ID this session never issued is not listed as an assignment.
- **Size.** Assignments, pending decisions, active work, grants and the confirmation list are
  never dropped; long items are shortened instead. When the ledger exceeds its budget (24,000
  characters, about 6k tokens), the oldest completed references go first, then the oldest
  decisions, then next actions beyond the first few, and the ledger says how many were omitted.

**Failure.** The handler never throws, because Pi treats a thrown handler as no result and would
run its default compaction. If the model call fails, returns nothing usable, or there is no
model:

- `/compact` is cancelled. Nothing is compacted, a notice explains why, and Martin can retry.
- Automatic compaction (threshold or overflow) gets a fallback ledger built without the model:
  the previous ledger, the scanned assignments and pending decisions, no carried grants, and a
  visible notice that the summary failed and the full transcript is still in the session file. A
  Pi default summary from before `/orchestrate` is not carried into a fallback ledger.

### Grants

Grants are where a summary could quietly widen authority, so the model only proposes them and
the extension decides. A candidate names a task reference, the actions and the ID of Martin's
message. The extension carries it only when all of the following hold:

1. The ID names a user message on the active branch, and that message is not a delegate callback.
   Text the model quotes is never used; the ledger shows the referenced message itself.
2. The task reference (`#<number>` or an assignment ID) appears in that message or in the
   assistant proposal it answered, which is the nearest assistant message before it. A bare
   "go" therefore counts only for what was proposed right before it, not for another task.
3. The task is still active in the ledger. A grant for completed work is dropped.
4. Each action is attested: its words appear in Martin's message without a nearby negation and
   not in a question, or the message is a bare "go", "proceed" or "do it" and the proposal names
   the action. "Push it",
   "ship it" and "open/create the PR" cover commit, push and open the PR, as in the shared policy's
   shorthand table.

`merge` and destructive actions (force-push, delete, cleanup, reset, deploy and the like) are never
carried. They go to "Needs Martin's confirmation again", as do actions the model could not tie to
a verifiable message or describe as a known action. Martin's merge or destructive wording in the
messages Pi keeps verbatim after the compaction is listed there too, because the model still sees
those messages. The role section states that such authorization counts only when Martin gives it
after the latest compaction. When in doubt, the ledger asks instead of carrying.

Every mistake in these checks drops authority rather than adding it. The worst case is asking
Martin again.

## Supported behavior and limits

- Only Pi sessions can be orchestrators. Claude Code has no hook that replaces its summary.
- Watched delegates have no assignment ID. They are listed only if the model lists them, and only
  the live check confirms them.
- An issued assignment whose delegate never calls back stays listed, marked for a live check,
  until a callback closes it. There is no manual close command yet.
- Only callback assignments and their input requests are kept deterministically. Goal, active
  work, model-written pending decisions and decisions that still apply depend on the model merging
  the previous ledger, which it receives in full.
- The checks recognize the shorthand and keywords above. Grants phrased differently fall to
  "ask again".
- The model's own answers still depend on it following the role section. The extension controls
  what survives compaction, not what the model does with it.
- The ledger prompt costs one model call per compaction, as the default summary does.
- A fork's copied history still holds the earlier role section. Pi's next request patches it out;
  models that keep system messages in place see that removal patch rather than a rewritten
  prompt.

## Alternatives rejected

- **Default compaction with `/compact` instructions.** Pi still appends file lists and carries the
  growing done list.
- **A new session per feature with a resume note.** Live callbacks would fail as a replaced parent.
- **A ledger tool the model calls to record every grant and decision.** More robust bookkeeping,
  but more code and more model discipline. Reconsider if the checks above miss real grants.
- **Restricting tools in orchestrator sessions.** That would be a permission change, which #81
  excludes.

## Verify

Automated, all offline:

- `npm run test:orchestrator` covers mode scope, assignments, grant boundaries, size limits and
  failures (`ledger.test.ts`), and drives real Pi sessions through the SDK with Pi's faux provider
  (`session.test.ts`). In those sessions Pi chooses the compaction boundaries itself, and the tests
  check the role in the effective system prompt across compaction, resume, fork and
  `/orchestrate off`.
- `npm run test:extensions` checks that the package loads both extensions.

To check the workflow by hand in Pi:

1. In a scratch session, run `/orchestrate`. The footer shows `orchestrator`.
2. Ask for a small read-only task with a callback, then run `/compact`. The summary lists the
   assignment and has no file lists.
3. Send a callback with `needs-input` and answer in the orchestrator. Ask "Where are we, and what
   needs me?" The answer rechecks live state and names the decision.
4. Run `/new`. The footer clears and `/compact` there produces Pi's default summary.

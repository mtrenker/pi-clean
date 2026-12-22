# Orchestrator sessions

Design owner: Claude Opus 5.5, for issue #81, the first increment of #80. Martin accepted the
direction at the checkpoint on 2026-12-22: `/orchestrate` turns it on, Pi's current model acts
as coordinator only, orchestrator sessions get their own compaction, and the grant rules below
apply. This is the durable record that `AGENTS.md` requires before dependent implementation.

## Problem

One project conversation spanned 41 pull requests and compacted 29 times. Its final compaction
still left about 117k tokens of context. Pi's default summary rewrites the previous summary and
grew with every compaction, from 17.6k characters at the first to 350k at the last. In the last one, the accumulated file lists took 134k characters (1,838 paths),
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
compaction's `details`, Martin's latest 60 messages on the branch with their entry IDs, the open
assignments and input requests, and any `/compact` instructions. It must return JSON with every
ledger field present; empty lists are a statement, but a reply missing fields (such as `{}`) or cut
off at the output limit is treated as a failed summary, so it cannot wipe the ledger. The
extension then applies deterministic rules and renders the Markdown itself:

- **Assignments.** An assignment is issued only by the output of a tool call or `!` command that
  ran `callback-handoff` and printed `Report back (assignment <id>)`. Reading a file or a pane
  that mentions an ID does not count. The role section tells the orchestrator to run
  `callback-handoff` as its own command rather than inside `$(...)`, as the
  [callback recipe](../skills/interactive-agent-sessions/references/recipes.md) does, because
  only a printed ID can be tracked. Each assignment gets one callback, so any callback for an
  issued ID closes it. A `needs-input` callback becomes an input request under pending decisions,
  keyed by the original assignment ID, never the pane. It stays pending (verify live) through
  unrelated handoffs. It ends only when a tool call whose arguments contain `Answer for assignment
  <id>` succeeds, which is how the role section tells the orchestrator to relay Martin's verbatim
  answer. A failed tool call does not count as delivery, and a relay without the phrase leaves the
  request listed for a live check. Callbacks for IDs this session never issued are ignored.
- **Compaction boundary.** The header names Martin's last message before the compaction and says
  that everything up to and including it predates the compaction. Pi keeps recent messages
  verbatim, and without that marker the model could not tell them from fresh instructions.
- **Size.** The ledger has a 24,000-character budget (about 6k tokens), and the data stored in
  `details` for the next compaction is the data that was rendered, so both stay bounded. When the
  ledger is over budget, the oldest completed items go first, then the oldest decisions, then next
  actions beyond the first three. Next, protected sections (assignments, pending decisions and
  input requests, active work, grants, confirmations) switch to brief lines. Only then are they cut,
  each with a visible count and a pointer to the transcript. Outstanding assignments are rescanned
  from the transcript at every compaction, so a cut one returns once there is room.

**Failure.** The handler never throws, because Pi treats a thrown handler as no result and would
run its default compaction. If the model call fails, returns an incomplete or cut-off reply, or
there is no model:

- `/compact` is cancelled. Nothing is compacted, a notice explains why, and Martin can retry.
- Automatic compaction (threshold or overflow) gets a fallback ledger built without the model:
  the previous bounded ledger, the scanned assignments and input requests, no carried grants, and
  a visible notice that the summary failed and the full transcript is still in the session file. A
  Pi default summary from before `/orchestrate` is not carried into a fallback ledger. There is
  no automatic retry; a transient provider error also lands here.

### Grants

Grants are where a summary could quietly widen authority, so the model only proposes them and
the extension decides. A candidate names a task, the actions and the ID of Martin's message. The
extension carries it only when all of the following hold:

1. The ID names a user message on the active branch, and that message is not a delegate callback.
   Text the model quotes is never used; the ledger shows the referenced message itself.
2. The whole message, after an optional short acknowledgement such as "ok," or "lgtm,", is one of
   these forms:

   | Message | Task from | Grants |
   | --- | --- | --- |
   | `go`, `go ahead`, `proceed`, `do it` | the Authorize line | exactly the actions that line lists |
   | `push it`, `ship it`, `open the PR`, `create the PR` | `for <task>`, a `<task>:` prefix, or the Authorize line | commit, push, open PR |
   | `commit <task>` | the message | commit |
   | `implement <task>`, `fix <task>` | the message | implement |

   Anything else, including longer or mixed instructions, questions and negations, is asked again.
3. A task is `#<number>` or an assignment ID this session issued. A word such as `release` is not
   a task, and an all-digit assignment ID is only matched as an ID, never as `#<number>`.
4. **Authorize line.** A form without an explicit task needs the assistant message right before it
   to end with exactly one line of the form `Authorize <task>: <action>[, <action>…]?`, for example
   `Authorize #81: implement, commit, push, open-pr?`. Actions are only `implement`, `commit`, `push`
   and `open-pr`. No line, a malformed line or several lines means no task and no grant. The role
   section tells the orchestrator to end a proposal of routine actions with this line when the
   answer should survive compaction. It is a record of the proposal, not a new approval step.
   Free-form proposal text is never scanned for actions.
5. The task is still active, and no later message of Martin's revokes it. A later message that
   contains `stop`, `wait`, `hold`, `pause`, `cancel`, `not`, `no`, `never`, `don't`, `dont`, `revert`,
   `undo`, `yet` or `later` revokes earlier grants for the tasks it names, or all earlier grants when
   it names none. This is checked against the whole branch at every compaction, so a revoked grant
   cannot come back. Of several grants for one task, the latest wins.

`merge` and destructive actions are never carried. They go to "Needs Martin's confirmation
again", as do candidates that fail any check above. The header's compaction boundary covers
merge or destructive wording, recognized or not, in the messages Pi keeps verbatim: the role
section states that such authorization counts only when Martin gives it after the latest
compaction. The summary request also tells the model to leave out withdrawn or uncertain grants.

Every mistake in these checks drops authority rather than adding it. The worst case is asking
Martin again.

## Supported behavior and limits

- Only Pi sessions can be orchestrators. Claude Code has no hook that replaces its summary.
- Watched delegates have no assignment ID. They are listed only if the model lists them, and only
  the live check confirms them.
- An issued assignment whose delegate never calls back stays listed, marked for a live check,
  until a callback closes it. There is no manual close command yet.
- A handoff whose ID was captured with `$(...)` and never printed is not tracked. The model may
  still list it as active work.
- An input request answered without the `Answer for assignment <id>` phrase stays listed for a
  live check until its delegate's work is otherwise resolved; there is no manual close.
- Only callback assignments and their input requests are kept deterministically. Goal, active
  work, model-written pending decisions and decisions that still apply depend on the model merging
  the previous ledger, which it receives in full.
- Grants recognize only the forms above. A grant phrased any other way is asked again, and so is
  one followed by any message using a revoking word, even harmlessly ("no rush"). These false
  negatives are accepted.
- A withdrawal that uses none of the revoking words ("let's leave #81 for now") is caught only if
  the summarizing model omits the grant, as it is told to.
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

## Review record

**Supported contract.** This document as of the final review round: opt-in scope, role section,
bounded ledger and stored data, assignment and input-request tracking keyed by assignment ID,
the grant forms and Authorize line above, revocation words, merge and destructive confirmation
after every compaction, and visible failure handling.

**Dispositions.** Round 1 on `254f286`: unbounded stored ledger, unbounded protected sections,
`{}` and cut-off replies, keyword grant scanning, provenance of assignment IDs, and the
compaction boundary were all confirmed and fixed in `aea57bd`. Transient model errors without
retry were accepted. The convergence pass on `aea57bd` confirmed two more: any new handoff
silently ended pending input requests, and free-form proposals plus words such as "yet" let
grants carry ("The push failed for #81. Shall I inspect the logs?" answered "go"; "push it for
#81" followed by "Actually, please do not push yet."). Both are fixed by the request rule and the
Authorize line above.

**Accepted risks.** Conservative false negatives in grants; withdrawals without a listed word
depend on the model; untracked handoffs captured with `$(...)`; requests relayed without the
phrase stay listed; no retry before the fallback ledger.

**Non-goals.** Interpreting arbitrary English, permission changes, launcher or transport changes,
a manual close command and retries.

**Stop condition.** One final review against this contract. Findings outside it are recorded for
a follow-up issue, not patched in #81.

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

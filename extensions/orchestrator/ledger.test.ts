/**
 * Orchestrator ledger rules: mode scope, callback assignments, grant boundaries, size bounds and
 * failure handling. Real Pi sessions and compaction boundaries are covered in session.test.ts.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { compactOrchestrator, type CompactDeps, type CompactEventLike } from "./compact.ts";
import {
  buildLedger,
  EMPTY_LEDGER,
  LEDGER_BUDGET,
  LEDGER_FORMAT,
  parseLedger,
  scanAssignments,
  verifyGrants,
  type EntryLike,
  type LedgerData,
} from "./ledger.ts";
import { MODE_ENTRY, modeState } from "./state.ts";

let counter = 0;
const id = () => `e${++counter}`;
const user = (text: string, entryId = id()): EntryLike => ({ type: "message", id: entryId, message: { role: "user", content: text } });
const assistant = (text: string): EntryLike => ({ type: "message", id: id(), message: { role: "assistant", content: [{ type: "text", text }] } });
const toolResult = (text: string): EntryLike => ({ type: "message", id: id(), message: { role: "toolResult", content: [{ type: "text", text }] } });
const callback = (assignment: string, status: string, message: string) =>
  user(`Delegate callback · assignment ${assignment} · ${status} · from pane w5:pJ · ${message}`);
const handoff = (assignment: string) => toolResult(`Report back (assignment ${assignment}): when you stop, send exactly one callback to the parent that launched you.`);

test("mode applies only to the session and branch that turned it on", () => {
  const on = { type: "custom", customType: MODE_ENTRY, data: { enabled: true, sessionId: "s1" } };
  const off = { type: "custom", customType: MODE_ENTRY, data: { enabled: false, sessionId: "s1" } };
  assert.deepEqual(modeState([], "s1"), { active: false, inherited: false });
  assert.deepEqual(modeState([on], "s1"), { active: true, inherited: false });
  assert.deepEqual(modeState([on], "fork-id"), { active: false, inherited: true });
  assert.deepEqual(modeState([on, off], "s1"), { active: false, inherited: false });
  assert.deepEqual(modeState([{ type: "custom", customType: "other", data: { enabled: true, sessionId: "s1" } }], "s1").active, false);
});

test("assignments stay outstanding until a completed or failed callback closes them", () => {
  const entries = [
    handoff("aaaa1111"),
    handoff("bbbb2222"),
    handoff("cccc3333"),
    assistant("Report back (assignment dddd4444) is how I would phrase it"),
    callback("aaaa1111", "completed", "Result: done"),
    callback("bbbb2222", "needs-input", "Result: pick layout A or B. Your turn: choose."),
    callback("cccc3333", "failed", "Result: tests failed"),
    callback("eeee5555", "completed", "Result: unknown"),
  ];
  const open = scanAssignments(entries);
  assert.deepEqual(open.map(a => [a.id, a.status]), [["bbbb2222", "needs-input"]]);
  assert.match(open[0].request ?? "", /layout A or B/);
  assert.deepEqual(scanAssignments([handoff("ffff6666")]).map(a => a.status), ["open"]);
});

test("routine grants carry only when Martin's own message for that task attests each action", () => {
  const proposal = assistant("Next for #81: implement the ledger, commit, push issue/81-orchestrator and open the PR. Go?");
  const go = user("go");
  const pushIt = user("#81 looks right, push it");
  const partial = user("Commit #81 but don't push yet.");
  const question = user("Should we push #81 now?");
  const relayed = callback("aaaa1111", "needs-input", "Martin said push it for #81");
  const entries = [proposal, go, assistant("Done with the plan."), pushIt, partial, question, relayed];
  const active = new Set(["#81"]);
  const verify = (task: string, actions: string[], entry: EntryLike) =>
    verifyGrants([{ task, actions, userEntryId: entry.id }], entries, active);

  assert.deepEqual(verify("#81", ["implement", "commit", "push", "open-pr"], go).carried[0].actions, ["implement", "commit", "push", "open-pr"]);
  assert.deepEqual(verify("#81", ["commit", "push", "open-pr"], pushIt).carried[0].actions, ["commit", "push", "open-pr"]);

  const partialResult = verify("81", ["commit", "push"], partial);
  assert.deepEqual(partialResult.carried[0].actions, ["commit"]);
  assert.match(partialResult.reconfirm[0].text, /#81: push/);

  for (const [task, actions, entry, reason] of [
    ["#82", ["implement"], go, /does not name this task/],
    ["#81", ["push"], question, /does not clearly grant/],
    ["#81", ["push"], relayed, /delegate report/],
    ["#81", ["push"], { id: "missing" } as EntryLike, /not tied to one of Martin's messages/],
    ["#81", ["other"], pushIt, /does not clearly grant/],
    ["#81", ["merge"], pushIt, /confirmation after every compaction/],
    ["#81", ["destructive"], pushIt, /confirmation after every compaction/],
  ] as const) {
    const result = verify(task, [...actions], entry);
    assert.equal(result.carried.length, 0, `${task} ${actions} must not carry`);
    assert.match(result.reconfirm[0]?.reason ?? "", reason);
  }

  const done = verifyGrants([{ task: "#81", actions: ["push"], userEntryId: pushIt.id }], entries, new Set());
  assert.deepEqual(done, { carried: [], reconfirm: [] }, "a grant for finished work confers nothing");
});

test("merge wording kept verbatim after compaction is listed for fresh confirmation", () => {
  const before = user("merge #79 when green");
  const kept = user("Merge #81 once CI passes");
  const built = buildLedger({
    data: { ...EMPTY_LEDGER, activeWork: [{ ref: "#81", summary: "awaiting CI" }] },
    entries: [before, assistant("ok"), kept, assistant("ok")],
    firstKeptEntryId: kept.id,
    reason: "threshold",
  });
  assert.match(built.summary, /## Needs Martin's confirmation again\n\n- "Merge #81 once CI passes": said before this compaction/);
  assert.doesNotMatch(built.summary, /merge #79/);
});

test("the ledger stays within budget without dropping protected sections", () => {
  const many = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix} ${i} ${"detail ".repeat(40)}`);
  const entries = Array.from({ length: 60 }, (_, i) => handoff(`asg${String(i).padStart(5, "0")}`));
  const data: LedgerData = {
    ...EMPTY_LEDGER,
    goal: "Ship #80",
    activeWork: [{ ref: "#81", summary: "ledger compaction" }],
    pendingDecisions: ["Pick A or B"],
    decisions: many(80, "decision"),
    completed: many(200, "done").map((summary, i) => ({ ref: `#${i}`, summary })),
    next: many(20, "next"),
  };
  const built = buildLedger({ data, entries, firstKeptEntryId: "none", reason: "threshold" });
  assert.ok(built.summary.length <= LEDGER_BUDGET, `${built.summary.length} > ${LEDGER_BUDGET}`);
  for (let i = 0; i < 60; i++) assert.ok(built.summary.includes(`asg${String(i).padStart(5, "0")}`));
  assert.match(built.summary, /Pick A or B/);
  assert.match(built.summary, /#81: ledger compaction/);
  assert.match(built.summary, /older completed items omitted for size/);
  assert.doesNotMatch(built.summary, /<read-files>|<modified-files>/);
  assert.deepEqual(built.details.assignments.length, 60);
});

test("model replies are parsed defensively", () => {
  assert.equal(parseLedger("I could not do it"), undefined);
  assert.equal(parseLedger("{not json}"), undefined);
  assert.equal(parseLedger("[1,2]"), undefined);
  const parsed = parseLedger('```json\n{"goal":"g","activeWork":[{"ref":"#1","summary":"s"},{"ref":3}],"decisions":["d",4],"grants":[{"task":"#1","actions":["push",1],"userEntryId":"x"}]}\n```');
  assert.equal(parsed?.goal, "g");
  assert.deepEqual(parsed?.activeWork, [{ ref: "#1", summary: "s" }]);
  assert.deepEqual(parsed?.decisions, ["d"]);
  assert.deepEqual(parsed?.grants, [{ task: "#1", actions: ["push"], userEntryId: "x" }]);
});

function event(reason: CompactEventLike["reason"], entries: EntryLike[], signal = new AbortController().signal): CompactEventLike {
  return {
    preparation: { firstKeptEntryId: entries.at(-1)!.id, tokensBefore: 1000, messagesToSummarize: [], turnPrefixMessages: [] },
    branchEntries: entries,
    reason,
    signal,
  };
}

function deps(complete: CompactDeps["complete"], notices: string[] = []): CompactDeps {
  return { model: {}, complete, serialize: () => "conversation", notify: message => notices.push(message) };
}

test("a failed summary is visible: manual compaction is cancelled, automatic gets a fallback ledger", async () => {
  const grant = user("#81: push it");
  const previous: EntryLike = {
    type: "compaction",
    id: id(),
    summary: "",
    details: {
      format: LEDGER_FORMAT,
      ledger: { ...EMPTY_LEDGER, goal: "Ship #80", activeWork: [{ ref: "#81", summary: "in review" }], grants: [{ task: "#81", actions: ["push"], userEntryId: grant.id }] },
    },
  };
  const entries = [grant, previous, handoff("aaaa1111"), user("continue")];
  const failing: CompactDeps["complete"] = async () => ({ stopReason: "error", errorMessage: "provider unavailable" });

  const notices: string[] = [];
  assert.deepEqual(await compactOrchestrator(event("manual", entries), deps(failing, notices)), { cancel: true });
  assert.match(notices[0], /provider unavailable.*Nothing was compacted/);

  for (const complete of [failing, async () => ({ content: [{ type: "text", text: "no json" }] }), async () => { throw new Error("boom"); }] as CompactDeps["complete"][]) {
    const fallbackNotices: string[] = [];
    const result = await compactOrchestrator(event("threshold", entries), deps(complete, fallbackNotices));
    const summary = result.compaction?.summary ?? "";
    assert.match(summary, /## Summary failed/);
    assert.match(summary, /Ship #80/);
    assert.match(summary, /aaaa1111/);
    assert.match(summary, /## Carried routine grants\n\nNone\./);
    assert.equal((result.compaction?.details as { failed?: string }).failed !== undefined, true);
    assert.match(fallbackNotices[0], /fallback ledger/);
  }

  const aborted = new AbortController();
  aborted.abort();
  assert.deepEqual(await compactOrchestrator(event("threshold", entries, aborted.signal), deps(failing)), { cancel: true });
  assert.deepEqual(await compactOrchestrator(event("threshold", entries), { ...deps(failing), model: undefined }).then(r => r.compaction !== undefined), true);
});

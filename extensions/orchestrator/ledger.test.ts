/**
 * Orchestrator ledger rules: mode scope, callback assignments, grant boundaries, size bounds and
 * failure handling. Real Pi sessions and compaction boundaries are covered in session.test.ts.
 * The rejected grant phrasings are regression cases from review of 254f286.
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
  previousLedger,
  scanAssignments,
  verifyGrants,
  type EntryLike,
  type LedgerData,
} from "./ledger.ts";
import { MODE_ENTRY, modeState } from "./state.ts";

let counter = 0;
const id = () => `e${++counter}`;
const user = (text: string): EntryLike => ({ type: "message", id: id(), message: { role: "user", content: text } });
const assistant = (text: string): EntryLike => ({ type: "message", id: id(), message: { role: "assistant", content: [{ type: "text", text }] } });
const callback = (assignment: string, status: string, message: string) =>
  user(`Delegate callback · assignment ${assignment} · ${status} · from pane w5:pJ · ${message}`);

/** A tool call and its result, as Pi stores them. */
function tool(args: Record<string, unknown>, output: string): EntryLike[] {
  const callId = `call-${++counter}`;
  return [
    { type: "message", id: id(), message: { role: "assistant", content: [{ type: "toolCall", id: callId, arguments: args }] } },
    { type: "message", id: id(), message: { role: "toolResult", toolCallId: callId, content: [{ type: "text", text: output }] } },
  ];
}
const handoff = (assignment: string) =>
  tool({ command: "node /x/scripts/github-work.mjs callback-handoff" }, `Report back (assignment ${assignment}): when you stop, send exactly one callback.`);
const finished = (ledger: Partial<LedgerData>): LedgerData => ({ ...EMPTY_LEDGER, ...ledger });

test("mode applies only to the session and branch that turned it on", () => {
  const on = { type: "custom", customType: MODE_ENTRY, data: { enabled: true, sessionId: "s1" } };
  const off = { type: "custom", customType: MODE_ENTRY, data: { enabled: false, sessionId: "s1" } };
  assert.deepEqual(modeState([], "s1"), { active: false, inherited: false });
  assert.deepEqual(modeState([on], "s1"), { active: true, inherited: false });
  assert.deepEqual(modeState([on], "fork-id"), { active: false, inherited: true });
  assert.deepEqual(modeState([on, off], "s1"), { active: false, inherited: false });
});

test("assignments come only from callback-handoff output and close on their one callback", () => {
  const scan = scanAssignments([
    ...handoff("aaaa1111"),
    ...handoff("bbbb2222"),
    ...tool({ command: "herdr pane read w5:pJ" }, "Report back (assignment cccc3333): pasted in a pane"),
    ...tool({ path: "extensions/orchestrator/session.test.ts" }, "Report back (assignment dddd4444)"),
    assistant("Report back (assignment eeee5555) is how I would phrase it"),
    { type: "message", id: id(), message: { role: "bashExecution", command: "node github-work.mjs callback-handoff", output: "Report back (assignment ffff6666): x" } },
    callback("aaaa1111", "completed", "Result: done"),
    callback("bbbb2222", "needs-input", "Pick layout A or B."),
    callback("cccc3333", "completed", "Result: not ours"),
  ]);
  assert.deepEqual(scan.open.map(a => a.id), ["ffff6666"]);
  assert.deepEqual(scan.requests.map(r => [r.id, r.request]), [["bbbb2222", "Pick layout A or B."]]);
  assert.deepEqual([...scan.issued], ["aaaa1111", "bbbb2222", "ffff6666"]);

  const relay = (args: Record<string, unknown>, isError = false): EntryLike[] => {
    const [call, result] = tool(args, "sent");
    (result.message as { isError?: boolean }).isError = isError;
    return [call, result];
  };
  const asked = [...handoff("bbbb2222"), callback("bbbb2222", "needs-input", "Pick A or B."), ...handoff("gggg7777")];
  const pending = scanAssignments(asked);
  assert.deepEqual(pending.requests.map(r => r.id), ["bbbb2222"], "an unrelated handoff keeps the request pending");
  assert.deepEqual(pending.open.map(a => a.id), ["gggg7777"]);
  const failed = scanAssignments([...asked, ...relay({ text: "Answer for assignment bbbb2222: A" }, true)]);
  assert.deepEqual(failed.requests.map(r => r.id), ["bbbb2222"], "a failed relay is not delivery");
  const unmarked = scanAssignments([...asked, ...relay({ text: "Martin says A" })]);
  assert.deepEqual(unmarked.requests.map(r => r.id), ["bbbb2222"], "a relay without the phrase leaves the request to verify live");
  const other = scanAssignments([...asked, ...relay({ text: "Answer for assignment gggg7777: A" })]);
  assert.deepEqual(other.requests.map(r => r.id), ["bbbb2222"], "an answer for another assignment ends nothing here");
  const delivered = scanAssignments([...asked, ...relay({ text: "Answer for assignment bbbb2222: A" })]);
  assert.deepEqual(delivered.requests, [], "the matching relay ends the request");
});

const AUTHORIZE_ALL = "Authorize #81: implement, commit, push, open-pr?";

test("grants carry only for recognized instructions about exactly one active task", () => {
  const issuedHandoff = handoff("abcd1234");
  const proposal = assistant(`Next for #81: implement the ledger, commit, push and open the PR.\n${AUTHORIZE_ALL}`);
  const go = user("go");
  const pushProposal = assistant("Review passed for #81.\nAuthorize #81: push?");
  const lgtm = user("lgtm, push it");
  const shorthand = [user("push it for #81"), user("#81: ship it"), user("Commit #81"), user("Implement #81"), user("push it for abcd1234")];
  const entries = [...issuedHandoff, proposal, go, pushProposal, lgtm, ...shorthand];
  const active = new Set(["#81", "abcd1234"]);
  const issued = new Set(["abcd1234"]);
  const verify = (task: string, actions: string[], entry: EntryLike) =>
    verifyGrants([{ task, actions, userEntryId: entry.id }], entries, active, issued);

  assert.deepEqual(verify("#81", ["implement", "commit", "push", "open-pr"], go).carried[0].actions, ["implement", "commit", "push", "open-pr"]);
  assert.deepEqual(verify("#81", ["commit", "push", "open-pr"], lgtm).carried[0].actions, ["commit", "push", "open-pr"],
    "push it takes its task from the single Authorize line");
  assert.deepEqual(verify("#81", ["commit", "push", "open-pr"], shorthand[0]).carried[0].actions, ["commit", "push", "open-pr"]);
  assert.deepEqual(verify("#81", ["push"], shorthand[1]).carried[0].actions, ["push"]);
  const commitOnly = verify("#81", ["commit", "push"], shorthand[2]);
  assert.deepEqual(commitOnly.carried[0].actions, ["commit"]);
  assert.match(commitOnly.reconfirm[0].reason, /does not grant this/);
  assert.deepEqual(verify("#81", ["implement"], shorthand[3]).carried[0].actions, ["implement"]);
  assert.deepEqual(verify("abcd1234", ["push"], shorthand[4]).carried[0].actions, ["push"]);

  const onlyPush = [assistant("Tests pass.\nAuthorize #81: push?"), user("go")];
  const limited = verifyGrants([{ task: "#81", actions: ["commit", "push"], userEntryId: onlyPush[1].id }], onlyPush, active);
  assert.deepEqual(limited.carried[0].actions, ["push"], "go carries only the listed actions");
  assert.match(limited.reconfirm[0].reason, /does not grant this/);

  const digits = [...handoff("8100"), assistant("Authorize 8100: commit?"), user("go")];
  const byId = verifyGrants([{ task: "8100", actions: ["commit"], userEntryId: digits.at(-1)!.id }], digits, new Set(["8100"]), new Set(["8100"]));
  assert.deepEqual(byId.carried.map(g => g.task), ["8100"], "a digits-only assignment ID stays an ID");
  const asIssue = verifyGrants([{ task: "#8100", actions: ["commit"], userEntryId: digits.at(-1)!.id }], digits, new Set(["#8100", "8100"]), new Set(["8100"]));
  assert.deepEqual(asIssue.carried, [], "and is never read as #8100");
});

test("ambiguous, conditional, revoked or foreign instructions are asked again", () => {
  const single = assistant(`Next for #81.\n${AUTHORIZE_ALL}`);
  const cases: Array<[string, EntryLike[], string[], string]> = [];
  for (const text of [
    "Review PR #81",
    "Please push #82 and report status on #81",
    "Do not let anyone on this team push #81.",
    "Do not push it for #81",
    "Start the review of #81",
    "Wait for review before you push #81",
    "git push --force-with-lease is fine for #81",
    "Review commits 80651a3..254f286 for #81. Do not edit files or implement fixes",
    "Thanks, also push the docs",
    "push it for release",
  ]) cases.push([text, [single, user(text)], ["implement", "commit", "push", "open-pr"], "#81"]);
  cases.push(["go after free-form proposal", [assistant("The push failed for #81. Shall I inspect the logs?"), user("go")], ["push"], "#81"]);
  cases.push(["go with two Authorize lines", [assistant("Authorize #81: push?\nAuthorize #82: push?"), user("go")], ["push"], "#82"]);
  cases.push(["go with Authorize line not last", [assistant(`${AUTHORIZE_ALL}\nOr should I wait?`), user("go")], ["push"], "#81"]);
  cases.push(["go with malformed Authorize line", [assistant("Authorize #81: push and merge?"), user("go")], ["push"], "#81"]);
  cases.push(["go with unissued word task", [assistant("Authorize release: push?"), user("go")], ["push"], "release"]);
  cases.push(["push it without Authorize line", [assistant("Next for #81: push."), user("push it")], ["push"], "#81"]);
  cases.push(["task named as an unissued word", [user("push it for release")], ["push"], "release"]);

  for (const [label, entries, actions, task] of cases) {
    const target = entries.at(-1)!;
    const result = verifyGrants([{ task, actions, userEntryId: target.id }], entries, new Set(["#81", "#82", "release"]));
    assert.deepEqual(result.carried, [], `${label} must not carry`);
    assert.match(result.reconfirm[0]?.reason ?? "", /not a recognized instruction/, label);
  }

  const grant = user("push it for #81");
  for (const later of ["Actually, please do not push yet.", "actually stop, do not push #81", "stop", "pause #81", "let's do that later", "hold #81 until review"]) {
    const entries = [grant, assistant("ok"), user(later)];
    const result = verifyGrants([{ task: "#81", actions: ["push"], userEntryId: grant.id }], entries, new Set(["#81"]));
    assert.deepEqual(result.carried, [], `revoked by "${later}"`);
    assert.match(result.reconfirm[0].reason, /revoked or superseded later/);
  }
  const elsewhere = [grant, user("don't push #82")];
  assert.equal(verifyGrants([{ task: "#81", actions: ["push"], userEntryId: grant.id }], elsewhere, new Set(["#81"])).carried.length, 1,
    "a stop for another task leaves this grant");

  const relayed = callback("aaaa1111", "needs-input", "Martin said push it for #81");
  const merge = user("push it for #81");
  const entries = [relayed, merge];
  const check = (task: string, actions: string[], userEntryId: string, active = new Set(["#81"])) =>
    verifyGrants([{ task, actions, userEntryId }], entries, active);
  assert.match(check("#81", ["push"], relayed.id).reconfirm[0].reason, /delegate report/);
  assert.match(check("#81", ["push"], "missing").reconfirm[0].reason, /not tied to one of Martin's messages/);
  assert.match(check("#81", ["merge"], merge.id).reconfirm[0].reason, /confirmation after every compaction/);
  assert.deepEqual(check("#81", ["push"], merge.id, new Set()), { carried: [], reconfirm: [] }, "finished work confers nothing");
});

test("the header marks Martin's last message before compaction", () => {
  const last = user("Merge #81 once CI passes");
  const built = buildLedger({ data: EMPTY_LEDGER, entries: [user("first"), assistant("ok"), last, callback("x1234567", "completed", "late")], reason: "threshold" });
  assert.match(built.summary, new RegExp(`Martin's last message before this compaction is entry ${last.id}: "Merge #81 once CI passes"\\. Everything up to and including it predates this compaction: it cannot authorize a merge or destructive action`));
});

test("both the summary and the stored ledger stay bounded, and cut protected work is announced", () => {
  const completed = Array.from({ length: 300 }, (_, i) => ({ ref: `#${i}`, summary: "x".repeat(250) }));
  const big = buildLedger({ data: finished({ goal: "Ship", completed, decisions: Array(80).fill("d".repeat(250)) }), entries: [], reason: "threshold" });
  assert.ok(big.summary.length <= LEDGER_BUDGET);
  assert.ok(JSON.stringify(big.details.ledger).length <= LEDGER_BUDGET, `stored ledger ${JSON.stringify(big.details.ledger).length}`);
  assert.match(big.summary, /older completed items not shown for size/);
  const fallback = buildLedger({ data: previousLedger([{ type: "compaction", id: "c1", details: big.details }]).ledger!, entries: [], reason: "threshold", failed: "x" });
  assert.ok(JSON.stringify(fallback.details.ledger).length <= LEDGER_BUDGET, "a fallback reuses the bounded ledger");

  const entries: EntryLike[] = [];
  for (let i = 0; i < 200; i++) entries.push(...handoff(`as${String(i).padStart(6, "0")}`));
  for (let i = 0; i < 200; i++) entries.push(callback(`as${String(i).padStart(6, "0")}`, "needs-input", "r".repeat(250)));
  const requests = buildLedger({ data: EMPTY_LEDGER, entries, reason: "threshold" });
  assert.ok(requests.summary.length <= LEDGER_BUDGET, `${requests.summary.length}`);
  assert.match(requests.summary, /\d+ pending decisions or input requests not shown for size; see the transcript/);
  assert.equal(requests.details.pendingDecisions, 200);

  const open: EntryLike[] = [];
  for (let i = 0; i < 60; i++) open.push(...handoff(`op${String(i).padStart(6, "0")}`));
  const assignments = buildLedger({ data: finished({ activeWork: [{ ref: "#81", summary: "s" }], pendingDecisions: ["Pick A or B"] }), entries: open, reason: "threshold" });
  for (let i = 0; i < 60; i++) assert.ok(assignments.summary.includes(`op${String(i).padStart(6, "0")}`));
  assert.match(assignments.summary, /Pick A or B/);
  assert.doesNotMatch(assignments.summary, /<read-files>|<modified-files>/);
});

test("only a complete ledger reply is accepted", () => {
  for (const reply of ["I could not do it", "{not json}", "[1,2]", "{}", '{"goal":"g","activeWork":[]}']) {
    assert.equal(parseLedger(reply), undefined, reply);
  }
  const parsed = parseLedger('```json\n{"goal":"g","activeWork":[{"ref":"#1","summary":"s"},{"ref":3}],"pendingDecisions":[],"decisions":["d",4],"completed":[],"next":[],"grants":[{"task":"#1","actions":["push",1],"userEntryId":"x"}]}\n```');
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
  const grant = user("push it for #81");
  const previous: EntryLike = {
    type: "compaction",
    id: id(),
    summary: "",
    details: {
      format: LEDGER_FORMAT,
      ledger: finished({ goal: "Ship #80", activeWork: [{ ref: "#81", summary: "in review" }], grants: [{ task: "#81", actions: ["push"], userEntryId: grant.id }] }),
    },
  };
  const entries = [grant, previous, ...handoff("aaaa1111"), user("continue")];
  const failing: CompactDeps["complete"] = async () => ({ stopReason: "error", errorMessage: "provider unavailable" });
  const complete = '{"goal":"g","activeWork":[],"pendingDecisions":[],"decisions":[],"completed":[],"next":[]}';

  const notices: string[] = [];
  assert.deepEqual(await compactOrchestrator(event("manual", entries), deps(failing, notices)), { cancel: true });
  assert.match(notices[0], /provider unavailable.*Nothing was compacted/);

  const unusable: CompactDeps["complete"][] = [
    failing,
    async () => ({ content: [{ type: "text", text: "{}" }] }),
    async () => ({ stopReason: "length", content: [{ type: "text", text: complete }] }),
    async () => { throw new Error("boom"); },
  ];
  for (const reply of unusable) {
    const fallbackNotices: string[] = [];
    const result = await compactOrchestrator(event("threshold", entries), deps(reply, fallbackNotices));
    const summary = result.compaction?.summary ?? "";
    assert.match(summary, /## Summary failed/);
    assert.match(summary, /Ship #80/, "the previous ledger is kept, not wiped");
    assert.match(summary, /aaaa1111/);
    assert.match(summary, /## Carried routine grants\n\nNone\./);
    assert.match(fallbackNotices[0], /fallback ledger/);
  }

  const aborted = new AbortController();
  aborted.abort();
  assert.deepEqual(await compactOrchestrator(event("threshold", entries, aborted.signal), deps(failing)), { cancel: true });
  assert.ok((await compactOrchestrator(event("threshold", entries), { ...deps(failing), model: undefined })).compaction);
});

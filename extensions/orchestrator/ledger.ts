/**
 * Orchestrator ledger compaction.
 *
 * The model proposes the ledger as JSON. This module keeps what must not be lost (callback
 * assignments, pending input requests), decides which grants survive, bounds the size and renders
 * the Markdown. Every check here can only drop authority, never add it. See
 * docs/orchestrator-sessions.md for the contract.
 */

export const LEDGER_FORMAT = "pi-clean.orchestrator-ledger/v1";
export const LEDGER_BUDGET = 24_000;
const ITEM_CAP = 400;
const GOAL_CAP = 800;
const MESSAGE_LIST_LIMIT = 60;

// ---------------------------------------------------------------------------
// Session entry access
// ---------------------------------------------------------------------------

interface Block {
  type: string;
  text?: string;
}

interface MessageLike {
  role: string;
  content?: string | Block[];
  output?: string;
}

export interface EntryLike {
  type: string;
  id: string;
  message?: MessageLike;
  details?: unknown;
  summary?: string;
}

export function messageText(message: MessageLike | undefined): string {
  if (!message) return "";
  if (message.role === "bashExecution") return message.output ?? "";
  const { content } = message;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(block => block.type === "text" && typeof block.text === "string")
    .map(block => block.text)
    .join("\n");
}

const CALLBACK_PREFIX = /^\s*Delegate callback ·/;
const CALLBACK = /^\s*Delegate callback · assignment ([A-Za-z0-9-]{4,40}) · (completed|failed|needs-input) · from pane [^·]* · ([\s\S]*)$/;
const ISSUED = /Report back \(assignment ([A-Za-z0-9-]{4,40})\)/g;

export function isCallback(text: string): boolean {
  return CALLBACK_PREFIX.test(text);
}

function userText(entry: EntryLike | undefined): string | undefined {
  if (entry?.type !== "message" || entry.message?.role !== "user") return undefined;
  return messageText(entry.message);
}

/** Martin's own message text, or undefined for anything else, including delegate callbacks. */
function martinText(entry: EntryLike | undefined): string | undefined {
  const text = userText(entry);
  return text === undefined || isCallback(text) ? undefined : text;
}

export function excerpt(text: string, max = ITEM_CAP): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

// ---------------------------------------------------------------------------
// Assignments
// ---------------------------------------------------------------------------

export interface Assignment {
  id: string;
  issuedEntryId: string;
  status: "open" | "needs-input";
  /** Latest needs-input callback text: delegate evidence, not authority. */
  request?: string;
}

/** Assignments issued by `callback-handoff` in this branch without a completed or failed callback. */
export function scanAssignments(entries: readonly EntryLike[]): Assignment[] {
  const open = new Map<string, Assignment>();
  for (const entry of entries) {
    if (entry.type !== "message" || !entry.message) continue;
    const { role } = entry.message;
    const text = messageText(entry.message);
    if (role === "toolResult" || role === "bashExecution") {
      for (const match of text.matchAll(ISSUED)) {
        if (!open.has(match[1])) open.set(match[1], { id: match[1], issuedEntryId: entry.id, status: "open" });
      }
    } else if (role === "user") {
      const callback = CALLBACK.exec(text);
      const assignment = callback && open.get(callback[1]);
      if (!assignment) continue;
      if (callback[2] === "needs-input") {
        assignment.status = "needs-input";
        assignment.request = excerpt(callback[3]);
      } else {
        open.delete(callback[1]);
      }
    }
  }
  return [...open.values()];
}

// ---------------------------------------------------------------------------
// Ledger data proposed by the model
// ---------------------------------------------------------------------------

export interface RefItem {
  ref: string;
  summary: string;
}

export interface GrantCandidate {
  task: string;
  actions: string[];
  userEntryId: string;
}

export interface LedgerData {
  goal: string;
  activeWork: RefItem[];
  assignmentNotes: Record<string, string>;
  pendingDecisions: string[];
  decisions: string[];
  completed: RefItem[];
  grants: GrantCandidate[];
  next: string[];
}

export const EMPTY_LEDGER: LedgerData = {
  goal: "",
  activeWork: [],
  assignmentNotes: {},
  pendingDecisions: [],
  decisions: [],
  completed: [],
  grants: [],
  next: [],
};

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim() !== "") : [];
}

function refItems(value: unknown): RefItem[] {
  if (!Array.isArray(value)) return [];
  const items: RefItem[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { ref, summary } = item as Record<string, unknown>;
    if (typeof ref === "string" && typeof summary === "string") items.push({ ref: ref.trim(), summary });
  }
  return items;
}

function grantCandidates(value: unknown): GrantCandidate[] {
  if (!Array.isArray(value)) return [];
  const grants: GrantCandidate[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { task, actions, userEntryId } = item as Record<string, unknown>;
    // A grant without a cited message is kept so that verification lists it for Martin to confirm.
    if (typeof task === "string") {
      grants.push({ task: task.trim(), actions: strings(actions), userEntryId: typeof userEntryId === "string" ? userEntryId.trim() : "" });
    }
  }
  return grants;
}

/** Parses the model's JSON reply. Returns undefined when it is not a usable ledger. */
export function parseLedger(text: string): LedgerData | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  const notes: Record<string, string> = {};
  if (value.assignmentNotes && typeof value.assignmentNotes === "object") {
    for (const [id, note] of Object.entries(value.assignmentNotes as Record<string, unknown>)) {
      if (typeof note === "string") notes[id] = note;
    }
  }
  return {
    goal: typeof value.goal === "string" ? value.goal : "",
    activeWork: refItems(value.activeWork),
    assignmentNotes: notes,
    pendingDecisions: strings(value.pendingDecisions),
    decisions: strings(value.decisions),
    completed: refItems(value.completed),
    grants: grantCandidates(value.grants),
    next: strings(value.next),
  };
}

// ---------------------------------------------------------------------------
// Grants
// ---------------------------------------------------------------------------

export type RoutineAction = "implement" | "commit" | "push" | "open-pr";
const ROUTINE: readonly RoutineAction[] = ["implement", "commit", "push", "open-pr"];

export interface CarriedGrant {
  task: string;
  actions: RoutineAction[];
  userEntryId: string;
  text: string;
}

export interface Reconfirm {
  text: string;
  reason: string;
}

const ACTION_WORDS: Record<RoutineAction, RegExp> = {
  implement: /\b(implement|build|fix|work on|start|deliver|go ahead with|proceed with)\b/gi,
  commit: /\bcommit/gi,
  push: /(?<!force[- ]?)\bpush/gi,
  "open-pr": /\b(pr|pull request)\b/gi,
};
const SHIP = /\b(push it|ship it|(open|create) (the |a )?(pr|pull request))\b/gi;
const BARE_GO = /^\s*(ok(ay)?,?\s+)?(yes,?\s+)?(go|go ahead|proceed|do it)\s*[.!]*\s*$/i;
const NEGATIONS = new Set(["don't", "dont", "won't", "wont", "can't", "cannot", "not", "never", "no", "without", "nicht", "stop", "hold", "avoid", "skip"]);
export const DESTRUCTIVE = /\b(merge[sd]?|force[- ]?push(es|ed)?|delete[sd]?|remove[sd]?|rm -rf|reset --hard|drop(ped)?|wipe|destroy|clean ?up|purge|deploy)\b/i;

/**
 * True when `pattern` matches somewhere in `text` as a statement: no negation in the three words
 * before it, and not inside a question. A proposal answered with "go" may be phrased as a question.
 */
function statesAffirmatively(text: string, pattern: RegExp, allowQuestions = false): boolean {
  const normalized = text.replace(/[‘’]/g, "'");
  for (const match of normalized.matchAll(pattern)) {
    const at = match.index ?? 0;
    const words = normalized.slice(Math.max(0, at - 40), at).toLowerCase().split(/[^a-z']+/).filter(Boolean).slice(-3);
    if (words.some(word => NEGATIONS.has(word))) continue;
    const end = /[.!?\n]/.exec(normalized.slice(at));
    if (!allowQuestions && end?.[0] === "?") continue;
    return true;
  }
  return false;
}

function attested(action: RoutineAction, martin: string, proposal: string): boolean {
  const bareGo = BARE_GO.test(martin);
  const source = bareGo ? proposal : martin;
  if (action !== "implement" && statesAffirmatively(source, SHIP, bareGo)) return true;
  return statesAffirmatively(source, ACTION_WORDS[action], bareGo);
}

/** Normalizes a task reference to `#<n>` or an assignment ID, or undefined when it is neither. */
export function normalizeTask(task: string): string | undefined {
  const trimmed = task.trim();
  const number = /^(?:#|issue\s+|pr\s+)?(\d+)$/i.exec(trimmed);
  if (number) return `#${number[1]}`;
  return /^[A-Za-z0-9-]{4,40}$/.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

function mentionsTask(text: string, task: string): boolean {
  if (task.startsWith("#")) {
    const n = task.slice(1);
    return new RegExp(`(?:#|\\bissues?\\s+|\\bpr\\s+|\\bpull request\\s+|/issues/|/pull/)${n}(?!\\d)`, "i").test(text);
  }
  return new RegExp(`(?<![A-Za-z0-9-])${task}(?![A-Za-z0-9-])`, "i").test(text);
}

/** The assistant text Martin's message answered: the nearest assistant text before it, in the same exchange. */
function proposalBefore(entries: readonly EntryLike[], index: number): string {
  for (let i = index - 1; i >= 0; i--) {
    const message = entries[i].type === "message" ? entries[i].message : undefined;
    if (!message) continue;
    if (message.role === "user") return "";
    if (message.role === "assistant") {
      const text = messageText(message);
      if (text.trim()) return text;
    }
  }
  return "";
}

export function verifyGrants(
  candidates: readonly GrantCandidate[],
  entries: readonly EntryLike[],
  activeTasks: ReadonlySet<string>,
): { carried: CarriedGrant[]; reconfirm: Reconfirm[] } {
  const index = new Map(entries.map((entry, i) => [entry.id, i]));
  const carried: CarriedGrant[] = [];
  const reconfirm: Reconfirm[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const label = `${candidate.task}: ${candidate.actions.join(", ") || "no action named"}`;
    const position = index.get(candidate.userEntryId);
    const entry = position === undefined ? undefined : entries[position];
    const raw = userText(entry);
    if (raw === undefined || position === undefined) {
      reconfirm.push({ text: label, reason: "not tied to one of Martin's messages in this session; ask before acting" });
      continue;
    }
    if (isCallback(raw)) {
      reconfirm.push({ text: label, reason: "came from a delegate report, which grants nothing; ask Martin" });
      continue;
    }
    const quoted = `"${excerpt(raw, 200)}"`;
    const task = normalizeTask(candidate.task);
    const proposal = proposalBefore(entries, position);
    if (!task || !(mentionsTask(raw, task) || mentionsTask(proposal, task))) {
      reconfirm.push({ text: `${label} (Martin: ${quoted})`, reason: "that message does not name this task; ask before acting" });
      continue;
    }
    if (!activeTasks.has(task)) continue; // Completed or no longer active: confers nothing.
    const routine: RoutineAction[] = [];
    for (const action of new Set(candidate.actions.map(a => a.trim().toLowerCase()))) {
      if (action === "merge" || action === "destructive") {
        reconfirm.push({ text: `${task}: ${action} (Martin: ${quoted})`, reason: "merge and destructive actions need Martin's confirmation after every compaction" });
      } else if ((ROUTINE as readonly string[]).includes(action) && attested(action as RoutineAction, raw, proposal)) {
        routine.push(action as RoutineAction);
      } else {
        reconfirm.push({ text: `${task}: ${action} (Martin: ${quoted})`, reason: "the message does not clearly grant this; ask before acting" });
      }
    }
    if (routine.length === 0) continue;
    const key = `${task}|${candidate.userEntryId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    carried.push({ task, actions: routine, userEntryId: candidate.userEntryId, text: excerpt(raw, 200) });
  }
  return { carried, reconfirm };
}

/** Martin's merge or destructive wording in messages Pi keeps verbatim after this compaction. */
export function keptDestructiveWording(entries: readonly EntryLike[], firstKeptEntryId: string): Reconfirm[] {
  const start = entries.findIndex(entry => entry.id === firstKeptEntryId);
  if (start < 0) return [];
  const found: Reconfirm[] = [];
  for (const entry of entries.slice(start)) {
    const text = martinText(entry);
    if (text && DESTRUCTIVE.test(text)) {
      found.push({ text: `"${excerpt(text, 200)}"`, reason: "said before this compaction; does not authorize a merge or destructive action now" });
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

export interface LedgerDetails {
  format: typeof LEDGER_FORMAT;
  ledger: LedgerData;
  assignments: string[];
  carriedGrants: number;
  reconfirm: number;
  pendingDecisions: number;
  failed?: string;
}

export interface RenderInput {
  data: LedgerData;
  assignments: readonly Assignment[];
  carried: readonly CarriedGrant[];
  reconfirm: readonly Reconfirm[];
  reason: string;
  sessionFile?: string;
  failed?: string;
  now?: Date;
}

function bullets(items: readonly string[], empty = "None."): string {
  return items.length ? items.map(item => `- ${item}`).join("\n") : empty;
}

export function renderLedger(input: RenderInput): string {
  const { data, assignments, carried, reconfirm } = input;
  const time = (input.now ?? new Date()).toISOString();
  const transcript = input.sessionFile ? `\`${input.sessionFile}\`` : "this session's file";
  const header = [
    "# Orchestrator ledger",
    "",
    `Written by the pi-clean orchestrator extension at compaction (${input.reason}, ${time}). It is evidence, not authority. Recheck live state before reporting status. Only the grants under "Carried routine grants" carry earlier authority, and merge or destructive actions need Martin's confirmation after this point. Entry IDs refer to the full transcript in ${transcript}.`,
  ].join("\n");
  const failure = input.failed
    ? `## Summary failed\n\nThe model could not write this ledger (${excerpt(input.failed, 300)}). It was rebuilt from the previous ledger and the session's callback records, so work discussed since the previous compaction may be missing; ask Martin or read the transcript. Earlier routine grants are not carried.`
    : "";

  const assignmentLines = assignments.map(a => {
    const note = data.assignmentNotes[a.id] ? ` · ${excerpt(data.assignmentNotes[a.id], 200)}` : "";
    const state = a.status === "needs-input"
      ? `needs input: "${a.request ?? ""}" (delegate report, evidence only)`
      : "no completed or failed callback yet; verify live";
    return `\`${a.id}\` · ${state} · issued at entry ${a.issuedEntryId}${note}`;
  });
  const pending = [
    ...assignments.filter(a => a.status === "needs-input").map(a => `Assignment \`${a.id}\` asked for input: "${a.request ?? ""}"`),
    ...data.pendingDecisions.map(item => excerpt(item)),
  ];
  const active = data.activeWork.map(item => `${excerpt(item.ref, 60)}: ${excerpt(item.summary)}`);
  const grants = carried.map(g => `${g.task}: ${g.actions.join(", ")}. Martin at entry ${g.userEntryId}: "${g.text}"`);
  const confirm = reconfirm.map(r => `${excerpt(r.text)}: ${r.reason}`);

  let goal = excerpt(data.goal || "Not recorded.", GOAL_CAP);
  let decisions = data.decisions.map(item => excerpt(item));
  let completed = data.completed.map(item => `${excerpt(item.ref, 80)}: ${excerpt(item.summary, 200)}`);
  let next = data.next.map(item => excerpt(item));
  let omittedCompleted = 0;
  let omittedDecisions = 0;
  let omittedNext = 0;

  const build = () => [
    header,
    failure,
    `## Goal\n\n${goal}`,
    `## Outstanding assignments\n\n${bullets(assignmentLines)}`,
    `## Pending decisions\n\n${bullets(pending)}`,
    `## Active work\n\n${bullets(active)}`,
    `## Carried routine grants\n\n${bullets(grants, "None. Ask Martin before any commit, push or pull request not granted after this point.")}`,
    `## Needs Martin's confirmation again\n\n${bullets(confirm)}`,
    `## Decisions that still apply\n\n${bullets(decisions)}${omittedDecisions ? `\n\n${omittedDecisions} older decisions omitted for size; see the transcript.` : ""}`,
    `## Completed\n\n${bullets(completed)}${omittedCompleted ? `\n\n${omittedCompleted} older completed items omitted for size; see the transcript.` : ""}`,
    `## Next actions\n\n${bullets(next)}${omittedNext ? `\n\n${omittedNext} further next actions omitted for size.` : ""}`,
  ].filter(Boolean).join("\n\n");

  let text = build();
  while (text.length > LEDGER_BUDGET) {
    if (completed.length) { completed = completed.slice(1); omittedCompleted++; }
    else if (decisions.length) { decisions = decisions.slice(1); omittedDecisions++; }
    else if (next.length > 3) { next = next.slice(0, -1); omittedNext++; }
    else if (goal.length > 200) goal = excerpt(goal, 200);
    else break; // Only protected sections remain: never drop them.
    text = build();
  }
  return text;
}

// ---------------------------------------------------------------------------
// Summary request
// ---------------------------------------------------------------------------

const FILE_LISTS = /<(read-files|modified-files)>[\s\S]*?<\/\1>/g;

export function previousLedger(entries: readonly EntryLike[]): { ledger?: LedgerData; summary?: string } {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.type !== "compaction") continue;
    const details = entry.details as Partial<LedgerDetails> | undefined;
    if (details?.format === LEDGER_FORMAT && details.ledger) return { ledger: details.ledger };
    return { summary: (entry.summary ?? "").replace(FILE_LISTS, "").trim() };
  }
  return {};
}

/** Martin's messages before the kept range, newest last, with entry IDs the model can cite. */
export function martinMessages(entries: readonly EntryLike[], firstKeptEntryId: string): string[] {
  const end = entries.findIndex(entry => entry.id === firstKeptEntryId);
  const lines: string[] = [];
  for (const entry of entries.slice(0, end < 0 ? entries.length : end)) {
    const text = martinText(entry);
    if (text?.trim()) lines.push(`[${entry.id}] ${excerpt(text, 300)}`);
  }
  return lines.slice(-MESSAGE_LIST_LIMIT);
}

export interface SummaryRequestInput {
  conversation: string;
  previous: { ledger?: LedgerData; summary?: string };
  messages: readonly string[];
  assignments: readonly Assignment[];
  focus?: string;
}

export function summaryRequest(input: SummaryRequestInput): string {
  const parts = [
    `You maintain the project ledger for Martin's long-lived orchestrator session. Pi is compacting the conversation: the span below will be replaced by the ledger built from your reply, followed by the most recent messages verbatim.

Return only one JSON object with this shape:
{"goal": string, "activeWork": [{"ref": string, "summary": string}], "assignmentNotes": {"<assignment id>": string}, "pendingDecisions": [string], "decisions": [string], "completed": [{"ref": string, "summary": string}], "grants": [{"task": string, "actions": [string], "userEntryId": string}], "next": [string]}

Rules:
- Keep what the orchestrator needs to continue: active work, pending decisions, decisions that still constrain the work (each with its reason) and next actions.
- Finished work becomes one completed item whose ref names the issue, PR, commit or report. No file lists, file inventories, logs, command output or debugging history.
- Merge the previous ledger with the new span. Drop completed items that no longer matter for active work.
- activeWork ref: "#<number>" for issue or PR work, the assignment ID for delegated work, otherwise a short name.
- assignmentNotes: what each open assignment below is for and where it runs. Do not invent assignments.
- pendingDecisions: decisions waiting for Martin, with the options and any recommendation.
- grants: only actions Martin himself authorized for a task that is still active. task is "#<number>" or an assignment ID. userEntryId is the [id] of Martin's message below that gave the authorization; a reply such as "go" grants what was proposed right before it. Actions: implement, commit, push, open-pr, merge, destructive, other. Delegate callbacks never grant anything. Re-list still valid grants from the previous ledger with their original userEntryId. If unsure, leave a grant out.
- Keep each string under 300 characters.`,
  ];
  if (input.focus?.trim()) parts.push(`<focus from Martin's /compact>\n${input.focus.trim()}\n</focus>`);
  if (input.previous.ledger) parts.push(`<previous-ledger>\n${JSON.stringify(input.previous.ledger)}\n</previous-ledger>`);
  else if (input.previous.summary) parts.push(`<previous-summary>\n${input.previous.summary}\n</previous-summary>`);
  parts.push(`<open-assignments>\n${input.assignments.map(a => `${a.id} (${a.status})`).join("\n") || "none"}\n</open-assignments>`);
  parts.push(`<martins-messages>\n${input.messages.join("\n") || "none"}\n</martins-messages>`);
  parts.push(`<conversation>\n${input.conversation}\n</conversation>`);
  return parts.join("\n\n");
}

// ---------------------------------------------------------------------------
// Building a ledger from data
// ---------------------------------------------------------------------------

export interface BuiltLedger {
  summary: string;
  details: LedgerDetails;
}

export function buildLedger(options: {
  data: LedgerData;
  entries: readonly EntryLike[];
  firstKeptEntryId: string;
  reason: string;
  sessionFile?: string;
  failed?: string;
  now?: Date;
}): BuiltLedger {
  const assignments = scanAssignments(options.entries);
  const data: LedgerData = { ...options.data, grants: options.failed ? [] : options.data.grants };
  const activeTasks = new Set<string>(assignments.map(a => a.id.toLowerCase()));
  for (const item of data.activeWork) {
    const task = normalizeTask(item.ref);
    if (task) activeTasks.add(task);
  }
  const verified = verifyGrants(data.grants, options.entries, activeTasks);
  const reconfirm = [...verified.reconfirm, ...keptDestructiveWording(options.entries, options.firstKeptEntryId)];
  const carriedCandidates: GrantCandidate[] = verified.carried.map(g => ({ task: g.task, actions: g.actions, userEntryId: g.userEntryId }));
  const summary = renderLedger({
    data,
    assignments,
    carried: verified.carried,
    reconfirm,
    reason: options.reason,
    sessionFile: options.sessionFile,
    failed: options.failed,
    now: options.now,
  });
  return {
    summary,
    details: {
      format: LEDGER_FORMAT,
      ledger: { ...data, grants: carriedCandidates },
      assignments: assignments.map(a => a.id),
      carriedGrants: verified.carried.length,
      reconfirm: reconfirm.length,
      pendingDecisions: assignments.filter(a => a.status === "needs-input").length + data.pendingDecisions.length,
      ...(options.failed ? { failed: options.failed } : {}),
    },
  };
}

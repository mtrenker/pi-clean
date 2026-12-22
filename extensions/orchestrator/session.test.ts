/**
 * Real Pi sessions through the SDK with Pi's faux provider: nothing leaves the machine. Pi itself
 * chooses the compaction boundaries, runs the extension's handlers and persists the results.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentSystemPrompt, type FauxResponseFactory } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  type AgentSession,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { LEDGER_FORMAT, messageText } from "./ledger.ts";

const packageRoot = resolve(import.meta.dirname, "../..");
const ROLE_MARKER = "long-lived project orchestrator";
const PAD = ` ${"context ".repeat(250)}`;

interface Harness {
  open(sessionManager: SessionManager): Promise<AgentSession>;
  /** Every non-summary request, in order. */
  requests: string[];
  /** The effective system prompt of each request in `requests`, after section patches. */
  prompts: string[];
  summaryPrompts: string[];
  ledgerReply: (session: AgentSession) => string;
  home: string;
  sessionDir: string;
}

function lastUserText(context: { messages: Array<{ role: string; content: unknown }> }): string {
  const last = [...context.messages].reverse().find(m => m.role === "user");
  if (!last) return "";
  return typeof last.content === "string"
    ? last.content
    : (last.content as Array<{ type: string; text?: string }>).filter(b => b.type === "text").map(b => b.text).join("\n");
}

async function harness(t: test.TestContext): Promise<Harness> {
  const home = await mkdtemp(join(tmpdir(), "pi-clean-orchestrator-"));
  const previousHome = process.env.HOME;
  process.env.HOME = home;
  t.after(async () => {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    await rm(home, { recursive: true, force: true });
  });
  const agentDir = join(home, ".pi", "agent");
  const sessionDir = join(home, "sessions");
  await mkdir(agentDir, { recursive: true });

  const faux = fauxProvider({ models: [{ id: "faux-coordinator", contextWindow: 200_000, maxTokens: 8192 }] });
  const h: Harness = {
    requests: [],
    prompts: [],
    summaryPrompts: [],
    ledgerReply: () => "{}",
    home,
    sessionDir,
    open: async () => { throw new Error("not ready"); },
  };
  let current: AgentSession | undefined;
  const respond: FauxResponseFactory = context => {
    const prompt = lastUserText(context as never);
    if (prompt.startsWith("You maintain the project ledger")) {
      h.summaryPrompts.push(prompt);
      return fauxAssistantMessage(h.ledgerReply(current!));
    }
    // Pi's default summary request starts with the serialized span (compaction.ts).
    if (prompt.startsWith("<conversation>") || prompt.startsWith("# Conversation")) {
      h.summaryPrompts.push(prompt);
      return fauxAssistantMessage("## Goal\nDefault Pi summary\n\n<read-files>\nsrc/a.ts\n</read-files>");
    }
    h.requests.push(JSON.stringify(context));
    h.prompts.push(getCurrentSystemPrompt(context.messages as never) ?? "");
    const lastMessage = context.messages.at(-1) as { role: string };
    if (prompt.startsWith("Plan #81") && lastMessage.role === "user") return fauxAssistantMessage(fauxToolCall("handoff", { command: "node scripts/github-work.mjs callback-handoff" }));
    if (lastMessage.role === "toolResult") return fauxAssistantMessage("Next for #81: implement the ledger, commit, push and open the PR.\nAuthorize #81: implement, commit, push, open-pr?");
    return fauxAssistantMessage("Noted.");
  };
  faux.setResponses(Array.from({ length: 200 }, () => respond));

  const settingsManager = SettingsManager.inMemory({ packages: [packageRoot], compaction: { keepRecentTokens: 300 } });
  // Each session gets a fresh loader: disposing a session unregisters its extensions' providers.
  h.open = async sessionManager => {
    const loader = new DefaultResourceLoader({
      cwd: home,
      agentDir,
      settingsManager,
      extensionFactories: [pi => {
        pi.registerProvider(faux.provider);
        pi.registerTool({
          name: "handoff",
          label: "Handoff",
          description: "Stands in for running callback-handoff in bash",
          parameters: Type.Object({ command: Type.String() }),
          async execute() {
            return { content: [{ type: "text", text: `Report back (assignment abcd1234): send exactly one callback.${PAD}` }], details: {} };
          },
        });
      }],
    });
    await loader.reload();
    assert.deepEqual(loader.getExtensions().errors, []);
    const { session } = await createAgentSession({
      cwd: home,
      agentDir,
      resourceLoader: loader,
      settingsManager,
      sessionManager,
      model: faux.getModel(),
      tools: ["handoff"],
    });
    await session.bindExtensions({});
    t.after(() => session.dispose());
    current = session;
    return session;
  };
  return h;
}

const userEntryId = (session: AgentSession, text: string) =>
  session.sessionManager.getBranch().find(e => e.type === "message" && e.message.role === "user" && messageText(e.message) === text)?.id;

test("an ordinary session keeps Pi's default prompt and compaction", async t => {
  const h = await harness(t);
  const session = await h.open(SessionManager.create(h.home, h.sessionDir));
  await session.prompt(`Plan #81${PAD}`);
  await session.prompt(`More${PAD}`);
  assert.ok(h.requests.length > 0);
  assert.ok(h.prompts.every(p => !p.includes(ROLE_MARKER)));
  const result = await session.compact();
  assert.match(result.summary, /Default Pi summary/);
  assert.notEqual((result.details as { format?: string } | undefined)?.format, LEDGER_FORMAT);
});

test("an orchestrator session keeps its role, assignments and verified grants through compaction, resume and fork", async t => {
  const h = await harness(t);
  const sessionManager = SessionManager.create(h.home, h.sessionDir);
  const session = await h.open(sessionManager);

  await session.prompt("/orchestrate");
  await session.prompt(`Plan #81${PAD}`);
  await session.prompt("go");
  await session.prompt(`Status please${PAD}`);
  assert.ok(h.requests.length >= 4);
  assert.ok(h.prompts.every(p => p.includes(ROLE_MARKER)), "the role reaches every request");

  h.ledgerReply = s => JSON.stringify({
    goal: "Deliver #80 increment one",
    activeWork: [{ ref: "#81", summary: "implementation delegated" }],
    assignmentNotes: { abcd1234: "Opus implementing #81 in tab Implementation" },
    pendingDecisions: [],
    decisions: ["Ledger replaces default compaction in orchestrator sessions: the default kept growing"],
    completed: [{ ref: "#79", summary: "agent-led implementation merged" }],
    grants: [
      { task: "#81", actions: ["implement", "commit", "push", "open-pr", "merge"], userEntryId: userEntryId(s, "go") },
      { task: "#82", actions: ["push"], userEntryId: userEntryId(s, "go") },
    ],
    next: ["Collect the abcd1234 callback"],
  });
  const first = await session.compact();
  assert.equal((first.details as { format: string }).format, LEDGER_FORMAT);
  assert.match(first.summary, /## Outstanding assignments\n\n- `abcd1234` · no callback yet; verify live · issued at entry \w+ · Opus implementing #81/);
  assert.match(first.summary, /## Carried routine grants\n\n- #81: implement, commit, push, open-pr\. Martin at entry \w+: "go"/);
  assert.match(first.summary, /#81: merge \(Martin: "go"\): merge and destructive actions need Martin's confirmation/);
  assert.match(first.summary, /#82: push .*not a recognized instruction for exactly this task/);
  assert.doesNotMatch(first.summary, /<read-files>|<modified-files>|send exactly one callback/);
  assert.match(h.summaryPrompts.at(-1)!, /<martins-messages>\n\[\w+\] Plan #81/);

  const before = h.requests.length;
  await session.prompt(`Delegate callback · assignment abcd1234 · completed · from pane w5:pJ · Result: PR #84 open.${PAD}`);
  assert.ok(h.prompts.slice(before).every(p => p.includes(ROLE_MARKER)), "the role survives compaction");
  assert.ok(h.requests.slice(before).join("\n").includes("# Orchestrator ledger"), "the ledger replaces the summarized span");

  await session.prompt(`Thanks${PAD}`);
  h.ledgerReply = s => JSON.stringify({
    goal: "Deliver #80 increment one",
    activeWork: [],
    pendingDecisions: [],
    decisions: [],
    next: [],
    completed: [{ ref: "#81", summary: "PR #84 open" }],
    grants: [{ task: "#81", actions: ["push"], userEntryId: userEntryId(s, "go") }],
  });
  const second = await session.compact();
  assert.match(h.summaryPrompts.at(-1)!, /<previous-ledger>\n\{"goal":"Deliver #80 increment one"/);
  assert.match(second.summary, /## Outstanding assignments\n\nNone\./);
  assert.match(second.summary, /## Carried routine grants\n\nNone\./, "a grant for finished work is dropped");
  assert.match(second.summary, /#81: PR #84 open/);

  const file = sessionManager.getSessionFile()!;
  session.dispose();

  const resumed = await h.open(SessionManager.open(file, h.sessionDir));
  const resumedFrom = h.requests.length;
  await resumed.prompt("Where are we, and what needs me?");
  assert.ok(h.prompts.slice(resumedFrom).every(p => p.includes(ROLE_MARKER)), "the role survives resume");
  resumed.dispose();

  const forked = await h.open(SessionManager.forkFrom(file, h.home, h.sessionDir));
  const forkedFrom = h.requests.length;
  await forked.prompt(`Hello from the fork${PAD}`);
  assert.ok(h.prompts.slice(forkedFrom).every(p => !p.includes(ROLE_MARKER)), "a fork does not inherit the role");
  await forked.prompt(`More${PAD}`);
  const forkCompaction = await forked.compact();
  assert.notEqual((forkCompaction.details as { format?: string } | undefined)?.format, LEDGER_FORMAT);
});

test("/orchestrate off removes the role and restores default compaction on the same session", async t => {
  const h = await harness(t);
  const session = await h.open(SessionManager.create(h.home, h.sessionDir));
  await session.prompt("/orchestrate");
  await session.prompt(`Plan #81${PAD}`);
  assert.ok(h.prompts.at(-1)!.includes(ROLE_MARKER));
  await session.prompt("/orchestrate off");
  const from = h.prompts.length;
  await session.prompt(`More${PAD}`);
  assert.ok(h.prompts.slice(from).every(p => !p.includes(ROLE_MARKER)));
  const result = await session.compact();
  assert.notEqual((result.details as { format?: string } | undefined)?.format, LEDGER_FORMAT);
});

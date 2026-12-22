/**
 * Orchestrator sessions: `/orchestrate` makes the current Pi session Martin's long-lived project
 * orchestrator. Ordinary sessions are untouched: every handler returns early unless the active
 * branch carries this session's enabled mode entry. Design: docs/orchestrator-sessions.md.
 */

import {
  convertToLlm,
  serializeConversation,
  type ExtensionAPI,
  type ExtensionContext,
  type SessionBeforeCompactResult,
} from "@earendil-works/pi-coding-agent";

import { compactOrchestrator } from "./compact.ts";
import { LEDGER_FORMAT, type LedgerDetails } from "./ledger.ts";
import { ROLE_SECTION, roleText } from "./role.ts";
import { MODE_ENTRY, modeState, type ModeData } from "./state.ts";

const STATUS_KEY = "orchestrator";

function currentState(ctx: ExtensionContext) {
  return modeState(ctx.sessionManager.getBranch(), ctx.sessionManager.getSessionId());
}

function showStatus(ctx: ExtensionContext, active: boolean): void {
  if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, active ? "orchestrator" : undefined);
}

function notify(ctx: ExtensionContext, message: string, level: "info" | "warning" | "error" = "info"): void {
  if (ctx.hasUI) ctx.ui.notify(message, level);
}

export default function orchestrator(pi: ExtensionAPI): void {
  const role = roleText();

  pi.registerCommand("orchestrate", {
    description: "Make this session the long-lived project orchestrator (/orchestrate off to stop)",
    getArgumentCompletions: prefix => {
      const items = ["on", "off", "status"].filter(value => value.startsWith(prefix)).map(value => ({ value, label: value }));
      return items.length ? items : null;
    },
    handler: async (args, ctx) => {
      const arg = args.trim().toLowerCase() || "on";
      const sessionId = ctx.sessionManager.getSessionId();
      const { active } = currentState(ctx);
      if (arg === "status") {
        notify(ctx, active ? "This session is the orchestrator." : "Orchestrator mode is off in this session.");
      } else if (arg === "on") {
        if (active) notify(ctx, "This session is already the orchestrator.");
        else {
          pi.appendEntry<ModeData>(MODE_ENTRY, { enabled: true, sessionId });
          notify(ctx, "Orchestrator mode on. The role applies from your next message and survives compaction and resume of this session.");
        }
      } else if (arg === "off") {
        if (!active) notify(ctx, "Orchestrator mode is already off in this session.");
        else {
          pi.appendEntry<ModeData>(MODE_ENTRY, { enabled: false, sessionId });
          notify(ctx, "Orchestrator mode off. The role is removed from your next message; compaction returns to Pi's default.");
        }
      } else {
        notify(ctx, "Usage: /orchestrate [on|off|status]", "warning");
      }
      showStatus(ctx, currentState(ctx).active);
    },
  });

  pi.on("session_start", (event, ctx) => {
    const state = currentState(ctx);
    showStatus(ctx, state.active);
    if (event.reason === "fork" && state.inherited) {
      notify(ctx, "Orchestrator mode was not carried into this copy. Run /orchestrate here if this session should coordinate.");
    }
  });

  pi.on("session_tree", (_event, ctx) => showStatus(ctx, currentState(ctx).active));

  // Pi rebuilds the sections from its base options for every run and patches the difference into
  // the transcript, so a run without the role removes it (after /orchestrate off, /tree, /fork).
  pi.on("before_agent_start", (event, ctx) => {
    const sections = event.systemPromptOptions?.sections;
    if (sections && currentState(ctx).active) sections[ROLE_SECTION] = role;
  });

  pi.on("session_before_compact", async (event, ctx) => {
    if (!modeState(event.branchEntries, ctx.sessionManager.getSessionId()).active) return;
    const model = ctx.model;
    const result = await compactOrchestrator(event, {
      model,
      maxTokens: model?.maxTokens,
      complete: (selected, prompt, options) => ctx.modelRegistry.complete(
        selected as NonNullable<typeof model>,
        { messages: [{ role: "user", content: [{ type: "text", text: prompt }], timestamp: Date.now() }] },
        { ...options, cacheRetention: "none" },
      ),
      serialize: messages => serializeConversation(convertToLlm(messages as Parameters<typeof convertToLlm>[0])),
      notify: (message, level) => notify(ctx, message, level),
      sessionFile: ctx.sessionManager.getSessionFile(),
    });
    // Usage comes from the model reply unchanged; the rest matches Pi's CompactionResult.
    return result as SessionBeforeCompactResult;
  });

  pi.on("session_compact", (event, ctx) => {
    const details = event.compactionEntry.details as Partial<LedgerDetails> | undefined;
    if (!event.fromExtension || details?.format !== LEDGER_FORMAT) return;
    const counts = `${details.assignments?.length ?? 0} outstanding assignments, ${details.pendingDecisions ?? 0} pending decisions, ${details.carriedGrants ?? 0} carried grants, ${details.reconfirm ?? 0} to confirm again`;
    notify(ctx, details.failed ? `Fallback orchestrator ledger: ${counts}.` : `Orchestrator ledger: ${counts}.`, details.failed ? "warning" : "info");
  });
}

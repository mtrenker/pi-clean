/**
 * session_before_compact handling for orchestrator sessions. Never throws: Pi treats a thrown
 * handler as no result and would fall back to its default summary.
 */

import { randomUUID } from "node:crypto";

import {
  buildLedger,
  EMPTY_LEDGER,
  martinMessages,
  parseLedger,
  previousLedger,
  scanAssignments,
  summaryRequest,
  type EntryLike,
} from "./ledger.ts";

export interface CompactEventLike {
  preparation: {
    firstKeptEntryId: string;
    tokensBefore: number;
    messagesToSummarize: unknown[];
    turnPrefixMessages: unknown[];
  };
  branchEntries: readonly unknown[];
  customInstructions?: string;
  reason: "manual" | "threshold" | "overflow";
  signal: AbortSignal;
}

interface ReplyLike {
  stopReason?: string;
  errorMessage?: string;
  content?: Array<{ type: string; text?: string }>;
  usage?: unknown;
}

export interface CompactDeps {
  /** The session's current model, or undefined when none is selected. */
  model: unknown;
  maxTokens?: number;
  complete(model: unknown, prompt: string, options: { maxTokens: number; signal: AbortSignal; sessionId: string }): Promise<ReplyLike>;
  /** Serializes the span being summarized (Pi's serializeConversation over convertToLlm). */
  serialize(messages: unknown[]): string;
  notify(message: string, level: "info" | "warning" | "error"): void;
  sessionFile?: string;
  now?: () => Date;
}

export interface CompactResultLike {
  cancel?: boolean;
  compaction?: {
    summary: string;
    firstKeptEntryId: string;
    tokensBefore: number;
    usage?: unknown;
    details?: unknown;
  };
}

class SummaryError extends Error {}

export async function compactOrchestrator(event: CompactEventLike, deps: CompactDeps): Promise<CompactResultLike> {
  const entries = event.branchEntries as readonly EntryLike[];
  const { firstKeptEntryId, tokensBefore } = event.preparation;
  const previous = previousLedger(entries);
  const base = { entries, reason: event.reason, sessionFile: deps.sessionFile, now: deps.now?.() };
  try {
    if (!deps.model) throw new SummaryError("no model is selected");
    const prompt = summaryRequest({
      conversation: deps.serialize([...event.preparation.messagesToSummarize, ...event.preparation.turnPrefixMessages]),
      previous,
      messages: martinMessages(entries),
      scan: scanAssignments(entries),
      focus: event.customInstructions,
    });
    const reply = await deps.complete(deps.model, prompt, {
      maxTokens: Math.min(8192, deps.maxTokens ?? 8192),
      signal: event.signal,
      sessionId: randomUUID(),
    });
    if (reply.stopReason === "error" || reply.stopReason === "aborted") {
      throw new SummaryError(reply.errorMessage || `the model call ended with ${reply.stopReason}`);
    }
    if (reply.stopReason === "length") throw new SummaryError("the model's reply was cut off at its output limit");
    const text = (reply.content ?? []).filter(block => block.type === "text").map(block => block.text ?? "").join("\n");
    const data = parseLedger(text);
    if (!data) throw new SummaryError("the model did not return a complete ledger");
    const built = buildLedger({ ...base, data });
    return { compaction: { summary: built.summary, firstKeptEntryId, tokensBefore, usage: reply.usage, details: built.details } };
  } catch (error) {
    if (event.signal.aborted) return { cancel: true };
    const reason = error instanceof SummaryError ? error.message : `unexpected error: ${error instanceof Error ? error.message : String(error)}`;
    if (event.reason === "manual") {
      deps.notify(`Orchestrator ledger failed (${reason}). Nothing was compacted; run /compact again.`, "error");
      return { cancel: true };
    }
    try {
      const built = buildLedger({ ...base, data: previous.ledger ?? EMPTY_LEDGER, failed: reason });
      deps.notify(`Orchestrator ledger failed (${reason}). Compacted with a fallback ledger; earlier routine grants were not carried.`, "warning");
      return { compaction: { summary: built.summary, firstKeptEntryId, tokensBefore, details: built.details } };
    } catch (fallbackError) {
      const detail = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
      deps.notify(`Orchestrator ledger and its fallback failed (${reason}; ${detail}). Compaction was cancelled.`, "error");
      return { cancel: true };
    }
  }
}

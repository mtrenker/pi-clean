import * as fs from "node:fs";
import * as path from "node:path";
import { appendFile, mkdir } from "node:fs/promises";

import {
  type ExtensionAPI,
  isToolCallEventType,
} from "@earendil-works/pi-coding-agent";

import { loadPolicy, type GuardPolicy } from "./policy.js";
import { checkAction } from "./action-guard.js";
import { enforcePathGuard, classifyPath, resolveInputPath, type LogFn } from "./path-guard.js";
import { redactContent } from "./redaction.js";

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

export interface AuditEvent {
  ts: string;
  guard: "secretGuard" | "actionGuard" | "system";
  type: string;
  toolName?: string;
  command?: string;
  path?: string;
  reason?: string;
  count?: number;
}

/**
 * Creates an audit logger that appends JSON lines to `logPath`.
 * The directory is created if it does not exist (best-effort; errors are
 * swallowed so logging failures never crash the session).
 *
 * The returned function is typed as `LogFn` (accepts `Record<string, unknown>`)
 * so it is compatible with `enforcePathGuard` from `path-guard.ts`, while also
 * accepting the stricter `AuditEvent` type at structured call sites.
 */
function createAuditLogger(logPath: string): LogFn {
  return async function log(event: Record<string, unknown>): Promise<void> {
    const withTs = event["ts"] ? event : { ts: new Date().toISOString(), ...event };
    try {
      const dir = path.dirname(logPath);
      await mkdir(dir, { recursive: true });
      const line = JSON.stringify(withTs) + "\n";
      await appendFile(logPath, line, "utf8");
    } catch {
      // Logging errors must never surface to the operator or break the session.
    }
  };
}

// ---------------------------------------------------------------------------
// Audit command helper
// ---------------------------------------------------------------------------

function tailLines(filePath: string, n: number): string[] {
  try {
    const content = fs.readFileSync(filePath, "utf8");
    const lines = content.trimEnd().split("\n");
    return lines.slice(-n);
  } catch {
    return [];
  }
}

function resolveAuditLogPath(cwd: string, auditLogPath: string): string {
  if (path.isAbsolute(auditLogPath)) return auditLogPath;
  if (auditLogPath === "~") return process.env.HOME ?? cwd;
  if (auditLogPath.startsWith("~/")) {
    return path.join(process.env.HOME ?? cwd, auditLogPath.slice(2));
  }
  return path.resolve(cwd, auditLogPath);
}

// ---------------------------------------------------------------------------
// Extension factory
// ---------------------------------------------------------------------------

export default function (pi: ExtensionAPI) {
  // Policy is loaded lazily on session_start (so ctx.cwd is available).
  // We keep a module-level reference so all hooks close over it.
  let policy: GuardPolicy | null = null;
  let log: LogFn | null = null;

  // -------------------------------------------------------------------------
  // session_start — load policy, set status badge
  // -------------------------------------------------------------------------
  pi.on("session_start", async (_event, ctx) => {
    policy = loadPolicy(ctx.cwd);
    const auditLogPath = resolveAuditLogPath(ctx.cwd, policy.auditLogPath);
    log = createAuditLogger(auditLogPath);

    const parts: string[] = [];
    if (policy.secretGuard.enabled) parts.push("secret");
    if (policy.actionGuard.enabled) parts.push("action");
    const label = parts.length > 0 ? parts.join("+") : "off";

    ctx.ui.setStatus(
      "agent-guard",
      ctx.ui.theme.fg("accent", `🛡 guard:${label}`),
    );
  });

  // -------------------------------------------------------------------------
  // session_shutdown — clear status badge
  // -------------------------------------------------------------------------
  pi.on("session_shutdown", (_event, ctx) => {
    ctx.ui.setStatus("agent-guard", undefined);
  });

  pi.on("tool_call", async (event, ctx) => {
    // Policy may not be loaded yet if tool_call fires before session_start
    // (should not happen in practice, but guard defensively).
    if (!policy) return undefined;

    // --- Bash ---
    if (isToolCallEventType("bash", event)) {
      const command = event.input.command as string;

      if (policy.actionGuard.enabled) {
        const check = checkAction(command, policy);
        if (check.blocked) {
          await log?.({
            ts: new Date().toISOString(),
            guard: "actionGuard",
            type: "action-blocked",
            command,
            reason: check.reason,
          });
          return { block: true, reason: check.reason };
        }
      }
      return undefined;
    }

    // --- File tools: path guard ---
    if (["read", "write", "edit"].includes(event.toolName)) {
      const inputPath = (event.input as { path?: string }).path;
      if (inputPath && log) {
        // Check the classification first so we can show a UI notification for
        // warn-only paths (enforcePathGuard logs the event but does not notify).
        const absolutePath = resolveInputPath(inputPath, ctx.cwd);
        const verdict = classifyPath(absolutePath, policy);

        const result = await enforcePathGuard(
          event.toolName,
          inputPath,
          ctx.cwd,
          policy,
          log,
        );

        if (result) {
          // Hard-blocked — return the block immediately.
          return result;
        }

        // Warn-only — allow through but notify the operator.
        if (verdict === "warn-only" && ctx.hasUI) {
          ctx.ui.notify(
            `⚠ agent-guard: accessing sensitive path "${inputPath}"`,
            "warning",
          );
        }
      }
    }
  });

  // -------------------------------------------------------------------------
  // tool_result — output redaction
  //
  // Scans the text content of each guarded tool result for secret-looking
  // material and replaces matches with [REDACTED:<label>] placeholders before
  // the content is committed to session history.
  //
  // Each content block is redacted independently so that non-text blocks
  // (images, etc.) are preserved unchanged.  Returns undefined when no
  // redactions were made so the original content is committed as-is.
  // -------------------------------------------------------------------------
  pi.on("tool_result", async (event, _ctx) => {
    if (!policy) return undefined;
    if (!["bash", "read", "write", "edit"].includes(event.toolName)) return undefined;

    type ContentBlock = { type: string; text?: string; [key: string]: unknown };

    let totalCount = 0;
    const newContent = (event.content as ContentBlock[]).map((block) => {
      if (block.type !== "text" || typeof block.text !== "string") return block;
      const { redacted, count } = redactContent(block.text, policy!);
      totalCount += count;
      return count > 0 ? { ...block, text: redacted } : block;
    });

    if (totalCount === 0) return undefined;

    await log?.({
      ts: new Date().toISOString(),
      guard: "secretGuard",
      type: "redacted",
      toolName: event.toolName,
      count: totalCount,
    });

    return { content: newContent as typeof event.content };
  });

  // -------------------------------------------------------------------------
  // /agent-guard command
  // -------------------------------------------------------------------------
  pi.registerCommand("agent-guard", {
    description: "Show agent-guard status, policy summary, and recent audit log",
    handler: async (_args, ctx) => {
      if (!policy) {
        ctx.ui.notify("agent-guard: policy not yet loaded (no active session).", "warning");
        return;
      }

      const auditLogPath = resolveAuditLogPath(ctx.cwd, policy.auditLogPath);
      const recentLines = tailLines(auditLogPath, 30);

      const lines: string[] = [
        "━━━ agent-guard status ━━━",
        "",
        `secretGuard : ${policy.secretGuard.enabled ? "enabled" : "disabled"}`,
        `  hard-block paths: ${policy.secretGuard.hardBlockPaths.length}`,
        `  warn-only paths : ${policy.secretGuard.warnOnlyPaths.length}`,
        `  redaction rules : ${policy.secretGuard.redactionPatterns.length}`,
        "",
        `actionGuard : ${policy.actionGuard.enabled ? "enabled" : "disabled"}`,
        `  catastrophic patterns: ${policy.actionGuard.catastrophicPatterns.length}`,
        `    ${policy.actionGuard.catastrophicPatterns.map((p) => p.label).join(", ")}`,
        "",
        `auditLog : ${policy.auditLogPath}`,
        "",
        "━━━ recent audit events (last 30) ━━━",
      ];

      if (recentLines.length === 0) {
        lines.push("  (no events yet)");
      } else {
        for (const raw of recentLines) {
          try {
            const ev = JSON.parse(raw) as AuditEvent;
            lines.push(`  [${ev.ts}] ${ev.guard}/${ev.type}${ev.reason ? `: ${ev.reason}` : ""}${ev.command ? ` cmd=${ev.command.slice(0, 60)}` : ""}${ev.path ? ` path=${ev.path}` : ""}`);
          } catch {
            lines.push(`  ${raw}`);
          }
        }
      }

      ctx.ui.notify(lines.join("\n"), "info");
    },
  });
}

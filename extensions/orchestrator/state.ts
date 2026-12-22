/**
 * Orchestrator mode scope.
 *
 * `/orchestrate` appends a custom entry to the current branch. A session is an orchestrator
 * session only while the latest such entry on the active branch is enabled and names the current
 * session ID. Custom entries never reach the model, and /fork or /clone copy the entry with the
 * old session ID, so the role does not follow a copy, a new session or a /tree move to before it.
 */

export const MODE_ENTRY = "pi-clean.orchestrator";

export interface ModeData {
  enabled: boolean;
  sessionId: string;
}

export interface ModeState {
  /** Orchestrator role applies to this session and branch. */
  active: boolean;
  /** The branch was copied from an orchestrator session with another ID (/fork, /clone). */
  inherited: boolean;
}

interface EntryLike {
  type: string;
  customType?: string;
  data?: unknown;
}

function isModeData(value: unknown): value is ModeData {
  if (!value || typeof value !== "object") return false;
  const data = value as Record<string, unknown>;
  return typeof data.enabled === "boolean" && typeof data.sessionId === "string";
}

export function modeState(branch: readonly EntryLike[], sessionId: string): ModeState {
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type !== "custom" || entry.customType !== MODE_ENTRY || !isModeData(entry.data)) continue;
    const { enabled, sessionId: owner } = entry.data;
    return { active: enabled && owner === sessionId, inherited: enabled && owner !== sessionId };
  }
  return { active: false, inherited: false };
}

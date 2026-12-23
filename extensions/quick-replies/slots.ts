import { readFileSync } from "node:fs";
import { join } from "node:path";

import { visibleWidth, type KeyId } from "@earendil-works/pi-tui";

const DEFAULT_REPLIES = ["yes", "ok", "approved", "merged", "go", "continue", "done"];
const MAX_SLOTS = 7;
const MAX_COLUMNS = 40;

export interface Slot {
  number: number;
  reply: string;
  sendKey: KeyId;
  editKey: KeyId;
}

/** Why this text can't be a reply, or undefined. The bar must show exactly what a key sends. */
function problemWith(reply: unknown): string | undefined {
  if (typeof reply !== "string" || reply.trim() === "") return "must be text";
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(reply)) return "must be one line without control or invisible characters";
  if (reply !== reply.trim() || /[^\S ]|  /.test(reply)) return "may only use single spaces between words";
  if (/^[/!]/.test(reply)) return "can't start with / or !, which run commands";
  if (visibleWidth(reply) > MAX_COLUMNS) return `must fit in ${MAX_COLUMNS} columns`;
  return undefined;
}

/** Throws with a readable reason. Falling back to defaults could send a word the user had replaced. */
function readReplies(agentDir: string): string[] {
  let raw: string;
  try {
    raw = readFileSync(join(agentDir, "quick-replies.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return DEFAULT_REPLIES;
    throw new Error("can't be read");
  }
  let replies: unknown;
  try {
    replies = JSON.parse(raw);
  } catch {
    throw new Error("is not valid JSON");
  }
  if (!Array.isArray(replies) || replies.length > MAX_SLOTS) throw new Error(`must be a list of up to ${MAX_SLOTS} replies`);
  replies.forEach((reply, index) => {
    const problem = problemWith(reply);
    if (problem) throw new Error(`has a problem in reply ${index + 1}: it ${problem}`);
  });
  return replies as string[];
}

/** Same spelling for "alt+shift+3" and "shift+alt+3". Pi's own conflict check misses that. */
const normalizeKey = (key: string) => key.toLowerCase().split("+").sort().join("+");

/** Keys the user assigned in keybindings.json. Pi reports a broken file itself. */
function userKeys(agentDir: string): Set<string> {
  try {
    const bindings = JSON.parse(readFileSync(join(agentDir, "keybindings.json"), "utf8")) as Record<string, unknown>;
    return new Set(Object.values(bindings).flat().filter(key => typeof key === "string").map(normalizeKey));
  } catch {
    return new Set();
  }
}

/** The slots to bind and show, and what to tell the user when that differs from the seven slots. */
export function loadSlots(agentDir: string): { slots: Slot[]; warning?: string } {
  let replies: string[];
  try {
    replies = readReplies(agentDir);
  } catch (error) {
    return { slots: [], warning: `Quick replies are off: quick-replies.json ${(error as Error).message}. Fix the file, then run /reload.` };
  }
  const taken = userKeys(agentDir);
  const all = replies.map((reply, index): Slot => ({
    number: index + 1,
    reply,
    sendKey: `alt+${index + 1}` as KeyId,
    editKey: `shift+alt+${index + 1}` as KeyId,
  }));
  const slots = all.filter(slot => !taken.has(normalizeKey(slot.sendKey)) && !taken.has(normalizeKey(slot.editKey)));
  const yielded = all.filter(slot => !slots.includes(slot)).map(slot => slot.number);
  return yielded.length
    ? { slots, warning: `Quick replies left out ${yielded.join(", ")}: keybindings.json already uses the keys.` }
    : { slots };
}

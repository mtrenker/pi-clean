import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import type { Slot } from "./slots.ts";

const LEGENDS = {
  ready: "Alt sends · Shift+Alt edits",
  insertOnly: "Alt inserts · Enter sends",
  inserted: "Edit it, then Enter sends",
  draft: "Off while you have a draft",
  blocked: "Draft kept, nothing sent",
} as const;

export type BarState = keyof typeof LEGENDS;

const INDENT = " ";
const SLOT_GAP = "  ";
const LEGEND_GAP = "   ";
// Sized for the longest legend, so a state change never adds or removes a line.
const LEGEND_WIDTH = Math.max(...Object.values(LEGENDS).map(visibleWidth));

/** Slots first, so they keep their position in every state. They wrap, and are never dropped. */
export function renderBar(slots: ReadonlyArray<Pick<Slot, "number" | "reply">>, state: BarState, width: number, theme: Pick<Theme, "fg">): string[] {
  const live = state === "ready" || state === "insertOnly";
  const lines: string[] = [];
  let line = "";
  for (const { number, reply } of slots) {
    const slot = live
      ? `${theme.fg("accent", String(number))} ${theme.fg("text", reply)}`
      : theme.fg("dim", `${number} ${reply}`);
    if (line && visibleWidth(line + SLOT_GAP + slot) > width) {
      lines.push(line);
      line = "";
    }
    line += (line ? SLOT_GAP : INDENT) + slot;
  }
  const legend = theme.fg(state === "blocked" ? "warning" : "muted", LEGENDS[state]);
  const fits = lines.length === 0 && visibleWidth(line + LEGEND_GAP) + LEGEND_WIDTH <= width;
  if (fits) lines.push(line + LEGEND_GAP + legend);
  else lines.push(line, INDENT + legend);
  return lines.map(text => truncateToWidth(text, width));
}

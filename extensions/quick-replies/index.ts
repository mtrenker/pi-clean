/**
 * Quick replies: Alt+1..7 sends a frequent reply, Shift+Alt+1..7 puts it in the editor.
 * Design, limits and configuration: docs/quick-replies.md.
 */

import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, isKeyRepeat, matchesKey } from "@earendil-works/pi-tui";

import { renderBar, type BarState } from "./bar.ts";
import { loadSlots } from "./slots.ts";

/** Longer than common key-repeat delays, because only the Kitty protocol marks repeats. */
const QUIET_MS = 1000;

/** ESC + digit: the terminal reported Alt but could not have reported Shift. */
const hidesShift = (data: string) => /^\x1b\d$/.test(data);

export default function quickReplies(pi: ExtensionAPI): void {
  // Pi runs this again on /reload, so the bar and the shortcuts always come from the same read.
  const { slots, warning } = loadSlots(getAgentDir());

  let freshPress = false;
  let lastKeyAt = -Infinity;
  /** Stays set until /reload: a later key that looks unambiguous may come from the same terminal. */
  let shiftHidden = false;
  let running = false;
  let inserted: string | undefined;
  let blockedDraft: string | undefined;
  let dialogOpen = false;
  let requestRender = () => {};

  /** Sees every key before Pi's editor. Pi then calls the shortcut handler synchronously. */
  function observe(data: string, ctx: ExtensionContext): void {
    if (!data.startsWith("\x1b") || isKeyRelease(data)) return;
    if (!slots.some(slot => matchesKey(data, slot.sendKey) || matchesKey(data, slot.editKey))) return;
    const now = performance.now();
    freshPress = !isKeyRepeat(data) && now - lastKeyAt >= QUIET_MS;
    lastKeyAt = now;
    if (hidesShift(data) && !shiftHidden) {
      shiftHidden = true;
      ctx.ui.notify("This terminal does not report Shift with Alt+digit, so quick replies go to the editor instead of being sent. Press Enter to send. After changing terminals, run /reload.", "warning");
    }
  }

  /**
   * The one rule behind both the legend and the keys. Pi rejects messages during /compact and
   * branch summaries, but queues what Enter submits. Both show up as busy without an agent run.
   * session_before_compact can't tell: Pi awaits other extensions' handlers for it first.
   */
  function insertsOnly(ctx: ExtensionContext): boolean {
    // A run can fail after before_agent_start without ever emitting agent_settled.
    if (ctx.isIdle()) running = false;
    else if (!running) return true;
    return shiftHidden;
  }

  function press(ctx: ExtensionContext, reply: string, gesture: "send" | "edit"): void {
    const fresh = freshPress;
    freshPress = false;
    if (!fresh || dialogOpen) return;

    const draft = ctx.ui.getEditorText();
    if (draft !== "") {
      blockedDraft = draft;
    } else if (gesture === "send" && !insertsOnly(ctx)) {
      // "steer" only applies while the agent works, where it matches what Enter does.
      pi.sendUserMessage(reply, { deliverAs: "steer" });
    } else {
      inserted = reply;
      blockedDraft = undefined;
      ctx.ui.setEditorText(reply);
    }
  }

  function barState(ctx: ExtensionContext): BarState {
    const draft = ctx.ui.getEditorText();
    if (draft === "") {
      inserted = undefined;
      blockedDraft = undefined;
      return insertsOnly(ctx) ? "insertOnly" : "ready";
    }
    if (draft === blockedDraft) return "blocked";
    return draft === inserted ? "inserted" : "draft";
  }

  for (const { reply, sendKey, editKey } of slots) {
    pi.registerShortcut(sendKey, {
      description: `Quick reply: send "${reply}"`,
      handler: ctx => press(ctx, reply, "send"),
    });
    pi.registerShortcut(editKey, {
      description: `Quick reply: edit "${reply}"`,
      handler: ctx => press(ctx, reply, "edit"),
    });
  }

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    if (warning) ctx.ui.notify(warning, "warning");
    if (slots.length === 0) return;
    ctx.ui.onTerminalInput(data => {
      observe(data, ctx);
      return undefined;
    });
    ctx.ui.setWidget("quick-replies", (tui, theme) => {
      requestRender = () => tui.requestRender();
      return {
        render: width => dialogOpen ? [] : renderBar(slots, barState(ctx), width, theme),
        invalidate() {},
      };
    });
  });

  pi.on("before_agent_start", () => { running = true; });
  pi.on("agent_start", () => { running = true; });
  pi.on("agent_settled", () => { running = false; });

  // A bar offering "yes" above a permission dialog would look like the way to answer it.
  pi.on("ui_prompt_start", () => {
    dialogOpen = true;
    requestRender();
  });
  pi.on("ui_prompt_end", () => {
    dialogOpen = false;
    requestRender();
  });
}

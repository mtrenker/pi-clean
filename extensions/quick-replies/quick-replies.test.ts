/** Raw terminal bytes in, sent messages and editor text out. Key matching is Pi's own. */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesKey, setKittyProtocolActive, visibleWidth, type KeyId } from "@earendil-works/pi-tui";

import { renderBar, type BarState } from "./bar.ts";
import quickReplies from "./index.ts";

const REPLIES = ["yes", "ok", "approved", "merged", "go", "continue", "done"];
const theme = { fg: (_color: string, text: string) => text };
const alt = (digit: number, event = 1) => `\x1b[${48 + digit};3:${event}u`;
const shiftAlt = (digit: number, event = 1) => `\x1b[${48 + digit};4:${event}u`;

/** A private agent directory. A string is written as is, to cover broken files. */
function agentDir(t: test.TestContext, files: { replies?: unknown; keybindings?: unknown }): string {
  const dir = mkdtempSync(join(tmpdir(), "pi-clean-quick-replies-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name: string, value: unknown) =>
    value !== undefined && writeFileSync(join(dir, name), typeof value === "string" ? value : JSON.stringify(value));
  write("quick-replies.json", files.replies);
  write("keybindings.json", files.keybindings);
  return dir;
}

function start(t: test.TestContext, { kitty = true, ...files }: { kitty?: boolean; replies?: unknown; keybindings?: unknown } = {}) {
  const previousDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir(t, files);
  t.after(() => {
    if (previousDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousDir;
  });
  setKittyProtocolActive(kitty);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.after(() => setKittyProtocolActive(false));

  const sent: string[] = [];
  const shortcuts = new Map<KeyId, (ctx: unknown) => void>();
  const events = new Map<string, (event: unknown, ctx: unknown) => void>();
  const notices: string[] = [];
  const editor = { text: "" };
  const session = { idle: true };
  let listen = (_data: string): unknown => undefined;
  let widget = { render: (_width: number): string[] => [] };
  const ctx = {
    mode: "tui",
    isIdle: () => session.idle,
    ui: {
      notify: (message: string) => notices.push(message),
      getEditorText: () => editor.text,
      setEditorText: (text: string) => { editor.text = text; },
      onTerminalInput: (handler: typeof listen) => { listen = handler; },
      setWidget: (_key: string, factory: (tui: unknown, theme: unknown) => typeof widget) => { widget = factory({ requestRender() {} }, theme); },
    },
  };
  quickReplies({
    on: (name: string, handler: (event: unknown, ctx: unknown) => void) => events.set(name, handler),
    registerShortcut: (key: KeyId, options: { handler: (ctx: unknown) => void }) => shortcuts.set(key, options.handler),
    sendUserMessage: (text: string) => sent.push(text),
  } as unknown as ExtensionAPI);
  events.get("session_start")!({}, ctx);

  return {
    sent,
    notices,
    editor,
    session,
    shortcuts,
    bar: () => widget.render(120).join("\n"),
    emit: (name: string) => events.get(name)!({}, ctx),
    /** Pi's order: input listeners, then the first matching shortcut. */
    key(data: string, afterMs = 5000) {
      now += afterMs;
      assert.equal(listen(data), undefined, "the listener must never consume or change input");
      for (const [id, handler] of shortcuts) if (matchesKey(data, id)) return handler(ctx);
    },
  };
}

test("Alt+digit sends its reply once and Shift+Alt+digit only inserts it", t => {
  const pi = start(t);
  REPLIES.forEach((_, index) => pi.key(alt(index + 1)));
  assert.deepEqual(pi.sent, REPLIES);
  REPLIES.forEach((reply, index) => {
    pi.editor.text = "";
    pi.key(shiftAlt(index + 1));
    assert.equal(pi.editor.text, reply);
  });
  assert.equal(pi.sent.length, REPLIES.length);
});

test("holding Alt+3 sends approved once, with and without marked repeats", t => {
  const pi = start(t);
  pi.key(alt(3));
  for (let i = 0; i < 40; i++) pi.key("\x1b[51;3u", i === 0 ? 660 : 33);
  assert.deepEqual(pi.sent, ["approved"]);
  pi.key(alt(3));
  pi.key(alt(3, 2), 2000);
  assert.deepEqual(pi.sent, ["approved", "approved"]);
});

test("ESC + digit may have lost Shift, so it inserts and never sends", t => {
  const pi = start(t, { kitty: false });
  pi.key("\x1b3");
  assert.equal(pi.editor.text, "approved");
  pi.editor.text = "";
  assert.match(pi.bar(), /Alt inserts · Enter sends/);
  pi.key("\x1b4");
  assert.equal(pi.editor.text, "merged");
  pi.editor.text = "";
  // Same session, now attached from a terminal with extended keys. The bar still says insert.
  pi.key("\x1b[51;3u");
  assert.equal(pi.editor.text, "approved");
  assert.deepEqual(pi.sent, []);
  assert.equal(pi.notices.length, 1);
});

test("while Pi compacts, Alt+digit inserts, because Pi would reject the message", t => {
  const pi = start(t);
  pi.session.idle = false;
  assert.match(pi.bar(), /Alt inserts · Enter sends/);
  pi.key(alt(3));
  assert.equal(pi.editor.text, "approved");
  assert.deepEqual(pi.sent, []);

  pi.editor.text = "";
  pi.session.idle = true;
  assert.match(pi.bar(), /Alt sends/);
  pi.emit("before_agent_start");
  pi.session.idle = false;
  assert.match(pi.bar(), /Alt sends/);
  pi.key(alt(6));
  assert.deepEqual(pi.sent, ["continue"]);
  // Aborting a run for /compact settles it without an idle frame in between.
  pi.emit("agent_settled");
  assert.match(pi.bar(), /Alt inserts/);
});

test("configured replies drive the bar and the keys, and unused slots stay unbound", t => {
  const pi = start(t, { replies: ["ja", "Schieb's an: 100 %", "go 🚀"] });
  assert.match(pi.bar(), /^ 1 ja  2 Schieb's an: 100 %  3 go 🚀   Alt sends/);
  [1, 2, 3, 4].forEach(digit => pi.key(alt(digit)));
  assert.deepEqual(pi.sent, ["ja", "Schieb's an: 100 %", "go 🚀"]);
  assert.equal(pi.shortcuts.size, 6);
  assert.deepEqual(pi.notices, []);
});

test("an invalid config turns every key off instead of sending a default", t => {
  const list = (reply: unknown) => ["yes", "ok", reply];
  const broken: unknown[] = [
    "[not json", {}, "null", Array(8).fill("yes"), list(3), list(null), list(""), list(" "), list("approved\nmerge it"),
    list("approved\u202e"), list("app\u200broved"), list("\x1b[2Japproved"), list("ok  4 merged"), list("ok\u00a0"),
    list(" ok"), list("/quit"), list("!ls"), list("x".repeat(41)),
  ];
  for (const replies of broken) {
    const pi = start(t, { replies });
    pi.key(alt(1));
    assert.deepEqual([pi.sent, pi.editor.text, pi.bar(), pi.shortcuts.size], [[], "", "", 0], JSON.stringify(replies));
    assert.match(pi.notices[0] ?? "", /Quick replies are off: quick-replies\.json .*\/reload/, JSON.stringify(replies));
  }
});

test("an empty list turns quick replies off without a warning", t => {
  const pi = start(t, { replies: [] });
  assert.deepEqual([pi.shortcuts.size, pi.bar(), pi.notices], [0, "", []]);
});

test("a key assigned in keybindings.json keeps its action, and the bar leaves the slot out", t => {
  const pi = start(t, { keybindings: { "app.session.new": "ALT+2", "app.session.tree": ["f5", "alt+shift+4"], "app.session.fork": [] } });
  assert.match(pi.bar(), /^ 1 yes  3 approved  5 go  6 continue  7 done   Alt sends/);
  assert.match(pi.notices[0] ?? "", /left out 2, 4/);
  [2, 4].forEach(digit => { pi.key(alt(digit)); pi.key(shiftAlt(digit)); });
  assert.deepEqual([pi.sent, pi.editor.text], [[], ""]);
  pi.key(alt(3));
  assert.deepEqual(pi.sent, ["approved"]);
});

test("neither key changes or sends beside a draft", t => {
  const pi = start(t);
  for (const draft of ["don't merge yet", " ", "approved"]) {
    pi.editor.text = draft;
    pi.key(alt(3));
    pi.key(shiftAlt(4));
    assert.equal(pi.editor.text, draft);
    assert.match(pi.bar(), /Draft kept, nothing sent/);
  }
  assert.deepEqual(pi.sent, []);
});

test("the bar steps aside while an extension dialog waits", t => {
  const pi = start(t);
  assert.match(pi.bar(), /3 approved/);
  pi.emit("ui_prompt_start");
  assert.equal(pi.bar(), "");
  // A dialog can leave focus in the editor, for example a side panel.
  pi.key(alt(3));
  assert.deepEqual([pi.sent, pi.editor.text], [[], ""]);
  pi.emit("ui_prompt_end");
  assert.match(pi.bar(), /3 approved/);
});

test("every slot stays visible, lines fit, and a state change keeps the height", () => {
  const slots = REPLIES.map((reply, index) => ({ number: index + 1, reply }));
  const states: BarState[] = ["ready", "insertOnly", "inserted", "draft", "blocked"];
  for (let width = 12; width <= 120; width++) {
    const bars = states.map(state => renderBar(slots, state, width, theme));
    assert.equal(new Set(bars.map(lines => lines.length)).size, 1, `height at ${width}`);
    for (const lines of bars) {
      assert.ok(lines.every(line => visibleWidth(line) <= width), `overflow at ${width}`);
      REPLIES.forEach((_, index) => assert.match(lines.join(" "), new RegExp(` ${index + 1} `)));
    }
  }
});

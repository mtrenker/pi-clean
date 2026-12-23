# Quick replies

Alt+1 to Alt+7 sends a frequent reply. Shift+Alt with the same digit puts it in the editor instead.

Design owner: Claude Opus 5.6, recorded 2026-12-23 for issue #84. Martin approved the layout, and that
both shortcuts do nothing beside a draft, from a running preview on the same day. This is the durable
record that `AGENTS.md` requires before dependent implementation.

## Configure

Create `quick-replies.json` in Pi's agent directory, normally `~/.pi/agent/`, and run `/reload`:

```json
["yes", "ok", "approved", "merged", "go", "continue", "done"]
```

The position is the digit. A shorter list leaves the remaining keys unbound, `[]` turns quick replies
off, and without the file the seven replies above apply. Pi reads the file at startup, on `/reload`
and when it opens another session.

Each reply is plain text on one line, at most 40 columns, with single spaces between words. It can't
start with `/` or `!`, which run commands when submitted, or contain control or invisible characters.
If anything in the file is invalid, all quick replies turn off and Pi shows the reason. Using the
defaults instead could send `approved` from a slot that was meant to say something else.

The file is user level only, so a repository can't change what a key sends.

## Problem

Martin often answers an agent with one word. Typing it is slow, and a structured question from the
model (#52) is not always there. The same one-word replies carry authority (`approved`, `merged`),
so a shortcut that fires twice, or sends when he meant to edit, costs more than the typing it saves.

## Direction

It should feel quick and predictable, and never eager: the bar states what a key will do now, and
any doubt about the gesture ends in the editor instead of in the conversation.

```text
 1 yes  2 ok  3 approved  4 merged  5 go  6 continue  7 done   Alt sends · Shift+Alt edits
────────────────────────────────────────────────────────────────────────────────────────────
```

- One line above the editor, slots first, so a slot never moves when the text after it changes.
- If the line does not fit (under 91 columns with the default replies), slots wrap and the legend
  takes its own line. Slots are never hidden, because a hidden slot would still send.
- Color supports the text and never carries meaning alone. No motion, no box, no confirmation dialog.

## Behavior

| Situation | Alt+digit | Shift+Alt+digit | Legend |
| --- | --- | --- | --- |
| Empty editor | Sends the reply | Puts it in the editor | `Alt sends · Shift+Alt edits` |
| Reply just inserted | Nothing | Nothing | `Edit it, then Enter sends` |
| Any other draft | Nothing | Nothing | `Off while you have a draft` |
| A key pressed on a draft | Nothing | Nothing | `Draft kept, nothing sent` (warning color) |
| Terminal hides Shift | Puts it in the editor | Puts it in the editor, or nothing | `Alt inserts · Enter sends` |
| `/compact` or a branch summary runs | Puts it in the editor | Puts it in the editor | `Alt inserts · Enter sends` |
| Pi reports an extension dialog | Goes to the dialog | Goes to the dialog | Bar hidden, and nothing sends even if the editor keeps focus |

- **Sending** uses `pi.sendUserMessage`, so the reply is an ordinary user message with no marker and no
  change to how an agent reads permission. While the agent works it steers, as Enter does.
- **A draft** is any text in the editor, including whitespace. Sending beside a draft would leave
  "don't merge yet" in the editor under a sent `approved`, so both keys stay off.
- **One gesture sends once.** Pi delivers held-key repeats to shortcuts as new presses. Repeats marked
  by the Kitty protocol are ignored. Other encodings don't mark them, so after any quick-reply key all
  slots stay quiet until one second passes without another. This also absorbs rolling onto a neighbor.
- **Sending requires a terminal that reports modifiers.** See the next section.
- **The legend and the keys share one rule.** While the legend says `Alt inserts`, nothing sends.
- **During `/compact`** Pi rejects messages from extensions but queues what Enter submits, so the reply
  goes to the editor. The extension recognizes this as Pi being busy without an agent run. The
  `session_before_compact` event is no help, because Pi first awaits the handlers of extensions loaded
  earlier, and the orchestrator writes its whole summary there. For a moment while a run starts, the
  same rule can insert where sending would have worked.
- **Keys assigned in `keybindings.json` win.** If either key of a slot is taken, the slot is left out of
  the bar, the other digits keep their place, and Pi shows a notice.

## Terminal input

What reaches Pi, measured with a key logger in tmux 3.8a and Herdr 0.9.5:

| Path | Alt+3 | Shift+Alt+3 |
| --- | --- | --- |
| Herdr in a Kitty-protocol terminal | `CSI 51;3u`, repeats marked | `CSI 51:35;4u`, repeats marked |
| Herdr in a terminal without extended keys | `CSI 51;3u` | `CSI 35;3u` (US layout) |
| tmux, `extended-keys off` (its default) | `ESC 3` | `ESC 3` |
| tmux, `extended-keys on`, format `csi-u` | `CSI 51;3u` | `CSI 51;4u` |
| tmux, `extended-keys on`, format `xterm` | `CSI 27;3;51~` | `CSI 27;4;51~` |

In default tmux the two gestures are identical. A layout that needs Shift to type digits (AZERTY)
has the same problem in any terminal without extended keys, and pressing Escape then `3` quickly also
produces `ESC 3`. The extension therefore treats `ESC` + digit as an insert, and says so once. From then
on Alt+digit only inserts, even if a later key arrives in an unambiguous form, until `/reload`.

Limits that remain:

- A terminal that reports Shift+Alt+3 as its shifted symbol (`#`) matches no binding. Nothing happens.
- Herdr re-encodes `ESC 3` from an old outer terminal as `CSI 51;3u`. If Shift was already lost there
  (default tmux around Herdr, or AZERTY without extended keys), an edit can still send. Pi sees no
  difference, so only a terminal with extended keys fixes it.
- A terminal or multiplexer that binds Alt+digit itself (tab switching is common) keeps the key.
- Pi 1.11.0 doesn't report its own selectors (such as `/model`) or dialogs opened by another
  extension's shortcut. The bar can stay visible even when the dialog has the keyboard focus.
- If a single custom reply is wider than the pane, the bar truncates it. The shortcut still uses
  the full reply. Use Shift+Alt to check the text before sending.
- If a later-loaded extension registers the same key, Pi uses that one and warns at startup. Extensions
  can't read that result, so the bar still shows the slot.
- A key-repeat delay above one second, without the Kitty protocol, defeats the hold guard.

## Alternatives rejected

- **Type the reply and synthesize Enter.** Enter follows focus and user keybindings, so it could
  confirm a dialog or an autocomplete entry.
- **Append to a draft.** It makes the result depend on the cursor position and on text out of view.
- **Trust `ESC` + digit as a send.** Faster in old terminals, and wrong exactly when it matters.
- **Confirm before `approved` or `merged`.** Two gestures for one word. Edit already offers that.

## Acceptance

1. Alt+1 to Alt+7 send yes, ok, approved, merged, go, continue, done once each, also when held.
2. Shift+Alt inserts the same word and sends nothing until Enter.
3. Neither path changes, replaces or sends an existing draft.
4. `ESC` + digit never sends.
5. The bar wraps slots on narrow screens and hides while Pi reports an extension dialog.
6. Other keys reach Pi unchanged.
7. The bar and the keys follow `quick-replies.json` after `/reload`. An invalid file sends nothing.
8. While the legend says `Alt inserts`, no key sends.

## Checks

```bash
npm run test:quick-replies
npm run test:extensions
npx tsc --noEmit
```

The tests feed raw terminal bytes through Pi's own key matching. On 2026-12-23 we checked Pi
1.11.0 with an offline model in Herdr and in tmux with and without extended keys. We sent
simulated keystrokes, not physical key presses.

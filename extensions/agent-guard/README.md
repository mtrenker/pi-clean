# Agent Guard

Pi loads Agent Guard with the package. The footer shows `guard:secret+action` by default.
Run `/agent-guard` for the effective policy, audit log path and last 30 events.

- **action** blocks bash tool calls matching catastrophic command patterns without prompting.
- **secret** blocks sensitive paths such as SSH private keys and `.env` in read, write and edit.
  It warns but allows paths such as `.env.test`. It also replaces secret-shaped text in the
  results of those three tools and bash with `[REDACTED:<label>]`.

These are checks against accidents, not a sandbox. They don't filter the environment, inspect
operator shell commands, resolve symlinks or prevent bash from opening files. Matching can miss
secrets and flag innocent text. The guard checks displayed text, not the larger structured
bash output a codemode script can receive or the script's own result. Avoid reading secrets
into either. The guard doesn't protect a separate Claude or Codex process.

## Configuration

[Defaults](policy.ts) apply unless overridden in `~/.pi/agent/agent-guard.json`, then
`.pi/agent-guard.json` in the session working directory. Objects merge and lists replace
the entire inherited list. A project can weaken the defaults. Missing or invalid JSON is ignored.

For example, to add a warning for a local file while retaining hard blocks, set the **full**
warning list you want:

```json
{
  "secretGuard": { "warnOnlyPaths": ["**/local.settings.json", "**/.env.test"] }
}
```

Each guard has its own `enabled` switch. The old classifier and environment settings have no
effect. Agent Guard no longer sends calls to a model or writes classifier logs. Existing logs
are left in place.

## Audit

Blocks, warnings and redaction counts go to `~/.pi/agent/agent-guard-audit.jsonl` by default.
Treat it as private: entries can include file paths and full blocked commands, including
arguments. Logging is best effort. To change the destination, set `auditLogPath` to an absolute
path, a path starting with `~/`, or a path relative to the session working directory.

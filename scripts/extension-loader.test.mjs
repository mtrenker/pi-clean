import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { DefaultResourceLoader, SettingsManager } from "@earendil-works/pi-coding-agent";

const packageRoot = resolve(import.meta.dirname, "..");

test("the package loads Agent Guard, the orchestrator and quick replies, and Agent Guard enforces local rules with legacy settings", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "pi-clean-extension-loader-"));
  const previous = process.env.HOME;
  process.env.HOME = home;
  t.after(async () => {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
    await rm(home, { recursive: true, force: true });
  });
  const agentDir = join(home, ".pi", "agent");
  await mkdir(agentDir, { recursive: true });
  const auditLogPath = join(home, "audit.jsonl");
  await writeFile(join(agentDir, "agent-guard.json"), JSON.stringify({
    auditLogPath,
    actionGuard: { classifier: { enabled: true, provider: "local", model: "clef" } },
  }));
  const loader = new DefaultResourceLoader({
    cwd: home,
    agentDir,
    settingsManager: SettingsManager.inMemory({ packages: [packageRoot] }),
  });
  await loader.reload();
  const { extensions, errors } = loader.getExtensions();
  assert.deepEqual(errors, []);
  assert.deepEqual(extensions.map(e => e.resolvedPath), [
    join(packageRoot, "extensions/agent-guard/index.ts"),
    join(packageRoot, "extensions/orchestrator/index.ts"),
    join(packageRoot, "extensions/quick-replies/index.ts"),
  ]);
  assert.ok(extensions[1].commands.has("orchestrate"));

  const notices = [];
  let lookups = 0;
  const ctx = {
    cwd: home,
    hasUI: true,
    modelRegistry: { findOfType() { lookups++; } },
    ui: {
      theme: { fg: (_, text) => text },
      setStatus() {},
      notify: message => notices.push(message),
    },
  };
  const emit = (type, event = {}) => extensions[0].handlers.get(type)[0]({ type, ...event }, ctx);
  await emit("session_start");
  const call = (toolName, input) => emit("tool_call", { toolName, input });
  assert.equal(await call("bash", { command: "pwd" }), undefined);
  assert.equal((await call("bash", { command: "rm -rf /" })).block, true);
  assert.equal((await call("read", { path: ".env" })).block, true);
  assert.equal(await call("edit", { path: ".env.test" }), undefined);
  assert.match(notices[0], /\.env\.test/);
  const result = await emit("tool_result", {
    toolName: "read",
    content: [{ type: "text", text: "AKIA" + "A".repeat(16) }],
  });
  assert.equal(result.content[0].text, "[REDACTED:aws-access-key-id]");
  assert.equal(lookups, 0);
  const events = (await readFile(auditLogPath, "utf8")).trim().split("\n");
  assert.deepEqual(events.map(line => JSON.parse(line).type),
    ["action-blocked", "path-blocked", "path-warned", "redacted"]);
});

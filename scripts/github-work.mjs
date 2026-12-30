#!/usr/bin/env node

import { appendFile, mkdir } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  DEFAULT_ISSUE_AGENT,
  DEFAULT_REVIEWER,
  describeProfiles,
  launchCommand,
  profileForAgent,
  profileIds,
  shellQuote
} from "./agent-profiles.mjs";

const AGENTS = new Set(["pi", "claude", "codex", "none"]);
const AUTHOR_TAB_LABEL = "Implementation";
const SELF_CLEANUP_WAIT_MS = 30 * 60 * 1000;

async function main() {
  const args = process.argv.slice(2);
  const command = args.shift();
  const needsId = ["start-issue", "review-pr", "finish-issue", "cleanup-pr"].includes(command);
  const id = needsId ? args.shift() : undefined;

  try {
    const options = parseOptions(args, allowedOptions(command));
    switch (command) {
      case "start-issue":
        requireId(command, id);
        return output(await startIssue(id, options));
      case "review-pr":
        requireId(command, id);
        return output(await reviewPr(id, options));
      case "finish-issue":
        requireId(command, id);
        return output(await cleanup("issue", id, options));
      case "cleanup-pr":
        requireId(command, id);
        return output(await cleanup("pr", id, options));
      case "status":
        return output(await status());
      case "profiles":
        return output(describeProfiles());
      case "launch-command":
        return console.log(profileLaunchCommand(options));
      case "callback-handoff":
        return console.log(callbackHandoff());
      case "callback":
        return callback(options);
      case "help":
      case undefined:
        return printHelp(command ? 0 : 1);
      default:
        throw new Error(`unknown command: ${command}`);
    }
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    process.exitCode = 1;
  }
}

async function startIssue(number, options) {
  const agent = options.agent ?? DEFAULT_ISSUE_AGENT;
  verifyTools(agent, agent !== "none");
  const context = repoContext();
  if (process.env.HERDR_ENV === "1") verifyNativeHerdrWorktreeSupport(context.repoRoot);
  const issue = jsonCommand("gh", ["issue", "view", number, "--json", "number,title,state,url"]);
  if (issue.state !== "OPEN" && !options.allowClosed) throw new Error(`issue #${number} is ${issue.state.toLowerCase()}`);

  const slug = slugify(issue.title);
  const workId = `github:${context.nameWithOwner}:issue:${issue.number}`;
  const managedRoot = resolve(worktreeRoot(), "github.com", context.nameWithOwner);
  const issueRoot = join(managedRoot, "issues");

  run("git", ["-C", context.repoRoot, "fetch", context.remote, "--prune"]);
  const entries = worktreeEntries(context.repoRoot);
  const issueEntries = entries.filter(
    (entry) => dirname(entry.path) === issueRoot && basename(entry.path).startsWith(`${issue.number}-`)
  );
  if (issueEntries.length > 1) {
    throw new Error(`multiple managed worktrees exist for issue #${issue.number}; clean up duplicates before continuing`);
  }

  const existingIssue = issueEntries[0];
  const existingBranch = existingIssue?.branch?.replace("refs/heads/", "");
  if (existingIssue && !existingBranch) throw new Error(`issue worktree is detached instead of using an issue branch: ${existingIssue.path}`);
  if (existingBranch && options.branch && existingBranch !== options.branch) {
    throw new Error(`issue #${issue.number} already uses branch ${existingBranch}, not requested branch ${options.branch}`);
  }

  const branch = existingBranch ?? options.branch ?? `issue/${issue.number}-${slug}`;
  const path = existingIssue?.path ?? join(issueRoot, `${issue.number}-${slug}`);
  const branchEntry = entries.find((entry) => entry.branch === `refs/heads/${branch}`);
  if (branchEntry && branchEntry.path !== path) {
    throw new Error(`branch ${branch} is already checked out outside the managed worktree: ${branchEntry.path}`);
  }

  // The parent workspace already names the repository; a child says what it is.
  const label = `#${issue.number} · ${truncate(issue.title, 42)}`;
  const prompt = issueAgentPrompt(agent, issue.number, context.nameWithOwner);
  const launchEnvironment = flightdeckLaunchEnvironment({
    workId,
    projectSlug: context.repoName,
    repoRoot: context.repoRoot,
    repository: context.nameWithOwner,
    worktreePath: path,
    role: "author",
    runtime: "herdr",
    workspaceLabel: label,
    branch
  });

  const createdWorktree = !existingIssue;
  let runtime;
  if (process.env.HERDR_ENV === "1") {
    await mkdir(dirname(path), { recursive: true });
    runtime = createOrOpenHerdrIssueWorktree({
      repoRoot: context.repoRoot,
      path,
      branch,
      base: `${context.remote}/${context.defaultBranch}`,
      label,
      agent,
      prompt,
      launchEnvironment,
      existingWorktree: Boolean(existingIssue)
    });
  } else {
    if (createdWorktree) {
      await mkdir(dirname(path), { recursive: true });
      if (branchExists(context.repoRoot, branch)) {
        run("git", ["-C", context.repoRoot, "worktree", "add", path, branch]);
      } else {
        run("git", ["-C", context.repoRoot, "worktree", "add", "-b", branch, path, `${context.remote}/${context.defaultBranch}`]);
      }
    }
    runtime = { runtime: "none", workspaceLabel: label, createdWorkspace: false, agentStarted: false };
  }

  if (createdWorktree) await emit("worktree.created", "Issue worktree created", {
    worktreeId: workId,
    repoId: context.nameWithOwner,
    branchId: branch,
    path,
    workId,
    projectId: context.repoName,
    repository: context.nameWithOwner,
    issueNumber: issue.number,
    role: "author",
    runtime: runtime.runtime,
    workspaceLabel: runtime.workspaceLabel
  });
  if (runtime.agentStarted) {
    await emit("agent.run.started", "Issue agent started", {
      agentId: `${workId}:${agent}`,
      taskId: `issue:${issue.number}`,
      runId: workId,
      engine: agent,
      status: "running",
      workId,
      projectId: context.repoName,
      repository: context.nameWithOwner,
      issueNumber: issue.number,
      worktreePath: path,
      workspaceLabel: runtime.workspaceLabel
    });
  }

  return { ok: true, kind: "issue", workId, repository: context.nameWithOwner, issue, branch, worktreePath: path, createdWorktree, agent, ...runtime };
}

async function reviewPr(number, options) {
  const reviewer = options.reviewer ?? DEFAULT_REVIEWER;
  verifyTools(reviewer, true);
  const context = repoContext();
  const pr = jsonCommand("gh", ["pr", "view", number, "--json", "number,title,state,url,headRefName,baseRefName"]);
  if (pr.state !== "OPEN" && !options.allowClosed) throw new Error(`pull request #${number} is ${pr.state.toLowerCase()}`);

  if (!AGENTS.has(reviewer) || reviewer === "none") throw new Error("--reviewer must be pi, claude, or codex");
  const workId = `github:${context.nameWithOwner}:pr:${pr.number}:review:${reviewer}`;
  const path = resolve(worktreeRoot(), "github.com", context.nameWithOwner, "prs", String(pr.number), `review-${reviewer}`);
  const reviewRef = `refs/remotes/${context.remote}/pr/${pr.number}`;

  // Read placement and live agent state before touching the checkout: refreshing a worktree that a
  // reviewer is still reading would change the tree under it.
  const placement = findReviewPlacement(path);
  if (placement && ["working", "blocked"].includes(placement.agentStatus)) {
    throw new Error(`refusing to refresh review worktree while its agent is ${placement.agentStatus}: ${placement.paneId} in ${placement.workspaceLabel ?? placement.workspaceId}`);
  }

  run("git", ["-C", context.repoRoot, "fetch", context.remote, `pull/${pr.number}/head:${reviewRef}`, "--force"]);
  const existing = worktreeEntries(context.repoRoot).find((entry) => entry.path === path);
  const createdWorktree = !existing;
  if (createdWorktree) {
    await mkdir(dirname(path), { recursive: true });
    run("git", ["-C", context.repoRoot, "worktree", "add", "--detach", path, reviewRef]);
  } else {
    const dirty = command("git", ["-C", path, "status", "--porcelain"]).stdout.trim();
    if (dirty) throw new Error(`refusing to refresh dirty review worktree: ${path}`);
    run("git", ["-C", path, "checkout", "--detach", reviewRef]);
  }

  const tabLabel = reviewTabLabel(pr.number, reviewer, path);
  const runtime = placeReviewTab({
    path,
    tabLabel,
    reviewer,
    placement,
    hostWorkspaceId: options.workspace,
    repoRoot: context.repoRoot,
    prompt: reviewAgentPrompt(reviewer, pr.number, context.nameWithOwner),
    launchEnvironment: flightdeckLaunchEnvironment({
      workId,
      projectSlug: context.repoName,
      repoRoot: context.repoRoot,
      repository: context.nameWithOwner,
      worktreePath: path,
      role: "reviewer",
      reviewer,
      runtime: "herdr",
      workspaceLabel: tabLabel,
      branch: pr.headRefName
    })
  });

  if (createdWorktree) await emit("worktree.created", "Pull request review worktree created", {
    worktreeId: workId,
    repoId: context.nameWithOwner,
    branchId: pr.headRefName,
    path,
    workId,
    projectId: context.repoName,
    repository: context.nameWithOwner,
    prNumber: pr.number,
    role: "reviewer",
    reviewer,
    runtime: runtime.runtime,
    workspaceLabel: runtime.workspaceLabel,
    tabLabel: runtime.herdrTabLabel
  });
  if (runtime.agentStarted) await emit("agent.run.started", "Pull request review agent started", {
    agentId: `${workId}:${reviewer}`,
    taskId: `pr:${pr.number}:review`,
    runId: workId,
    engine: reviewer,
    status: "running",
    workId,
    projectId: context.repoName,
    repository: context.nameWithOwner,
    prNumber: pr.number,
    role: "reviewer",
    worktreePath: path,
    workspaceLabel: runtime.workspaceLabel,
    tabLabel: runtime.herdrTabLabel
  });

  return { ok: true, kind: "pr-review", workId, repository: context.nameWithOwner, pullRequest: pr, reviewer, worktreePath: path, createdWorktree, ...runtime };
}

async function cleanup(kind, number, options) {
  const context = repoContext();
  const entries = worktreeEntries(context.repoRoot);
  const managedRoot = resolve(worktreeRoot(), "github.com", context.nameWithOwner);
  const matches = entries.filter((entry) => {
    if (kind === "issue") {
      return dirname(entry.path) === join(managedRoot, "issues") && basename(entry.path).startsWith(`${number}-`);
    }
    return dirname(entry.path) === join(managedRoot, "prs", String(number)) && basename(entry.path).startsWith("review-");
  });
  if (matches.length === 0) return { ok: true, removed: [], message: `no ${kind} #${number} worktrees found` };

  // Preflight: everything that can refuse runs before any pane, workspace, worktree, or branch is
  // touched, so a refusal never leaves cleanup half done. Design: docs/reviewable-delivery.md.
  for (const entry of matches) {
    const dirty = command("git", ["-C", entry.path, "status", "--porcelain"]).stdout.trim();
    if (dirty) throw new Error(`refusing to remove dirty worktree: ${entry.path}`);
  }
  if (kind === "pr") requireReviewCommitsPublished(context, number, matches);
  else requireDetachedCommitsPublished(context, matches.filter((entry) => !entry.branch));
  const branchDeletion = kind === "issue" && options.deleteBranch ? provenBranchDeletion(context, matches[0], entries) : null;
  const herdrPlan = kind === "issue" ? planIssueHerdrRemoval(number, matches, managedRoot) : null;

  if (kind === "issue") {
    const cwd = resolve(process.cwd());
    const insideWorktree = matches.some((entry) => cwd === resolve(entry.path) || cwd.startsWith(`${resolve(entry.path)}${sep}`));
    if (herdrPlan.callerPaneId || insideWorktree) return handOffSelfRemoval(context, number, options, herdrPlan);
    for (const workspaceId of herdrPlan.close) run("herdr", ["workspace", "close", workspaceId], { capture: true });
  }
  const nativeIssueWorkspaces = herdrPlan?.nativeByPath ?? new Map();
  if (kind === "pr") closeReviewPlacements(matches);

  const removed = [];
  for (const entry of matches) {
    const nativeWorkspaceId = nativeIssueWorkspaces.get(resolve(entry.path));
    if (nativeWorkspaceId) {
      const response = nativeHerdrJson(["worktree", "remove", "--workspace", nativeWorkspaceId], "remove");
      const result = response.result ?? response;
      if (result.type !== "worktree_removed" || resolve(result.path ?? "") !== resolve(entry.path) || result.forced !== false) {
        throw new Error(`Herdr returned an invalid worktree removal response for ${entry.path}`);
      }
    } else {
      run("git", ["-C", context.repoRoot, "worktree", "remove", entry.path]);
    }
    removed.push(entry.path);
    await emit("worktree.removed", `${kind} worktree removed`, {
      worktreeId: `github:${context.nameWithOwner}:${kind}:${number}`,
      repoId: context.nameWithOwner,
      path: entry.path,
      workId: `github:${context.nameWithOwner}:${kind}:${number}`,
      projectId: context.repoName,
      repository: context.nameWithOwner,
      [`${kind}Number`]: Number(number)
    });
  }

  run("git", ["-C", context.repoRoot, "worktree", "prune"]);
  if (!branchDeletion) return { ok: true, removed };

  // Delete only the tip that was proven; a branch that moved since preflight is left alone.
  const { branch, tip, preservedIn } = branchDeletion;
  const current = branchTipOf(context.repoRoot, branch);
  if (current !== tip) throw new Error(`branch ${branch} moved from ${tip} to ${current} after it was verified; it was not deleted`);
  run("git", ["-C", context.repoRoot, "branch", "-D", branch]);
  return { ok: true, removed, deletedBranch: { name: branch, was: tip, preservedIn } };
}

/**
 * Counts the commits reachable from `tip` and from none of `keepers`, the commits GitHub reports as
 * published. A clean status says nothing about commits, `--remotes` includes local copies and stale
 * refs, and `git branch -d` accepts a stale upstream, so none of them is evidence. Returns null when
 * Git cannot answer, which callers treat as a refusal.
 */
function localOnlyCommits(cwd, tip, keepers) {
  if (keepers.length === 0) return null;
  const result = command("git", ["-C", cwd, "rev-list", "--count", tip, "--not", ...keepers], { capture: true, allowFailure: true });
  const count = Number(result.stdout.trim());
  return result.status === 0 && Number.isInteger(count) ? count : null;
}

/** The pull request head GitHub reports, fetched only so its objects exist locally for the check. */
function publishedHead(context, number, headRefOid) {
  if (!headRefOid) throw new Error(`pull request #${number} reports no head commit; nothing was removed`);
  const present = () => command("git", ["-C", context.repoRoot, "cat-file", "-e", `${headRefOid}^{commit}`], { capture: true, allowFailure: true }).status === 0;
  if (!present()) command("git", ["-C", context.repoRoot, "fetch", context.remote, `pull/${number}/head`], { capture: true, allowFailure: true });
  if (!present()) throw new Error(`cannot verify against pull request #${number}: its head ${headRefOid} is not available; nothing was removed`);
  return headRefOid;
}

// The remote default branch as the remote reports it now. A local tracking ref can be stale after
// that branch was rewritten, and then it would vouch for commits the remote no longer has.
function defaultBranchKeepers(context) {
  const listed = command("git", ["-C", context.repoRoot, "ls-remote", context.remote, `refs/heads/${context.defaultBranch}`], { capture: true, allowFailure: true });
  const head = listed.status === 0 ? listed.stdout.trim().split(/\s/)[0] : "";
  if (!head) return [];
  const present = () => command("git", ["-C", context.repoRoot, "cat-file", "-e", `${head}^{commit}`], { capture: true, allowFailure: true }).status === 0;
  if (!present()) command("git", ["-C", context.repoRoot, "fetch", context.remote, context.defaultBranch], { capture: true, allowFailure: true });
  return present() ? [head] : [];
}

function branchTipOf(repoRoot, branch) {
  return command("git", ["-C", repoRoot, "rev-parse", "--verify", `refs/heads/${branch}^{commit}`], { capture: true }).stdout.trim();
}

// A detached worktree has no branch holding its commits, so one made there exists nowhere else once
// the worktree is removed. Review worktrees are always detached.
function requireReviewCommitsPublished(context, number, entries) {
  const pr = jsonCommand("gh", ["pr", "view", String(number), "--json", "headRefOid"]);
  requireCommitsIn(entries, [publishedHead(context, number, pr.headRefOid), ...defaultBranchKeepers(context)], `pull request #${number} and ${context.remote}/${context.defaultBranch}`);
}

function requireDetachedCommitsPublished(context, entries) {
  if (entries.length) requireCommitsIn(entries, defaultBranchKeepers(context), `${context.remote}/${context.defaultBranch}`);
}

function requireCommitsIn(entries, keepers, description) {
  for (const entry of entries) {
    const count = localOnlyCommits(entry.path, "HEAD", keepers);
    if (count === null) throw new Error(`cannot verify the commits in detached worktree ${entry.path} against ${description}; nothing was removed`);
    if (count > 0) {
      throw new Error(`refusing to remove detached worktree ${entry.path}: it holds ${count} local-only commit${count === 1 ? "" : "s"} that ${description} do not contain; nothing was removed`);
    }
  }
}

/**
 * An issue branch may be deleted only when every commit on it is in the head of a merged
 * same-repository pull request, or in the remote default branch. That covers merge-commit, squash,
 * and rebase merges alike, because it never asks whether main contains the branch's own commits.
 */
function provenBranchDeletion(context, entry, entries) {
  const branch = entry.branch?.replace("refs/heads/", "");
  if (!branch) return null;
  const elsewhere = entries.find((other) => other !== entry && other.branch === entry.branch);
  if (elsewhere) throw new Error(`refusing to delete branch ${branch}: it is also checked out at ${elsewhere.path}; nothing was removed`);

  const tip = branchTipOf(context.repoRoot, branch);
  const merged = jsonCommand("gh", ["pr", "list", "--head", branch, "--state", "merged", "--json", "number,headRefOid,isCrossRepository"])
    .filter((pr) => !pr.isCrossRepository);
  const heads = merged.map((pr) => ({ pr, head: publishedHead(context, pr.number, pr.headRefOid) }));
  const defaults = defaultBranchKeepers(context);
  const count = localOnlyCommits(context.repoRoot, tip, [...heads.map(({ head }) => head), ...defaults]);
  if (count === null) throw new Error(`cannot verify branch ${branch} against a merged pull request or ${context.remote}/${context.defaultBranch}; nothing was removed`);
  if (count > 0) {
    const against = merged.length ? `merged pull request ${merged.map((pr) => `#${pr.number}`).join(", ")}` : "no merged pull request";
    throw new Error(`refusing to delete branch ${branch}: ${count} commit${count === 1 ? " on it is" : "s on it are"} in no merged pull request head or ${context.remote}/${context.defaultBranch} (found ${against}); nothing was removed`);
  }

  const preservedIn = heads
    .filter(({ head }) => localOnlyCommits(context.repoRoot, tip, [head]) === 0)
    .map(({ pr, head }) => `pull request #${pr.number} head ${head}`);
  return { branch, tip, preservedIn: preservedIn.length ? preservedIn : defaults.map((head) => `${context.remote}/${context.defaultBranch} at ${head}`) };
}

/**
 * The session running finish-issue sits in the workspace it would remove, so removing it now would
 * end that session mid-command. Every check has already passed. Hand the same command to a visible
 * tab in the repository's primary workspace that waits for this pane to settle, then repeats every
 * check itself. Nothing runs hidden, and nothing is removed while this session is working.
 */
function handOffSelfRemoval(context, number, options, plan) {
  // The tab's shell does not inherit this process's environment, so carry the helper's own settings.
  const settings = ["GITHUB_WORKTREE_ROOT", "GITHUB_WORK_REMOTE", "FLIGHTDECK_TELEMETRY_FILE"]
    .filter((key) => process.env[key])
    .map((key) => `${key}=${shellQuote(process.env[key])}`);
  const finish = [
    ...(settings.length ? ["env", ...settings] : []),
    shellQuote(process.execPath),
    shellQuote(fileURLToPath(import.meta.url)),
    "finish-issue",
    String(number),
    ...(options.deleteBranch ? ["--delete-branch"] : [])
  ].join(" ");
  const host = plan.callerPaneId
    ? herdrWorkspaces().filter((workspace) => {
        const root = workspace.worktree?.repo_root;
        return typeof root === "string" && resolve(root) === resolve(context.repoRoot)
          && workspace.worktree?.is_linked_worktree === false && !plan.workspaceIds.has(workspace.workspace_id);
      })
    : [];
  if (host.length !== 1) {
    throw new Error(`finish-issue would remove the checkout of the session running it, and ${plan.callerPaneId ? "no single primary Herdr workspace can host the cleanup" : "it has no Herdr pane of that session to wait for"}; nothing was removed. Once this session has stopped, run from the primary checkout: ${finish}`);
  }

  const waitAndFinish = `herdr agent wait ${shellQuote(plan.callerPaneId)} --until idle --until done --timeout ${SELF_CLEANUP_WAIT_MS} && ${finish}`;
  const created = jsonCommand("herdr", [
    "tab", "create", "--workspace", host[0].workspace_id, "--cwd", context.repoRoot, "--label", `#${number} · Cleanup`, "--no-focus"
  ]);
  const result = created.result ?? created;
  const paneId = result.root_pane?.pane_id;
  if (!paneId) throw new Error("herdr did not return a pane ID for the cleanup tab; nothing was removed");
  run("herdr", ["pane", "run", paneId, waitAndFinish], { capture: true });
  return {
    ok: true,
    removed: [],
    handoff: {
      workspaceId: host[0].workspace_id,
      workspaceLabel: host[0].label,
      tabId: result.tab?.tab_id ?? result.root_pane?.tab_id,
      paneId,
      waitsFor: plan.callerPaneId,
      command: waitAndFinish
    },
    message: `cleanup of issue #${number} continues in tab "#${number} · Cleanup" of ${host[0].label ?? host[0].workspace_id} once this session is idle; it repeats every check before removing anything`
  };
}

async function status() {
  const context = repoContext();
  const root = resolve(worktreeRoot(), "github.com", context.nameWithOwner);
  const worktrees = worktreeEntries(context.repoRoot)
    .filter((entry) => entry.path.startsWith(root))
    .map((entry) => ({ ...entry, dirty: command("git", ["-C", entry.path, "status", "--porcelain"]).stdout.trim().length > 0 }));
  return { ok: true, repository: context.nameWithOwner, root, worktrees };
}

function repoContext() {
  const checkoutRoot = command("git", ["rev-parse", "--show-toplevel"]).stdout.trim();
  const commonDir = command("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout.trim();
  const repoRoot = basename(commonDir) === ".git" ? dirname(commonDir) : checkoutRoot;
  const gh = jsonCommand("gh", ["repo", "view", "--json", "name,nameWithOwner,defaultBranchRef"]);
  return {
    repoRoot,
    repoName: gh.name,
    nameWithOwner: gh.nameWithOwner,
    defaultBranch: gh.defaultBranchRef.name,
    remote: process.env.GITHUB_WORK_REMOTE || "origin"
  };
}

/**
 * Checks, without changing anything, that the issue's Herdr workspaces can go, and returns what to
 * remove natively and what to close. The calling pane is the one exception to the activity check:
 * it is `working` because it is running this command. Every other pane there must be settled.
 */
function planIssueHerdrRemoval(number, entries, managedRoot) {
  const plan = { nativeByPath: new Map(), close: [], callerPaneId: null, workspaceIds: new Set() };
  if (process.env.HERDR_ENV !== "1") return plan;

  const entryPaths = new Set(entries.map((entry) => resolve(entry.path)));
  const workspaces = herdrWorkspaces();
  const panes = herdrPanes();
  // Provenance, never the label: a renamed workspace and an old repository-prefixed one are the
  // same workspace, and `#43` means a different issue in a different repository.
  const relevant = workspaces.filter((workspace) => {
    const checkoutPath = workspace.worktree?.checkout_path;
    if (typeof checkoutPath === "string" && entryPaths.has(resolve(checkoutPath))) return true;
    return [...entryPaths].some((path) => workspaceIsDedicatedTo(workspace, path, panes));
  });

  // An issue workspace can host review tabs. Removing it would take those sessions and their
  // checkouts with it, so refuse and name the review to clean up or move first.
  const reviewRoot = join(resolve(managedRoot), "prs");
  const relevantIds = new Set(relevant.map((workspace) => workspace.workspace_id));
  for (const pane of panes) {
    if (!relevantIds.has(pane.workspace_id)) continue;
    if (typeof pane.cwd !== "string") continue;
    const cwd = resolve(pane.cwd);
    if (cwd === reviewRoot || cwd.startsWith(`${reviewRoot}${sep}`)) {
      throw new Error(`refusing to remove issue #${number} workspace while it hosts review checkout ${cwd} in pane ${pane.pane_id}; clean up or move that review first`);
    }
  }

  const caller = panes.find((pane) => pane.pane_id === process.env.HERDR_PANE_ID && relevantIds.has(pane.workspace_id));
  for (const workspace of relevant) {
    refuseUnrelatedPanes(workspace, panes, entryPaths, "the issue worktree");
    if (caller?.workspace_id === workspace.workspace_id) {
      const busy = panes.find((pane) => pane.workspace_id === workspace.workspace_id && pane.pane_id !== caller.pane_id
        && ["working", "blocked"].includes(pane.agent_status));
      if (busy) throw new Error(`refusing to remove active Herdr workspace ${workspace.label}: pane ${busy.pane_id} is ${busy.agent_status}`);
    } else if (["working", "blocked"].includes(workspace.agent_status)) {
      throw new Error(`refusing to remove active Herdr workspace ${workspace.label} (${workspace.agent_status})`);
    }
    const worktree = workspace.worktree;
    const checkoutPath = worktree?.checkout_path;
    if (worktree?.is_linked_worktree && typeof checkoutPath === "string" && entryPaths.has(resolve(checkoutPath))) {
      const path = resolve(checkoutPath);
      if (plan.nativeByPath.has(path)) throw new Error(`multiple Herdr workspaces represent issue worktree: ${path}`);
      plan.nativeByPath.set(path, workspace.workspace_id);
    }
  }

  const nativeIds = new Set(plan.nativeByPath.values());
  plan.close = relevant.filter((workspace) => !nativeIds.has(workspace.workspace_id)).map((workspace) => workspace.workspace_id);
  plan.callerPaneId = caller?.pane_id ?? null;
  plan.workspaceIds = relevantIds;
  return plan;
}

/**
 * Closes only what belongs to these review worktrees: the panes whose directory is one of them,
 * their tab when it held nothing else, and a workspace only when that workspace's own checkout is
 * the review worktree. A host workspace, the author's tab, another review, a preview, and any
 * unrelated pane are left alone.
 */
function closeReviewPlacements(entries) {
  if (process.env.HERDR_ENV !== "1") return;
  const targets = new Set(entries.map((entry) => resolve(entry.path)));
  const panes = herdrPanes();
  const reviewPanes = panes.filter((pane) => typeof pane.cwd === "string" && targets.has(resolve(pane.cwd)));
  const dedicated = herdrWorkspaces().filter((workspace) => {
    const checkoutPath = workspace.worktree?.checkout_path;
    return typeof checkoutPath === "string" && targets.has(resolve(checkoutPath));
  });

  for (const pane of reviewPanes) {
    if (["working", "blocked"].includes(pane.agent_status)) {
      throw new Error(`refusing to close review pane ${pane.pane_id} while its agent is ${pane.agent_status}`);
    }
  }
  for (const workspace of dedicated) {
    if (["working", "blocked"].includes(workspace.agent_status)) {
      throw new Error(`refusing to close active Herdr workspace ${workspace.label} (${workspace.agent_status})`);
    }
    refuseUnrelatedPanes(workspace, panes, targets, "the review checkout");
  }

  const dedicatedIds = new Set(dedicated.map((workspace) => workspace.workspace_id));
  const reviewPaneIds = new Set(reviewPanes.map((pane) => pane.pane_id));
  const byTab = new Map();
  for (const pane of reviewPanes) {
    if (dedicatedIds.has(pane.workspace_id)) continue;
    if (!byTab.has(pane.tab_id)) byTab.set(pane.tab_id, []);
    byTab.get(pane.tab_id).push(pane);
  }

  for (const [tabId, tabReviewPanes] of byTab) {
    const tabPanes = panes.filter((pane) => pane.tab_id === tabId);
    const onlyReviews = tabPanes.length > 0 && tabPanes.every((pane) => reviewPaneIds.has(pane.pane_id));
    if (onlyReviews) run("herdr", ["tab", "close", tabId], { capture: true });
    else for (const pane of tabReviewPanes) run("herdr", ["pane", "close", pane.pane_id], { capture: true });
  }

  for (const workspace of dedicated) {
    run("herdr", ["workspace", "close", workspace.workspace_id], { capture: true });
  }
}

/**
 * Closing or removing a workspace takes every pane in it. Refuse, before anything is closed, when one
 * of them works outside the checkout being cleaned up: it is not this cleanup's to end.
 */
function refuseUnrelatedPanes(workspace, panes, checkoutPaths, description) {
  const roots = [...checkoutPaths].map((path) => resolve(path));
  const unrelated = panes.find((pane) => {
    if (pane.workspace_id !== workspace.workspace_id) return false;
    if (typeof pane.cwd !== "string") return true;
    const cwd = resolve(pane.cwd);
    return !roots.some((root) => cwd === root || cwd.startsWith(`${root}${sep}`));
  });
  if (unrelated) {
    throw new Error(`refusing to close Herdr workspace ${workspace.label ?? workspace.workspace_id}: pane ${unrelated.pane_id} works in ${unrelated.cwd ?? "an unknown directory"}, outside ${description}; move or close it first`);
  }
}

function herdrWorkspaces() {
  const listed = jsonCommand("herdr", ["workspace", "list"]);
  return listed.result?.workspaces ?? listed.workspaces ?? [];
}

function createOrOpenHerdrIssueWorktree({ repoRoot, path, branch, base, label, agent, prompt, launchEnvironment, existingWorktree }) {
  const args = existingWorktree
    ? ["worktree", "open", "--cwd", repoRoot, "--path", path, "--label", label, "--no-focus"]
    : ["worktree", "create", "--cwd", repoRoot, "--branch", branch, "--base", base, "--path", path, "--label", label, "--no-focus"];
  const response = nativeHerdrJson(args, existingWorktree ? "open" : "create");
  const result = response.result ?? response;
  const expectedType = existingWorktree ? "worktree_opened" : "worktree_created";
  const workspace = result.workspace;
  const pane = result.root_pane;
  const worktree = result.worktree;
  const workspaceId = workspace?.workspace_id;
  const paneId = pane?.pane_id;
  const responsePath = worktree?.path;
  const invalidOpenState = existingWorktree && typeof result.already_open !== "boolean";
  if (result.type !== expectedType || !workspaceId || !paneId || typeof responsePath !== "string"
    || resolve(responsePath) !== resolve(path) || worktree.is_linked_worktree !== true || invalidOpenState) {
    throw new Error(`Herdr returned an invalid native worktree ${existingWorktree ? "open" : "create"} response`);
  }

  const reusedWorkspace = existingWorktree && result.already_open === true;
  const createdWorkspace = !reusedWorkspace;
  const tabId = pane.tab_id ?? result.tab?.tab_id;
  if (createdWorkspace && tabId) run("herdr", ["tab", "rename", tabId, AUTHOR_TAB_LABEL], { capture: true });
  const agentStarted = createdWorkspace && launchAgentInHerdrPane(paneId, agent, prompt, launchEnvironment);
  return {
    runtime: "herdr",
    herdrWorkspaceId: workspaceId,
    herdrPaneId: paneId,
    ...(tabId ? { herdrTabId: tabId, herdrTabLabel: AUTHOR_TAB_LABEL } : {}),
    workspaceLabel: workspace.label ?? label,
    createdWorkspace,
    agentStarted,
    ...(reusedWorkspace ? { reusedWorkspace: true } : {})
  };
}

function verifyNativeHerdrWorktreeSupport(repoRoot) {
  const result = command("herdr", ["worktree", "list", "--cwd", repoRoot], { capture: true, allowFailure: true });
  if (result.status !== 0) {
    throw new Error("Herdr native worktree support is required for managed issue work. Install Herdr 0.7.3 or newer, then retry; no generic workspace fallback was used.");
  }
  try {
    const response = JSON.parse(result.stdout);
    const payload = response.result ?? response;
    if (payload.type !== "worktree_list" || !Array.isArray(payload.worktrees)) throw new Error("invalid response");
  } catch {
    throw new Error("Herdr native worktree support returned an incompatible response. Install a compatible Herdr version (0.7.3 or newer), then retry.");
  }
}

function nativeHerdrJson(args, operation) {
  const result = command("herdr", args, { capture: true, allowFailure: true });
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout).trim();
    throw new Error(`Herdr native worktree ${operation} failed. Ensure Herdr 0.7.3 or newer is installed and resolve the reported worktree state before retrying${detail ? `: ${detail}` : "."}`);
  }
  try { return JSON.parse(result.stdout); }
  catch { throw new Error(`Herdr native worktree ${operation} returned invalid JSON`); }
}

function launchAgentInHerdrPane(paneId, agent, prompt, launchEnvironment = {}) {
  if (!agent || agent === "none") return false;
  if (!AGENTS.has(agent)) throw new Error("--agent must be pi, claude, codex, or none");
  const environment = Object.entries(launchEnvironment)
    .map(([key, value]) => `${key}=${shellQuote(value)}`)
    .join(" ");
  const launch = `${environment ? `env ${environment} ` : ""}${managedAgentCommand(agent, prompt)}`;
  run("herdr", ["pane", "run", paneId, launch], { capture: true });
  return true;
}

function issueAgentPrompt(agent, number, repository) {
  const task = `Work on GitHub issue #${number} in ${repository}. Read the repository instructions and issue, and implement the issue's next increment in this worktree, which is the whole issue when it is one bounded change; do not start another unless the issue or Martin asks you to finish the whole issue. Routine steps need no approval and no pause: commit each coherent step as you go, and investigate and fix failing tests and checks yourself. When the increment is validated, push this branch and open its pull request ready for review, then stop. Martin sets engineering direction. Before implementing an unresolved change to shared patterns, state ownership or caller contracts, bring Martin the consequential tradeoffs and your recommendation. Explain the outcome without assuming he reads the diff. Choose implementations for the workload, including custom paths when they perform better. Back speed claims with representative measurements. For user-facing changes, start with the complete user journey through the observable result. Reuse or strengthen it before adding a test. Add unit or component tests only for distinct failures the journey cannot reliably or reasonably cover. Run focused local tests and all required checks. Prioritize complete user journeys and critical contracts for PR feedback. Measure CI cost before proposing gate changes; get separate approval. Ask before expanding scope, and stop to ask only at a checkpoint, an unresolved consequential decision, a genuine blocker, or a stricter repository rule; if you cannot reach the remote, report the committed branch and the pull request you would open. Do not merge, force-push, delete remote branches, or publish reviews. When Martin says the pull request merged, clean up without asking again: run cleanup-pr for it, then finish-issue ${number} --delete-branch with ${fileURLToPath(import.meta.url)}, which verifies your work is preserved and hands removal of this session's own workspace to a visible tab. Lead every update with Result (what now exists), Check (how Martin can see it), and Your turn (the one decision needed, or nothing), normally within one screen; keep failures and limitations, and link evidence instead of pasting it.`
    + " Follow the repository's checkpoint and preview contract: pause at a consequential or unspecified UI/UX decision and bring a running preview you opened yourself, and change nothing that alters it while you wait. Accepting a design lets you keep implementing in that direction and on to the pull request without asking again; it never overrides a repository rule that requires approval before committing or pushing.";
  if (agent === "claude") {
    return `${task} As Claude Opus 5.6, own and document any unresolved product, UX, interaction, visual, architecture, API, or data-model design before implementing it.`;
  }
  return `${task} Do not originate or materially change unresolved product, UX, interaction, visual, architecture, API, or data-model design. If such design is required and is not already approved, stop and report the required Claude Opus 5.6 handoff.`;
}

function reviewAgentPrompt(reviewer, number, repository) {
  const task = `Independently review GitHub pull request #${number} in ${repository}. Read the relevant issue, accepted scope, durable design direction, full diff, and tests. If this pull request is part of a stack, review the diff of that layer against its own base branch with the stack map as context, rather than the whole stack. Review correctness, regressions, error handling, security, and maintainability against the supported contract. Distinguish reachable blockers, maintainability risks, unresolved design gaps, and out-of-contract concerns. A blocker needs a concrete failure path in a supported environment; theoretical or future-call-path concerns are non-blocking unless they expose a reachable security or data-loss risk. Check the agreed architecture and contracts. Can a fresh agent trace state, verify invariants, diagnose failures, recover and change the code safely without the original chat? Judge custom paths and abstractions by workload evidence and operational cost, not familiarity. Flag disproportionate change size, hidden coupling, duplicated policy, tests that obscure the contract and reasoning that exists only in an agent transcript. Apply "Test what earns its place" in agile-engineering. Would we fix the product if this happened? Can the test fail, does anyone rely on the pinned detail, does the boundary match production, and would sharpening an existing test do? Start with the complete user journey or caller contract. What distinct failure would slip through without each narrower test? A test request names a failure the suite misses. A finding against a test names a concrete defect or cost. For duplication, point to the check that already catches the failure. Weigh recurring CI cost against the journeys and critical contracts protected. Check that removing a test preserves evidence for live risks. Lead with Result (a one-line verdict), Check (the file and line evidence behind it), and Your turn (the decision needed), linking lengthy output instead of pasting it; then return evidence-backed findings with category, file and line evidence, concrete impact, supported-contract assumption, and the smallest maintainable correction. Do not modify the author worktree, approve, merge, or publish comments without explicit authorization.`;
  if (reviewer === "claude") {
    return `${task} As Claude Opus 5.6, evaluate any new or materially changed product, UX, interaction, visual, architecture, API, or data-model design.`;
  }
  return `${task} Review implementation fidelity against approved design, but do not make final judgments on unresolved product, UX, interaction, visual, architecture, API, or data-model design; flag those for Claude Opus 5.6.`;
}

function managedAgentCommand(agent, prompt) {
  return launchCommand({ profile: profileForAgent(agent).id, prompt });
}

function profileLaunchCommand(options) {
  if (!options.profile) throw new Error(`--profile is required; supported: ${profileIds().join(", ")}`);
  if (!options.prompt) throw new Error("--prompt is required");
  return launchCommand({ profile: options.profile, effort: options.effort, prompt: options.prompt });
}

// Delegate callback: one `herdr agent prompt` back to the parent that asked for it.
// Design and observed behavior: docs/herdr-delegate-reporting.md.
const CALLBACK_STATUSES = ["completed", "failed", "needs-input"];
const CALLBACK_MAX_LENGTH = 2000;
const CALLBACK_ACTIVITY_TIMEOUT_MS = 10000;
const NOT_SENT = 3;
const MAYBE_SENT = 4;

// Run by the parent in its own shell. Prints the handoff block: a fresh assignment ID, and a
// callback command bound to this pane and session whose status and message come from shell
// variables, so copying it before substitution fails as a usage error instead of misparsing.
function callbackHandoff() {
  if (process.env.HERDR_ENV !== "1" || !process.env.HERDR_PANE_ID) throw new Error("callback-handoff must run inside a Herdr pane (HERDR_ENV=1 and HERDR_PANE_ID)");
  const pane = jsonCommand("herdr", ["pane", "get", process.env.HERDR_PANE_ID]).result?.pane;
  const session = pane?.agent_session;
  if (!session?.kind || !session.source || !session.value) throw new Error(`Herdr reports no agent session for pane ${process.env.HERDR_PANE_ID}; the parent must be a recognized agent`);
  const assignment = randomUUID().slice(0, 8);
  // A per-handoff delimiter, so a message line cannot close the heredoc and run as shell.
  const delimiter = `CALLBACK_${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
  const command = [
    "node", shellQuote(fileURLToPath(import.meta.url)), "callback",
    "--assignment", shellQuote(assignment),
    "--pane", shellQuote(pane.pane_id),
    "--session-kind", shellQuote(session.kind),
    "--session-source", shellQuote(session.source),
    "--session-value", shellQuote(session.value),
    "--status", '"$STATUS"',
    "--message", '"$MESSAGE"'
  ].join(" ");
  return [
    `Report back (assignment ${assignment}): when you stop, send exactly one callback to the parent that launched you.`
      + " Set STATUS to completed, failed, or needs-input, and MESSAGE to one paragraph with Result, Check, and Your turn."
      + " Put no environment values, credentials, tokens, or transcript excerpts in MESSAGE; name files and commands instead."
      + ` Use the quoted heredoc so quotes and $ stay literal, never put a line reading ${delimiter} in the message,`
      + " then run the last line unchanged:",
    "STATUS=completed",
    `MESSAGE=$(cat <<'${delimiter}'`,
    "Result: … Check: … Your turn: …",
    delimiter,
    ")",
    command,
    "Use needs-input when you need Martin's decision, then wait in your pane."
      + " Exit 0: delivered. Exit 3: not sent; you may run it once more, only after the printed cause is cleared."
      + " Exit 4: it may have been sent; do not run it again."
      + " Whatever the exit, keep your full completion block as your final message in this pane."
  ].join("\n");
}

// Run by the delegate. Verifies the parent's identity, prompts once, and notifies on failure.
function callback(options) {
  for (const name of ["assignment", "pane", "sessionKind", "sessionSource", "sessionValue", "status", "message"]) {
    if (!options[name]) throw new Error(`--${name.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)} is required`);
  }
  if (!/^[A-Za-z0-9-]{4,40}$/.test(options.assignment)) throw new Error("--assignment must be the ID from the handoff");
  if (!CALLBACK_STATUSES.includes(options.status)) throw new Error(`--status must be ${CALLBACK_STATUSES.join(", ")}`);
  const from = process.env.HERDR_PANE_ID;
  const text = `Delegate callback · assignment ${options.assignment} · ${options.status} · from pane ${from || "unidentified"} · ${options.message}`.replace(/\s+/g, " ").trim();
  if (text.length > CALLBACK_MAX_LENGTH) throw new Error(`callback is ${text.length} characters; the limit is ${CALLBACK_MAX_LENGTH}. Keep the full report in your pane and send a summary`);

  const fail = (code, reason) => {
    const recovery = from
      ? `read the full report with: herdr pane read ${from} --source recent-unwrapped --lines 200`
      : "the full report is in the delegate's own pane (HERDR_PANE_ID is unset)";
    const notice = herdrJson(["notification", "show", "Delegate callback not sent", "--body", `Assignment ${options.assignment}: ${reason}. ${recovery}`, "--sound", "request"]);
    console.error(JSON.stringify({ ok: false, sent: code === NOT_SENT ? "no" : "maybe", assignment: options.assignment, reason, recovery,
      notified: !notice.error, ...(notice.error ? { notificationError: notice.error } : {}) }));
    process.exitCode = code;
  };

  const target = herdrJson(["pane", "get", options.pane]);
  if (target.error) return fail(NOT_SENT, `parent pane ${options.pane}: ${target.error}`);
  const session = target.value.result?.pane?.agent_session;
  const expected = { kind: options.sessionKind, source: options.sessionSource, value: options.sessionValue };
  const mismatch = Object.keys(expected).filter((key) => session?.[key] !== expected[key]);
  if (mismatch.length > 0) return fail(NOT_SENT, `parent pane ${options.pane} no longer hosts the expected session (${mismatch.join(", ")} differs)`);

  const prompted = herdrJson(["agent", "prompt", options.pane, text, "--wait", "--until", "working", "--until", "blocked", "--timeout", String(CALLBACK_ACTIVITY_TIMEOUT_MS)]);
  if (prompted.error) {
    const code = ["agent_blocked", "agent_not_found"].includes(prompted.code) ? NOT_SENT : MAYBE_SENT;
    return fail(code, `herdr agent prompt: ${prompted.error}`);
  }
  console.log(JSON.stringify({ ok: true, sent: "yes", assignment: options.assignment, pane: options.pane, status: options.status }));
}

// Herdr reports server errors as JSON on stderr with exit 1; keep the code for classification.
function herdrJson(args) {
  const result = spawnSync("herdr", args, { encoding: "utf8" });
  if (result.error) return { error: result.error.message, code: "spawn_failed" };
  if (result.status !== 0) {
    const raw = (result.stderr || result.stdout).trim();
    try {
      const parsed = JSON.parse(raw).error;
      return { error: `${parsed.code}: ${parsed.message}`, code: parsed.code };
    } catch {
      return { error: raw || `exit ${result.status}`, code: "unknown" };
    }
  }
  try { return { value: JSON.parse(result.stdout) }; }
  catch { return { error: "herdr returned invalid JSON", code: "invalid_json" }; }
}

function herdrPanes() {
  const listed = jsonCommand("herdr", ["pane", "list"]);
  return listed.result?.panes ?? listed.panes ?? [];
}

function herdrTabs() {
  const listed = jsonCommand("herdr", ["tab", "list"]);
  return listed.result?.tabs ?? listed.tabs ?? [];
}

/**
 * A review is identified by the working directory of a pane, not by a label or a remembered ID, so
 * a review someone has moved is still recognised where it now sits.
 */
function findReviewPlacement(path) {
  if (process.env.HERDR_ENV !== "1") return null;
  const target = resolve(path);
  const workspaces = herdrWorkspaces();
  const panes = herdrPanes();
  const pane = panes.find((entry) => typeof entry.cwd === "string" && resolve(entry.cwd) === target);
  if (pane) {
    const workspace = workspaces.find((entry) => entry.workspace_id === pane.workspace_id);
    return {
      kind: "tab",
      paneId: pane.pane_id,
      tabId: pane.tab_id,
      workspaceId: pane.workspace_id,
      workspaceLabel: workspace?.label,
      agentStatus: pane.agent_status
    };
  }
  // A workspace created for a review before reviews moved into tabs. Recognised, never recreated.
  const dedicated = workspaces.find((entry) => workspaceIsDedicatedTo(entry, target, panes));
  if (!dedicated) return null;
  return {
    kind: "workspace",
    workspaceId: dedicated.workspace_id,
    workspaceLabel: dedicated.label,
    agentStatus: dedicated.agent_status
  };
}

/**
 * A workspace belongs to one checkout when Herdr records it as that workspace's checkout, or when
 * every pane in it sits there. Labels are never consulted: `#43` means a different issue in a
 * different repository.
 */
function workspaceIsDedicatedTo(workspace, target, panes) {
  const checkoutPath = workspace.worktree?.checkout_path;
  if (typeof checkoutPath === "string" && resolve(checkoutPath) === target) return true;
  const workspacePanes = panes.filter((pane) => pane.workspace_id === workspace.workspace_id);
  return workspacePanes.length > 0
    && workspacePanes.every((pane) => typeof pane.cwd === "string" && resolve(pane.cwd) === target);
}

/**
 * `PR #12 · Review`, and `PR #12 · Review (codex)` only when another reviewer of the same pull
 * request is already placed, so the common case stays short.
 */
function reviewTabLabel(number, reviewer, path) {
  const base = `PR #${number} · Review`;
  if (process.env.HERDR_ENV !== "1") return base;
  const siblings = dirname(resolve(path));
  const mine = resolve(path);
  const others = herdrPanes().some((pane) => {
    if (typeof pane.cwd !== "string") return false;
    const cwd = resolve(pane.cwd);
    return cwd !== mine && dirname(cwd) === siblings && basename(cwd).startsWith("review-");
  });
  return others ? `${base} (${reviewer})` : base;
}

/**
 * Host selection: an explicit workspace, else the caller's own workspace, else the repository's
 * primary workspace. Never creates a workspace; an unresolvable host is an error that names the
 * candidates.
 */
function selectReviewHost(repoRoot, requestedWorkspaceId) {
  const root = resolve(repoRoot);
  const workspaces = herdrWorkspaces();
  const candidates = workspaces.filter((workspace) => {
    const workspaceRoot = workspace.worktree?.repo_root;
    return typeof workspaceRoot === "string" && resolve(workspaceRoot) === root;
  });

  if (requestedWorkspaceId) {
    const requested = candidates.find((workspace) => workspace.workspace_id === requestedWorkspaceId);
    if (!requested) {
      const known = workspaces.some((workspace) => workspace.workspace_id === requestedWorkspaceId);
      throw new Error(known
        ? `--workspace ${requestedWorkspaceId} does not belong to ${repoRoot}`
        : `--workspace ${requestedWorkspaceId} does not exist`);
    }
    return requested;
  }

  const current = jsonCommand("herdr", ["pane", "current"]).result?.pane;
  const callerWorkspaceId = current?.workspace_id;
  const caller = candidates.find((workspace) => workspace.workspace_id === callerWorkspaceId);
  if (caller) return caller;

  const primary = candidates.filter((workspace) => workspace.worktree?.is_linked_worktree === false);
  if (primary.length === 1) return primary[0];
  if (primary.length > 1) {
    throw new Error(`several workspaces claim ${repoRoot} as a primary checkout (${primary.map((workspace) => workspace.workspace_id).join(", ")}); pass --workspace <id>`);
  }
  if (candidates.length > 0) {
    throw new Error(`no primary workspace for ${repoRoot}; pass --workspace <id> to choose one of ${candidates.map((workspace) => `${workspace.workspace_id} (${workspace.label})`).join(", ")}`);
  }
  throw new Error(`no Herdr workspace belongs to ${repoRoot}; open the repository in Herdr or pass --workspace <id>`);
}

function placeReviewTab({ path, tabLabel, reviewer, placement, hostWorkspaceId, repoRoot, prompt, launchEnvironment }) {
  if (process.env.HERDR_ENV !== "1") {
    throw new Error("HERDR_ENV=1 is required to place a pull request review");
  }

  if (placement?.kind === "tab") {
    return {
      runtime: "herdr",
      herdrWorkspaceId: placement.workspaceId,
      herdrTabId: placement.tabId,
      herdrPaneId: placement.paneId,
      herdrTabLabel: tabLabel,
      workspaceLabel: placement.workspaceLabel,
      createdWorkspace: false,
      createdTab: false,
      agentStarted: false,
      reusedPlacement: true
    };
  }
  if (placement?.kind === "workspace") {
    return {
      runtime: "herdr",
      herdrWorkspaceId: placement.workspaceId,
      herdrTabLabel: tabLabel,
      workspaceLabel: placement.workspaceLabel,
      createdWorkspace: false,
      createdTab: false,
      agentStarted: false,
      reusedPlacement: true,
      dedicatedWorkspace: true
    };
  }

  const host = selectReviewHost(repoRoot, hostWorkspaceId);
  const created = jsonCommand("herdr", [
    "tab", "create", "--workspace", host.workspace_id, "--cwd", path, "--label", tabLabel, "--no-focus"
  ]);
  const result = created.result ?? created;
  const pane = result.root_pane;
  const paneId = pane?.pane_id;
  const tabId = result.tab?.tab_id ?? pane?.tab_id;
  if (!paneId || !tabId) throw new Error("herdr did not return tab and pane IDs for the review tab");

  const agentStarted = launchAgentInHerdrPane(paneId, reviewer, prompt, launchEnvironment);
  return {
    runtime: "herdr",
    herdrWorkspaceId: host.workspace_id,
    herdrTabId: tabId,
    herdrPaneId: paneId,
    herdrTabLabel: tabLabel,
    workspaceLabel: host.label,
    createdWorkspace: false,
    createdTab: true,
    agentStarted
  };
}

async function emit(event, message, attributes) {
  const logPath = process.env.FLIGHTDECK_TELEMETRY_FILE;
  if (!logPath) return;
  const payload = {
    schemaVersion: 1,
    ts: new Date().toISOString(),
    service: "hub-agent",
    event,
    level: "info",
    message,
    resource: { serviceName: "hub-agent", serviceInstanceId: `github-work:${hostname()}`, hostName: hostname() },
    attributes: { ...attributes, eventId: randomUUID(), environmentType: "local", machineId: hostname() }
  };
  try {
    await mkdir(dirname(logPath), { recursive: true });
    await appendFile(logPath, `${JSON.stringify(payload)}\n`, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`warning: failed to emit ${event} telemetry: ${message}`);
  }
}

function worktreeEntries(repoRoot) {
  const text = command("git", ["-C", repoRoot, "worktree", "list", "--porcelain"]).stdout;
  const entries = [];
  let current;
  for (const line of text.split("\n")) {
    if (line.startsWith("worktree ")) {
      if (current) entries.push(current);
      current = { path: line.slice(9), branch: null, head: null, detached: false };
    } else if (current && line.startsWith("HEAD ")) current.head = line.slice(5);
    else if (current && line.startsWith("branch ")) current.branch = line.slice(7);
    else if (current && line === "detached") current.detached = true;
  }
  if (current) entries.push(current);
  return entries;
}

function branchExists(repoRoot, branch) {
  return command("git", ["-C", repoRoot, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { allowFailure: true }).status === 0;
}

function verifyTools(agent, requiresHerdr) {
  if (!AGENTS.has(agent)) throw new Error("agent must be pi, claude, codex, or none");
  if (requiresHerdr && process.env.HERDR_ENV !== "1") {
    throw new Error("HERDR_ENV=1 is required for managed agents; use start-issue --agent none to create a worktree without Herdr");
  }
  run("gh", ["auth", "status"], { capture: true });
  run("git", ["--version"], { capture: true });
  if (process.env.HERDR_ENV === "1") run("herdr", ["pane", "list"], { capture: true });
}

function allowedOptions(command) {
  switch (command) {
    case "start-issue": return new Map([["agent", "value"], ["branch", "value"], ["allow-closed", "boolean"]]);
    case "review-pr": return new Map([["reviewer", "value"], ["workspace", "value"], ["allow-closed", "boolean"]]);
    case "finish-issue": return new Map([["delete-branch", "boolean"]]);
    case "launch-command": return new Map([["profile", "value"], ["effort", "value"], ["prompt", "value"]]);
    case "callback": return new Map([["assignment", "value"], ["pane", "value"], ["session-kind", "value"], ["session-source", "value"], ["session-value", "value"], ["status", "value"], ["message", "value"]]);
    case "callback-handoff":
    case "cleanup-pr":
    case "status":
    case "profiles":
    case "help":
    case undefined: return new Map();
    default: return new Map();
  }
}

function parseOptions(args, allowed) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith("--") || arg.includes("=")) throw new Error(`unexpected argument: ${arg}`);
    const rawKey = arg.slice(2);
    const kind = allowed.get(rawKey);
    if (!kind) throw new Error(`unknown option for this command: ${arg}`);
    const key = rawKey.replace(/-([a-z])/g, (_, char) => char.toUpperCase());
    if (kind === "boolean") options[key] = true;
    else {
      const value = args[++i];
      if (!value || value.startsWith("--")) throw new Error(`${arg} requires a value`);
      options[key] = value;
    }
  }
  return options;
}

export function flightdeckLaunchEnvironment(context) {
  const names = {
    workId: "FLIGHTDECK_WORK_ID",
    projectSlug: "FLIGHTDECK_PROJECT_SLUG",
    repoRoot: "FLIGHTDECK_REPO_ROOT",
    repository: "FLIGHTDECK_REPOSITORY",
    worktreePath: "FLIGHTDECK_WORKTREE_PATH",
    role: "FLIGHTDECK_ROLE",
    reviewer: "FLIGHTDECK_REVIEWER",
    runtime: "FLIGHTDECK_RUNTIME",
    workspaceLabel: "FLIGHTDECK_WORKSPACE_LABEL",
    branch: "FLIGHTDECK_BRANCH"
  };
  return Object.fromEntries(
    Object.entries(names)
      .map(([key, name]) => [name, context[key]])
      .filter(([, value]) => typeof value === "string" && value.length > 0)
  );
}

function worktreeRoot() {
  return process.env.GITHUB_WORKTREE_ROOT || join(homedir(), ".local", "share", "agent-worktrees");
}

function command(program, args, options = {}) {
  const result = spawnSync(program, args, { encoding: "utf8", stdio: options.capture ? "pipe" : ["ignore", "pipe", "pipe"] });
  if (result.error) throw new Error(`${program}: ${result.error.message}`);
  if (result.status !== 0 && !options.allowFailure) throw new Error(`${program} ${args.join(" ")} failed: ${(result.stderr || result.stdout).trim()}`);
  return result;
}

function run(program, args, options) {
  return command(program, args, options);
}

function jsonCommand(program, args) {
  const result = command(program, args, { capture: true });
  try { return JSON.parse(result.stdout); }
  catch { throw new Error(`${program} returned invalid JSON`); }
}

function slugify(value) {
  return value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "work";
}

function truncate(value, length) {
  return value.length <= length ? value : `${value.slice(0, length - 1)}…`;
}

function requireId(command, id) {
  if (!id || !/^\d+$/.test(id)) throw new Error(`${command} requires a numeric issue or PR number`);
}

function output(value) {
  console.log(JSON.stringify(value, null, 2));
}

function printHelp(code) {
  console.log(`github-work — isolated GitHub issue and PR work in Herdr\n\nUsage:\n  github-work start-issue <number> [--agent claude|codex|pi|none]   (default: ${DEFAULT_ISSUE_AGENT})\n  github-work review-pr <number> [--reviewer claude|codex|pi] [--workspace <id>]\n                                                                  (default reviewer: ${DEFAULT_REVIEWER}; default host: this workspace, else the primary one)\n  github-work status\n  github-work finish-issue <number> [--delete-branch]\n  github-work cleanup-pr <number>\n  github-work profiles\n  github-work launch-command --profile <id> [--effort <level>] --prompt <text>\n  github-work callback-handoff                                    (parent: print the Report back block)\n  github-work callback --assignment <id> --pane <id> --session-kind <k> --session-source <s> --session-value <v>\n                       --status completed|failed|needs-input --message <text>   (delegate)\n\nLaunch profiles (docs/agent-launch-profiles.md):\n  ${profileIds().join(", ")}\n\nEnvironment:\n  GITHUB_WORKTREE_ROOT       default: ~/.local/share/agent-worktrees\n  GITHUB_WORK_REMOTE         default: origin\n  FLIGHTDECK_TELEMETRY_FILE  optional Flightdeck-compatible JSONL sink\n`);
  process.exitCode = code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}

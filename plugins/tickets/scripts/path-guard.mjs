#!/usr/bin/env node
// PreToolUse guard for Write/Edit/MultiEdit/NotebookEdit (tickets plugin).
// 1. The ticket-api-collection subagent may write only inside the runs folder (handoffDir).
// 2. Parallel tickets: when this checkout is claimed by a live ticket run (state.mjs claim), nobody
//    in this session (main or subagent) may edit files inside ANOTHER worktree of the same
//    repository — the main checkout or another ticket's worktree. Paths outside the repo's
//    worktrees are untouched.
// Bash writes (cp, redirects) are not covered; this is a second layer, like Claude Code's own
// worktree isolation.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { handoffRoot, runForCheckout } from "./scope.mjs";

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}

const deny = (reason) => {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: `tickets path-guard: ${reason}`,
      },
    }),
  );
  process.exit(0);
};

const raw = String(
  input?.tool_input?.file_path ?? input?.tool_input?.notebook_path ?? "",
);
if (!raw) process.exit(0);
const cwd = String(input?.cwd ?? process.cwd());
const target = resolve(cwd, raw);
const runs = resolve(handoffRoot(cwd)) + sep;

if (
  /ticket-api-collection/.test(String(input?.agent_type ?? "")) &&
  !target.startsWith(runs)
)
  deny(`ticket-api-collection may only write under ${runs}, not ${target}.`);

try {
  const run = runForCheckout(cwd);
  if (!run) process.exit(0);
  const git = (...a) =>
    execFileSync("git", ["-C", cwd, ...a], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  const top = git("rev-parse", "--show-toplevel");
  const trees = git("worktree", "list", "--porcelain")
    .split("\n")
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice(9));
  // The worktree that contains the target = the longest matching path prefix.
  const owner = trees
    .filter((t) => target === t || target.startsWith(t + sep))
    .sort((a, b) => b.length - a.length)[0];
  if (owner && owner !== top)
    deny(
      `this session runs ${run.key} in ${top}; ${target} belongs to another worktree (${owner}). Edit it from that ticket's own session.`,
    );
} catch {
  /* not a git checkout: nothing to guard */
}
process.exit(0);

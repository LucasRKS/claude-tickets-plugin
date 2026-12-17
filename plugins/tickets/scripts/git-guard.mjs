#!/usr/bin/env node
// PreToolUse guard for the Bash tool (tickets plugin).
// Applies only inside a ticket run (a tickets:ticket-* subagent, or a checkout claimed by a live
// run): see scope.mjs.
//
// Everywhere (main session and subagents):
//   deny  - git commit carrying "Co-Authored-By" or "Generated with" (no attribution trailers)
//   deny  - git commit --author, git config user.name/user.email writes, --no-verify
//   deny  - git add -A / --all / . (stage the ticket's files explicitly)
// Inside the tickets subagents:
//   deny  - every git command that writes (commit, push, add, reset, checkout, ...) and every
//           gh command except read-only views
// In the main session:
//   deny  - force push (--force, -f, --force-with-lease, +refspec), --mirror/--delete, pushing to
//           a protected branch (git.protectedBranches), gh pr merge (merging stays yours)
//   allow - git commit, git push of the current branch, gh pr create, while the ticket's one-yes
//           ship approval is valid (state.mjs ship --approve; same branch, not expired, no PR yet)
//   ask   - the same commands without that approval, and gh pr/issue edits, comments, closes,
//           reviews and releases, so each one needs your approval at that moment.
//
// The parser is a best-effort split on shell separators; it is a second layer, not a sandbox.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { loadConfig } from "./config.mjs";
import { TICKET_AGENT, inTicketScope, shipApprovalFor } from "./scope.mjs";

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0); // not our business if the payload is unreadable
}

// Only inside a ticket run (see scope.mjs); elsewhere Claude Code's own rules decide.
if (!inTicketScope(input)) process.exit(0);
const command = String(input?.tool_input?.command ?? "");
const hookCwd = String(input?.cwd ?? process.cwd());
const CFG = loadConfig(hookCwd).config;
const PROTECTED = (CFG.git?.protectedBranches ?? ["main", "master"]).map((b) =>
  b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
);
const PROTECTED_RE = new RegExp(`^(refs/heads/)?(${PROTECTED.join("|")})$`);

function currentBranch(cwd) {
  try {
    return execFileSync("git", ["-C", cwd, "branch", "--show-current"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}
const shipApproval = (cwd) => shipApprovalFor(cwd, currentBranch(cwd));

const agentType = String(input?.agent_type ?? "");
const inTicketAgent = TICKET_AGENT.test(agentType);

function out(decision, reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        permissionDecisionReason: `tickets git-guard: ${reason}`,
      },
    }),
  );
  process.exit(0);
}

// --- whole-command checks (message text may span heredocs / -F files) -----------------------
const mentionsCommit = /\bgit\b[^\n;&|]*\bcommit\b/.test(command);
if (mentionsCommit && /co-authored-by|generated with/i.test(command)) {
  out(
    "deny",
    "commit message contains an attribution line (Co-Authored-By / Generated with). Remove it.",
  );
}

// --- per-segment checks ------------------------------------------------------------------------
const segments = command
  .split(/\n|;|&&|\|\||\||\$\(|`/)
  .map((s) => s.trim())
  .filter(Boolean);

const GIT_WRITE = new Set([
  "commit",
  "push",
  "add",
  "rm",
  "mv",
  "reset",
  "restore",
  "checkout",
  "switch",
  "stash",
  "rebase",
  "merge",
  "cherry-pick",
  "revert",
  "tag",
  "clean",
  "apply",
  "am",
  "config",
  "update-ref",
  "update-index",
  "worktree",
  "notes",
  "pull",
  "commit-tree",
  "replace",
  "filter-branch",
  "gc",
  "prune",
  "remote",
  "submodule",
  "init",
  "clone",
  "branch",
]);
const STASH_READ = new Set(["list", "show"]);
const GH_READ = [
  /^pr\s+(view|list|diff|checks|status)\b/,
  /^issue\s+(view|list|status)\b/,
  /^run\s+(view|list)\b/,
  /^repo\s+view\b/,
];
const GH_DENY = /^pr\s+merge\b/;
const GH_ASK =
  /^(pr\s+(create|merge|edit|comment|close|review|ready|reopen)|issue\s+(create|edit|comment|close|reopen|delete|transfer|lock|pin)|release|api\b)/;

function tokens(seg) {
  return seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
}

function parseGit(toks, i) {
  // skip global options: -C <path>, -c <k=v>, --git-dir=..., --no-pager, etc.
  let j = i + 1;
  while (j < toks.length && toks[j].startsWith("-")) {
    if (toks[j] === "-C" || toks[j] === "-c") j += 2;
    else j += 1;
  }
  return { sub: toks[j], rest: toks.slice(j + 1) };
}

for (const seg of segments) {
  const toks = tokens(seg);
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i].replace(/["']/g, "").replace(/^.*\//, ""); // /usr/bin/git -> git
    if (t === "git") {
      const { sub, rest } = parseGit(toks, i);
      if (!sub) continue;
      const restStr = rest.join(" ");

      if (sub === "commit" && /(^|\s)--author(=|\s|$)/.test(restStr)) {
        out(
          "deny",
          "git commit --author is not allowed; commits use the configured user only.",
        );
      }
      if (
        /(^|\s)--no-verify(\s|$)/.test(restStr) ||
        (sub === "commit" && /(^|\s)-n(\s|$)/.test(restStr))
      ) {
        out("deny", "--no-verify bypasses the repo hooks; not allowed.");
      }
      if (
        sub === "config" &&
        /\buser\.(name|email)\b/.test(restStr) &&
        !/--get\b|--list\b|^-l\b/.test(restStr)
      ) {
        const valueGiven = rest.filter((r) => !r.startsWith("-")).length >= 2;
        if (valueGiven)
          out("deny", "changing git user.name/user.email is not allowed.");
      }
      if (
        sub === "add" &&
        rest.some((r) => r === "-A" || r === "--all" || r === "." || r === ":/")
      ) {
        out(
          "deny",
          "git add -A / --all / . is not allowed; stage the ticket files by path.",
        );
      }

      if (inTicketAgent) {
        let writes = GIT_WRITE.has(sub);
        if (sub === "stash" && STASH_READ.has(rest[0])) writes = false;
        if (
          sub === "branch" &&
          rest.every((r) =>
            /^(-a|-r|-v|-vv|--list|--show-current|--all|--remotes|--contains|--merged|--no-merged)$/.test(
              r,
            ),
          )
        )
          writes = false;
        if (
          sub === "remote" &&
          (rest.length === 0 ||
            rest[0] === "-v" ||
            rest[0] === "show" ||
            rest[0] === "get-url")
        )
          writes = false;
        if (
          sub === "config" &&
          rest.some((r) => r === "--get" || r === "--list" || r === "-l")
        )
          writes = false;
        if (writes) {
          out(
            "deny",
            `subagent ${agentType} may not run "git ${sub}". Only the orchestrator runs git writes, with explicit user approval.`,
          );
        }
      } else if (sub === "commit" || sub === "push") {
        const cIdx = toks.indexOf("-C", i);
        const cwd =
          cIdx > i && cIdx < i + 4
            ? toks[cIdx + 1].replace(/^["']|["']$/g, "")
            : hookCwd;
        if (sub === "push") {
          if (
            rest.some(
              (r) =>
                /^(-f|--force|--force-with-lease(=.*)?|--force-if-includes|--mirror|--delete|-d|--prune)$/.test(
                  r,
                ) ||
                /^\+/.test(r) ||
                /^:/.test(r),
            )
          )
            out(
              "deny",
              "force/delete/mirror pushes are not allowed from the ticket loop.",
            );
          if (rest.some((r) => PROTECTED_RE.test(r.replace(/^.*:/, ""))))
            out(
              "deny",
              "pushing to a protected branch is not allowed; push the ticket branch and open a PR.",
            );
        }
        const ok = shipApproval(cwd);
        if (ok) {
          if (sub === "push") {
            const refs = rest.filter(
              (r) => !r.startsWith("-") && r !== (CFG.git?.remote || "origin"),
            );
            const other = refs.filter(
              (r) =>
                r !== ok.branch && r !== "HEAD" && r !== `HEAD:${ok.branch}`,
            );
            if (other.length)
              out(
                "ask",
                `push target ${other.join(" ")} is not the approved branch ${ok.branch}.`,
              );
          }
          out(
            "allow",
            `${ok.key}: covered by your ship approval for ${ok.branch}.`,
          );
        }
        out(
          "ask",
          `"git ${sub}" requires your explicit approval for this ticket, right now.`,
        );
      }
    }

    if (t === "gh" || t === "ghf.mjs" || t === "ghf") {
      const ghRest = toks.slice(i + 1).join(" ");
      if (inTicketAgent) {
        if (!GH_READ.some((re) => re.test(ghRest))) {
          out(
            "deny",
            `subagent ${agentType} may only run read-only gh commands.`,
          );
        }
      } else if (GH_DENY.test(ghRest)) {
        out(
          "deny",
          "merging a PR stays with you; the ticket loop never merges.",
        );
      } else if (/^pr\s+create\b/.test(ghRest) && shipApproval(hookCwd)) {
        out(
          "allow",
          "gh pr create is covered by your ship approval for this branch.",
        );
      } else if (
        GH_ASK.test(ghRest) &&
        !GH_READ.some((re) => re.test(ghRest))
      ) {
        out(
          "ask",
          `"gh ${ghRest.split(/\s+/).slice(0, 2).join(" ")}" may publish; it requires your explicit approval.`,
        );
      }
    }
  }
}

process.exit(0);

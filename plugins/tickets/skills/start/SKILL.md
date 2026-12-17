---
name: start
description: Start a ticket in parallel with others — creates a dedicated git worktree and branch from the base branch for one ticket, prepares it (gitignored local files, setup commands) and opens a new Claude session there running /tickets:orchestrate. Run only when the user types /tickets:start.
argument-hint: "<ticket link | KEY> [more...]"
model: sonnet
disable-model-invocation: true
---

# Start a ticket in its own worktree and session

One ticket = one worktree = one branch = one Claude session. That is what lets several tickets run
at once: each session has its own working tree, so diff hashes, builds and git never collide. The
dashboard (`paths.dashboard` from `context.mjs`) shows them all. Answer in the user's language
(`language` from `context.mjs`). Input: `$ARGUMENTS` (one or more links or keys; do each in turn).

```bash
P="${CLAUDE_PLUGIN_ROOT}/scripts"
```

1. **Context, once for all tickets:** `node $P/context.mjs --gh` — config (`CFG`), main checkout,
   live runs, GitHub access.
2. For each ticket:
   1. **Key** — as in the orchestrate skill's intake for `CFG.ticketSource.type` (a key matching
      `CFG.ticketSource.keyPattern`, `<keyPrefix>-<n>` for a GitHub issue). A link to another site
      than the configured one → refuse and ask for the right link.
   2. **Already running?** A run for the key in `liveRuns` with `live: true` and a worktree that
      still exists is live in another session: tell the user where, and skip this ticket.
   3. **Title for the branch** — read the ticket, read-only, from its source (summary and type).
      Branch: `CFG.git.branchPrefix.bug` for a bug, else `CFG.git.branchPrefix.feature`, then
      `<KEY>-<slug>`; slug = 3–5 lowercase ASCII words from the summary, hyphenated. Source
      unreachable or a pasted ticket → ask the user for the slug.
   4. **Worktree.** Main checkout = `dirname "$(git rev-parse --path-format=absolute --git-common-dir)"`.
      Path = `CFG.worktree.pathTemplate` with `{repo}` = the main checkout's folder name and
      `{key}` = the key, relative to the main checkout.
      - `git -C <main> fetch <CFG.git.remote> <CFG.git.baseBranch>` (on failure say why and stop).
      - Path exists and is a worktree on a branch with the key → reuse it, say so.
      - Branch exists locally → `git -C <main> worktree add <path> <branch>`.
      - Otherwise → `git -C <main> worktree add -b <branch> <path> <remote>/<baseBranch>`.
        Never touch another worktree, never delete one, never run `git worktree remove/prune`.
   5. **Prepare it**, in the background: `cd <path> && node $P/worktree-setup.mjs --run` (copies
      the gitignored files in `CFG.worktree.copyIgnored` from the main checkout without printing
      them, then runs `CFG.worktree.setupCommands`). Report its summary when it finishes.
   6. **Open the session.** If the app offers a tool that starts a new Claude Code session in a
      given folder (load it with ToolSearch, e.g. `start_session`), start one there with
      `/tickets:orchestrate <ticket link or key>` as its prompt — but only after step 4 finished.
      Otherwise give the user the command, in its own `bash` block:
      `cd <path> && claude "/tickets:orchestrate <ticket link or key>"`.

End with a table: ticket, branch, worktree path, setup result, session (link or command). Remind the
user once: each session asks its own grilling questions; the dashboard shows which one is waiting
on them; `/tickets:prs` checks the PRs later.

Rules: no commits or pushes here; the tracker is read-only here; never edit or print env files; no
attribution anywhere.

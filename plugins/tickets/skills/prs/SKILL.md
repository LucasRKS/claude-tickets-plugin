---
name: prs
description: Check your open pull requests on GitHub for this repository — CI checks, review state, conflicts, new review comments — mapped to their ticket runs, and say what each one needs next. Read-only. Run only when the user types /tickets:prs.
argument-hint: "[KEY | PR number]  (empty = all my open PRs)"
model: sonnet
disable-model-invocation: true
---

# Check my PRs

Read-only. Answer in the user's language (`language` from `context.mjs`). Input: `$ARGUMENTS`.

```bash
P="${CLAUDE_PLUGIN_ROOT}/scripts"
GHF="node $P/ghf.mjs"   # gh with the account and repo from the tickets config
```

1. `node $P/context.mjs --gh` (its `github` block, plus the live runs to map PRs to tickets). If
   `signedIn` or `repoAccess` is false, tell the user exactly what is missing (`git.github` in the
   tickets config; `gh auth login` for that account) and stop.
2. List: `$GHF pr list --author @me --state open --json number,title,headRefName,url,isDraft,reviewDecision,mergeable,mergeStateStatus,updatedAt,statusCheckRollup`
   (with a key or number, narrow to it; `--state all` when the user names a merged one).
3. Per PR: ticket key from the title or branch (`CFG.ticketSource.keyPattern`); checks summarised
   as passed / failed / pending from `statusCheckRollup` (name the failed ones); review decision;
   `mergeable` / `mergeStateStatus`. For PRs with `CHANGES_REQUESTED` or new comments:
   `$GHF pr view <n> --comments --json reviews,comments` and summarise each unresolved point in one
   line (by role, not by name).
4. For a failed check, `$GHF run view <run-id> --log-failed` (from the check's link) and give the
   first real error line and the likely cause.
5. Table: PR, ticket, checks, review, conflicts, next step. Next step is one of: wait for CI; fix
   the failing check (offer to `--resume` the ticket run); answer review comments; resolve
   conflicts on that branch in its own session; ready to merge (merging is the user's).
6. When the ticket has a run, `node $P/state.mjs event <KEY> "PR check: <one-line status>"`.

Never comment, approve, merge, close, edit or re-run anything on GitHub from this command.

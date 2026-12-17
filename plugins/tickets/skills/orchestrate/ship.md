# Ship step (read from SKILL.md step 8)

1. **GitHub ready?** `$GHF --check`. If `signedIn`, `repoAccess` or `canPush` is false, tell the
   user what is missing (`git.github` in the tickets config; `gh auth login` for that account) and
   stop at a gate; the change stays uncommitted and `--resume` continues here.
2. **Prepare, do not run yet.**
   - Files: the ticket's changed and new files (`git status --porcelain`), each by path. Leave out
     anything that is not the ticket's (say which) and anything matching `.env*` or another secret.
   - Commit message in `$HANDOFF/6_commit.md`: subject = the PR title, a blank line, 2–5 lines of
     what changed. No attribution, no AI mention. Secret-scan it when `CFG.secretScan.command` is set.
   - Branch: current branch; it must carry the key and must not be protected.
   - PR body: `4_pr.md` without its first (title) line, written to `$HANDOFF/4_pr_body.md`;
     secret-scan it when configured.
   - Dependency (only when `1_brief.md` has `Depends on: <DEP> — PR #<n>, branch <head>`):
     `git fetch <remote> <base> <head>`, then `$GHF pr view <n> --json state`. Merged → the new base
     is `<remote>/<base>`; still open → `<remote>/<head>`. If `git merge-base --is-ancestor <new base> HEAD`
     fails, run `git rebase --autostash <new base>` (it asks for approval), re-run the verification,
     and say so in the ship message. A dependency PR closed without merging → stop and ask.
3. **The one question.** `$S gate <KEY> ship "Commit, push and open the PR?"` and show, in the
   user's language, in one message: branch → `CFG.git.baseBranch`, the file list, the commit
   message, the PR title and body, and what happens on yes (commit, `git push -u <remote> <branch>`,
   PR to the base branch, assigned to the `ghf` account; and the tracker move to
   `CFG.tracker.transitions.prOpened` when that is set and tracker writes are `"ask"`). End the turn
   and wait.
4. **On an explicit yes** (only the user's own words; anything else, even "ok go" to something
   earlier, is not this approval): `$S gate <KEY> --clear`, `$S ship <KEY> --approve`, then:
   1. `git add <each file>`; `git status --porcelain` — only those files staged.
   2. `git commit -F $HANDOFF/6_commit.md`. Configured `user.name`/`user.email`; never `--author`,
      never `--no-verify`.
   3. `git log -1 --format='%an <%ae>%n%n%B'` — author is the user, no attribution trailer. If
      wrong, stop before pushing and tell the user.
   4. `git push -u <remote> <branch>` (on a network error say so and stop).
   5. `$GHF pr create --base <CFG.git.baseBranch> --head <branch> --assignee @me --title "<title>" --body-file $HANDOFF/4_pr_body.md`.
      Capture the URL, `$S ship <KEY> --pr <url>`.
   6. Tracker move to `CFG.tracker.transitions.prOpened` only when set and allowed (tracker hard
      rule; Claude Code asks once more), then `$S tracker <KEY> "<status>"`.
   7. `$GHF pr checks <url>` once, to report the first state; later checks are `/tickets:prs`.
   8. `$S event` each step with its real result, `$S phase <KEY> done`, then step 9.
      If a step fails, stop there, report it, and do not retry a push or PR blindly;
      `$S ship <KEY> --revoke` if the user wants to stop.
5. **No, or changes requested** → adjust (commit message, PR text, file list) and ask again with a
   new gate. Never commit part of it as a compromise.

Follow-ups after the PR (review comments, CI fixes, conflicts) are new work: each push needs a new
`ship` yes for that push.

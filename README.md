# tickets — a Claude Code plugin that takes one ticket to a reviewed PR

`tickets` turns one ticket (Jira, GitHub Issues, Linear, or text you paste) into a pull request,
with you approving every step that matters. Your main Claude Code session acts as an orchestrator:
it reads the ticket, explains it to you in your language, works out what is unclear, grills you on
what only you can decide, writes a plan that an independent agent validates, then runs
implementer → independent reviewer rounds until the reviewer approves. It ends with **one**
approval from you to commit, push and open the PR. Nothing is committed or pushed before that yes.

- [Install](#install)
- [Quick start](#quick-start)
- [Commands](#commands)
- [The loop, phase by phase](#the-loop-phase-by-phase)
- [Configuration](#configuration)
- [Agents](#agents)
- [Guardrails and trust model](#guardrails-and-trust-model)
- [Run state, files and the dashboard](#run-state-files-and-the-dashboard)
- [Several tickets at once](#several-tickets-at-once)
- [Language](#language)
- [Limits](#limits)
- [Development](#development)

---

## Install

Prerequisites: Claude Code (CLI or desktop app), Node 20+ and git. For GitHub steps (`/tickets:prs`,
opening the PR, GitHub Issues as a source) the `gh` CLI signed in. For Jira or Linear tickets, the
matching MCP server connected in Claude Code (otherwise paste the ticket).

```bash
claude plugin marketplace add <owner>/claude-tickets-plugin
```

```bash
claude plugin install tickets@claude-tickets
```

Replace `<owner>` with the GitHub account that hosts this repository, or add a local clone instead:
`claude plugin marketplace add /path/to/claude-tickets-plugin`. Plugins load at session start, so
open a new Claude Code session afterwards.

Optional:

- A status line that shows the ticket, phase and whether a run waits on you. In
  `~/.claude/settings.json` (use the absolute path of the installed plugin, under
  `~/.claude/plugins/cache/claude-tickets/tickets/<version>/`, or of your clone):
  ```json
  "statusLine": { "type": "command", "command": "node \"<plugin>/scripts/statusline.mjs\"", "padding": 0 }
  ```
- A watchdog that flags runs with no heartbeat: `node <plugin>/scripts/watch.mjs --install`
  (macOS LaunchAgent; elsewhere run `node <plugin>/scripts/watch.mjs` from cron every few minutes).

## Quick start

1. Create `~/.claude/tickets/config.json` (see [Configuration](#configuration); the files in
   [`examples/`](examples/) are a starting point). With no config the plugin still works: tickets
   are pasted, and the implementer finds your project's checks itself.
2. In a repository, on a branch for the ticket (or let `/tickets:start` create a worktree):

```text
/tickets:start PROJ-123          # new worktree + branch from the base branch, then a session there
/tickets:orchestrate PROJ-123    # or run the loop in the current checkout
/tickets:orchestrate             # then paste the ticket text when asked
```

## Commands

All are user-invoked only (`disable-model-invocation: true`): Claude never starts them on its own.

| Command                               | What it does                                                                                                                                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/tickets:start <ticket…>`            | For each ticket: a worktree (`worktree.pathTemplate`), a branch from the base branch, gitignored local files copied from the main checkout, setup commands, then a session there running the loop. |
| `/tickets:orchestrate <ticket>`       | The loop, in the current checkout.                                                                                                                                                                 |
| `/tickets:orchestrate --resume <KEY>` | Continue a run from its saved state (new session, after a crash, after someone answered a question).                                                                                               |
| `/tickets:orchestrate --status`       | List runs and the dashboard path.                                                                                                                                                                  |
| `/tickets:prs [KEY or PR#]`           | Read-only: your open PRs — CI checks, review state, conflicts, new comments — and the next step for each.                                                                                          |

## The loop, phase by phase

```
intake ─ translate ─ explain ─ knowledge ─ triage ─ grill ─ plan ─ plan-validate
   ─ implement ─ review ⇄ fix ─ api-collection ─ pr ─ ship ─ done
```

| #   | Phase          | Who                                        | Output (in the run's folder)                             | Stops for you when                              |
| --- | -------------- | ------------------------------------------ | -------------------------------------------------------- | ----------------------------------------------- |
| 1   | intake         | orchestrator                               | `1_brief.md` (source link, ticket text after a PII pass) | the ticket cannot be fetched (paste it instead) |
|     | translate      | `ticket-translator` (Haiku)                | translation + glossary in `1_brief.md`                   | —                                               |
|     | explain        | `ticket-explainer` (Sonnet)                | `1a_explanation.md`, in your language                    | —                                               |
| 1b  | knowledge      | orchestrator (only with `knowledgeMcp`)    | event                                                    | a required knowledge MCP is unreachable         |
| 2a  | dependencies   | orchestrator                               | decision / note                                          | a dependency ticket is not ready                |
| 2   | triage         | orchestrator + `ticket-researcher` (Opus)  | `questions.md`, `1e_answers.md`, `questions_external.md` | you confirm the researched answers              |
|     | grill          | orchestrator                               | `decisions.md`                                           | one question at a time                          |
| 3   | plan           | orchestrator                               | `1b_plan.md`                                             | —                                               |
| 3b  | plan-validate  | `ticket-plan-validator` (Opus)             | `1c_plan_review.md`, `1d_tracker_notes.md`               | you approve the plan                            |
| 4   | implement      | `ticket-implementer` (Sonnet)              | code + `2_implementation.md`                             | —                                               |
| 5   | review         | `ticket-reviewer` (Opus)                   | `3_review.md`, `rounds.md`                               | —                                               |
| 6   | fix            | same implementer (SendMessage)             | round N                                                  | a guardrail fires                               |
| 7   | api-collection | `ticket-api-collection` (Sonnet), back-end | `5_api/*.json` (Postman v2.1)                            | —                                               |
|     | pr             | `ticket-pr-writer` (Sonnet)                | `4_pr.md`                                                | —                                               |
| 8   | ship           | orchestrator                               | commit, push, PR                                         | **one yes** for commit + push + PR              |
| 9   | learnings      | orchestrator                               | your `learnings.md`                                      | you approve each learning                       |

Details worth knowing before your first run:

- **Readiness is binding.** The grilling exists to answer two questions before any code is written:
  _is the ticket ready to be coded?_ and _will every acceptance criterion be done by the plan?_ The
  plan validator answers both independently (`READY_TO_CODE`, `ALL_ACS_BY_PLAN`); with a `NO`, the
  plan is not presented as ready — the gap is fixed, or you decide explicitly and the decision is
  recorded.
- **Question triage.** Every open question gets exactly one class (`config/question-triage.md`):
  `claude` (answerable from the repo, its docs or the knowledge MCP, with evidence — the researcher
  answers it and you confirm), `you` (an engineering call — asked in the grilling, one at a time),
  `external` (only the product owner, client or another team knows — written to
  `questions_external.md` for you to take to them).
- **Fix-loop guardrails** (`scripts/guardrails.mjs`, deterministic): at most 3 fix rounds; stop on
  (a) the same findings twice, (b) the same failing-verification signature twice, (c) no change in
  the diff hash, (d) oscillation (resolved findings coming back); plus (e) the same tool call
  failing twice, owned by the orchestrator. A round runs only when it carries new information. When
  a guardrail fires you get the evidence and the ways out; there is no silent extra round. The plan
  loop has its own cap (2 revisions, or the same gaps twice).
- **Reviewer independence.** The reviewer gets the ticket, the criteria, the excluded criteria (as
  a fact) and the path to the implementer's report — never the implementer's or orchestrator's
  opinion. Finding ids are stable across rounds so repetition is detectable.
- **PR text.** Key in the title (your `prTitleFormat`), one linked-issue line, no AI attribution,
  no "not verified" section (what was not verified is told to you in the session, not written in
  the PR).

## Configuration

One JSON file, deep-merged in this order (later wins):

1. `plugins/tickets/config/defaults.json` — shipped defaults.
2. `$TICKETS_HOME/config.json` — yours (`TICKETS_HOME` defaults to `~/.claude/tickets`).
3. `<repo>/.claude/tickets.json` — optional per-repository overrides (all keys except `handoffDir`).

`node <plugin>/scripts/context.mjs` prints the merged result, the files it came from, and any
parse errors. Keys starting with `_` are ignored, so `"_comment"` works for notes.

| Key                                                   | Default                                         | Meaning                                                                                                                                                       |
| ----------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `handoffDir`                                          | `$TICKETS_HOME/runs`                            | Where run state and handoff files live (outside every repo).                                                                                                  |
| `language`                                            | `""`                                            | The language the loop talks to you in. Empty → `TICKETS_LANGUAGE`, then Claude Code's `language` setting, then English.                                       |
| `artifactLanguage`                                    | `English`                                       | Language of code, comments, commits and PR text. Tickets in another language are translated to it.                                                            |
| `keepSourceTermsVerbatim`                             | `true`                                          | Keep domain terms, screen names and UI text from the ticket verbatim (with a gloss) instead of translating them.                                              |
| `ticketSource.type`                                   | `text`                                          | `jira`, `github`, `linear` or `text` (pasted).                                                                                                                |
| `ticketSource.keyPattern`                             | `[A-Z][A-Z0-9]+-\d+`                            | Regex for ticket keys in links, branches and PR titles.                                                                                                       |
| `ticketSource.urlTemplate`                            | `""`                                            | Link to a ticket, with `{key}` / `{number}`. Derived from the Jira site or GitHub repo when empty.                                                            |
| `ticketSource.jira.site` / `.mcpServer`               | `""`                                            | Your Atlassian site (`example.atlassian.net`) and the MCP server name to use. Links to other sites are refused.                                               |
| `ticketSource.github.repo` / `.keyPrefix`             | `""` / `GH`                                     | Issues repo (empty = this checkout's) and the key prefix (`GH-42`).                                                                                           |
| `ticketSource.linear.mcpServer`                       | `linear`                                        | Linear MCP server name.                                                                                                                                       |
| `tracker.writes`                                      | `off`                                           | `off`: the tracker is read-only (writes are denied by a hook). `ask`: comments and status moves are offered, and each one is still a permission prompt.       |
| `tracker.mcpServerPattern`                            | `atlassian\|jira\|linear\|github`               | Which MCP servers count as the tracker for that hook.                                                                                                         |
| `tracker.transitions.planApproved` / `.prOpened`      | `""`                                            | Status names to offer when the plan is approved / the PR is opened (only with `writes: "ask"`).                                                               |
| `git.remote` / `git.baseBranch`                       | `origin` / `main`                               | Where branches come from and PRs go to.                                                                                                                       |
| `git.protectedBranches`                               | `main, master, dev, develop`                    | Never pushed to by the loop; never shipped from.                                                                                                              |
| `git.branchPrefix.feature` / `.bug`                   | `feat/` / `fix/`                                | Branch prefixes for `/tickets:start`.                                                                                                                         |
| `git.shipApprovalHours`                               | `2`                                             | How long the ship yes stays valid (it also ends when the PR is opened).                                                                                       |
| `git.github.repo` / `.account`                        | `""`                                            | Repo for `gh` (empty = this checkout's) and an optional second `gh` account to use for this repo only, without switching your active one.                     |
| `git.prTitleFormat`                                   | Conventional Commits + key                      | Told to the PR writer; the repo's own template and history still win.                                                                                         |
| `verify.command`                                      | `""`                                            | Your project's verification (e.g. `npm run lint && npm test`). Empty → the implementer and reviewer find the usual checks and list what they ran.             |
| `secretScan.command`                                  | `""`                                            | Run on every file that leaves your machine (PR body, commit message, tracker text), with the file path appended; must exit 0. E.g. a `gitleaks` call.         |
| `skills.always`                                       | `[]`                                            | Skills the implementer must load on every ticket.                                                                                                             |
| `skills.byArea`                                       | `[]`                                            | `[{ "when": "<area description or glob>", "skills": ["…"] }]` — skills by kind of work.                                                                       |
| `knowledgeMcp.enabled`                                | `false`                                         | Gate on a knowledge-base MCP server (legacy code, internal docs) before triage.                                                                               |
| `knowledgeMcp.name` / `.toolSearch` / `.probeTool`    | `""`                                            | The server, the ToolSearch query that loads its tools, and a read-only tool to probe it.                                                                      |
| `knowledgeMcp.required`                               | `false`                                         | `true`: the loop waits at a gate until it is reachable (or you say to continue without it).                                                                   |
| `knowledgeMcp.unreachableHint`                        | `""`                                            | What to tell you when it is unreachable (e.g. "connect the VPN").                                                                                             |
| `apiCollection.enabled` / `.format` / `.auth`         | `true` / `postman` / `""`                       | Build an API collection for back-end changes; `auth` is a hint such as "OAuth2 password grant against a local identity provider".                             |
| `worktree.pathTemplate`                               | `../{repo}-{key}`                               | Where `/tickets:start` puts worktrees, relative to the main checkout.                                                                                         |
| `worktree.copyIgnored`                                | `.env`, `.env.*`, `.claude/settings.local.json` | Gitignored files copied from the main checkout into a new worktree (never printed).                                                                           |
| `worktree.setupCommands`                              | `[]`                                            | Commands to run in a new worktree, in order (`"npm ci"` or `["npm", "ci"]`).                                                                                  |
| `notifications`                                       | `true`                                          | Desktop notification when a run waits on you (macOS / Linux `notify-send`).                                                                                   |
| `files.questionTriage` / `.exclusions` / `.learnings` | `""`                                            | Paths to your own prose files. Empty → `$TICKETS_HOME/<name>.md` if present, else the shipped default (`learnings` defaults to `$TICKETS_HOME/learnings.md`). |

Environment variables: `TICKETS_HOME`, `TICKETS_LANGUAGE`, `TICKETS_NO_NOTIFY=1` (print instead of
notifying), `TICKETS_HANDOFF_ROOT` (tests), `TICKETS_STUCK_MIN` / `TICKETS_STUCK_AGENT_MIN`
(watchdog). Set them in `~/.claude/settings.json` under `"env"` so hooks see them too.

**Prose files** (shipped defaults in `plugins/tickets/config/`, copy to `$TICKETS_HOME/` to edit):

| File                 | Content                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------- |
| `question-triage.md` | The `claude` / `you` / `external` triage rules.                                      |
| `exclusions.md`      | Kinds of acceptance criteria the plan validator may propose as excluded (none by default).   |
| `learnings.md`       | Shared learnings; yours are appended to `$TICKETS_HOME/learnings.md` after you approve each. |

## Agents

| Agent                   | Model  | Effort | maxTurns | Tools                                                | Writes                            |
| ----------------------- | ------ | ------ | -------- | ---------------------------------------------------- | --------------------------------- |
| `ticket-translator`     | Haiku  | low    | 10       | Read                                                 | nothing (returns text)            |
| `ticket-explainer`      | Sonnet | medium | 60       | Read, Glob, Grep                                     | nothing                           |
| `ticket-researcher`     | Opus   | high   | 300      | all except Edit/Write/Agent (so MCP read tools work) | nothing                           |
| `ticket-plan-validator` | Opus   | high   | 120      | Read, Glob, Grep, Bash                               | nothing                           |
| `ticket-implementer`    | Sonnet | medium | 500      | Read, Glob, Grep, Bash, Edit, Write, Skill           | repo files, `2_implementation.md` |
| `ticket-reviewer`       | Opus   | high   | 200      | Read, Glob, Grep, Bash                               | nothing                           |
| `ticket-api-collection` | Sonnet | medium | 120      | Read, Glob, Grep, Bash, Write                        | the run folder only (enforced)    |
| `ticket-pr-writer`      | Sonnet | medium | 50       | Read, Glob, Grep, Bash                               | nothing                           |

Only the orchestrator (your main session) talks to you, writes the plan, and runs git or tracker
writes. Subagents return text; the orchestrator saves it. An agent that hits its turn cap returns
partial work and is continued with `SendMessage` instead of starting over. The implementer uses a
1-hour prompt cache (`experimental.cacheTtl`) because review rounds are usually more than five
minutes apart.

## Guardrails and trust model

Rule of thumb: **anything that must not happen is enforced by a script, not only by a prompt.**

**Scope.** The guards act only when the tool call comes from a `tickets:ticket-*` subagent, or when
the session's checkout is **claimed by a live run** (`state.mjs claim`, done at intake and on
`--resume`; a run stops counting once it is `done`). In any other session they print nothing and
your usual permission rules decide. A hook `allow` never overrides your own `ask`/`deny` rules, so
the guards can only make things stricter.

**git-guard** (`PreToolUse` on Bash):

| Command                                                                                         | Decision                                          |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| force pushes, `+refspec`, `:branch` deletes, `--mirror`, pushes to a protected branch           | **deny**                                          |
| `gh pr merge`                                                                                   | **deny** (merging stays with you)                 |
| `git commit` with `--author`, `--no-verify`/`-n`, or a `Co-Authored-By` / `Generated with` line | **deny**                                          |
| `git config user.name/user.email` writes, `git add -A` / `git add .`                            | **deny**                                          |
| any git write or publishing `gh` command from a ticket subagent                                 | **deny** (subagents: read-only git, read-only gh) |
| `git commit`, `git push` of the current branch, `gh pr create` while the ship approval is valid | **allow**                                         |
| other git writes, `gh pr/issue` edits and comments, `gh api`, releases                          | **ask**                                           |

The **ship approval** is recorded by `state.mjs ship <KEY> --approve` right after your explicit yes
at the ship gate. It is bound to the branch, lasts `git.shipApprovalHours`, and ends when the PR is
recorded (`--pr <url>`): a later push after fixes needs a new yes.

**tracker-guard** (`PreToolUse` on MCP tools of servers matching `tracker.mcpServerPattern`): read
tools pass; write tools are denied for subagents, denied for the main session with
`tracker.writes: "off"`, and turned into a permission prompt with `"ask"`.

**path-guard** (`PreToolUse` on file writes): the API collection agent writes only under the runs
folder; in a claimed checkout, nobody may edit files inside **another** worktree of the same repo.

**Lifecycle hooks:** `SubagentStart`/`SubagentStop` record agents and save each one's final message;
`Stop` keeps the heartbeat, notifies you once per gate, and blocks a silent end of turn while the
run is `running` with no gate and no agent; `SessionStart` (compact) re-briefs the orchestrator
after a context compaction; `SessionStart` (startup) reports what a fresh worktree is missing.

**Not enforced by code** (prompt-level only): the language of messages, the order of phases, the
quality of plans and reviews, PII placeholders, and Bash file writes outside the guards above.

## Run state, files and the dashboard

Everything a run produces lives **outside the repo**, under `handoffDir`:

```
~/.claude/tickets/
├── config.json                 your configuration
├── learnings.md                your learnings (after you approve each)
└── runs/
    ├── dashboard.html          all runs, re-rendered on every state change
    └── PROJ-123/
        ├── state.json          phase, status, gate, agent, rounds, owner, ship approval
        ├── events.md           append-only log (also hook events)
        ├── decisions.md        each decision: choice, why, alternatives
        ├── 1_brief.md … 4_pr.md
        ├── questions.md, rounds.md
        ├── 5_api/              API collection (back-end tickets)
        └── _agents/            every subagent's final message, raw
```

`state.mjs` is the only writer of `state.json` / `events.md` / `decisions.md` (atomic rename on
save); `node scripts/state.mjs --help` lists its commands. `--resume` rebuilds everything from these
files. The dashboard is a single self-contained HTML file (no network): KPIs, time by stage, agent
time, one card per run with branch, PR and ticket links, gate alerts and the event log.

## Several tickets at once

One ticket = one worktree = one branch = one Claude session. `/tickets:start` creates the worktree
and session; `state.mjs claim` refuses a second session on the same ticket (heartbeat younger than
20 minutes) and a second ticket in the same checkout. Run keys are global across repositories: if
two repos produce the same key (e.g. `GH-12`), `init` refuses and suggests `<repo>-12`.

## Language

What the loop says **to you** follows `TICKETS_LANGUAGE`, else `language` in the config, else
Claude Code's `language` setting, else English — explanations, questions, gate messages,
notifications. The explainer always writes in that language. Repo artifacts (code, commits, PR)
use `artifactLanguage`; text for the tracker or other people uses the ticket's own language unless
you say otherwise.

## Limits

- **Notifications and the watchdog installer are OS-specific** (macOS `osascript` / LaunchAgent,
  Linux `notify-send`); elsewhere they degrade to nothing. Not tested on Windows.
- **path-guard does not see Bash writes**; the git-guard parser is a best-effort split on shell
  separators. Both are second layers, not a sandbox.
- **Guards rely on hook input fields** (`agent_type`, `agent_id`, `session_id`, `cwd`) as Claude
  Code documents them today.
- **Tracker write detection is by tool name** (create/edit/comment/transition/… vs get/list/search);
  unknown names are treated as writes.
- **`/tickets:start` opens a session for you only when the app offers a session-starting tool**;
  otherwise it prints the `claude` command to run.

## Development

```bash
node --test plugins/tickets/tests/*.test.mjs
```

No network, no `gh`, no tracker: each test runs the real script as a child process the way Claude
Code runs a hook (JSON on stdin, decision on stdout), with run state in a temporary `TICKETS_HOME`
and git checks in a temporary repository.

```bash
claude plugin validate plugins/tickets
```

Bump `version` in `plugins/tickets/.claude-plugin/plugin.json` on every change (installs are cached
by version), then `claude plugin marketplace update claude-tickets` and
`claude plugin update tickets@claude-tickets`.

## License

MIT — see [LICENSE](LICENSE).

---
name: orchestrate
description: Ticket-to-PR loop — intake, translation, explanation in your language, question triage, grilling, a validated plan, implementer → independent reviewer fix rounds with scripted guardrails, an optional API collection, PR text, then (one yes) commit, push and PR. One ticket per worktree/session, so several run in parallel. Resumable, with run state and a live dashboard. Run only when the user types /tickets:orchestrate.
argument-hint: "<ticket link | KEY | pasted text> | --resume KEY | --status"
disable-model-invocation: true
---

# Ticket orchestrator

You — the main session — are the orchestrator. You run inline (never fork this skill into a
subagent): you are the only channel between the subagents, which cannot talk to each other or
spawn agents. The repo's conventions live in its own `CLAUDE.md` / `AGENTS.md`, docs and skills;
reference them, do not restate them.

Input: `$ARGUMENTS`

**Model.** You run the triage, grilling and plan in this session, so this session should be on a
strong reasoning model (Opus). If it is not, tell the user once at the start that `/model opus` is
recommended, and continue after they switch or say to go on. The subagents pick their own models.

Subagents (this plugin): `tickets:ticket-translator` (Haiku), `tickets:ticket-explainer` (Sonnet),
`tickets:ticket-researcher` (Opus, read-only), `tickets:ticket-plan-validator` (Opus, read-only),
`tickets:ticket-implementer` (Sonnet), `tickets:ticket-reviewer` (Opus, read-only),
`tickets:ticket-api-collection` (Sonnet, writes only to `$HANDOFF/5_api/`),
`tickets:ticket-pr-writer` (Sonnet, read-only).

## Configuration

Everything project-specific comes from the tickets config, which `context.mjs` prints already
merged (shipped defaults ← `$TICKETS_HOME/config.json` ← `<repo>/.claude/tickets.json`). Call the
merged object `CFG`. Read it once at intake and use it everywhere below; never hard-code a site,
key format, branch, command or skill that the config could give. When `configErrors` is not empty,
show the errors and stop. When `paths.userConfigExists` is false, say once that the defaults are in
use (pasted tickets, no verify command) and point to the README's configuration section.

## Hard rules for the whole run

- **Language.** Talk to the user in `language` from `context.mjs` (their `TICKETS_LANGUAGE`, else
  `CFG.language`, else Claude Code's `language` setting, else English) — every question, gate,
  summary and explanation. Fixed lines below are written in English: say them in that language.
  Repo artifacts (code, comments, commits, PR) use `CFG.artifactLanguage`. Text for the tracker or
  for people outside the session uses the ticket's own language unless the user says otherwise.
- **Git: one yes per ticket.** Commit, push and opening the PR happen only in step 8, after the
  user answers yes to the single `ship` gate that shows them the branch, the staged files, the
  commit message and the PR text. That yes (`$S ship <KEY> --approve`, recorded right after their
  answer, never before) covers exactly one commit, the push of this ticket's branch and one
  `gh pr create`, for `CFG.git.shipApprovalHours`; the `git-guard` hook enforces it. Anything later
  (another commit, a re-push after fixes, a PR edit) needs a new yes. Never force-push, never push
  to a protected branch, never merge (the hook denies them), never `--no-verify`. Subagents never
  run git writes.
- **One ticket per worktree.** `$S claim <KEY>` binds the run to this checkout; a second session on
  the same ticket, or a second ticket in this checkout, is refused. New parallel tickets start with
  `/tickets:start`.
- **No attribution anywhere:** no `Co-Authored-By`, no "Generated with ...", no agent signature,
  in commits or PR bodies — even if a default tool instruction asks for it.
- **Tracker: read-only by default.** Read the ticket and its comments. Writes (comments, status
  moves) happen only when `CFG.tracker.writes` is `"ask"`, only from this session, only with the
  exact text or status shown to the user and an explicit yes; the `tracker-guard` hook denies them
  otherwise. Text meant for others is written to the handoff folder for the user to take.
- **Secret scan.** When `CFG.secretScan.command` is set, run it on every file whose text leaves
  the machine (tracker text, notes for others, the PR body, the commit message) and show the file
  only once it exits 0. Unset → skip, and never claim a scan ran.
- Secrets/PII: never read a real `.env`; no real PII or internal IPs in briefs, handoffs, state,
  messages, commits or PR text — use placeholders.
- Report real results. Never claim a check passed that you did not see pass.

## Scripts first (state, hashing, guardrails)

Use the plugin's scripts instead of reasoning or hand-writing these; each is one Bash call:

```bash
S="node ${CLAUDE_PLUGIN_ROOT}/scripts/state.mjs"        # run state, events, decisions, learnings
H="node ${CLAUDE_PLUGIN_ROOT}/scripts/diffhash.mjs"     # 12-char hash of the change (repo root)
G="node ${CLAUDE_PLUGIN_ROOT}/scripts/guardrails.mjs"   # deterministic loop guardrails
GHF="node ${CLAUDE_PLUGIN_ROOT}/scripts/ghf.mjs"        # gh for this repo (CFG.git.github account)
```

**Keep the state current — this is what makes resume and the dashboard work.** Plugin hooks do
part of it once the run is claimed (`$S claim`): every `tickets:ticket-*` subagent start and return
is recorded (its final message is saved raw to `$HANDOFF/_agents/`), the heartbeat moves at every
end of turn, you are re-briefed after a context compaction, and the user gets a desktop
notification when you wait at a gate. **Do not call `$S agent`** (it would duplicate the hook's
events). An end of turn while the run is `running` with no gate and no agent working is blocked
once with a reminder: set a gate or a status first. You still call `$S phase` when a phase starts,
`$S gate` when you stop to wait for the user and `$S gate <KEY> --clear` when they answer, and
`$S event` for anything notable (a command and its result, a tool failure, a user decision).
Phases: `intake, translate, explain, knowledge, triage, grill, plan, plan-validate, implement,
review, fix, api-collection, pr, done`. Every call re-renders `paths.dashboard`; tell the user its
path once per run so they can keep it open in a browser.

## Handoff directory (outside the repo)

`HANDOFF=<paths.handoffRoot>/<KEY>/` — resolve it once and use the absolute path.

| File                                                    | Written by                                    |
| ------------------------------------------------------- | --------------------------------------------- |
| `state.json`, `events.md`, `decisions.md`               | `state.mjs` (never edit by hand)              |
| `1_brief.md`, `1b_plan.md`, `questions.md`, `rounds.md` | you                                           |
| `1a_explanation.md`                                     | explainer (you save it verbatim)              |
| `1e_answers.md`                                         | researcher (you save it verbatim)             |
| `questions_external.md`                                 | you, only when there are `external` questions |
| `1c_plan_review.md`                                     | plan validator (you save it verbatim)         |
| `1d_tracker_notes.md`                                   | you, only when ACs are excluded               |
| `2_implementation.md`                                   | implementer                                   |
| `3_review.md`                                           | reviewer (you save it verbatim)               |
| `4_pr.md`                                               | PR writer (you save it verbatim)              |
| `5_api/`                                                | API collection builder (back-end tickets)     |
| `6_commit.md`, `4_pr_body.md`                           | you, in step 8                                |

## 0. Modes

- `--status` → run `$S list`, give the dashboard path, stop.
- `--resume <KEY>` → `$S claim <KEY>` (refuses if another live session holds it), `$S show <KEY>`,
  read `events.md` (last 30 lines), `1_brief.md`, the plan and the latest handoffs, then tell the
  user in three lines where the run stopped and what happens next, and continue from that phase.
  If it stopped on a guardrail, do not resume the loop without the user's choice. Subagents do not
  survive between sessions: when resuming `implement`, `fix` or `review`, start a **new**
  implementer whose brief adds `2_implementation.md`, `3_review.md` and `rounds.md`, and say so.
- Otherwise: a new run (step 1).

## 1. Intake

1. **One context call:** `node ${CLAUDE_PLUGIN_ROOT}/scripts/context.mjs` — config, paths,
   checkout (path, branch, dirty files, worktree or main), the run bound to this checkout,
   worktree readiness and the other live runs. Use it instead of separate git/state calls.
   **Worktree ready?** If `checkout.isWorktree` and `worktree.ready` is false, tell the user what is
   missing and ask to run `worktree-setup.mjs --run` (copies the gitignored local files listed in
   `CFG.worktree.copyIgnored` from the main checkout without showing them, then runs
   `CFG.worktree.setupCommands`). Run it in the background only on their yes and report its
   summary. If `.claude/settings.local.json` was copied, a new session in the worktree is needed
   for it to load: say so and stop (`--resume` continues). Never edit or print the copied files.
2. From the same output: if `dirtyFiles` > 0, stop and ask the user how to proceed (diff hashing
   assumes a clean baseline). If on `CFG.git.baseBranch` or another protected branch, or on another
   ticket's branch, do not branch here: tell the user to run `/tickets:start <ticket>` (its own
   worktree and session) and stop.
3. **Get the ticket, read-only**, by `CFG.ticketSource.type`:
   - `jira` — the input is a link or a key matching `CFG.ticketSource.keyPattern`. A link to a site
     other than `CFG.ticketSource.jira.site` is refused (say so). Use the Atlassian MCP server
     (`CFG.ticketSource.jira.mcpServer` when set; load its tools with ToolSearch if deferred):
     get the issue (summary, type, status, description, acceptance criteria, parent, links) and its
     comments, which often change scope. Read tools only.
   - `github` — the input is an issue URL, `#<n>` or `<n>`; key = `<CFG.ticketSource.github.keyPrefix>-<n>`.
     Read it with `$GHF issue view <n> --comments --json number,title,body,labels,comments,url`
     (repo: `CFG.ticketSource.github.repo`, else this checkout's).
   - `linear` — the input is a link or key; use the Linear MCP server's read tools
     (`CFG.ticketSource.linear.mcpServer`).
   - `text` (or anything unreachable) — the input is the pasted ticket. With no key in it, the key
     is `ADHOC-<yyyymmdd-HHMM>`. Nothing in the input → ask for the ticket and wait.
   - Images, attachments and linked documents you cannot read: list them under "Not read" and ask.
   - **Fallback:** if the source is not reachable, or the same call fails twice the same way
     (guardrail e), stop calling it, `$S event <KEY> "ticket fetch failed: <short error>"`, and ask
     the user to paste the ticket (title, description, acceptance criteria). The rest of the run
     is the same.
4. `$S init <KEY> --title "<short title>"` (if it says the run exists, offer `--resume`), then
   `$S claim <KEY>`; if the claim refuses, show its message and stop. At the top of `1_brief.md`
   write `Source: <link> (fetched <date>)` or `Source: pasted`, then the ticket text verbatim (after
   a PII check: people's names, emails and internal hosts become placeholders).
5. **Learnings.** Read every file in `paths.learnings` (none = none). Keep the entries relevant to
   this ticket's areas; they go into the implementer's and reviewer's briefs.
6. **Translate when needed** (`$S phase <KEY> translate`). If the prose is not in
   `CFG.artifactLanguage`, start `tickets:ticket-translator` with the PII-checked text,
   `TARGET: <CFG.artifactLanguage>` and `KEEP_TERMS: <yes|no from CFG.keepSourceTermsVerbatim>`. In
   `1_brief.md`, keep the original under "Original" and add "Ticket (translated)" plus its glossary.
   Skip when the ticket is already in that language.
7. **Explain, always** (`$S phase <KEY> explain`). Start `tickets:ticket-explainer` with
   `LANGUAGE: <language>`, the original and, when translated, the translation and glossary. Save as
   `1a_explanation.md` and show it to the user.
8. Extract: summary, acceptance criteria (AC1..n, source order), out-of-scope notes, unreadable
   attachments. A ticket with no acceptance criteria: draft them from the description, mark them as
   drafted, and confirm them with the user in the grilling.

## 1b. Knowledge MCP (only when `CFG.knowledgeMcp.enabled`)

`$S phase <KEY> knowledge`. Some projects answer much better with a knowledge-base MCP server
(legacy code, internal docs, another system's schema). Check it before any question is triaged:

1. ToolSearch `CFG.knowledgeMcp.toolSearch` (or its `name`); this also retries a server that failed
   at startup.
2. Probe with one **read** call: `CFG.knowledgeMcp.probeTool` when set, else any search/list tool
   of that server, with a term from the ticket. Any normal result, empty included, means
   connected. Never call a tool that writes or runs arbitrary queries.
3. **Connected** → `$S event <KEY> "knowledge MCP: connected (<server>)"`; keep the probe's hits for
   the researcher's brief. Go to step 2.
4. **Not connected** → `$S event <KEY> "knowledge MCP: <short error>"`.
   - `CFG.knowledgeMcp.required` true → `$S gate <KEY> knowledge "Connect the knowledge MCP"`, tell
     the user in three lines (the short error; `CFG.knowledgeMcp.unreachableHint` when set, e.g.
     "connect the VPN"; reconnect in `/mcp`, or a new session with `--resume <KEY>`), and **stop the
     turn**. On their "done", clear the gate and probe again. After two failures with the same
     error, say the server itself may be down.
   - Otherwise say it once and continue without it.
5. The way past a required server is the user saying so explicitly. Then
   `$S decision <KEY> "continue without the knowledge MCP" --why "<user's reason>"`; in step 2,
   knowledge-base questions are then not `claude`: they go to `external` (or `you`).

## 2. Dependencies, question triage, grilling

### 2a. Dependencies on other tickets (first)

`$S phase <KEY> triage`. A ticket that needs another ticket's code cannot start until that code is
reachable.

1. **Find them:** tracker links of type "is blocked by" / "depends on" ("relates to" only when the
   text says the work needs it), other keys the description, ACs or comments name as a
   prerequisite, and what the code shows: something the plan needs that is not on
   `<CFG.git.remote>/<CFG.git.baseBranch>` (fetch it first) and that another ticket creates. Unsure
   whether a link is a dependency → it becomes a `you` question.
2. **Check each**, read-only: its status in the tracker, and its PR:
   `$GHF pr list --state all --search "<DEP>" --json number,url,state,isDraft,headRefName,baseRefName,mergeable`.
   - Done and merged into the base branch → **OK**. Status says done but nothing is merged → ask.
   - In review with an open, non-draft PR against the base branch, mergeable, no failing check
     (`$GHF pr checks <n>`), whose diff really contains what this ticket needs → offer
     `$S gate <KEY> dep "Base this ticket on <DEP>'s branch <head> (PR #<n>)?"` with the evidence.
     On yes: clear the gate, `git rebase <remote>/<head>`, record a decision and an event, and add
     `Depends on: <DEP> — PR #<n>, branch <head>` to `1_brief.md`.
   - Otherwise **not ready** → tell the user, offer to write a short note for the tracker
     (`$HANDOFF/tracker_note_dependency.md`, the ticket's language, neutral, no names) and to wait:
     `$S status <KEY> blocked --reason "depends on <DEP> (<its status>)"`, end the turn. Post or move
     anything in the tracker only as in the tracker hard rule. On `--resume`, run this section again
     first.
3. No dependency, or all OK / based on a branch → continue.

### Questions and grilling

Collect every open question: translator "Ambiguities", explainer "Open points", and your own from
reading the ticket and the code. Label each with the rules in `paths.questionTriage` as
`claude`, `you` or `external`, and write them to `questions.md`
(`| # | question | class | AC | status |`).

- **`claude`** → one `tickets:ticket-researcher` call with all of them, telling it whether the
  knowledge MCP is connected (and which server) plus the probe's hits. Save its output as
  `1e_answers.md`. Show the user the answers in a short table (answer + evidence) to confirm or
  correct — one message, not one question each. Anything under "Not found — relabel" moves to
  `you` or `external`.
- **`external`** → write them to `questions_external.md` (the ticket's language, neutral, one per
  bullet, with the AC number and wording), secret-scan it, show it. Mark each affected AC
  `blocked: waiting for an answer` in `questions.md`. If any of them means an AC cannot be
  completed, offer: (a) wait (`$S status <KEY> waiting`; with `CFG.tracker.writes` = `"ask"`, also
  offer to post the exact questions as a comment after the user validates the text), or (b) exclude
  the AC in the plan step.
- **`you`** → `$S phase <KEY> grill`. Ask **only these, one at a time**, with
  `$S gate <KEY> grill "<question>"` before each and `--clear` after; when a grilling skill is
  installed (any skill whose name contains `grill`), invoke it for the style. Offer your best
  default answer with its evidence when you have one. Also cover what the triage did not: where
  the code goes, behaviour to preserve, explicit out-of-scope. Advance only after the user confirms
  the summarised understanding.

Record each answer that shapes the work with
`$S decision <KEY> "<choice>" --why "<reason>" --alternatives "<others>"`.

**The grilling exists to answer two questions before any code is written** — keep grilling until
you can answer both, and say them to the user when the grilling ends:

1. **Is the ticket ready to be coded?** No open `you` question, every `external` question answered
   or its AC excluded by the user, every AC testable as written, nothing outside the ticket
   blocking the start.
2. **Will every acceptance criterion be done by the plan?** Only ACs covered by a confirmed rule in
   `paths.exclusions` are set aside.

Your answer is provisional (`$S event <KEY> "readiness (grill): ready=<yes|no>; acs=<yes|no>"`);
the plan validator gives the binding one in step 3b.

## 3. Route by kind of work

Mandatory skills come from the config: every skill in `CFG.skills.always`, plus each
`CFG.skills.byArea` entry (`{ "when": "<description or glob>", "skills": [...] }`) whose `when`
matches what the ticket touches. Name them in the brief. A skill name the session does not have →
tell the user once and continue without it. The verification command is `CFG.verify.command`
(empty → the implementer finds the project's usual checks and lists what it ran).

## 3a. Plan

`$S phase <KEY> plan`. Explore the code and write `1b_plan.md` in the artifact language: one
section per AC (approach, files with paths, data/migration changes, tests, how it is verified), a
"Not planned" section with reasons (never drop an AC silently; `external`-blocked ACs go here until
the user decides), and the repo rules that shape it (cite the repo's own docs). Record real choices
with `$S decision`.

## 3b. Validate the plan (independent)

`$S phase <KEY> plan-validate`. Read `paths.exclusions` (missing = none). Start
`tickets:ticket-plan-validator` with the ACs (translated and original), the grilling decisions, the
plan path, the mandatory skills, the exclusion rules inline and `NOTES_LANGUAGE: <ticket language>`
— not your own view of coverage. Save as `1c_plan_review.md` (keep earlier ones as
`1c_plan_review.r<N>.md`), then
`$S planrev <KEY> --verdict <PLAN_OK|PLAN_GAPS> --gaps <gap ids comma-separated>` and run
`$G <KEY> --plan`.

- `"stop":true` → the plan loop is over (cap of 2 revisions, or the same gaps again). Give the user
  the gaps and two ways out (clarify the AC; accept a partial plan and exclude the rest). End turn.
- `PLAN_GAPS` without a stop → revise `1b_plan.md` and validate again.
- `unclear` ACs and "Questions for the user" → triage them like step 2 first.
- **Every proposed exclusion needs the user's explicit yes, AC by AC** (`$S gate <KEY> exclusions`).
  An AC not confirmed as excluded must be planned. Record each with `$S decision`.
- With confirmed exclusions → write the validator's tracker notes to `1d_tracker_notes.md`,
  secret-scan, and show them.
- **Readiness answer (binding).** Record the validator's two lines with
  `$S event <KEY> "readiness: ready=<YES|NO>; acs=<YES|NO>"` and show them at the top of the
  plan-approval message: "Ready to code: YES/NO" and "All ACs done by the plan: YES/NO", each `NO`
  with its list. If either is `NO`, do not ask for approval as if it were ready: fix what can be
  fixed or ask the user to decide explicitly, recorded with
  `$S decision <KEY> "start with readiness NO" --why "<user's reason>"`.
- `$S gate <KEY> plan-approval "Approve the plan?"` — implement nothing before the user's yes.
- On the yes, when `CFG.tracker.writes` is `"ask"` and `CFG.tracker.transitions.planApproved` is
  set: offer to move the ticket to that status (one tool call, nothing else in it); on yes, move
  it and `$S tracker <KEY> "<status>"`. A failure is an event, not a stop.

## 4. Brief and implement

`$S phase <KEY> implement`. Complete `1_brief.md`: original, translation and glossary, ACs, the
approved plan path, the ACs excluded by the user's decision (with reason), the grilling decisions
and `decisions.md`, the relevant learnings, mandatory skills, likely files, the artifact language
and term rule, the verification command, and the handoff path. Start `tickets:ticket-implementer`
with the brief and handoff paths. Keep its agent id: later rounds go to the **same** implementer
via `SendMessage`.

**Turn caps.** Each subagent has a `maxTurns` cap. If one comes back marked partial, `SendMessage`
the same agent to continue; do not start over.

## 5. Review (independent)

`$S phase <KEY> review`. Start `tickets:ticket-reviewer` with the ticket (translated, original,
glossary), the ACs, the excluded ACs (a fact, not the implementer's opinion), the relevant
learnings, the mandatory skills, the verification command and the path of `2_implementation.md`.
**Never pass the implementer's conclusion or your opinion.** Save its output as `3_review.md` (keep
the previous as `3_review.r<N>.md`). Then:

```bash
$S round <KEY> --verdict <APPROVE|REQUEST_CHANGES> --findings <sorted ids, comma-separated> \
  --hash "$($H)" [--signature "<command · tool · file · code>"] --new-info "<what this round's brief added>" [--said-fixed]
$G <KEY>
```

`--signature` is the failing verification's error signature from the reviewer's (or
implementer's) Verification section; omit it when green. `--said-fixed` when the implementer
claimed a fix. Copy the round summary into `rounds.md` for reading.

- `"approved":true` → step 7.
- `"stop":true` → step 6, stop branch.
- Otherwise → step 6.

## 6. Fix loop

The script owns guardrails a–d and the cap of **3 fix rounds**. You own **e**: the same tool or MCP
call failing with the same error twice — do not call it again; `$S event` it and tell the user.

A new round is worth running only if your message to the implementer carries **new information**
(a finding rewritten with more context, a code excerpt, a command result, a user decision). If you
have none, stop as if a guardrail fired (`$S status <KEY> stopped --reason "no new information"`).

To continue: `$S phase <KEY> fix`, then `SendMessage` to the same implementer with the numbered
findings (ids, file:line, expected), the new information and the round number; then step 5.

**When it stops:** no extra round. Give the user: the guardrail and its detail (from the script),
the repeated findings or errors, what the implementer tried (`2_implementation.md`), and the ways
out (adjust the ticket/ACs; accept the deviation and document it; the user takes over). Then go to
step 9 (learnings) and end the turn.

## 7. API collection (back-end tickets) and PR text

With `APPROVE`:

1. Summarise for the user: what was done, what was verified (real commands and results), what was
   not.
2. **API collection** — only when `CFG.apiCollection.enabled` and the diff adds or changes an HTTP
   endpoint or its request/response contract: `$S phase <KEY> api-collection`, start
   `tickets:ticket-api-collection` with the ticket, the ACs (excluded ones marked),
   `2_implementation.md`, `$HANDOFF/5_api/` (create it), the format (`CFG.apiCollection.format`)
   and the auth hint (`CFG.apiCollection.auth`). Check: the JSON files parse; no non-empty
   password, secret or token values; only `localhost` or `<placeholder>` hosts; every non-excluded
   AC has a test named `AC<n>:`. Send it back once if a check fails. Tell the user the file paths,
   the "Unknowns", how to import, and that it was not run against a live host. Otherwise say you
   skipped it.
3. `$S phase <KEY> pr`. Start `tickets:ticket-pr-writer` with the key, the ticket link (from the
   source, or empty), the ticket (translated and glossary), the diff scope (`git diff HEAD --stat`
   plus untracked files), `2_implementation.md`, `3_review.md`, `decisions.md`, the checks that ran
   with their results (not what was left unverified: that stays in your summary to the user, never
   in the PR), the excluded ACs with reasons, `CFG.git.prTitleFormat`, `CFG.artifactLanguage`, and
   the API collection's AC-coverage table when step 2 ran.
4. Check: first line is the title with the key; at most one "Linked issue" line; no attribution, no
   mention of AI or agents, no `<!-- -->`, no "not verified" section or line. Send it back once if
   not.
5. Save as `4_pr.md` and go to step 8.

## 8. Ship — one yes: commit, push, PR

Read `${CLAUDE_SKILL_DIR}/ship.md` now and follow it exactly. In short: `$GHF --check`; prepare
files, `6_commit.md` and the PR body; one `ship` gate; on the user's explicit yes
`$S ship <KEY> --approve`, commit, push, `$GHF pr create`.

## 9. Learnings (end of run or stop)

Propose at most three new learnings: repeated reviewer findings, verification errors that cost a
round, user corrections, wrong assumptions in the plan. One line each, actionable, no PII. Ask the
user which to keep; append only the approved ones with
`$S learn "<text>" --ticket <KEY> --source "<where it came from>"`.

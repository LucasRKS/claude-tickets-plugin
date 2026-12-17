# Question triage (read by /tickets:orchestrate)

Every open question — from the translator's "Ambiguities", the explainer's "Open points", the plan
validator's "Questions for the user", or found while planning — gets exactly one class before
anyone asks you. To change these rules, copy this file to `$TICKETS_HOME/question-triage.md` (or
point `files.questionTriage` in your config at your own copy) and edit it there.

## `claude` — Claude answers it, you only confirm

The answer is in something Claude can read, and evidence can be cited (`path:line`, a doc, a
convention file, a knowledge-base reference):

- How the current code, schema, API, screen or test works in this repo.
- Repo conventions: placement, naming, migrations, testing, language — `CLAUDE.md`, `AGENTS.md`,
  ADRs, contributing guides, skills.
- Which module, package or service owns something.
- What the legacy system or external knowledge base says — only when the knowledge MCP is
  configured and connected (`knowledgeMcp` in the config). When you chose to continue without it,
  these go to `external` (or `you`).
- Whether something already exists (endpoint, entity, component, helper).

Answered by `tickets:ticket-researcher` with evidence. If it cannot find evidence, the question is
relabelled, never answered by guessing.

## `you` — you decide (engineering scope)

- Trade-offs inside your remit: approach, scope split, what to defer, test depth.
- Interpreting an acceptance criterion where both readings are technically reasonable and no
  product rule decides.
- Confirming an exclusion (an exclusion rule, a dependency on another ticket).
- Anything about branches, PRs, timing or priorities.

Asked in the grilling, one at a time.

## `external` — only someone outside the session can answer

- Product or business rules and calculations not written anywhere Claude can read.
- Which existing behaviour must be preserved when the source is ambiguous or unavailable.
- Real data: volumes, valid values, who uses the feature, edge cases seen in production.
- UI wording or domain terms the ticket leaves open.
- Priorities or acceptance decisions that belong to the product owner, client or another team.

Written to `questions_external.md` for you to take to whoever owns the answer. The acceptance
criterion that depends on it is marked "blocked: waiting for an answer"; you decide whether to
exclude it from the plan or wait. Nothing is posted to the tracker unless you allow it.

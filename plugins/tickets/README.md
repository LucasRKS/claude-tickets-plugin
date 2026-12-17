# tickets

A Claude Code plugin that takes one ticket (Jira, GitHub Issues, Linear or pasted text) to a
reviewed pull request: it explains the ticket in your language, triages open questions, grills you
on the decisions only you can make, writes a plan that an independent agent validates, runs
implementer and independent reviewer rounds with scripted fix-loop guardrails, optionally builds an
API collection, and writes the PR text. Commit, push and PR happen only after your explicit yes.

Commands: `/tickets:orchestrate`, `/tickets:start`, `/tickets:prs`. Configuration lives in
`~/.claude/tickets/config.json`. See the repository README for install, configuration and the full
workflow.

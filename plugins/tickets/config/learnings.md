# Shared learnings

Read by /tickets:orchestrate at the start of every run together with your own learnings file
(`$TICKETS_HOME/learnings.md`, or `files.learnings` in your config); the relevant entries go into
the implementer's and reviewer's briefs. New entries are proposed at the end of a run (or when a
guardrail stops it) and appended to your own file only after you approve each one, with
`state.mjs learn "<text>" --ticket <KEY> --source "<where it came from>"`.

Format: `- <date> · <ticket> · <learning> (source: <reviewer finding / build error / user correction>)`

- 2026-01-01 · setup · A Bash command whose text contains both `git commit` and an attribution phrase is blocked by the git-guard hook, even inside a heredoc; write handoff files with Edit/Write, or pass such text through a file. (source: hook block while writing a handoff)

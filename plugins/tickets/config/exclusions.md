# Exclusion rules (read by /tickets:orchestrate)

Acceptance criteria that match a rule below are proposed as `excluded-by-rule` by the plan
validator. The orchestrator still confirms each exclusion with you before it counts. No rule here
means nothing is excluded by rule. To add rules, copy this file to `$TICKETS_HOME/exclusions.md` (or
point `files.exclusions` in your config at your own copy).

Format: one rule per bullet — what is excluded, what is NOT excluded, and who handles it instead.
Example (delete the comment markers to use it):

<!--
- **Production data loads:** an acceptance criterion that asks to load or migrate real business
  data (backfills, imports from another system) is not done in the ticket; it is handled as a
  separate data-migration task.
  - **Not excluded (still done in the ticket):** small fixed reference data a new schema needs
    to work, and permission or role seeds for new tables.
  - When a criterion mixes both, split it: plan the schema and fixed data, and propose only the
    data load as excluded.
-->

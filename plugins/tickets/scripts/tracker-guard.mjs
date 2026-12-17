#!/usr/bin/env node
// PreToolUse guard for MCP tools (tickets plugin): keeps the issue tracker read-only for the loop.
// Applies only inside a ticket run (see scope.mjs), and only to MCP servers whose name matches
// tracker.mcpServerPattern (default: atlassian|jira|linear|github).
//
//   read tools (get/list/search/read/fetch/query/lookup/view...)  → no decision (normal rules)
//   write tools from a tickets:ticket-* subagent                    → deny
//   write tools from the main session, tracker.writes = "off"       → deny
//   write tools from the main session, tracker.writes = "ask"       → ask (you approve each call)
//
// A "write tool" is one whose name says it creates, edits, comments, transitions, deletes, etc.
// Tool names that match neither list are treated as writes (fail closed).

import { readFileSync } from "node:fs";
import { loadConfig } from "./config.mjs";
import { TICKET_AGENT, inTicketScope } from "./scope.mjs";

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}

const tool = String(input?.tool_name ?? "");
const m = /^mcp__(.+?)__(.+)$/.exec(tool);
if (!m) process.exit(0);
const [, server, name] = m;

const cwd = String(input?.cwd ?? process.cwd());
const cfg = loadConfig(cwd).config;
let pattern;
try {
  pattern = new RegExp(
    cfg.tracker?.mcpServerPattern || "atlassian|jira|linear|github",
    "i",
  );
} catch {
  pattern = /atlassian|jira|linear|github/i;
}
if (!pattern.test(server)) process.exit(0);
if (!inTicketScope(input)) process.exit(0);

const READ =
  /^(get|list|search|read|fetch|query|lookup|view|show|find|describe|discover|resolve|atlassian(Home|UserInfo)|whoami|me)/i;
if (READ.test(name)) process.exit(0);

const out = (decision, reason) => {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        permissionDecisionReason: `tickets tracker-guard: ${reason}`,
      },
    }),
  );
  process.exit(0);
};

if (TICKET_AGENT.test(String(input?.agent_type ?? "")))
  out("deny", `subagents never write to the tracker (${tool}).`);
if (cfg.tracker?.writes === "ask")
  out(
    "ask",
    `${tool} writes to the tracker; approve only the exact change you were shown.`,
  );
out(
  "deny",
  `${tool} writes to the tracker, and tracker.writes is "off" in the tickets config. Write the text locally for the user instead.`,
);

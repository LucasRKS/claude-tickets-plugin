// When do the tickets guards apply? Only inside a ticket run, so that enabling the plugin does not
// change anything in your other sessions:
//   - the tool call comes from one of this plugin's subagents (agent_type tickets:ticket-*), or
//   - the session's checkout (git toplevel of cwd) is claimed by a run that is not done
//     (state.mjs claim stores owner.worktree).
// Outside that, the guards print nothing and Claude Code's normal permission rules decide.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, repoTop } from "./config.mjs";

export const TICKET_AGENT =
  /ticket-(translator|explainer|researcher|plan-validator|implementer|reviewer|pr-writer|api-collection)/;

export function handoffRoot(cwd) {
  return loadConfig(cwd).config.handoffDir;
}

function runs(root) {
  if (!root || !existsSync(root)) return [];
  const out = [];
  for (const d of readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    try {
      out.push(
        JSON.parse(readFileSync(join(root, d.name, "state.json"), "utf8")),
      );
    } catch {
      /* not a run */
    }
  }
  return out;
}

// The live run that owns this checkout, or null.
export function runForCheckout(cwd) {
  const top = repoTop(cwd);
  if (!top) return null;
  return (
    runs(handoffRoot(cwd)).find(
      (s) => s.owner?.worktree === top && s.status !== "done",
    ) ?? null
  );
}

// The run whose valid ship approval covers `branch`, or null.
export function shipApprovalFor(cwd, branch) {
  if (!branch) return null;
  for (const s of runs(handoffRoot(cwd))) {
    const ship = s.ship;
    if (
      ship &&
      ship.branch === branch &&
      Date.parse(ship.expiresAt) > Date.now()
    )
      return { key: s.key, branch };
  }
  return null;
}

export function inTicketScope(input) {
  if (TICKET_AGENT.test(String(input?.agent_type ?? ""))) return true;
  return Boolean(runForCheckout(String(input?.cwd ?? process.cwd())));
}

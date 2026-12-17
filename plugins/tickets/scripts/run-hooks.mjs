#!/usr/bin/env node
// Lifecycle hooks that keep a ticket run's state current without relying on the orchestrator.
//   run-hooks.mjs subagent-start   SubagentStart  (matcher ^tickets:ticket-)  → state.agent, event, heartbeat
//   run-hooks.mjs subagent-stop    SubagentStop   (matcher ^tickets:ticket-)  → clear agent, event, save the
//                                                  agent's final message to <KEY>/_agents/ (raw backup)
//   run-hooks.mjs stop             Stop           → heartbeat; desktop notification when the run waits on
//                                                  you; blocks a silent end of turn while running
//   run-hooks.mjs compact          SessionStart compact → re-inject the run's state after compaction
// The run is the one claimed by this checkout (state.owner.worktree == git toplevel of cwd).
// Never throws: a hook failure must not break the session.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { allStates, dir, event, language, load, save } from "./lib.mjs";
import { repoTop } from "./config.mjs";
import { notify } from "./notify.mjs";

// Notification text in your language (English unless the setting says otherwise).
const TEXT = {
  en: {
    waits: "is waiting for you",
    answer: "answer in the session",
    stopped: "stopped",
    see: "check the session",
  },
  pt: {
    waits: "espera você",
    answer: "responda na sessão",
    stopped: "parou",
    see: "veja a sessão",
  },
  es: {
    waits: "te espera",
    answer: "responde en la sesión",
    stopped: "se detuvo",
    see: "revisa la sesión",
  },
};
const lang = language().toLowerCase();
const T = /^(pt|portugu)/.test(lang)
  ? TEXT.pt
  : /^(es|spanish|espa)/.test(lang)
    ? TEXT.es
    : TEXT.en;

const STATE_CMD = `node "${join(dirname(fileURLToPath(import.meta.url)), "state.mjs")}"`;

const mode = process.argv[2];
let input = {};
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}

const out = (obj) => {
  process.stdout.write(JSON.stringify(obj));
  process.exit(0);
};

// The live run bound to this checkout, or null.
function runFor(cwd) {
  const top = repoTop(cwd);
  if (!top) return null;
  const mine = allStates()
    .filter((s) => s.owner?.worktree === top && s.status !== "done")
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return mine[0] ? load(mine[0].key) : null;
}

const short = (t) => String(t || "").replace(/^tickets:/, "");

try {
  const cwd = String(input.cwd || process.cwd());
  const s = runFor(cwd);
  if (!s) process.exit(0);

  if (mode === "subagent-start") {
    const name = short(input.agent_type);
    s.agent = {
      name,
      since: new Date().toISOString(),
      id: input.agent_id ?? null,
    };
    // The session that spawns the ticket's agents is the orchestrator of this run.
    if (input.session_id && s.owner) s.owner.sessionId = input.session_id;
    s.stuck = false;
    save(s);
    event(s.key, `agent ${name} started (hook)`);
    process.exit(0);
  }

  if (mode === "subagent-stop") {
    const name = short(input.agent_type);
    const msg = String(input.last_assistant_message ?? "");
    let saved = "";
    if (msg) {
      const d = join(dir(s.key), "_agents");
      mkdirSync(d, { recursive: true });
      saved = join(
        d,
        `${new Date().toISOString().replace(/[:.]/g, "-")}_${name}.md`,
      );
      writeFileSync(saved, msg.endsWith("\n") ? msg : msg + "\n");
    }
    if (!s.agent || s.agent.name === name) s.agent = null;
    s.stuck = false;
    save(s);
    event(
      s.key,
      `agent ${name} returned (hook)${saved ? " — output saved to _agents/" + saved.split("/").pop() : ""}`,
    );
    process.exit(0);
  }

  if (mode === "stop") {
    if (input.agent_id) process.exit(0); // only the main session's turn ends count
    // Only the orchestrating session (the one that spawned this run's agents) counts.
    if (!s.owner?.sessionId || s.owner.sessionId !== input.session_id)
      process.exit(0);
    save(s); // heartbeat
    if (s.status === "waiting" && s.gate) {
      if (s.gate.notifiedAt !== s.gate.since) {
        notify(
          `${s.key} ${T.waits}`,
          `${s.gate.name}: ${s.gate.question || T.answer}`,
        );
        s.gate.notifiedAt = s.gate.since;
        save(s);
      }
      process.exit(0);
    }
    if (s.status === "stopped") {
      notify(`${s.key} ${T.stopped}`, s.stop?.detail || T.see);
      process.exit(0);
    }
    if (
      s.status === "running" &&
      !s.agent &&
      s.phase !== "done" &&
      !input.stop_hook_active
    ) {
      out({
        decision: "block",
        reason:
          `tickets: run ${s.key} is "running" in phase "${s.phase}" with no gate and no agent working. ` +
          `Before ending the turn either continue the next step of the orchestrate skill, or record why you stop: ` +
          `${STATE_CMD} gate ${s.key} <name> "<question>" when you wait for the user, or ` +
          `${STATE_CMD} status ${s.key} stopped --reason "<why>" when the run should stop.`,
      });
    }
    process.exit(0);
  }

  if (mode === "compact") {
    if (
      s.owner?.sessionId &&
      input.session_id &&
      s.owner.sessionId !== input.session_id
    )
      process.exit(0);
    const evPath = join(dir(s.key), "events.md");
    const events = existsSync(evPath)
      ? readFileSync(evPath, "utf8")
          .split("\n")
          .filter((l) => l.startsWith("- "))
          .slice(-15)
          .join("\n")
      : "";
    const ctx = [
      `tickets: this session runs ticket ${s.key} ("${s.title}"). The context was just compacted.`,
      `State: status=${s.status}, phase=${s.phase}, round=${s.round}` +
        (s.gate
          ? `, waiting on the user at gate "${s.gate.name}": ${s.gate.question}`
          : "") +
        (s.agent
          ? `, agent ${s.agent.name} working since ${s.agent.since}`
          : "") +
        (s.ship?.pr ? `, PR ${s.ship.pr}` : ""),
      `Before doing anything else: re-read the orchestrate skill (${process.env.CLAUDE_PLUGIN_ROOT || "<plugin>"}/skills/orchestrate/SKILL.md) for phase "${s.phase}", and the handoff files in ${dir(s.key)}/ (1_brief.md, 1b_plan.md, decisions.md, the latest 2_/3_ files). Do not redo finished phases.`,
      `Last events:\n${events}`,
    ].join("\n");
    out({
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: ctx,
      },
    });
  }
} catch (err) {
  process.stderr.write(`tickets run-hooks: ${err.message}\n`);
}
process.exit(0);

#!/usr/bin/env node
// Run-state CLI for /tickets:orchestrate. One short Bash call per transition keeps state.json,
// events.md, decisions.md and the dashboard current, so a run can be resumed and monitored.

import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, dirname, join } from "node:path";
import {
  BASE,
  CFG,
  PHASES,
  ROOT,
  args,
  allStates,
  assertKey,
  dir,
  event,
  list,
  load,
  now,
  renderDashboard,
  save,
} from "./lib.mjs";
import { expand } from "./config.mjs";

const USAGE = `usage: state.mjs <command> ...

  init     <KEY> --title "..."            create the run (refuses if it exists)
  phase    <KEY> <phase>                  move to a phase: ${PHASES.join(", ")}
  event    <KEY> "<text>"                 append to events.md
  agent    <KEY> <name> start|end [--result DONE]
  gate     <KEY> <name> "<question>"      now waiting on the user
  gate     <KEY> --clear                  the user answered
  round    <KEY> --verdict V --findings a,b --hash H [--signature S] [--new-info "..."] [--said-fixed]
  planrev  <KEY> --verdict V --gaps a,b
  decision <KEY> "<choice>" --why "..." [--alternatives "..."]
  status   <KEY> running|waiting|blocked|stopped|done [--reason "..."]
  claim    <KEY> [--force]                bind the run to this checkout (one session per ticket)
  ship     <KEY> --approve [--hours N]    the user's one yes: commit + push + open PR on this branch
  ship     <KEY> --pr <url>               PR opened; closes the approval
  ship     <KEY> --revoke                 drop an unused approval
  tracker  <KEY> "<status>"               record a tracker status move made with the user's yes
  show     <KEY>                          print state.json (for --resume)
  list                                    one line per run
  learn    "<learning>" --ticket KEY --source "..."   append to your learnings file
  render                                  re-render the dashboard
  where                                   print the runs folder and the dashboard path

Runs live in ${ROOT}`;

const git = (...a) => {
  try {
    return execFileSync("git", a, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
};
const STALE_MS = 20 * 60e3; // a claim older than this without a heartbeat can be taken over
const protectedBranch = (b) =>
  (CFG.git?.protectedBranches ?? ["main", "master"]).includes(b);

const a = args(process.argv.slice(2));
const [cmd, key, ...rest] = a._;

function fail(msg) {
  process.stderr.write(`state: ${msg}\n`);
  process.exit(1);
}

if (!cmd || cmd === "help" || a.help || a.h) {
  console.log(USAGE);
  process.exit(0);
}

try {
  switch (cmd) {
    case "init": {
      assertKey(key);
      const common = git(
        "rev-parse",
        "--path-format=absolute",
        "--git-common-dir",
      );
      const repo = common ? basename(dirname(common)) : null;
      if (existsSync(join(dir(key), "state.json")) && !a.force) {
        const old = load(key);
        if (old.repo && repo && old.repo !== repo)
          fail(
            `${key} already exists for repository "${old.repo}"; pick another key for this one (e.g. ${repo}-${key.replace(/^.*-/, "")})`,
          );
        fail(`${key} already exists; use "show" to resume, or --force`);
      }
      const s = {
        key,
        repo,
        title: a.title === true ? "" : (a.title ?? ""),
        status: "running",
        phase: "intake",
        phaseHistory: [{ phase: "intake", at: now() }],
        agent: null,
        gate: null,
        round: 0,
        rounds: [],
        planRevisions: [],
        stop: null,
        stuck: false,
        stuckNotifiedAt: null,
        createdAt: now(),
      };
      save(s);
      event(key, `run started${s.title ? ": " + s.title : ""}`);
      console.log(dir(key));
      break;
    }
    case "phase": {
      const p = rest[0];
      if (!PHASES.includes(p))
        fail(`unknown phase "${p}"; one of ${PHASES.join(", ")}`);
      const s = load(key);
      s.phase = p;
      s.phaseHistory.push({ phase: p, at: now() });
      s.stuck = false;
      if (p === "done") s.status = "done";
      save(s);
      event(key, `phase → ${p}`);
      break;
    }
    case "event": {
      const s = load(key);
      event(key, rest.join(" "));
      s.stuck = false;
      save(s);
      break;
    }
    case "agent": {
      const [name, action] = rest;
      const s = load(key);
      if (action === "start") {
        s.agent = { name, since: now() };
        event(key, `agent ${name} started`);
      } else if (action === "end") {
        s.agent = null;
        event(key, `agent ${name} returned${a.result ? " — " + a.result : ""}`);
      } else fail("agent action must be start or end");
      s.stuck = false;
      save(s);
      break;
    }
    case "gate": {
      const s = load(key);
      if (a.clear) {
        event(key, `gate cleared${s.gate ? ": " + s.gate.name : ""}`);
        s.gate = null;
        s.status = "running";
      } else {
        const [name, ...q] = rest;
        if (!name) fail("gate needs a name (or --clear)");
        s.gate = { name, question: q.join(" "), since: now() };
        s.status = "waiting";
        event(
          key,
          `waiting for user — ${name}${q.length ? ": " + q.join(" ") : ""}`,
        );
      }
      s.stuck = false;
      save(s);
      break;
    }
    case "round": {
      const s = load(key);
      const r = {
        n: s.rounds.length,
        at: now(),
        verdict: a.verdict,
        findingIds: list(a.findings).sort(),
        signature: typeof a.signature === "string" ? a.signature : null,
        hash: a.hash,
        newInfo: typeof a["new-info"] === "string" ? a["new-info"] : "",
        saidFixed: a["said-fixed"] === true,
      };
      if (!r.verdict || !r.hash) fail("round needs --verdict and --hash");
      s.rounds.push(r);
      s.round = r.n;
      save(s);
      event(
        key,
        `round ${r.n}: ${r.verdict}; findings [${r.findingIds.join(", ")}]; hash ${r.hash}${r.signature ? "; error " + r.signature : ""}`,
      );
      break;
    }
    case "planrev": {
      const s = load(key);
      const r = {
        n: s.planRevisions.length,
        at: now(),
        verdict: a.verdict,
        gapIds: list(a.gaps).sort(),
      };
      s.planRevisions.push(r);
      save(s);
      event(
        key,
        `plan check ${r.n}: ${r.verdict}; gaps [${r.gapIds.join(", ")}]`,
      );
      break;
    }
    case "decision": {
      assertKey(key);
      const p = join(dir(key), "decisions.md");
      if (!existsSync(p)) writeFileSync(p, `# Decisions — ${key}\n\n`);
      appendFileSync(
        p,
        `## ${rest.join(" ")}\n\n- When: ${now()}\n- Why: ${a.why ?? "—"}\n- Alternatives: ${a.alternatives ?? "—"}\n\n`,
      );
      const s = load(key);
      event(key, `decision: ${rest.join(" ")}`);
      save(s);
      break;
    }
    case "status": {
      const st = rest[0];
      if (!["running", "waiting", "blocked", "stopped", "done"].includes(st))
        fail("status must be running|waiting|blocked|stopped|done");
      const s = load(key);
      s.status = st;
      if (st === "stopped")
        s.stop = s.stop ?? { guardrail: "manual", detail: a.reason ?? "" };
      if (st === "blocked") s.blockReason = a.reason ?? "";
      else delete s.blockReason;
      save(s);
      event(key, `status → ${st}${a.reason ? " (" + a.reason + ")" : ""}`);
      break;
    }
    case "claim": {
      const s = load(key);
      const worktree = git("rev-parse", "--show-toplevel");
      const branch = git("branch", "--show-current");
      if (!worktree) fail("claim must run inside the ticket's git checkout");
      const held = s.owner && s.owner.worktree !== worktree;
      const fresh =
        s.heartbeat && Date.now() - Date.parse(s.heartbeat) < STALE_MS;
      if (held && fresh && s.status !== "done" && !a.force)
        fail(
          `${key} is held by ${s.owner.worktree} (${s.owner.branch}), heartbeat ${Math.round((Date.now() - Date.parse(s.heartbeat)) / 60000)} min ago. Continue it there, or --force if that session is gone.`,
        );
      for (const o of allStates())
        if (
          o.key !== key &&
          o.owner?.worktree === worktree &&
          o.status !== "done" &&
          o.status !== "stopped" &&
          o.heartbeat &&
          Date.now() - Date.parse(o.heartbeat) < STALE_MS &&
          !a.force
        )
          fail(
            `this checkout is running ${o.key}; one ticket per checkout — use /tickets:start ${key}`,
          );
      s.owner = { worktree, branch, since: now() };
      save(s);
      event(key, `claimed by ${worktree} on ${branch}`);
      console.log(JSON.stringify(s.owner));
      break;
    }
    case "ship": {
      const s = load(key);
      if (a.approve) {
        const branch = git("branch", "--show-current");
        if (!branch || protectedBranch(branch))
          fail(
            `refusing to approve shipping from "${branch || "detached HEAD"}"`,
          );
        if (!branch.toLowerCase().includes(key.toLowerCase()))
          fail(`branch ${branch} does not carry ${key}`);
        const hours = Number(a.hours ?? CFG.git?.shipApprovalHours ?? 2);
        s.ship = {
          branch,
          approvedAt: now(),
          expiresAt: new Date(Date.now() + hours * 36e5).toISOString(),
          pr: s.ship?.pr ?? null,
        };
        save(s);
        event(
          key,
          `ship approved by user: commit + push + PR on ${branch} (valid ${hours} h)`,
        );
      } else if (typeof a.pr === "string") {
        s.ship = { ...(s.ship ?? {}), pr: a.pr, expiresAt: now() };
        s.pr = a.pr;
        save(s);
        event(key, `PR opened: ${a.pr}`);
      } else if (a.revoke) {
        if (s.ship) s.ship.expiresAt = now();
        save(s);
        event(key, "ship approval revoked");
      } else fail("ship needs --approve, --pr <url> or --revoke");
      console.log(JSON.stringify(s.ship));
      break;
    }
    case "tracker": {
      const s = load(key);
      s.trackerStatus = rest.join(" ");
      save(s);
      event(key, `tracker → ${s.trackerStatus}`);
      break;
    }
    case "show":
      console.log(JSON.stringify(load(key), null, 2));
      break;
    case "list":
      for (const s of allStates())
        console.log(
          `${s.key}\t${s.status}\t${s.phase}\tround ${s.round}\t${s.repo ?? "—"}\t${s.title}`,
        );
      break;
    case "learn": {
      const text = [key, ...rest].filter(Boolean).join(" ");
      if (!text) fail("learn needs the learning text");
      // Learnings go to your own file: files.learnings when set, else $TICKETS_HOME/learnings.md.
      const p = expand(CFG.files?.learnings) || join(BASE, "learnings.md");
      mkdirSync(dirname(p), { recursive: true });
      if (!existsSync(p)) writeFileSync(p, "# Learnings\n\n");
      appendFileSync(
        p,
        `- ${now().slice(0, 10)} · ${a.ticket ?? "—"} · ${text} (source: ${a.source ?? "—"})\n`,
      );
      console.log(p);
      break;
    }
    case "render":
      renderDashboard();
      console.log(join(ROOT, "dashboard.html"));
      break;
    case "where":
      console.log(
        JSON.stringify({ runs: ROOT, dashboard: join(ROOT, "dashboard.html") }),
      );
      break;
    default:
      fail(`unknown command "${cmd}"\n${USAGE}`);
  }
} catch (e) {
  fail(e.message);
}

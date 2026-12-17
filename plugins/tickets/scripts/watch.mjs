#!/usr/bin/env node
// Watchdog for /tickets:orchestrate runs. It only reads state and warns; it never touches a session.
//
//   watch.mjs              check once: flag runs with no heartbeat for too long, notify, re-render
//   watch.mjs --install    macOS only: install a per-user LaunchAgent that runs the check every 5 min
//   watch.mjs --uninstall  remove it
//
// On other systems, schedule `node watch.mjs` with cron or a systemd timer instead.
// A run is "stuck" when its status is running, no gate is waiting on the user, and the heartbeat
// is older than TICKETS_STUCK_MIN (TICKETS_STUCK_AGENT_MIN while a subagent is working).

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, allStates, args, event, renderDashboard, save } from "./lib.mjs";
import { notify } from "./notify.mjs";

const STUCK_MIN = Number(process.env.TICKETS_STUCK_MIN || 15);
const STUCK_AGENT_MIN = Number(process.env.TICKETS_STUCK_AGENT_MIN || 45);
const LABEL = "local.tickets.watch";
const PLIST = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const a = args(process.argv.slice(2));

if (a.help) {
  console.log("usage: watch.mjs [--install | --uninstall]");
  process.exit(0);
}

if (a.install || a.uninstall) {
  if (process.platform !== "darwin") {
    console.error(
      "--install/--uninstall use a macOS LaunchAgent; elsewhere schedule `node watch.mjs` with cron.",
    );
    process.exit(2);
  }
}

if (a.install) {
  const script = fileURLToPath(import.meta.url);
  const log = join(ROOT, "watch.log");
  mkdirSync(join(homedir(), "Library", "LaunchAgents"), { recursive: true });
  mkdirSync(ROOT, { recursive: true });
  writeFileSync(
    PLIST,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array><string>${process.execPath}</string><string>${script}</string></array>
<key>StartInterval</key><integer>300</integer>
<key>RunAtLoad</key><true/>
<key>StandardOutPath</key><string>${log}</string>
<key>StandardErrorPath</key><string>${log}</string>
</dict></plist>
`,
  );
  try {
    execFileSync("launchctl", ["unload", PLIST], { stdio: "ignore" });
  } catch {
    /* not loaded yet */
  }
  execFileSync("launchctl", ["load", PLIST]);
  console.log(`installed ${PLIST} (every 5 min, log ${log})`);
  process.exit(0);
}

if (a.uninstall) {
  if (existsSync(PLIST)) {
    try {
      execFileSync("launchctl", ["unload", PLIST], { stdio: "ignore" });
    } catch {
      /* already unloaded */
    }
    rmSync(PLIST);
  }
  console.log(`removed ${PLIST}`);
  process.exit(0);
}

const nowMs = Date.now();
for (const s of allStates()) {
  if (s.status !== "running" || s.gate) continue;
  const limit = s.agent ? STUCK_AGENT_MIN : STUCK_MIN;
  const idleMin = Math.round((nowMs - Date.parse(s.heartbeat)) / 60000);
  if (idleMin < limit) continue;
  if (!s.stuck) {
    s.stuck = true;
    s.stuckNotifiedAt = new Date().toISOString();
    const where = s.agent ? `agent ${s.agent.name}` : `phase ${s.phase}`;
    event(s.key, `watchdog: no heartbeat for ${idleMin} min (${where})`);
    const hb = s.heartbeat;
    save(s, { touch: false }); // keep the real last-activity time
    notify(
      `${s.key} looks stuck`,
      `No progress for ${idleMin} min (${where}).`,
    );
    console.log(`${s.key}: stuck for ${idleMin} min since ${hb}`);
  }
}
renderDashboard();

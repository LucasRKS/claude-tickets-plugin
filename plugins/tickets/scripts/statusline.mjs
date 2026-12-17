#!/usr/bin/env node
// Claude Code statusLine command: in a checkout claimed by a ticket run it shows
//   repo ⎇ feat/PROJ-123-… │ PROJ-123 · grill · ◆ waiting on you: grill │ Opus · ctx 42%
// elsewhere just the folder, branch, model and context use. Must stay fast and never fail.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { loadConfig } from "./config.mjs";

let input = {};
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  /* no stdin */
}
const cwd = input.workspace?.current_dir || input.cwd || process.cwd();
const git = (...a) => {
  try {
    return execFileSync("git", ["-C", cwd, ...a], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 800,
    }).trim();
  } catch {
    return "";
  }
};
const top = git("rev-parse", "--show-toplevel");
const branch = top ? git("branch", "--show-current") : "";
const dim = (s) => `\x1b[2m${s}\x1b[22m`;
const color = (c, s) => `\x1b[${c}m${s}\x1b[39m`;

let ticket = "";
if (top) {
  try {
    const root = loadConfig(cwd).config.handoffDir;
    for (const d of existsSync(root) ? readdirSync(root) : []) {
      const p = join(root, d, "state.json");
      if (!existsSync(p)) continue;
      const s = JSON.parse(readFileSync(p, "utf8"));
      if (s.owner?.worktree !== top || s.status === "done") continue;
      const st = s.stuck ? "stuck" : s.status;
      const tag =
        st === "waiting"
          ? color(33, `◆ waiting on you${s.gate ? ": " + s.gate.name : ""}`)
          : st === "blocked"
            ? color(91, "⏸ blocked")
            : st === "stopped"
              ? color(31, "■ stopped")
              : st === "stuck"
                ? color(91, "▲ stuck")
                : color(
                    34,
                    `● ${s.agent ? s.agent.name.replace(/^ticket-/, "") + " working" : "running"}`,
                  );
      ticket = `${s.key} · ${s.phase}${s.round ? " · r" + s.round : ""} · ${tag}`;
      break;
    }
  } catch {
    /* unreadable state */
  }
}

const model = input.model?.display_name || "";
const ctx = input.context_window?.used_percentage;
const parts = [
  top ? `${basename(top)}${branch ? dim(" ⎇ " + branch) : ""}` : basename(cwd),
  ticket,
  [model, ctx != null ? `ctx ${Math.round(ctx)}%` : ""]
    .filter(Boolean)
    .join(" · "),
].filter(Boolean);
process.stdout.write(parts.join(dim(" │ ")));

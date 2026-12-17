#!/usr/bin/env node
// Makes a fresh git worktree work like the main checkout.
//
//   worktree-setup.mjs --check   report what this worktree is missing (fast, changes nothing)
//   worktree-setup.mjs --run     copy the missing local files from the main checkout (never
//                                overwrites), then run worktree.setupCommands not yet run here
//   worktree-setup.mjs --hook    SessionStart hook: when something is missing, tell Claude to ask
//                                the user before running --run (prints hook JSON, never installs)
//
// Local files = gitignored files matching worktree.copyIgnored in the tickets config (default:
// .env, .env.*, .claude/settings.local.json). They are copied byte for byte; this script never
// prints their contents, only their paths. setupCommands is a list of commands, each a string
// ("npm ci") or an argv array (["npm", "ci"]), run in order without a shell.

import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.mjs";

const mode = process.argv[2] || "--check";
const SELF = fileURLToPath(import.meta.url);

if (mode === "--help") {
  console.log(
    "usage: worktree-setup.mjs --check | --run [--no-install] | --hook",
  );
  process.exit(0);
}

const git = (cwd, ...a) =>
  execFileSync("git", ["-C", cwd, ...a], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

function context(cwd) {
  let top, gitDir, common;
  try {
    top = git(cwd, "rev-parse", "--show-toplevel");
    gitDir = resolve(top, git(top, "rev-parse", "--git-dir"));
    common = resolve(top, git(top, "rev-parse", "--git-common-dir"));
  } catch {
    return null;
  }
  const main = dirname(common);
  return { top, main, gitDir, isWorktree: gitDir !== common && main !== top };
}

const asArgv = (c) =>
  Array.isArray(c) ? c.map(String) : String(c).trim().split(/\s+/);
const label = (c) => asArgv(c).join(" ");

function localFiles(main, patterns) {
  if (!patterns.length) return [];
  let out = "";
  try {
    out = git(
      main,
      "ls-files",
      "--others",
      "--ignored",
      "--exclude-standard",
      "--",
      ...patterns.map((p) => (p.includes("/") ? p : `:(glob)**/${p}`)),
    );
  } catch {
    return [];
  }
  return out.split("\n").filter(
    (p) =>
      p &&
      !p.endsWith("/") && // a nested git checkout is listed as a directory: never copy it
      !p.startsWith(".claude/worktrees/") &&
      !p.includes("node_modules/") &&
      !p.endsWith(".bak") &&
      !p.endsWith(".example"),
  );
}

const stampPath = (ctx) => join(ctx.gitDir, "tickets-worktree-setup.json");
function stamp(ctx) {
  try {
    return JSON.parse(readFileSync(stampPath(ctx), "utf8"));
  } catch {
    return { done: [] };
  }
}

function check(ctx, cfg) {
  const { top, main } = ctx;
  const missingFiles = localFiles(main, cfg.worktree?.copyIgnored ?? []).filter(
    (p) =>
      !existsSync(join(top, p)) &&
      // skip folders that do not exist on this worktree's branch; .claude/ is always created
      (p.startsWith(".claude/") || existsSync(join(top, dirname(p)))),
  );
  const done = new Set(stamp(ctx).done);
  const pendingCommands = (cfg.worktree?.setupCommands ?? [])
    .map(label)
    .filter((c) => !done.has(c));
  return { missingFiles, pendingCommands };
}

if (mode === "--hook") {
  // Quiet unless this is a worktree that is not ready. Never installs anything.
  let input = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    /* no hook input: use the process cwd */
  }
  const cwd = input.cwd || process.cwd();
  const c = context(cwd);
  if (!c || !c.isWorktree) process.exit(0);
  const r = check(c, loadConfig(cwd).config);
  if (!r.missingFiles.length && !r.pendingCommands.length) process.exit(0);
  const parts = [];
  if (r.missingFiles.length)
    parts.push(`${r.missingFiles.length} gitignored local files missing`);
  if (r.pendingCommands.length)
    parts.push(`setup commands not run yet: ${r.pendingCommands.join("; ")}`);
  const msg =
    `This session is in a git worktree (${c.top}) of ${c.main} that is not fully set up: ${parts.join("; ")}.` +
    ` Before any other work, tell the user this in one short message and ask whether to run the setup:` +
    ` node "${SELF}" --run` +
    ` (copies the missing gitignored files from the main checkout without showing them, then runs the setup commands).` +
    ` Run it only after the user says yes, in the background, and report its summary.` +
    (r.missingFiles.includes(".claude/settings.local.json")
      ? " settings.local.json is among them, so after the setup the user should start a new session in this worktree for those settings to load."
      : "");
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: msg,
      },
    }),
  );
  process.exit(0);
}

const ctx = context(process.cwd());
if (!ctx) {
  console.error("not inside a git repository");
  process.exit(1);
}
const cfg = loadConfig(process.cwd()).config;
const { top, main, isWorktree } = ctx;

if (mode === "--check") {
  console.log(
    JSON.stringify(
      { worktree: top, main, isWorktree, ...check(ctx, cfg) },
      null,
      2,
    ),
  );
  process.exit(0);
}

if (mode === "--run") {
  if (!isWorktree) {
    console.log(`Not a worktree (${top} is the main checkout); nothing to do.`);
    process.exit(0);
  }
  const r = check(ctx, cfg);
  const lines = [];
  for (const p of r.missingFiles) {
    mkdirSync(join(top, dirname(p)), { recursive: true });
    copyFileSync(join(main, p), join(top, p));
  }
  lines.push(
    `copied ${r.missingFiles.length} local files${r.missingFiles.length ? ": " + r.missingFiles.join(", ") : ""}`,
  );
  let ok = true;
  if (process.argv.includes("--no-install"))
    lines.push("setup commands skipped (--no-install)");
  else {
    const st = stamp(ctx);
    for (const c of cfg.worktree?.setupCommands ?? []) {
      const name = label(c);
      if (!r.pendingCommands.includes(name)) {
        lines.push(`${name}: skipped (already done)`);
        continue;
      }
      const [cmd, ...argv] = asArgv(c);
      const t = Date.now();
      const p = spawnSync(cmd, argv, {
        cwd: top,
        stdio: ["ignore", "inherit", "inherit"],
      });
      const good = p.status === 0;
      lines.push(
        `${name}: ${good ? "ok" : "FAILED (exit " + p.status + ")"} in ${Math.round((Date.now() - t) / 1000)}s`,
      );
      if (!good) {
        ok = false;
        break;
      }
      st.done.push(name);
      writeFileSync(
        stampPath(ctx),
        JSON.stringify({ ...st, at: new Date().toISOString() }) + "\n",
      );
    }
  }
  console.log("\nworktree setup summary\n- " + lines.join("\n- "));
  process.exit(ok ? 0 : 1);
}

console.error(
  "usage: worktree-setup.mjs --check | --run [--no-install] | --hook",
);
process.exit(2);

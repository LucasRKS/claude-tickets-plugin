#!/usr/bin/env node
// One call that gives a skill everything it needs to start: the resolved configuration, the
// checkout, the run bound to it, worktree readiness, the other live runs and (with --gh) GitHub
// access. Always exits 0.
//   context.mjs [--gh]

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BASE, ROOT, allStates, language } from "./lib.mjs";
import {
  HOME_DIR,
  PLUGIN_DIR,
  USER_CONFIG,
  expand,
  loadConfig,
  proseFile,
} from "./config.mjs";

if (process.argv.includes("--help")) {
  console.log(
    "usage: context.mjs [--gh]   prints the resolved config, checkout and runs as JSON",
  );
  process.exit(0);
}

const here = dirname(fileURLToPath(import.meta.url));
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
const node = (script, ...a) => {
  const r = spawnSync(process.execPath, [join(here, script), ...a], {
    encoding: "utf8",
    timeout: 20000,
  });
  try {
    return JSON.parse(r.stdout);
  } catch {
    return null;
  }
};

const { config, sources, errors } = loadConfig();
const top = git("rev-parse", "--show-toplevel");
const learnings = [
  join(PLUGIN_DIR, "config", "learnings.md"),
  join(HOME_DIR, "learnings.md"),
  expand(config.files?.learnings),
].filter((p, i, all) => p && existsSync(p) && all.indexOf(p) === i);

const out = {
  language: language(),
  config,
  configSources: sources,
  configErrors: errors,
  paths: {
    home: BASE,
    userConfig: USER_CONFIG,
    userConfigExists: existsSync(USER_CONFIG),
    handoffRoot: ROOT,
    dashboard: join(ROOT, "dashboard.html"),
    questionTriage: proseFile(config, "questionTriage", "question-triage.md"),
    exclusions: proseFile(config, "exclusions", "exclusions.md"),
    learnings,
  },
  checkout: null,
  runHere: null,
  worktree: null,
  liveRuns: [],
  github: null,
};
if (top) {
  const porcelain = git("status", "--porcelain");
  const common = git("rev-parse", "--path-format=absolute", "--git-common-dir");
  out.checkout = {
    path: top,
    mainCheckout: dirname(common),
    isWorktree: dirname(common) !== top,
    branch: git("branch", "--show-current") || "(detached)",
    dirtyFiles: porcelain ? porcelain.split("\n").length : 0,
  };
  const wt = node("worktree-setup.mjs", "--check");
  if (wt)
    out.worktree = {
      ready: !(wt.missingFiles?.length || wt.pendingCommands?.length),
      missingFiles: wt.missingFiles?.length ?? 0,
      pendingCommands: wt.pendingCommands ?? [],
    };
}
const fresh = (s) =>
  s.heartbeat && Date.now() - Date.parse(s.heartbeat) < 20 * 60e3;
for (const s of allStates()) {
  if (s.status === "done") continue;
  const row = {
    key: s.key,
    repo: s.repo ?? null,
    status: s.stuck ? "stuck" : s.status,
    phase: s.phase,
    gate: s.gate?.name ?? null,
    worktree: s.owner?.worktree ?? null,
    live: Boolean(fresh(s)),
  };
  if (top && s.owner?.worktree === top) out.runHere = row;
  out.liveRuns.push(row);
}
if (process.argv.includes("--gh")) out.github = node("ghf.mjs", "--check");
console.log(JSON.stringify(out, null, 1));

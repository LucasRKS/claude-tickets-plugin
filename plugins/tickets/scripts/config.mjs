// Configuration for the tickets plugin. One JSON file, deep-merged in this order (later wins):
//   1. <plugin>/config/defaults.json          shipped defaults
//   2. $TICKETS_HOME/config.json              your personal config (TICKETS_HOME defaults to ~/.claude/tickets)
//   3. <repo>/.claude/tickets.json            optional per-repository overrides (handoffDir is ignored here)
// No dependencies; never throws on a missing or broken file (a broken file is reported in `errors`).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PLUGIN_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const DEFAULTS_FILE = join(PLUGIN_DIR, "config", "defaults.json");
export const HOME_DIR = expand(
  process.env.TICKETS_HOME || join(homedir(), ".claude", "tickets"),
);
export const USER_CONFIG = join(HOME_DIR, "config.json");

export function expand(p) {
  if (typeof p !== "string" || !p) return p;
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return join(homedir(), p.slice(2));
  return p;
}

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
export function merge(base, over) {
  if (!isObj(over)) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (k.startsWith("_")) continue; // "_comment" keys are documentation only
    out[k] = isObj(v) && isObj(base?.[k]) ? merge(base[k], v) : v;
  }
  return out;
}

function readJson(p, errors) {
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch (e) {
    errors.push(`${p}: ${e.message}`);
    return null;
  }
}

export function repoTop(cwd = process.cwd()) {
  try {
    return execFileSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

export function loadConfig(cwd = process.cwd()) {
  const errors = [];
  const sources = [DEFAULTS_FILE];
  let cfg = readJson(DEFAULTS_FILE, errors) ?? {};
  const user = readJson(USER_CONFIG, errors);
  if (user) {
    cfg = merge(cfg, user);
    sources.push(USER_CONFIG);
  }
  const top = repoTop(cwd);
  const repoFile = top ? join(top, ".claude", "tickets.json") : "";
  const repo = repoFile ? readJson(repoFile, errors) : null;
  if (repo) {
    const { handoffDir: _ignored, ...rest } = repo; // run state must not move with the checkout
    cfg = merge(cfg, rest);
    sources.push(repoFile);
  }
  cfg.handoffDir = expand(process.env.TICKETS_HANDOFF_ROOT || cfg.handoffDir || join(HOME_DIR, 'runs'));
  return { config: cfg, sources, errors };
}

// A prose config file (question triage, exclusions, learnings): the configured path, else the
// copy in $TICKETS_HOME, else the shipped default in <plugin>/config.
export function proseFile(cfg, key, name) {
  const set = expand(cfg?.files?.[key]);
  if (set && existsSync(set)) return set;
  for (const d of [HOME_DIR, join(PLUGIN_DIR, "config")]) {
    const p = join(d, name);
    if (existsSync(p)) return p;
  }
  return null;
}

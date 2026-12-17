// Shared helpers for the tickets plugin scripts: paths, state I/O, events, dashboard rendering.
// State lives outside the repo, one folder per ticket: <handoffDir>/<KEY>/state.json + events.md.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  appendFileSync,
  renameSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { renderDashboard as renderDashboardHtml } from "./dashboard.mjs";
import { HOME_DIR, PLUGIN_DIR, loadConfig } from "./config.mjs";

export { PLUGIN_DIR };
export const CFG = loadConfig().config;
export const BASE = HOME_DIR;
export const ROOT = CFG.handoffDir;

export const PHASES = [
  "intake",
  "translate",
  "explain",
  "knowledge",
  "triage",
  "grill",
  "plan",
  "plan-validate",
  "implement",
  "review",
  "fix",
  "api-collection",
  "pr",
  "done",
];

// The language the plugin talks to this developer in. Per user, not per repo:
// TICKETS_LANGUAGE, else `language` in the tickets config, else Claude Code's own `language`
// setting, else English.
export function language() {
  const env = (process.env.TICKETS_LANGUAGE || "").trim();
  if (env) return env;
  if (typeof CFG.language === "string" && CFG.language.trim())
    return CFG.language.trim();
  try {
    const v = JSON.parse(
      readFileSync(join(homedir(), ".claude", "settings.json"), "utf8"),
    ).language;
    if (typeof v === "string" && v.trim()) return v.trim();
  } catch {
    /* no settings file, or not JSON: fall through to the default */
  }
  return "English";
}

export const now = () => new Date().toISOString();
export const dir = (key) => join(ROOT, key);
const statePath = (key) => join(dir(key), "state.json");

// Keys become folder and branch names: letters, digits, dashes and underscores only.
// Examples: PROJ-123 (Jira), GH-42 (GitHub issue), ENG-7 (Linear), ADHOC-20260101-0930 (pasted).
export function assertKey(key) {
  if (!key || !/^[A-Za-z][A-Za-z0-9]*-[A-Za-z0-9_-]+$/.test(key)) {
    throw new Error(
      `invalid ticket key "${key ?? ""}" (expected something like PROJ-123, GH-42 or ADHOC-...)`,
    );
  }
}

export function load(key) {
  assertKey(key);
  const p = statePath(key);
  if (!existsSync(p)) throw new Error(`no state for ${key} at ${p}`);
  return JSON.parse(readFileSync(p, "utf8"));
}

export function save(state, { touch = true } = {}) {
  state.updatedAt = now();
  if (touch) state.heartbeat = state.updatedAt; // the watchdog saves without touching
  mkdirSync(dir(state.key), { recursive: true });
  const p = statePath(state.key);
  writeFileSync(p + ".tmp", JSON.stringify(state, null, 2) + "\n");
  renameSync(p + ".tmp", p); // atomic: the dashboard never reads half a file
  renderDashboard();
}

export function event(key, text) {
  mkdirSync(dir(key), { recursive: true });
  const p = join(dir(key), "events.md");
  if (!existsSync(p)) writeFileSync(p, `# Events — ${key}\n\n`);
  appendFileSync(p, `- ${now()} — ${String(text).replace(/\n+/g, " ")}\n`);
}

export function allStates() {
  if (!existsSync(ROOT)) return [];
  return readdirSync(ROOT, { withFileTypes: true })
    .filter(
      (d) => d.isDirectory() && existsSync(join(ROOT, d.name, "state.json")),
    )
    .map((d) => {
      try {
        return JSON.parse(
          readFileSync(join(ROOT, d.name, "state.json"), "utf8"),
        );
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

// The link to a ticket, from ticketSource.urlTemplate ({key}, {number}), else derived from the
// Jira site or the GitHub repo; '' when nothing is configured.
export function ticketUrl(key) {
  const src = CFG.ticketSource ?? {};
  const number = String(key).replace(/^.*-/, "");
  if (src.urlTemplate)
    return src.urlTemplate.replace("{key}", key).replace("{number}", number);
  if (src.type === "jira" && src.jira?.site)
    return `https://${src.jira.site}/browse/${key}`;
  const repo = src.github?.repo || CFG.git?.github?.repo;
  if (src.type === "github" && repo)
    return `https://github.com/${repo}/issues/${number}`;
  return "";
}

export function renderDashboard() {
  try {
    const links = Object.fromEntries(
      allStates().map((s) => [s.key, ticketUrl(s.key)]),
    );
    renderDashboardHtml({
      root: ROOT,
      states: allStates(),
      phases: PHASES,
      links,
    });
  } catch (err) {
    process.stderr.write(`dashboard: ${err.message}\n`); // never break a state save
  }
}

export function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      out[k] = v;
    } else out._.push(a);
  }
  return out;
}

export const list = (v) =>
  typeof v === "string" && v.trim()
    ? v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

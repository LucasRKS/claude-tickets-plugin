// Tests for the tickets plugin's scripts and PreToolUse guards.
// Run: node --test plugins/tickets/tests/   (Node 20+, git on PATH; no network, no gh, no tracker)
//
// Each test runs the real script as a child process, the way Claude Code runs a hook: JSON on stdin,
// a permission decision (or nothing) on stdout. Run state goes to a throwaway TICKETS_HOME, and git
// checks run against a throwaway repository, so nothing touches your own runs or checkouts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts");
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "tickets-test-")));
const HOME_DIR = join(tmp, "home");
const RUNS = join(HOME_DIR, "runs");
// A git hook may export GIT_DIR and friends: drop them, or `git init` below could touch the outer repo.
const CLEAN = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
);
const ENV = {
  ...CLEAN,
  HOME: tmp,
  TICKETS_HOME: HOME_DIR,
  TICKETS_NO_NOTIFY: "1",
  TICKETS_LANGUAGE: "",
};
delete ENV.TICKETS_HANDOFF_ROOT;
delete ENV.CLAUDE_PLUGIN_ROOT;

// A scratch repository on a ticket branch.
const REPO = join(tmp, "repo");
mkdirSync(REPO);
const git = (...a) =>
  execFileSync("git", ["-C", REPO, ...a], {
    env: CLEAN,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
git("init", "-q");
git("checkout", "-q", "-b", "feat/PROJ-9001-test");
git(
  "-c",
  "user.name=t",
  "-c",
  "user.email=t@example.invalid",
  "commit",
  "-q",
  "--allow-empty",
  "-m",
  "init",
);

const run = (script, args = [], input, env = {}) =>
  spawnSync("node", [join(SCRIPTS, script), ...args], {
    cwd: REPO,
    encoding: "utf8",
    input: input === undefined ? undefined : JSON.stringify(input),
    env: { ...ENV, ...env },
  });
const state = (...a) => {
  const r = run("state.mjs", a);
  assert.equal(r.status, 0, `state.mjs ${a.join(" ")} failed: ${r.stderr}`);
  return r.stdout;
};
const decision = (script, input, env) => {
  const out = run(script, [], input, env).stdout.trim();
  return out ? JSON.parse(out).hookSpecificOutput.permissionDecision : "none";
};
const bash = (command, extra = {}) =>
  decision("git-guard.mjs", {
    tool_name: "Bash",
    cwd: REPO,
    session_id: "S",
    tool_input: { command },
    ...extra,
  });
const mcp = (tool, extra = {}, env) =>
  decision(
    "tracker-guard.mjs",
    { tool_name: tool, cwd: REPO, session_id: "S", tool_input: {}, ...extra },
    env,
  );

state("init", "PROJ-9001", "--title", "guard tests");
state("claim", "PROJ-9001");

test("state: --help prints usage and runs live under TICKETS_HOME/runs", () => {
  const r = run("state.mjs", ["--help"]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /usage: state\.mjs/);
  assert.match(
    readFileSync(join(RUNS, "PROJ-9001", "state.json"), "utf8"),
    /"key": "PROJ-9001"/,
  );
});

test("git-guard: destructive pushes and merges are always denied", () => {
  assert.equal(bash("git push --force origin feat/PROJ-9001-test"), "deny");
  assert.equal(bash("git push origin +feat/PROJ-9001-test"), "deny");
  assert.equal(bash("git push origin main"), "deny");
  assert.equal(bash("git push origin HEAD:develop"), "deny");
  assert.equal(bash("gh pr merge 12 --squash"), "deny");
});

test("git-guard: attribution trailers and --author are denied", () => {
  assert.equal(bash('git commit -m "x" -m "Co-Authored-By: someone"'), "deny");
  assert.equal(
    bash('git commit --author "x <x@example.invalid>" -m "x"'),
    "deny",
  );
});

test("git-guard: commit, push and PR need the ticket's ship approval, which covers only its branch", () => {
  assert.equal(bash('git commit -m "feat(x): y (PROJ-9001)"'), "ask");
  assert.equal(bash("git push -u origin feat/PROJ-9001-test"), "ask");
  assert.equal(bash("gh pr create --base main --draft"), "ask");

  state("ship", "PROJ-9001", "--approve");
  assert.equal(bash('git commit -m "feat(x): y (PROJ-9001)"'), "allow");
  assert.equal(bash("git push -u origin feat/PROJ-9001-test"), "allow");
  assert.equal(
    bash("gh pr create --base main --assignee @me --title t --body-file b.md"),
    "allow",
  );
  assert.equal(bash("git push origin feat/PROJ-1-other"), "ask");
  assert.equal(bash("git add -A"), "deny");

  state("ship", "PROJ-9001", "--pr", "https://example.invalid/pull/1");
  assert.equal(bash("git push origin feat/PROJ-9001-test"), "ask");
});

test("git-guard: ticket subagents may not run git writes or publishing gh commands", () => {
  const sub = { agent_type: "tickets:ticket-implementer", agent_id: "a1" };
  assert.equal(bash('git commit -m "x"', sub), "deny");
  assert.equal(bash("gh pr create --base main", sub), "deny");
  assert.equal(bash("gh issue comment 3 --body x", sub), "deny");
  assert.equal(bash("git status --porcelain", sub), "none");
  assert.equal(bash("gh issue view 3", sub), "none");
});

test("tracker-guard: reads pass, writes are denied by default and asked when allowed", () => {
  assert.equal(mcp("mcp__atlassian__getJiraIssue"), "none");
  assert.equal(mcp("mcp__linear__list_issues"), "none");
  assert.equal(mcp("mcp__atlassian__transitionJiraIssue"), "deny");
  assert.equal(mcp("mcp__linear__create_comment"), "deny");
  assert.equal(
    mcp("mcp__some-other-server__create_thing"),
    "none",
    "non-tracker servers are not touched",
  );

  writeFileSync(
    join(HOME_DIR, "config.json"),
    JSON.stringify({ tracker: { writes: "ask" } }),
  );
  try {
    assert.equal(mcp("mcp__atlassian__transitionJiraIssue"), "ask");
    assert.equal(
      mcp("mcp__atlassian__addCommentToJiraIssue", {
        agent_type: "tickets:ticket-researcher",
      }),
      "deny",
      "subagents never write to the tracker",
    );
  } finally {
    writeFileSync(join(HOME_DIR, "config.json"), "{}");
  }
});

test("path-guard: the API collection agent writes only under the runs folder", () => {
  const agent = {
    tool_name: "Write",
    cwd: REPO,
    agent_type: "tickets:ticket-api-collection",
    agent_id: "p1",
  };
  const w = (file_path) =>
    decision("path-guard.mjs", { ...agent, tool_input: { file_path } });
  assert.equal(w(join(REPO, "src", "x.ts")), "deny");
  assert.equal(w(join(RUNS, "PROJ-9001", "5_api", "c.json")), "none");
});

test("state: one ticket per worktree, one worktree per ticket", () => {
  state("init", "PROJ-9002", "--title", "second");
  const r = run("state.mjs", ["claim", "PROJ-9002"]);
  assert.notEqual(
    r.status,
    0,
    "a second ticket must not claim a checkout that runs another one",
  );
});

test("guardrails: the same findings twice stop the fix loop", () => {
  state("init", "GH-1", "--title", "loop");
  state(
    "round",
    "GH-1",
    "--verdict",
    "REQUEST_CHANGES",
    "--findings",
    "a,b",
    "--hash",
    "h1",
  );
  let g = JSON.parse(run("guardrails.mjs", ["GH-1"]).stdout);
  assert.equal(g.stop, false);
  state(
    "round",
    "GH-1",
    "--verdict",
    "REQUEST_CHANGES",
    "--findings",
    "b,a",
    "--hash",
    "h2",
  );
  g = JSON.parse(run("guardrails.mjs", ["GH-1"]).stdout);
  assert.equal(g.stop, true);
  assert.equal(g.guardrail, "a");
});

test("config: user config and per-repo overrides merge over the defaults", () => {
  const ctx = () => JSON.parse(run("context.mjs").stdout);
  assert.equal(ctx().config.git.baseBranch, "main");
  assert.match(ctx().paths.questionTriage, /config[/\\]question-triage\.md$/);
  writeFileSync(
    join(HOME_DIR, "config.json"),
    JSON.stringify({ git: { baseBranch: "develop" } }),
  );
  mkdirSync(join(REPO, ".claude"), { recursive: true });
  writeFileSync(
    join(REPO, ".claude", "tickets.json"),
    JSON.stringify({ verify: { command: "make check" }, handoffDir: "/nope" }),
  );
  writeFileSync(join(HOME_DIR, "question-triage.md"), "# mine\n");
  try {
    const c = ctx();
    assert.equal(c.config.git.baseBranch, "develop");
    assert.equal(c.config.verify.command, "make check");
    assert.equal(
      c.config.handoffDir,
      RUNS,
      "a repo file cannot move the runs folder",
    );
    assert.equal(c.paths.questionTriage, join(HOME_DIR, "question-triage.md"));
  } finally {
    writeFileSync(join(HOME_DIR, "config.json"), "{}");
  }
});

test("language: TICKETS_LANGUAGE, else the config, else English", () => {
  const lang = (env) =>
    JSON.parse(run("context.mjs", [], undefined, env).stdout).language;
  assert.equal(lang({ TICKETS_LANGUAGE: "German" }), "German");
  assert.equal(lang({}), "English");
});

test("stop hook: notifies once per gate, in the developer's language", () => {
  const path = join(RUNS, "PROJ-9001", "state.json");
  const s = JSON.parse(readFileSync(path, "utf8"));
  s.owner.sessionId = "S1";
  writeFileSync(path, JSON.stringify(s));
  state("gate", "PROJ-9001", "grill", "Which module?");
  const stop = (lang) =>
    run(
      "run-hooks.mjs",
      ["stop"],
      { session_id: "S1", cwd: REPO },
      { TICKETS_LANGUAGE: lang },
    ).stderr;
  assert.match(stop("Spanish"), /PROJ-9001 te espera — grill: Which module\?/);
  assert.equal(stop("Spanish"), "", "the same gate is not notified twice");
});

test("scope: outside a ticket run the guards stay silent", () => {
  const other = join(tmp, "other");
  mkdirSync(other);
  execFileSync("git", ["-C", other, "init", "-q"], { env: CLEAN });
  const at = (script, input) => {
    const out = spawnSync("node", [join(SCRIPTS, script)], {
      cwd: other,
      encoding: "utf8",
      input: JSON.stringify({ cwd: other, ...input }),
      env: ENV,
    }).stdout.trim();
    return out ? JSON.parse(out).hookSpecificOutput.permissionDecision : "none";
  };
  assert.equal(
    at("git-guard.mjs", {
      tool_name: "Bash",
      tool_input: { command: "git commit -m x" },
    }),
    "none",
  );
  assert.equal(
    at("git-guard.mjs", {
      tool_name: "Bash",
      tool_input: { command: "gh pr merge 1" },
    }),
    "none",
  );
  assert.equal(
    at("tracker-guard.mjs", {
      tool_name: "mcp__atlassian__editJiraIssue",
      tool_input: {},
    }),
    "none",
  );
  // ...but a ticket subagent is always in scope.
  assert.equal(
    at("git-guard.mjs", {
      tool_name: "Bash",
      agent_type: "tickets:ticket-implementer",
      tool_input: { command: "git commit -m x" },
    }),
    "deny",
  );
});

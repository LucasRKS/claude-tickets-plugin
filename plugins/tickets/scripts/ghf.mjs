#!/usr/bin/env node
// gh for this repository: `node ghf.mjs pr view 123`.
// Reads git.github from the tickets config ({repo, account}). With "account" set, that gh account's
// token goes to gh through the environment of this one process (the active gh account is not
// switched, nothing is printed); without it, gh's active account is used. With "repo" empty, gh
// works out the repository from the current checkout as usual.
//   ghf.mjs --check   prints {account, repo, signedIn, repoAccess, canPush}

import { execFileSync, spawnSync } from "node:child_process";
import { loadConfig } from "./config.mjs";

const gh = loadConfig().config.git?.github ?? {};
const account = gh.account || "";
const args = process.argv.slice(2);

function token() {
  return execFileSync(
    "gh",
    ["auth", "token", ...(account ? ["--user", account] : [])],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    },
  ).trim();
}

function repoFromCheckout(env) {
  const r = spawnSync(
    "gh",
    ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"],
    {
      encoding: "utf8",
      env,
    },
  );
  return r.status === 0 ? r.stdout.trim() : "";
}

if (args[0] === "--help") {
  console.log("usage: ghf.mjs --check | <any gh arguments>");
  process.exit(0);
}

if (args[0] === "--check") {
  const out = {
    account: account || null,
    repo: gh.repo || null,
    signedIn: false,
    repoAccess: false,
    canPush: false,
  };
  try {
    const t = token();
    const env = { ...process.env, GH_TOKEN: t };
    out.signedIn = Boolean(t);
    if (!account) {
      const who = spawnSync("gh", ["api", "user", "--jq", ".login"], {
        encoding: "utf8",
        env,
      });
      out.account = who.stdout.trim() || null;
      out.activeAccount = true;
    }
    out.repo = out.repo || repoFromCheckout(env) || null;
    if (out.repo) {
      const r = spawnSync(
        "gh",
        ["api", `repos/${out.repo}`, "--jq", ".permissions.push"],
        {
          encoding: "utf8",
          env,
        },
      );
      out.repoAccess = r.status === 0;
      out.canPush = r.stdout.trim() === "true";
    }
  } catch {
    /* not signed in */
  }
  console.log(JSON.stringify(out));
  process.exit(0);
}

let t;
try {
  t = token();
} catch {
  process.stderr.write(
    account
      ? `ghf: gh account "${account}" is not signed in. Run: gh auth login (then gh auth switch back if needed)\n`
      : "ghf: gh is not signed in. Run: gh auth login\n",
  );
  process.exit(2);
}
const env = { ...process.env, GH_TOKEN: t, GH_PROMPT_DISABLED: "1" };
if (gh.repo) env.GH_REPO = gh.repo;
const r = spawnSync("gh", args, { stdio: "inherit", env });
process.exit(r.status ?? 1);

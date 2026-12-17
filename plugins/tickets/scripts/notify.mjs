// Best-effort desktop notification: macOS (osascript) or Linux (notify-send); elsewhere nothing.
// TICKETS_NO_NOTIFY=1 or "notifications": false in the config prints to stderr instead.

import { execFileSync } from "node:child_process";
import { CFG } from "./lib.mjs";

export function notify(title, text) {
  if (process.env.TICKETS_NO_NOTIFY || CFG.notifications === false) {
    process.stderr.write(`notify: ${title} — ${text}\n`);
    return;
  }
  const q = (s) => String(s).replace(/["\\]/g, "'").slice(0, 180);
  try {
    if (process.platform === "darwin")
      execFileSync(
        "osascript",
        [
          "-e",
          `display notification "${q(text)}" with title "${q(title)}" sound name "Glass"`,
        ],
        { stdio: "ignore", timeout: 3000 },
      );
    else if (process.platform === "linux")
      execFileSync("notify-send", [q(title), q(text)], {
        stdio: "ignore",
        timeout: 3000,
      });
  } catch {
    /* no notification center (CI, ssh) */
  }
}

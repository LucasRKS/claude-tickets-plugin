#!/usr/bin/env node
// Prints a 12-character hash of the working tree's change against HEAD: tracked diff plus the
// contents of untracked, non-ignored files. Run it from the repo root. Read-only.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const git = (...a) => execFileSync('git', a, { maxBuffer: 256 * 1024 * 1024 });
const h = createHash('sha256');
h.update(git('diff', 'HEAD', '--binary'));
const untracked = git('ls-files', '--others', '--exclude-standard', '-z')
  .toString()
  .split('\0')
  .filter(Boolean)
  .sort();
for (const f of untracked) {
  h.update(`\0${f}\0`);
  try {
    h.update(readFileSync(f));
  } catch {
    h.update('<unreadable>');
  }
}
console.log(h.digest('hex').slice(0, 12));

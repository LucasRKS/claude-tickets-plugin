#!/usr/bin/env node
// Deterministic loop guardrails for /tickets:orchestrate. Run it before starting a new round.
//
//   guardrails.mjs <KEY>          fix loop: cap (3 fix rounds), a same findings, b same error,
//                                 c no progress, d oscillation
//   guardrails.mjs <KEY> --plan   plan loop: cap (2 revisions), a same gap ids
//
// Prints one JSON line: {"stop":bool,"guardrail":"a|b|c|d|cap|null","detail":"...","approved":bool}
// When a guardrail fires it also records the stop in state.json and events.md.
// Guardrail e (repeated tool failure) is about tool calls, not rounds; the orchestrator owns it.

import { args, event, load, save } from './lib.mjs';

const a = args(process.argv.slice(2));
const key = a._[0];
const MAX_FIX_ROUNDS = 3;
const MAX_PLAN_REVISIONS = 2;

const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);

function fix(s) {
  const r = s.rounds;
  if (!r.length) return { stop: false, detail: 'no rounds recorded yet' };
  const cur = r.at(-1);
  if (cur.verdict === 'APPROVE') return { stop: false, approved: true, detail: 'approved' };
  if (r.length - 1 >= MAX_FIX_ROUNDS)
    return {
      stop: true,
      guardrail: 'cap',
      detail: `${MAX_FIX_ROUNDS} fix rounds used`,
    };
  if (r.length < 2) return { stop: false, detail: 'first review; one fix round may start' };
  const prev = r.at(-2);
  if (cur.findingIds.length && same(cur.findingIds, prev.findingIds))
    return {
      stop: true,
      guardrail: 'a',
      detail: `same findings as round ${prev.n}: ${cur.findingIds.join(', ')}`,
    };
  if (cur.signature && cur.signature === prev.signature)
    return {
      stop: true,
      guardrail: 'b',
      detail: `same verification error twice: ${cur.signature}`,
    };
  if (cur.hash === prev.hash)
    return {
      stop: true,
      guardrail: 'c',
      detail: `diff hash ${cur.hash} unchanged${cur.saidFixed ? ' although the implementer said it was fixed' : ''}`,
    };
  const resolvedEarlier = new Set();
  for (let i = 1; i < r.length - 1; i++)
    for (const id of r[i - 1].findingIds)
      if (!r[i].findingIds.includes(id)) resolvedEarlier.add(id);
  const back = cur.findingIds.filter(
    (id) => resolvedEarlier.has(id) && !prev.findingIds.includes(id),
  );
  if (back.length)
    return {
      stop: true,
      guardrail: 'd',
      detail: `resolved findings came back: ${back.join(', ')}`,
    };
  return {
    stop: false,
    detail: `round ${cur.n} differs from round ${prev.n}; another round may start if the brief has new information`,
  };
}

function plan(s) {
  const r = s.planRevisions;
  if (!r.length) return { stop: false, detail: 'no plan checks recorded yet' };
  const cur = r.at(-1);
  if (cur.verdict === 'PLAN_OK')
    return { stop: false, approved: true, detail: 'plan covers every AC' };
  if (r.length - 1 >= MAX_PLAN_REVISIONS)
    return {
      stop: true,
      guardrail: 'cap',
      detail: `${MAX_PLAN_REVISIONS} plan revisions used`,
    };
  if (r.length >= 2 && cur.gapIds.length && same(cur.gapIds, r.at(-2).gapIds))
    return {
      stop: true,
      guardrail: 'a',
      detail: `same plan gaps as check ${r.at(-2).n}: ${cur.gapIds.join(', ')}`,
    };
  return { stop: false, detail: 'a plan revision may start' };
}

try {
  const s = load(key);
  const res = {
    stop: false,
    guardrail: null,
    approved: false,
    ...(a.plan ? plan(s) : fix(s)),
  };
  if (res.stop) {
    s.stop = {
      guardrail: res.guardrail,
      detail: res.detail,
      loop: a.plan ? 'plan' : 'fix',
    };
    s.status = 'stopped';
    save(s);
    event(key, `STOP (${a.plan ? 'plan' : 'fix'} loop, guardrail ${res.guardrail}): ${res.detail}`);
  }
  console.log(JSON.stringify(res));
} catch (e) {
  process.stderr.write(`guardrails: ${e.message}\n`);
  process.exit(1);
}

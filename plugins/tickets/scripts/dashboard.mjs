// Renders <ROOT>/dashboard.html: a self-contained, dark, live dashboard of every ticket run.
// No network, no CDN: the data is inlined as JSON and dashboard-client.js draws the charts.
// Called by lib.mjs on every state save, so it must stay fast and never throw on odd data.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CLIENT = new URL('./dashboard-client.js', import.meta.url);

function readEvents(root, key) {
  const p = join(root, key, 'events.md');
  if (!existsSync(p)) return [];
  const out = [];
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = /^- (\S+) — (.*)$/.exec(line);
    if (m && !Number.isNaN(Date.parse(m[1]))) out.push({ at: Date.parse(m[1]), text: m[2] });
  }
  return out;
}

// Pair "agent X started" / "agent X returned" and "waiting for user — X" / "gate cleared" into spans.
function spans(events) {
  const agents = [];
  const gates = [];
  const openAgent = new Map();
  let openGate = null;
  for (const ev of events) {
    let m;
    if ((m = /^agent (\S+) started/.exec(ev.text))) {
      if (openAgent.has(m[1])) agents.push({ ...openAgent.get(m[1]), end: ev.at, lost: true });
      openAgent.set(m[1], { name: m[1], start: ev.at });
    } else if ((m = /^agent (\S+) returned/.exec(ev.text))) {
      const o = openAgent.get(m[1]);
      if (o) {
        agents.push({ ...o, end: ev.at });
        openAgent.delete(m[1]);
      }
    } else if ((m = /^waiting for user — ([^:]+)/.exec(ev.text))) {
      if (openGate) gates.push({ ...openGate, end: ev.at });
      openGate = { name: m[1].trim(), start: ev.at };
    } else if (/^gate cleared/.test(ev.text) && openGate) {
      gates.push({ ...openGate, end: ev.at });
      openGate = null;
    }
  }
  for (const o of openAgent.values()) agents.push({ ...o, end: null });
  if (openGate) gates.push({ ...openGate, end: null });
  return { agents, gates };
}

function kindOf(text) {
  if (text.startsWith('phase →')) return 'phase';
  if (text.startsWith('agent ')) return 'agent';
  if (/^(round|plan check) \d/.test(text)) return 'round';
  if (/^(waiting for user|gate cleared)/.test(text)) return 'gate';
  if (text.startsWith('decision')) return 'decision';
  if (/^(stopped|guardrail|stuck)/i.test(text)) return 'stop';
  return 'info';
}

function model(root, s, renderedAt, links) {
  const events = readEvents(root, s.key);
  const { agents, gates } = spans(events);
  const hist = (s.phaseHistory ?? []).map((h) => ({
    phase: h.phase,
    at: Date.parse(h.at),
  }));
  const status = s.stuck ? 'stuck' : s.status;
  const live =
    status === 'running' || status === 'waiting' || status === 'stuck' || status === 'blocked';
  const endAt =
    s.status === 'done'
      ? (hist.at(-1)?.at ?? Date.parse(s.updatedAt))
      : live
        ? null
        : Date.parse(s.updatedAt) || renderedAt;
  return {
    key: s.key,
    title: s.title ?? '',
    status,
    phase: s.phase,
    gate: s.gate ?? null,
    agent: s.agent ?? null,
    round: s.round ?? 0,
    heartbeat: s.heartbeat ?? null,
    createdAt: Date.parse(s.createdAt) || hist[0]?.at || renderedAt,
    updatedAt: Date.parse(s.updatedAt) || renderedAt,
    endAt,
    stop: s.stop ?? null,
    branch: s.owner?.branch ?? null,
    worktree: s.owner?.worktree ?? null,
    pr: s.pr ?? null,
    tracker: s.trackerStatus ?? null,
    link: links?.[s.key] || null,
    blockReason: s.blockReason ?? null,
    hist,
    rounds: (s.rounds ?? []).map((r) => ({
      n: r.n,
      at: Date.parse(r.at),
      verdict: r.verdict,
      ids: r.findingIds ?? [],
      sig: r.signature ?? null,
    })),
    plans: (s.planRevisions ?? []).map((r) => ({
      n: r.n,
      verdict: r.verdict,
      gaps: r.gapIds ?? [],
    })),
    agents,
    gates,
    decisions: events.filter((e) => e.text.startsWith('decision')).length,
    log: events.slice(-80).map((e) => ({ ...e, kind: kindOf(e.text) })),
    stamps: events.map((e) => e.at),
  };
}

export function renderDashboard({ root, states, phases, links = {} }) {
  const renderedAt = Date.now();
  const runs = states
    .map((s) => {
      try {
        return model(root, s, renderedAt, links);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  const data = { root, renderedAt, phases, runs };
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const client = existsSync(CLIENT) ? readFileSync(CLIENT, 'utf8') : '';
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tickets · runs</title>
<style>${CSS}</style></head><body>
<header class="top">
  <div class="brand"><span class="dot"></span><span class="mono">tickets</span><span class="slash">/</span><span class="mono dim">runs</span></div>
  <div class="meta mono">
    <span id="clock"></span>
    <span class="sep">│</span><span>rendered <b id="rendered"></b></span>
    <span class="sep">│</span><span id="refresh"></span>
    <button id="pause" class="btn mono" title="Pause auto-refresh (p)">pause</button>
  </div>
</header>
<main>
  <section id="kpis" class="kpis"></section>
  <section class="overview">
    <div class="panel wide"><div class="ph"><h2>Run time by stage</h2><div class="legend" id="stage-legend"></div></div><div id="chart-stages" class="chart"></div><details class="tbl"><summary>table</summary><div id="tbl-stages"></div></details></div>
    <div class="panel"><div class="ph"><h2>Agent time, all runs</h2></div><div id="chart-agents" class="chart"></div><details class="tbl"><summary>table</summary><div id="tbl-agents"></div></details></div>
    <div class="panel"><div class="ph"><h2>Events per hour, last 24 h</h2></div><div id="chart-activity" class="chart"></div><details class="tbl"><summary>table</summary><div id="tbl-activity"></div></details></div>
  </section>
  <section class="filters">
    <div id="chips" class="chips"></div>
    <label class="search mono"><span>/</span><input id="q" placeholder="filter by key or title" autocomplete="off"></label>
  </section>
  <section id="runs" class="runs"></section>
  <footer class="mono dim">state: <span id="root"></span> · keys: <b>/</b> search · <b>p</b> pause</footer>
</main>
<div id="tip" class="tip" role="tooltip" hidden></div>
<script>window.__DATA__=${json};</script>
<script>${client}</script>
</body></html>`;
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'dashboard.html.tmp'), html);
  renameSync(join(root, 'dashboard.html.tmp'), join(root, 'dashboard.html'));
}

const CSS = `
:root{color-scheme:dark;
--page:#0b0b0b;--surface:#161616;--surface-2:#1d1d1d;--term:#0f0f0f;
--ink:#efefef;--ink-2:#9c9c9c;--ink-3:#6b6b6b;--grid:#303030;--axis:#474747;--ring:rgba(255,255,255,.10);
--s1:#338ced;--s2:#e76624;--s3:#00a888;--s4:#d28e05;
--good:#0aac23;--warn:#fbb315;--serious:#f18a59;--crit:#dc3c3d;
--mono:ui-monospace,"JetBrains Mono","SF Mono",SFMono-Regular,Menlo,Consolas,monospace;
--sans:system-ui,-apple-system,"Segoe UI",sans-serif}
*{box-sizing:border-box;min-width:0}
html,body{margin:0;background:var(--page);color:var(--ink);font:14px/1.45 var(--sans)}
.mono{font-family:var(--mono)}.dim{color:var(--ink-2)}
b{font-weight:600}
.top{position:sticky;top:0;z-index:5;display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;
  padding:10px max(3vw,16px);background:rgba(11,11,11,.88);backdrop-filter:blur(8px);border-bottom:1px solid var(--ring)}
.brand{display:flex;align-items:center;gap:8px;font-size:15px}.brand .slash{color:var(--ink-3)}
.dot{width:9px;height:9px;border-radius:50%;background:var(--s1);box-shadow:0 0 0 3px rgba(51,140,237,.18)}
.meta{display:flex;align-items:center;gap:10px;font-size:12px;color:var(--ink-2)}.sep{color:var(--grid)}
.btn{background:var(--surface-2);color:var(--ink);border:1px solid var(--ring);border-radius:6px;padding:3px 10px;font-size:12px;cursor:pointer}
.btn:hover{border-color:var(--axis)}.btn[aria-pressed=true]{color:var(--warn);border-color:var(--warn)}
main{padding:18px max(3vw,16px) 40px;display:flex;flex-direction:column;gap:18px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.kpi{background:var(--surface);border:1px solid var(--ring);border-radius:10px;padding:12px 14px}
.kpi .l{font:11px var(--mono);color:var(--ink-2);text-transform:uppercase;letter-spacing:.06em;display:flex;align-items:center;gap:6px}
.kpi .v{font-size:26px;font-weight:600;margin-top:4px;font-variant-numeric:tabular-nums}
.kpi .h{font-size:12px;color:var(--ink-2)}
.ico{font-size:11px}
.overview{display:grid;grid-template-columns:2fr 1fr 1fr;gap:10px}
@media (max-width:1100px){.overview{grid-template-columns:1fr 1fr}.overview .wide{grid-column:1/-1}}
@media (max-width:700px){.overview{grid-template-columns:1fr}}
.panel{background:var(--surface);border:1px solid var(--ring);border-radius:10px;padding:14px 14px 10px}
.ph{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:8px}
h2{font-size:13px;font-weight:600;margin:0;color:var(--ink)}
h3{font:11px var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--ink-2);margin:0 0 6px;font-weight:500}
.legend{display:flex;gap:12px;flex-wrap:wrap;font-size:12px;color:var(--ink-2)}
.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
.chart{width:100%}.chart svg{display:block;overflow:visible}
.chart text{font:11px var(--mono);fill:var(--ink-2)}.chart text.ink{fill:var(--ink)}
.empty{color:var(--ink-3);font:12px var(--mono);padding:14px 0}
details.tbl{margin-top:6px}details.tbl summary{font:11px var(--mono);color:var(--ink-3);cursor:pointer;list-style:none}
details.tbl summary::before{content:"▸ "}details.tbl[open] summary::before{content:"▾ "}
table{width:100%;border-collapse:collapse;font:12px var(--mono);margin-top:6px}
th,td{text-align:left;padding:4px 6px;border-bottom:1px solid var(--grid)}th{color:var(--ink-2);font-weight:500}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.filters{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.chips{display:flex;gap:6px;flex-wrap:wrap}
.chip{font:12px var(--mono);background:var(--surface);color:var(--ink-2);border:1px solid var(--ring);border-radius:999px;padding:4px 11px;cursor:pointer}
.chip b{color:var(--ink);margin-left:4px}.chip[aria-pressed=true]{color:var(--ink);border-color:var(--s1);background:rgba(51,140,237,.12)}
.search{display:flex;align-items:center;gap:8px;background:var(--surface);border:1px solid var(--ring);border-radius:8px;padding:5px 10px;min-width:260px}
.search span{color:var(--ink-3);border:1px solid var(--grid);border-radius:4px;padding:0 5px;font-size:11px}
.search input{background:none;border:0;outline:0;color:var(--ink);font:12px var(--mono);width:100%}
.runs{display:grid;grid-template-columns:repeat(auto-fill,minmax(560px,1fr));gap:12px}
@media (max-width:640px){.runs{grid-template-columns:1fr}}
.run{background:var(--surface);border:1px solid var(--ring);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:12px}
.run.waiting{border-color:rgba(251,179,21,.45)}.run.stopped{border-color:rgba(220,60,61,.45)}.run.stuck{border-color:rgba(241,138,89,.45)}
.rh{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
.rk{font:600 17px var(--mono)}.rk a{color:inherit;text-decoration:none}.rk a:hover{text-decoration:underline}.links{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}.links a,.links span{font:11.5px var(--mono);color:var(--ink-2);background:var(--surface-2);border:1px solid var(--ring);border-radius:5px;padding:1px 7px;text-decoration:none}.links a:hover{color:var(--ink);border-color:var(--axis)}.rt{color:var(--ink-2);font-size:13px;margin-top:2px}
.pill{display:inline-flex;align-items:center;gap:6px;font:12px var(--mono);border:1px solid var(--ring);border-radius:999px;padding:3px 10px;white-space:nowrap;background:var(--surface-2)}
.pill.running .ico{color:var(--s1);animation:pulse 1.6s ease-in-out infinite}.pill.waiting{border-color:var(--warn)}.pill.waiting .ico{color:var(--warn)}
.pill.stopped{border-color:var(--crit)}.pill.stopped .ico{color:var(--crit)}.pill.stuck{border-color:var(--serious)}.pill.stuck .ico{color:var(--serious)}
.pill.done .ico{color:var(--good)}.pill.blocked{border-color:var(--serious)}.pill.blocked .ico{color:var(--serious)}.run.blocked{border-color:rgba(241,138,89,.35)}
@keyframes pulse{50%{opacity:.35}}
@keyframes breathe{50%{opacity:.72}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
.facts{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}
.fact{background:var(--surface-2);border-radius:8px;padding:7px 10px}
.fact .l{font:10px var(--mono);color:var(--ink-3);text-transform:uppercase;letter-spacing:.06em}
.fact .v{font:13px var(--mono);margin-top:2px;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (max-width:640px){.facts{grid-template-columns:repeat(2,1fr)}}
.steps{display:flex;gap:3px;flex-wrap:wrap}
.step{font:10.5px var(--mono);padding:3px 7px;border-radius:5px;background:var(--surface-2);color:var(--ink-3);border:1px solid transparent}
.step.past{color:var(--ink-2)}.step.past::before{content:"✓ ";color:var(--ink-3)}
.step.cur{color:var(--ink);border-color:var(--s1);background:rgba(51,140,237,.14)}
.step.gsep{margin-left:8px}
.alert{border-radius:8px;padding:9px 12px;font-size:13px;background:var(--surface-2);border-left:3px solid}
.alert .t{font:12px var(--mono);margin-bottom:2px}
.alert.warn{border-color:var(--warn)}.alert.warn .t{color:var(--warn)}
.alert.crit{border-color:var(--crit)}.alert.crit .t{color:var(--crit)}
.alert.serious{border-color:var(--serious)}.alert.serious .t{color:var(--serious)}
.alert.live{border-color:var(--s1)}.alert.live .t{color:var(--ink)}
.minis{display:grid;grid-template-columns:1.3fr 1fr;gap:14px}
@media (max-width:640px){.minis{grid-template-columns:1fr}}
.term{background:var(--term);border:1px solid var(--ring);border-radius:8px;font:12px/1.55 var(--mono);max-height:230px;overflow:auto;padding:8px 0}
.term .ln{display:grid;grid-template-columns:62px 72px 1fr;gap:8px;padding:0 12px;white-space:pre-wrap;word-break:break-word}
.term .ln:hover{background:#151515}
.term .ts{color:var(--ink-3)}.term .k{color:var(--ink-3)}.term .x{color:var(--ink-2)}
.term .ln.phase .x,.term .ln.round .x{color:var(--ink)}.term .ln.phase .k{color:var(--s1)}
.term .ln.gate .k{color:var(--warn)}.term .ln.stop .k{color:var(--crit)}.term .ln.round .k{color:var(--s3)}
.term .ln.agent .k{color:var(--ink-2)}.term .ln.decision .k{color:var(--s4)}
.termh{display:flex;justify-content:space-between;align-items:baseline}
.findings{font:12px var(--mono);color:var(--ink-2);display:flex;flex-wrap:wrap;gap:4px}
.findings code{background:var(--surface-2);border:1px solid var(--ring);border-radius:4px;padding:1px 6px;color:var(--ink)}
.tip{position:fixed;z-index:10;pointer-events:none;background:#232323;color:var(--ink);border:1px solid var(--axis);border-radius:8px;padding:7px 10px;font:12px/1.5 var(--mono);white-space:pre;box-shadow:0 8px 24px rgba(0,0,0,.5);max-width:420px}
footer{font-size:11px;padding-top:6px}
.hit{cursor:default}.hit:hover+.mark,.mark:hover{filter:brightness(1.18)}
`;

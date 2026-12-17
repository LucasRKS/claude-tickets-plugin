// Client side of dashboard.html (inlined by dashboard.mjs). Plain browser JS, no dependencies.
(() => {
  const D = window.__DATA__;
  const $ = (id) => document.getElementById(id);
  const e = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const NOW = () => Date.now();
  const SS = sessionStorage;

  // ---- stages: phases grouped into four categorical slots (validated dark palette, fixed order)
  const GROUPS = [
    {
      id: 'understand',
      label: 'Understand',
      color: 'var(--s1)',
      phases: ['intake', 'translate', 'explain', 'knowledge', 'triage', 'grill'],
    },
    { id: 'plan', label: 'Plan', color: 'var(--s2)', phases: ['plan', 'plan-validate'] },
    { id: 'build', label: 'Build', color: 'var(--s3)', phases: ['implement', 'review', 'fix'] },
    { id: 'deliver', label: 'Deliver', color: 'var(--s4)', phases: ['api-collection', 'pr'] },
  ];
  const groupOf = (p) => GROUPS.find((g) => g.phases.includes(p));
  const STATUS = {
    running: { ico: '●', label: 'running' },
    waiting: { ico: '◆', label: 'waiting on you' },
    stuck: { ico: '▲', label: 'stuck' },
    stopped: { ico: '■', label: 'stopped' },
    blocked: { ico: '⏸', label: 'blocked' },
    done: { ico: '✓', label: 'done' },
  };
  const ORDER = { waiting: 0, stuck: 1, stopped: 2, blocked: 3, running: 4, done: 5 };

  // ---- formatting
  const dur = (ms) => {
    if (ms == null || !isFinite(ms) || ms < 0) return '—';
    const s = Math.round(ms / 1000);
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm ' + String(s % 60).padStart(2, '0') + 's';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h ' + String(m % 60).padStart(2, '0') + 'm';
    return Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
  };
  const short = (ms) => {
    const m = Math.round(ms / 60000);
    if (m < 60) return m + 'm';
    const h = m / 60;
    return (h < 10 ? h.toFixed(1).replace(/\.0$/, '') : Math.round(h)) + 'h';
  };
  const ago = (t) => (t ? dur(NOW() - t) + ' ago' : '—');
  const hhmmss = (t) =>
    new Date(t).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  const dayTime = (t) =>
    new Date(t).toLocaleString([], {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  const agentName = (n) => String(n).replace(/^ticket-/, '');

  // ---- derived data
  const endOf = (r) => r.endAt ?? NOW();
  function stageSegs(r) {
    const segs = [];
    const h = r.hist.filter((x) => x.phase !== 'done');
    for (let i = 0; i < h.length; i++) {
      const g = groupOf(h[i].phase);
      if (!g) continue;
      const start = h[i].at;
      const next = r.hist[r.hist.indexOf(h[i]) + 1];
      const end = next ? next.at : endOf(r);
      const last = segs.at(-1);
      if (last && last.g === g) {
        last.end = end;
        last.phases.push(h[i].phase);
      } else segs.push({ g, start, end, phases: [h[i].phase] });
      segs.at(-1).open = !next && r.endAt == null;
    }
    return segs;
  }
  function stageTotals(r) {
    const t = Object.fromEntries(GROUPS.map((g) => [g.id, 0]));
    for (const s of stageSegs(r)) t[s.g.id] += Math.max(0, s.end - s.start);
    return t;
  }
  const waitMs = (r) => r.gates.reduce((a, g) => a + ((g.end ?? r.endAt ?? NOW()) - g.start), 0);
  const runMs = (r) => endOf(r) - r.createdAt;

  // ---- tooltip
  const tip = $('tip');
  document.addEventListener('mousemove', (ev) => {
    const t = ev.target.closest?.('[data-tip]');
    if (!t) return void (tip.hidden = true);
    tip.textContent = t.getAttribute('data-tip');
    tip.hidden = false;
    const w = tip.offsetWidth,
      h = tip.offsetHeight;
    let x = ev.clientX + 14,
      y = ev.clientY + 14;
    if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
    if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  });
  document.addEventListener('mouseleave', () => (tip.hidden = true));

  // ---- svg helpers
  // A bar whose right end is rounded (4px) and left end square, anchored to the baseline.
  const barR = (x, y, w, h, r = 4) => {
    w = Math.max(w, 0);
    r = Math.min(r, w, h / 2);
    return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
  };
  const barT = (x, y, w, h, r = 4) => {
    h = Math.max(h, 0);
    r = Math.min(r, h, w / 2);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  };
  const STEPS = [
    60e3,
    2 * 60e3,
    5 * 60e3,
    10 * 60e3,
    15 * 60e3,
    30 * 60e3,
    36e5,
    2 * 36e5,
    4 * 36e5,
    6 * 36e5,
    12 * 36e5,
    864e5,
    2 * 864e5,
    7 * 864e5,
  ];
  const timeTicks = (max, n = 5) => {
    const step = STEPS.find((s) => max / s <= n) ?? STEPS.at(-1);
    const out = [];
    for (let v = 0; v <= max + 1; v += step) out.push(v);
    return { step, ticks: out, max: Math.max(max, out.at(-1) ?? max) };
  };
  const numTicks = (max) => {
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((s) => max / s <= 4) ?? 1000;
    const out = [];
    for (let v = 0; v <= max; v += step) out.push(v);
    if (out.at(-1) < max) out.push(out.at(-1) + step);
    return out;
  };
  const table = (head, rows, numeric = []) =>
    `<table><thead><tr>${head.map((h, i) => `<th class="${numeric.includes(i) ? 'n' : ''}">${e(h)}</th>`).join('')}</tr></thead><tbody>${rows
      .map(
        (r) =>
          `<tr>${r.map((c, i) => `<td class="${numeric.includes(i) ? 'n' : ''}">${e(c)}</td>`).join('')}</tr>`,
      )
      .join('')}</tbody></table>`;

  // ---- charts
  // Horizontal stacked bars: one row per run, segments = stage groups in time order, x = elapsed time.
  function stagesChart(el, runs, { compact = false } = {}) {
    const W = el.clientWidth || 600;
    if (!runs.length) return void (el.innerHTML = '<div class="empty">no runs</div>');
    const labelW = compact ? 0 : 78,
      valW = 64,
      rowH = compact ? 18 : 24,
      barH = compact ? 12 : 12,
      axisH = compact ? 16 : 20;
    const max = Math.max(...runs.map(runMs), 60e3);
    const { ticks, max: xmax } = timeTicks(max, compact ? 4 : 6);
    const plotW = Math.max(60, W - labelW - valW);
    const x = (v) => labelW + (v / xmax) * plotW;
    const H = runs.length * rowH + axisH;
    let s = `<svg width="${W}" height="${H}" role="img" aria-label="Run time by stage">`;
    for (const t of ticks) {
      s += `<line x1="${x(t)}" x2="${x(t)}" y1="0" y2="${runs.length * rowH}" stroke="var(--grid)" stroke-width="1"/>`;
      s += `<text x="${x(t)}" y="${H - 4}" text-anchor="middle">${t ? short(t) : '0'}</text>`;
    }
    s += `<line x1="${labelW}" x2="${labelW}" y1="0" y2="${runs.length * rowH}" stroke="var(--axis)"/>`;
    runs.forEach((r, i) => {
      const y = i * rowH + (rowH - barH) / 2;
      if (!compact)
        s += `<text class="ink" x="${labelW - 8}" y="${y + barH - 2}" text-anchor="end">${e(r.key)}</text>`;
      const segs = stageSegs(r);
      segs.forEach((g, j) => {
        const x0 = x(g.start - r.createdAt) + (j ? 1 : 0);
        const x1 = x(g.end - r.createdAt) - (j < segs.length - 1 ? 1 : 0); // 2px surface gap between segments
        const w = Math.max(1.5, x1 - x0);
        const d = j === segs.length - 1 ? barR(x0, y, w, barH) : `M${x0},${y}h${w}v${barH}h${-w}Z`;
        const tipTxt = `${r.key} · ${g.g.label}\n${dur(g.end - g.start)}${g.open ? ' (live)' : ''}\nphases: ${g.phases.join(' → ')}\n${dayTime(g.start)} → ${g.open ? 'now' : dayTime(g.end)}`;
        s += `<path class="mark${g.open ? ' live' : ''}" d="${d}" fill="${g.g.color}" data-tip="${e(tipTxt)}"${g.open ? ' style="animation:breathe 2.4s ease-in-out infinite"' : ''}/>`;
      });
      for (const gt of r.gates) {
        const gx0 = x(gt.start - r.createdAt),
          gx1 = x((gt.end ?? endOf(r)) - r.createdAt);
        s += `<line x1="${gx0}" x2="${Math.max(gx0 + 2, gx1)}" y1="${y + barH + 3}" y2="${y + barH + 3}" stroke="var(--warn)" stroke-width="2" stroke-linecap="round" data-tip="${e(`${r.key} · waiting on you: ${gt.name}\n${dur((gt.end ?? endOf(r)) - gt.start)}${gt.end ? '' : ' (open)'}`)}"/>`;
      }
      const total = runMs(r);
      s += `<text class="ink" x="${x(total) + 6}" y="${y + barH - 2}">${dur(total)}</text>`;
    });
    el.innerHTML = s + '</svg>';
  }

  // Horizontal bars, one series: total time per agent.
  function agentsChart(el, list) {
    const W = el.clientWidth || 320;
    if (!list.length) return void (el.innerHTML = '<div class="empty">no agent calls yet</div>');
    const labelW = 112,
      valW = 64,
      rowH = 24,
      barH = 12;
    const max = Math.max(...list.map((a) => a.ms), 1);
    const plotW = Math.max(40, W - labelW - valW);
    const H = list.length * rowH;
    let s = `<svg width="${W}" height="${H}" role="img" aria-label="Agent time">`;
    s += `<line x1="${labelW}" x2="${labelW}" y1="0" y2="${H}" stroke="var(--axis)"/>`;
    list.forEach((a, i) => {
      const y = i * rowH + (rowH - barH) / 2;
      const w = Math.max(2, (a.ms / max) * plotW);
      s += `<text class="ink" x="${labelW - 8}" y="${y + barH - 2}" text-anchor="end">${e(agentName(a.name))}</text>`;
      s += `<rect x="${labelW}" y="${i * rowH}" width="${plotW + valW}" height="${rowH}" fill="transparent" data-tip="${e(`${a.name}\ntotal ${dur(a.ms)} · ${a.calls} call${a.calls === 1 ? '' : 's'}\navg ${dur(a.ms / a.calls)}${a.live ? '\n● running now' : ''}`)}"/>`;
      s += `<path class="mark" d="${barR(labelW, y, w, barH)}" fill="var(--s1)" pointer-events="none"/>`;
      s += `<text x="${labelW + w + 6}" y="${y + barH - 2}" pointer-events="none">${dur(a.ms)}${a.live ? ' ●' : ''}</text>`;
    });
    el.innerHTML = s + '</svg>';
  }

  // Columns, one series: events per hour.
  function activityChart(el, bins) {
    const W = el.clientWidth || 320;
    const H = 150,
      top = 10,
      axisH = 18,
      leftW = 26;
    const max = Math.max(...bins.map((b) => b.n), 1);
    const ticks = numTicks(max);
    const ymax = ticks.at(-1);
    const plotH = H - top - axisH,
      plotW = W - leftW;
    const bw = plotW / bins.length;
    const y = (v) => top + plotH - (v / ymax) * plotH;
    let s = `<svg width="${W}" height="${H}" role="img" aria-label="Events per hour">`;
    for (const t of ticks) {
      s += `<line x1="${leftW}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="${t ? 'var(--grid)' : 'var(--axis)'}"/>`;
      s += `<text x="${leftW - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`;
    }
    bins.forEach((b, i) => {
      const x0 = leftW + i * bw + 1,
        w = Math.max(1, bw - 2);
      s += `<rect x="${leftW + i * bw}" y="${top}" width="${bw}" height="${plotH}" fill="transparent" data-tip="${e(`${dayTime(b.t)}–${String(new Date(b.t + 36e5).getHours()).padStart(2, '0')}:00\n${b.n} event${b.n === 1 ? '' : 's'}${b.keys.length ? '\n' + b.keys.join(', ') : ''}`)}"/>`;
      if (b.n)
        s += `<path class="mark" d="${barT(x0, y(b.n), w, y(0) - y(b.n), Math.min(4, w / 2))}" fill="var(--s1)" pointer-events="none"/>`;
      if (i % 6 === 0)
        s += `<text x="${x0}" y="${H - 4}">${String(new Date(b.t).getHours()).padStart(2, '0')}h</text>`;
    });
    el.innerHTML = s + '</svg>';
  }

  // Columns, one series: findings per review round; verdict under each column as icon + label.
  function roundsChart(el, rounds) {
    const W = el.clientWidth || 240;
    if (!rounds.length) return void (el.innerHTML = '<div class="empty">no review round yet</div>');
    const H = 120,
      top = 14,
      axisH = 30,
      leftW = 22;
    const max = Math.max(...rounds.map((r) => r.ids.length), 1);
    const ticks = numTicks(max),
      ymax = ticks.at(-1);
    const plotH = H - top - axisH;
    const slot = Math.min(64, (W - leftW) / Math.max(rounds.length, 3));
    const bw = Math.min(28, slot * 0.6);
    const y = (v) => top + plotH - (v / ymax) * plotH;
    let s = `<svg width="${W}" height="${H}" role="img" aria-label="Findings per review round">`;
    for (const t of ticks) {
      s += `<line x1="${leftW}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="${t ? 'var(--grid)' : 'var(--axis)'}"/>`;
      s += `<text x="${leftW - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`;
    }
    rounds.forEach((r, i) => {
      const cx = leftW + slot * i + slot / 2,
        x0 = cx - bw / 2,
        n = r.ids.length;
      const ok = r.verdict === 'APPROVE';
      s += `<rect x="${cx - slot / 2}" y="${top}" width="${slot}" height="${H - top}" fill="transparent" data-tip="${e(`round ${r.n} · ${r.verdict}\n${n} finding${n === 1 ? '' : 's'}${n ? '\n' + r.ids.join('\n') : ''}${r.sig ? '\nerror: ' + r.sig : ''}`)}"/>`;
      if (n) {
        s += `<path class="mark" d="${barT(x0, y(n), bw, y(0) - y(n))}" fill="var(--s1)" pointer-events="none"/>`;
        s += `<text class="ink" x="${cx}" y="${y(n) - 4}" text-anchor="middle" pointer-events="none">${n}</text>`;
      } else
        s += `<text x="${cx}" y="${y(0) - 4}" text-anchor="middle" pointer-events="none">0</text>`;
      s += `<text class="ink" x="${cx}" y="${H - 16}" text-anchor="middle" pointer-events="none">R${r.n}</text>`;
      s += `<text x="${cx}" y="${H - 3}" text-anchor="middle" pointer-events="none" style="fill:${ok ? 'var(--good)' : 'var(--serious)'}">${ok ? '✓ ok' : '✗ chg'}</text>`;
    });
    el.innerHTML = s + '</svg>';
  }

  // ---- aggregate data
  function agentTotals(runs) {
    const m = new Map();
    for (const r of runs)
      for (const a of r.agents) {
        const o = m.get(a.name) ?? { name: a.name, ms: 0, calls: 0, live: false };
        o.ms += (a.end ?? NOW()) - a.start;
        o.calls++;
        if (a.end == null) o.live = true;
        m.set(a.name, o);
      }
    return [...m.values()].sort((a, b) => b.ms - a.ms);
  }
  function activityBins(runs) {
    const hour = 36e5;
    const end = Math.floor(NOW() / hour) * hour;
    const bins = Array.from({ length: 24 }, (_, i) => ({
      t: end - (23 - i) * hour,
      n: 0,
      keys: [],
    }));
    for (const r of runs)
      for (const t of r.stamps) {
        const i = Math.floor((t - bins[0].t) / hour);
        if (i >= 0 && i < 24) {
          bins[i].n++;
          if (!bins[i].keys.includes(r.key)) bins[i].keys.push(r.key);
        }
      }
    return bins;
  }

  // ---- UI state (kept across auto-refresh)
  const ui = {
    filter: SS.getItem('t.filter') || 'all',
    q: SS.getItem('t.q') || '',
    paused: SS.getItem('t.paused') === '1',
  };
  const visible = () =>
    D.runs
      .filter(
        (r) =>
          ui.filter === 'all' ||
          r.status === ui.filter ||
          (ui.filter === 'attention' && ['waiting', 'stuck', 'stopped'].includes(r.status)),
      )
      .filter((r) => !ui.q || (r.key + ' ' + r.title).toLowerCase().includes(ui.q.toLowerCase()))
      .sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.updatedAt - a.updatedAt);

  function renderKpis() {
    const R = D.runs;
    const c = (s) => R.filter((r) => r.status === s).length;
    const reviewed = R.filter((r) => r.rounds.length);
    const firstPass = reviewed.filter((r) => r.rounds[0].verdict === 'APPROVE').length;
    const approved = R.filter((r) => r.rounds.some((x) => x.verdict === 'APPROVE'));
    const avgRounds = approved.length
      ? approved.reduce((a, r) => a + r.rounds.findIndex((x) => x.verdict === 'APPROVE'), 0) /
        approved.length
      : null;
    const done = R.filter((r) => r.status === 'done');
    const avgLead = done.length ? done.reduce((a, r) => a + runMs(r), 0) / done.length : null;
    const waitTotal = R.reduce((a, r) => a + waitMs(r), 0);
    const k = [
      {
        l: 'active',
        ico: '●',
        c: 'var(--s1)',
        v: c('running') + c('waiting') + c('stuck'),
        h: `${c('running')} running`,
      },
      {
        l: 'waiting on you',
        ico: '◆',
        c: 'var(--warn)',
        v: c('waiting'),
        h:
          R.filter((r) => r.status === 'waiting')
            .map((r) => r.key)
            .join(', ') || 'nothing pending',
      },
      {
        l: 'stopped / stuck',
        ico: '■',
        c: 'var(--crit)',
        v: c('stopped') + c('stuck'),
        h:
          R.filter((r) => ['stopped', 'stuck'].includes(r.status))
            .map((r) => r.key)
            .join(', ') || 'none',
      },
      {
        l: 'blocked',
        ico: '⏸',
        c: 'var(--serious)',
        v: c('blocked'),
        h:
          R.filter((r) => r.status === 'blocked')
            .map((r) => r.key)
            .join(', ') || 'none',
      },
      {
        l: 'done',
        ico: '✓',
        c: 'var(--good)',
        v: done.length,
        h: avgLead != null ? `avg lead time ${dur(avgLead)}` : '—',
      },
      {
        l: 'first-pass approval',
        ico: '',
        v: reviewed.length ? Math.round((firstPass / reviewed.length) * 100) + '%' : '—',
        h: `${firstPass} of ${reviewed.length} reviewed runs`,
      },
      {
        l: 'fix rounds to approve',
        ico: '',
        v: avgRounds != null ? avgRounds.toFixed(1) : '—',
        h: `avg over ${approved.length} approved`,
      },
      {
        l: 'time waiting on you',
        ico: '',
        v: waitTotal ? short(waitTotal) : '0m',
        h: 'sum of open + closed gates',
      },
    ];
    $('kpis').innerHTML = k
      .map(
        (x) =>
          `<div class="kpi"><div class="l">${x.ico ? `<span class="ico" style="color:${x.c}">${x.ico}</span>` : ''}${e(x.l)}</div><div class="v">${e(x.v)}</div><div class="h">${e(x.h)}</div></div>`,
      )
      .join('');
  }

  function renderOverview() {
    const runs = visible();
    $('stage-legend').innerHTML =
      GROUPS.map((g) => `<span><i style="background:${g.color}"></i>${g.label}</span>`).join('') +
      `<span><i style="background:var(--warn);height:2px;vertical-align:3px"></i>waiting on you</span>`;
    stagesChart($('chart-stages'), runs);
    $('tbl-stages').innerHTML = table(
      ['run', 'status', ...GROUPS.map((g) => g.label), 'waiting', 'total'],
      runs.map((r) => {
        const t = stageTotals(r);
        return [r.key, r.status, ...GROUPS.map((g) => dur(t[g.id])), dur(waitMs(r)), dur(runMs(r))];
      }),
      [2, 3, 4, 5, 6, 7],
    );
    const ag = agentTotals(runs);
    agentsChart($('chart-agents'), ag);
    $('tbl-agents').innerHTML = table(
      ['agent', 'calls', 'total', 'avg'],
      ag.map((a) => [a.name, a.calls, dur(a.ms), dur(a.ms / a.calls)]),
      [1, 2, 3],
    );
    const bins = activityBins(runs);
    activityChart($('chart-activity'), bins);
    $('tbl-activity').innerHTML = table(
      ['hour', 'events', 'runs'],
      bins.filter((b) => b.n).map((b) => [dayTime(b.t), b.n, b.keys.join(' ')]),
      [1],
    );
  }

  function renderChips() {
    const R = D.runs;
    const n = (f) =>
      f === 'all'
        ? R.length
        : f === 'attention'
          ? R.filter((r) => ['waiting', 'stuck', 'stopped'].includes(r.status)).length
          : R.filter((r) => r.status === f).length;
    const opts = [
      ['all', 'all'],
      ['attention', 'needs attention'],
      ['running', 'running'],
      ['waiting', 'waiting'],
      ['stopped', 'stopped'],
      ['blocked', 'blocked'],
      ['done', 'done'],
    ];
    $('chips').innerHTML = opts
      .map(
        ([f, l]) =>
          `<button class="chip" data-f="${f}" aria-pressed="${ui.filter === f}">${l}<b>${n(f)}</b></button>`,
      )
      .join('');
  }

  function stepper(r) {
    const P = D.phases.filter((p) => p !== 'done');
    const cur = r.status === 'done' ? P.length : P.indexOf(r.phase);
    const seen = new Set(r.hist.map((h) => h.phase));
    return `<div class="steps">${P.map((p, i) => {
      const first = GROUPS.some((g) => g.phases[0] === p) && i > 0;
      const cls = i === cur ? 'cur' : i < cur || seen.has(p) ? 'past' : '';
      const spent = r.hist.reduce(
        (a, h, j) => (h.phase === p ? a + ((r.hist[j + 1]?.at ?? endOf(r)) - h.at) : a),
        0,
      );
      const t = `${p} · ${groupOf(p)?.label ?? ''}${seen.has(p) ? '\ntime in phase: ' + dur(spent) : '\nnot reached'}`;
      return `<span class="step ${cls}${first ? ' gsep' : ''}" data-tip="${e(t)}">${e(p)}</span>`;
    }).join('')}</div>`;
  }

  function links(r) {
    const l = [];
    if (r.branch) l.push(`<span data-tip="${e(r.worktree || '')}">⎇ ${e(r.branch)}</span>`);
    if (r.tracker) l.push(`<span>tracker: ${e(r.tracker)}</span>`);
    if (r.pr && /^https:\/\//.test(r.pr))
      l.push(
        `<a href="${e(r.pr)}" target="_blank" rel="noopener">PR #${e(r.pr.split('/').pop())} ↗</a>`,
      );
    return l.length ? `<div class="links">${l.join('')}</div>` : '';
  }

  function runCard(r) {
    const st = STATUS[r.status] ?? STATUS.running;
    const t = stageTotals(r);
    const lastRound = r.rounds.at(-1);
    let alert = '';
    if (r.status === 'waiting' && r.gate)
      alert = `<div class="alert warn"><div class="t">◆ waiting on you · ${e(r.gate.name)} · <span data-live="${Date.parse(r.gate.since)}"></span></div>${e(r.gate.question || 'answer in the chat to continue')}</div>`;
    else if (r.status === 'stopped' && r.stop)
      alert = `<div class="alert crit"><div class="t">■ stopped by guardrail ${e(r.stop.guardrail ?? '')}</div>${e(r.stop.detail ?? '')}</div>`;
    else if (r.status === 'stopped')
      alert = `<div class="alert crit"><div class="t">■ stopped</div>see events below</div>`;
    else if (r.status === 'blocked')
      alert = `<div class="alert serious"><div class="t">⏸ blocked${r.blockReason ? ' · ' + e(r.blockReason) : ''}${r.tracker ? ' · tracker: ' + e(r.tracker) : ''}</div>resume with /tickets:orchestrate --resume ${e(r.key)} when it is unblocked</div>`;
    else if (r.status === 'stuck')
      alert = `<div class="alert serious"><div class="t">▲ no heartbeat for ${ago(r.heartbeat)}</div>the watchdog flagged this run; open its session</div>`;
    if (r.agent)
      alert += `<div class="alert live"><div class="t">● ${e(r.agent.name)} working · <span data-live="${Date.parse(r.agent.since)}"></span></div>started ${hhmmss(Date.parse(r.agent.since))}</div>`;
    const facts = [
      ['phase', r.phase],
      [
        'elapsed',
        `<span ${r.endAt == null ? `data-live="${r.createdAt}"` : ''}>${dur(runMs(r))}</span>`,
      ],
      ['round', r.round],
      [
        'heartbeat',
        `<span data-ago="${r.heartbeat ? Date.parse(r.heartbeat) : ''}">${r.heartbeat ? ago(Date.parse(r.heartbeat)) : '—'}</span>`,
      ],
      ['decisions', r.decisions],
    ];
    const stageLine = GROUPS.filter((g) => t[g.id])
      .map((g) => `<span><i style="background:${g.color}"></i>${g.label} ${short(t[g.id])}</span>`)
      .join('');
    const findings = lastRound?.ids?.length
      ? `<div><h3>open findings · round ${lastRound.n}</h3><div class="findings">${lastRound.ids.map((f) => `<code>${e(f)}</code>`).join('')}</div></div>`
      : '';
    const plans = r.plans.length
      ? `<div class="findings" style="margin-top:6px">plan checks: ${r.plans.map((p) => `<code data-tip="${e(p.gaps.join('\n') || 'no gaps')}">#${p.n} ${e(p.verdict)} · ${p.gaps.length} gap${p.gaps.length === 1 ? '' : 's'}</code>`).join('')}</div>`
      : '';
    const log = r.log
      .map(
        (l) =>
          `<div class="ln ${l.kind}"><span class="ts" title="${e(new Date(l.at).toISOString())}">${hhmmss(l.at)}</span><span class="k">${l.kind}</span><span class="x">${e(l.text)}</span></div>`,
      )
      .join('');
    return `<article class="run ${r.status}" data-key="${e(r.key)}">
  <div class="rh"><div><div class="rk">${r.link && /^https?:\/\//.test(r.link) ? `<a href="${e(r.link)}" target="_blank" rel="noopener">${e(r.key)}</a>` : e(r.key)}</div><div class="rt">${e(r.title || '—')}</div>${links(r)}</div><span class="pill ${r.status}"><span class="ico">${st.ico}</span>${st.label}</span></div>
  ${alert}
  <div class="facts">${facts.map(([l, v]) => `<div class="fact"><div class="l">${l}</div><div class="v">${typeof v === 'string' && v.startsWith('<span') ? v : e(v)}</div></div>`).join('')}</div>
  ${stepper(r)}
  <div><div class="ph"><h3>timeline</h3><div class="legend">${stageLine}</div></div><div class="chart" data-chart="stage"></div></div>
  <div class="minis">
    <div><h3>agent time</h3><div class="chart" data-chart="agents"></div></div>
    <div><h3>findings per review round</h3><div class="chart" data-chart="rounds"></div>${plans}</div>
  </div>
  ${findings}
  <div><div class="termh"><h3>events.md · last ${r.log.length}</h3><span class="mono dim" style="font-size:11px">tail -f ${e(D.root)}/${e(r.key)}/events.md</span></div><div class="term">${log || '<div class="ln"><span></span><span></span><span class="x">no events</span></div>'}</div></div>
</article>`;
  }

  function renderRuns() {
    const runs = visible();
    const host = $('runs');
    host.innerHTML = runs.length
      ? runs.map(runCard).join('')
      : '<div class="empty">no runs match</div>';
    for (const card of host.querySelectorAll('.run')) {
      const r = D.runs.find((x) => x.key === card.dataset.key);
      stagesChart(card.querySelector('[data-chart="stage"]'), [r], { compact: true });
      agentsChart(card.querySelector('[data-chart="agents"]'), agentTotals([r]));
      roundsChart(card.querySelector('[data-chart="rounds"]'), r.rounds);
      const term = card.querySelector('.term');
      term.scrollTop = term.scrollHeight;
    }
  }

  function renderAll() {
    renderKpis();
    renderChips();
    renderOverview();
    renderRuns();
  }

  // ---- live clocks and auto-refresh (reload re-reads the file the scripts rewrite on every save)
  const REFRESH = 10;
  let left = REFRESH;
  function tick() {
    $('clock').textContent = new Date().toLocaleTimeString([], { hour12: false });
    $('rendered').textContent = ago(D.renderedAt);
    for (const el of document.querySelectorAll('[data-live]'))
      if (el.dataset.live) el.textContent = dur(NOW() - Number(el.dataset.live));
    for (const el of document.querySelectorAll('[data-ago]'))
      if (el.dataset.ago) el.textContent = ago(Number(el.dataset.ago));
    $('refresh').textContent = ui.paused ? 'auto-refresh paused' : `refresh in ${left}s`;
    if (!ui.paused && --left < 0) {
      SS.setItem('t.scroll', String(scrollY));
      location.reload();
    }
  }
  const setPaused = (p) => {
    ui.paused = p;
    SS.setItem('t.paused', p ? '1' : '0');
    $('pause').setAttribute('aria-pressed', String(p));
    $('pause').textContent = p ? 'resume' : 'pause';
    left = REFRESH;
    tick();
  };

  $('root').textContent = D.root;
  $('q').value = ui.q;
  $('q').addEventListener('input', (ev) => {
    ui.q = ev.target.value;
    SS.setItem('t.q', ui.q);
    renderOverview();
    renderRuns();
  });
  $('chips').addEventListener('click', (ev) => {
    const b = ev.target.closest('.chip');
    if (!b) return;
    ui.filter = b.dataset.f;
    SS.setItem('t.filter', ui.filter);
    renderChips();
    renderOverview();
    renderRuns();
  });
  $('pause').addEventListener('click', () => setPaused(!ui.paused));
  document.addEventListener('keydown', (ev) => {
    if (ev.target.tagName === 'INPUT') {
      if (ev.key === 'Escape') ev.target.blur();
      return;
    }
    if (ev.key === '/') {
      ev.preventDefault();
      $('q').focus();
    } else if (ev.key === 'p') setPaused(!ui.paused);
  });
  let rz;
  addEventListener('resize', () => {
    clearTimeout(rz);
    rz = setTimeout(() => {
      renderOverview();
      renderRuns();
    }, 120);
  });

  renderAll();
  setPaused(ui.paused);
  setInterval(tick, 1000);
  const sy = Number(SS.getItem('t.scroll'));
  if (sy) requestAnimationFrame(() => scrollTo(0, sy));
})();

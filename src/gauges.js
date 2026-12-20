// Gauges: radial gauges, bar gauges and per-channel graphs driven by playback of a saved or imported log.
// Every column in the log gets a gauge and a graph.
import { clamp, fmt, escapeHtml } from './util.js';
import { getLogs, subscribe as subscribeLogs } from './logbook.js';
import { convert, unitsFor, canConvert, getUnit, setUnit, subscribeUnits } from './units.js';

const START = 135;
const SWEEP = 270;
const CX = 110;
const CY = 108;
const R = 82;
const SHIFT_LED_COUNT = 12;

// Preferred order for the big radial gauges. Other columns fill the rest.
const RADIAL_PREF = ['rpm', 'speed', 'boost', 'afr', 'target_afr'];
const RADIAL_COUNT = 4;

const COLORS = ['#38bdf8', '#60a5fa', '#22d3ee', '#818cf8', '#fbbf24', '#34d399', '#a78bfa', '#2dd4bf',
  '#fb7185', '#f472b6', '#f87171', '#fca5a5', '#93c5fd', '#67e8f9', '#c4b5fd', '#fde68a', '#6ee7b7', '#fda4af'];

const ui = {};
let radials = [];
let bars = [];
let graphs = [];
let shiftLeds = [];
let sourceId = null; // log id, or null when no logs exist
let builtId = null;
let play = { t: 0, playing: false };
let timer = 0;
let last = 0;

function logDuration(log) {
  const s = log && log.samples;
  return s && s.length ? s[s.length - 1].t : 0;
}

function currentLog() {
  return getLogs().find((l) => l.id === sourceId) || null;
}

function columnsOf(log) {
  if (!log) return [];
  if (Array.isArray(log.columns) && log.columns.length) return log.columns;
  // Fallback for an old log with no column list: use the sample keys.
  const keys = new Set();
  for (const s of log.samples) for (const k of Object.keys(s)) if (k !== 't') keys.add(k);
  return [...keys].map((key) => ({ key, label: key, unit: '', dec: 1, min: null, max: null, known: false }));
}

function sampleAt(log, t) {
  const s = log.samples;
  if (!s.length) return {};
  if (t <= s[0].t) return s[0];
  if (t >= s[s.length - 1].t) return s[s.length - 1];
  let lo = 0;
  let hi = s.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (s[mid].t <= t) lo = mid; else hi = mid;
  }
  const a = s[lo];
  const b = s[hi];
  const span = b.t - a.t;
  const k = span > 0 ? (t - a.t) / span : 0;
  const out = { t };
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (key === 't') continue;
    const av = a[key];
    const bv = b[key];
    if (Number.isFinite(av) && Number.isFinite(bv)) out[key] = av + (bv - av) * k;
    else if (Number.isFinite(av)) out[key] = av;
    else if (Number.isFinite(bv)) out[key] = bv;
  }
  return out;
}

/* ---------- Scales ---------- */

// Round a range up to a clean tick spacing with 3..8 steps.
function fitRange(lo, hi) {
  if (!(hi > lo)) hi = lo + 1;
  const span = hi - lo;
  const raw = span / 5;
  const base = 10 ** Math.floor(Math.log10(raw));
  const cands = [0.5, 1, 2, 2.5, 5, 10, 20, 25, 50].map((m) => m * base);
  let minor = cands[cands.length - 1];
  for (const m of cands) {
    const steps = Math.ceil(span / m - 1e-9);
    if (steps >= 3 && steps <= 8) { minor = m; break; }
  }
  const steps = Math.max(1, Math.ceil(span / minor - 1e-9));
  const max = lo + steps * minor;
  const perMajor = steps <= 5 ? 1 : 2;
  const major = minor * perMajor;
  const labDec = major < 1 ? (major < 0.1 ? 2 : 1) : 0;
  return { min: lo, max, minor, steps, perMajor, major, labDec };
}

function rangeFor(col, unit) {
  const from = col.unit || '';
  let lo = col.min;
  let hi = col.max;
  if (lo == null || hi == null || !(hi > lo)) {
    const mn = Number.isFinite(col.dataMin) ? col.dataMin : 0;
    const mx = Number.isFinite(col.dataMax) ? col.dataMax : 1;
    lo = mn >= 0 ? 0 : mn - Math.abs(mn) * 0.05;
    hi = mx > lo ? mx + (mx - lo) * 0.05 : lo + 1;
  }
  lo = convert(lo, from, unit);
  hi = convert(hi, from, unit);
  return fitRange(lo, hi);
}

/* ---------- Sources ---------- */

function refreshSources() {
  if (!ui.source) return;
  const logs = getLogs();
  if (sourceId && !logs.some((l) => l.id === sourceId)) sourceId = null;
  if (!sourceId && logs.length) {
    sourceId = logs[0].id;
    play.t = 0;
    play.playing = false;
  }
  if (!logs.length) {
    ui.source.innerHTML = '<option value="">No logs — import a CSV in Data Logging</option>';
    ui.source.value = '';
    ui.source.disabled = true;
  } else {
    ui.source.innerHTML = logs.map((log) =>
      `<option value="${escapeHtml(log.id)}"${log.id === sourceId ? ' selected' : ''}>${escapeHtml(log.name)}${log.imported ? ' (CSV)' : ''} · ${logDuration(log).toFixed(1)} s</option>`
    ).join('');
    ui.source.value = sourceId;
    ui.source.disabled = false;
  }
  const log = currentLog();
  if ((log ? log.id : null) !== builtId) rebuild(log);
  syncControls();
  syncTimeLabel();
}

function syncControls() {
  if (!ui.play) return;
  const log = currentLog();
  ui.play.textContent = play.playing ? '❚❚ Pause' : '▶ Play';
  ui.play.disabled = !log;
  ui.scrub.disabled = !log;
  if (log) {
    const dur = Math.max(0.01, logDuration(log));
    if (play.t > dur) play.t = 0;
    ui.scrub.min = '0';
    ui.scrub.max = String(dur);
    ui.scrub.step = String(Math.max(0.01, dur / 1000));
    ui.scrub.value = String(play.t);
  } else {
    play.playing = false;
    play.t = 0;
    ui.scrub.min = '0';
    ui.scrub.max = '1';
    ui.scrub.value = '0';
  }
}

function syncTimeLabel() {
  if (!ui.timeLabel) return;
  const log = currentLog();
  if (!log) {
    ui.timeLabel.textContent = 'no log';
    return;
  }
  ui.timeLabel.textContent = `${play.t.toFixed(1)} / ${logDuration(log).toFixed(1)} s`;
}

function setSource(id) {
  sourceId = id || null;
  play.t = 0;
  play.playing = false;
  if (ui.source) ui.source.value = sourceId || '';
  const log = currentLog();
  if ((log ? log.id : null) !== builtId) rebuild(log);
  syncControls();
  syncTimeLabel();
}

subscribeLogs(() => {
  if (ui.source) refreshSources();
});

/* ---------- Markup ---------- */

function polar(r, deg) {
  const a = (deg * Math.PI) / 180;
  return [CX + r * Math.cos(a), CY + r * Math.sin(a)];
}

function arcPath(r, a0, a1) {
  const p0 = polar(r, a0);
  const p1 = polar(r, a1);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M ${p0[0].toFixed(2)} ${p0[1].toFixed(2)} A ${r} ${r} 0 ${large} 1 ${p1[0].toFixed(2)} ${p1[1].toFixed(2)}`;
}

function radialMarkup(spec) {
  const total = arcPath(R, START, START + SWEEP);
  const sc = spec.range;
  const labDec = sc.labDec;

  let ticks = '';
  for (let i = 0; i <= sc.steps; i++) {
    const val = sc.min + i * sc.minor;
    const ang = START + SWEEP * ((val - sc.min) / (sc.max - sc.min));
    const isMajor = i % sc.perMajor === 0;
    const r0 = isMajor ? R - 17 : R - 9;
    const r1 = R - 5;
    const [x0, y0] = polar(r0, ang);
    const [x1, y1] = polar(r1, ang);
    ticks += `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" class="tick ${isMajor ? 'major' : 'minor'}"/>`;
    if (isMajor) {
      const [lx, ly] = polar(R - 28, ang);
      ticks += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" class="tick-label">${val.toFixed(labDec)}</text>`;
    }
  }

  let red = '';
  if (spec.redline != null && spec.redline > sc.min && spec.redline < sc.max) {
    const a0 = START + SWEEP * ((spec.redline - sc.min) / (sc.max - sc.min));
    red = `<path d="${arcPath(R, a0, START + SWEEP)}" class="gauge-redzone" pathLength="100"/>`;
  }

  const name = escapeHtml(spec.label);

  return `
    <div class="gauge radial${spec.big ? ' big' : ''}" data-key="${escapeHtml(spec.key)}">
      <svg viewBox="0 0 220 200" class="gauge-svg" role="img" aria-label="${name}">
        <defs>
          <linearGradient id="grad-${escapeHtml(spec.key)}" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#1d4ed8"/>
            <stop offset="55%" stop-color="${spec.color}"/>
            <stop offset="100%" stop-color="#bae6fd"/>
          </linearGradient>
        </defs>
        <path d="${total}" class="gauge-track" pathLength="100"/>
        ${red}
        <path d="${total}" class="gauge-arc" pathLength="100" style="stroke:url(#grad-${escapeHtml(spec.key)})"/>
        ${ticks}
        <text x="${CX}" y="86" class="gauge-name">${name}</text>
        <text x="${CX}" y="118" class="gauge-num">--</text>
        <text x="${CX}" y="136" class="gauge-unit">${escapeHtml(spec.unit)}</text>
      </svg>
    </div>`;
}

function gaugeCard(spec) {
  if (!spec.big) {
    return `<div class="panel gauge-card">${radialMarkup(spec)}</div>`;
  }
  let leds = '';
  if (spec.key === 'rpm') {
    for (let i = 0; i < SHIFT_LED_COUNT; i++) {
      const threshold = 3600 + i * 300;
      const cls = i < 7 ? 'low' : i < 10 ? 'mid' : 'high';
      leds += `<span class="${cls}" data-threshold="${threshold}"></span>`;
    }
  }
  return `
    <div class="panel gauge-card big">
      ${radialMarkup(spec)}
      ${leds ? `<div class="shift-lights" aria-hidden="true">${leds}</div>` : ''}
    </div>`;
}

function barMarkup(spec) {
  return `
    <div class="bar-gauge" data-key="${escapeHtml(spec.key)}">
      <div class="bar-head">
        <span class="bar-name">${escapeHtml(spec.label)}</span>
        <span class="bar-val"><b>--</b><i>${escapeHtml(spec.unit)}</i></span>
      </div>
      <div class="bar-track"><div class="bar-fill"></div></div>
    </div>`;
}

function tracePath(samples, key, lo, hi) {
  const n = samples.length;
  if (!n) return '';
  const dur = samples[n - 1].t - samples[0].t || 1;
  const t0 = samples[0].t;
  const span = hi - lo || 1;
  const stepN = Math.max(1, Math.ceil(n / 400));
  let d = '';
  let pen = false;
  for (let i = 0; i < n; i++) {
    if (i % stepN !== 0 && i !== n - 1) continue;
    const s = samples[i];
    const v = s[key];
    if (!Number.isFinite(v)) { pen = false; continue; }
    const x = 2 + ((s.t - t0) / dur) * 296;
    const y = 4 + (1 - clamp((v - lo) / span, 0, 1)) * 72;
    d += (pen ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
    pen = true;
  }
  return d.trim();
}

function graphMarkup(spec, samples) {
  const sc = spec.range;
  const d = tracePath(samples, spec.key, sc.min, sc.max);
  const name = escapeHtml(spec.label);
  return `
    <div class="graph-card" data-key="${escapeHtml(spec.key)}">
      <div class="graph-head">
        <span class="graph-name">${name}</span>
        <span class="graph-val"><b>--</b><i>${escapeHtml(spec.unit)}</i></span>
      </div>
      <svg class="graph-svg" viewBox="0 0 300 80" preserveAspectRatio="none" role="img" aria-label="${name} graph">
        <line x1="0" y1="79" x2="300" y2="79" class="graph-base"/>
        <path class="graph-line" d="${d}" style="stroke:${spec.color}"/>
        <line class="graph-cursor" x1="0" y1="0" x2="0" y2="80"/>
      </svg>
      <div class="graph-scale"><span>${fmt(sc.min, sc.labDec)}</span><span>${fmt(sc.max, sc.labDec)}</span></div>
    </div>`;
}

// Build the gauge sets for one log. Every column becomes a gauge and a graph.
function rebuild(log) {
  builtId = log ? log.id : null;
  radials = [];
  bars = [];
  graphs = [];
  shiftLeds = [];

  const cols = columnsOf(log);
  const specs = cols.map((col, i) => {
    const color = col.key === 'rpm' ? '#38bdf8' : COLORS[i % COLORS.length];
    const baseUnit = col.unit || '';
    const unit = getUnit(col.key, baseUnit);
    return {
      key: col.key,
      label: col.label,
      baseUnit,
      unit,
      dec: col.dec ?? 1,
      warn: col.warn != null ? convert(col.warn, baseUnit, unit) : null,
      redline: col.redline ?? null,
      range: rangeFor(col, unit),
      color,
    };
  });

  // Pick radial gauges: preferred keys first, then the other columns in file order.
  const radialSpecs = [];
  for (const key of RADIAL_PREF) {
    if (radialSpecs.length >= RADIAL_COUNT) break;
    const sp = specs.find((s) => s.key === key);
    if (sp) radialSpecs.push(sp);
  }
  for (const sp of specs) {
    if (radialSpecs.length >= RADIAL_COUNT) break;
    if (!radialSpecs.includes(sp)) radialSpecs.push(sp);
  }
  if (radialSpecs.length) radialSpecs[0].big = true;
  const radialKeys = new Set(radialSpecs.map((s) => s.key));
  const barSpecs = specs.filter((s) => !radialKeys.has(s.key));

  ui.radials.innerHTML = radialSpecs.map(gaugeCard).join('');
  ui.bars.innerHTML = barSpecs.map(barMarkup).join('');
  ui.graphs.innerHTML = specs.map((sp) => graphMarkup(sp, log ? log.samples : [])).join('');

  const byKey = new Map(specs.map((s) => [s.key, s]));
  radials = [...ui.radials.querySelectorAll('.gauge.radial')].map((g) => ({
    spec: byKey.get(g.dataset.key),
    arc: g.querySelector('.gauge-arc'),
    num: g.querySelector('.gauge-num'),
  }));
  bars = [...ui.bars.querySelectorAll('.bar-gauge')].map((b) => ({
    spec: byKey.get(b.dataset.key),
    el: b,
    fill: b.querySelector('.bar-fill'),
    val: b.querySelector('.bar-val b'),
  }));
  graphs = [...ui.graphs.querySelectorAll('.graph-card')].map((c) => ({
    spec: byKey.get(c.dataset.key),
    cursor: c.querySelector('.graph-cursor'),
    val: c.querySelector('.graph-val b'),
  }));
  shiftLeds = [...ui.radials.querySelectorAll('.shift-lights span')];

  // Unit pickers for every channel that has more than one unit.
  const convertible = specs.filter((s) => canConvert(s.baseUnit));
  ui.unitsPanel.hidden = !convertible.length;
  ui.units.innerHTML = convertible.map((s) => `
    <label class="unit-row">
      <span class="unit-name">${escapeHtml(s.label)}</span>
      <select class="value-input unit-select" data-unit-key="${escapeHtml(s.key)}" aria-label="${escapeHtml(s.label)} unit">
        ${unitsFor(s.baseUnit).map((u) => `<option value="${escapeHtml(u)}"${u === s.unit ? ' selected' : ''}>${escapeHtml(u)}</option>`).join('')}
      </select>
    </label>`).join('');
}

/* ---------- Paint ---------- */

function shownValue(spec, raw) {
  if (!Number.isFinite(raw)) return NaN;
  return convert(raw, spec.baseUnit, spec.unit);
}

function paint(state) {
  for (const g of radials) {
    const raw = state[g.spec.key];
    if (!Number.isFinite(raw)) {
      g.arc.style.strokeDashoffset = '100';
      g.num.textContent = '--';
      continue;
    }
    const val = shownValue(g.spec, raw);
    const sc = g.spec.range;
    const v = clamp(val, sc.min, sc.max);
    const frac = (v - sc.min) / (sc.max - sc.min);
    g.arc.style.strokeDashoffset = (100 - frac * 100).toFixed(2);
    g.num.textContent = fmt(val, g.spec.dec);
  }

  const rpm = Number.isFinite(state.rpm) ? state.rpm : 0;
  for (const led of shiftLeds) {
    led.classList.toggle('on', rpm >= Number(led.dataset.threshold));
  }

  for (const b of bars) {
    const raw = state[b.spec.key];
    if (!Number.isFinite(raw)) {
      b.fill.style.width = '0%';
      b.val.textContent = '--';
      b.el.classList.remove('warn');
      continue;
    }
    const val = shownValue(b.spec, raw);
    const sc = b.spec.range;
    const v = clamp(val, sc.min, sc.max);
    const frac = (v - sc.min) / (sc.max - sc.min);
    b.fill.style.width = (frac * 100).toFixed(1) + '%';
    b.val.textContent = fmt(val, b.spec.dec);
    b.el.classList.toggle('warn', b.spec.warn != null && val >= b.spec.warn);
  }

  const log = currentLog();
  const dur = log ? Math.max(0.01, logDuration(log)) : 1;
  const x = (2 + clamp(play.t / dur, 0, 1) * 296).toFixed(1);
  for (const g of graphs) {
    const raw = state[g.spec.key];
    g.val.textContent = Number.isFinite(raw) ? fmt(shownValue(g.spec, raw), g.spec.dec) : '--';
    g.cursor.setAttribute('x1', x);
    g.cursor.setAttribute('x2', x);
  }
}

function frame() {
  if (!ui.root) return;
  const now = performance.now();
  let dt = (now - last) / 1000;
  last = now;
  if (!(dt > 0)) dt = 0.016;
  dt = Math.min(dt, 0.1);

  let state = {};
  const log = currentLog();
  if (log && log.samples.length) {
    const dur = logDuration(log);
    if (play.playing) {
      play.t += dt;
      if (play.t >= dur) {
        play.t = dur;
        play.playing = false;
        syncControls();
      }
      ui.scrub.value = String(play.t);
      syncTimeLabel();
    }
    state = sampleAt(log, play.t);
  }
  paint(state);
}

export function mount(el) {
  ui.root = el;

  el.innerHTML = `
    <div class="drive-bar source-bar">
      <span class="drive-label">Gauge source</span>
      <select id="gauge-source" class="value-input gauge-select" aria-label="Gauge source"></select>
      <button class="btn small" id="gauge-play" disabled>▶ Play</button>
      <input type="range" id="gauge-scrub" class="throttle-slider scrub" min="0" max="1" step="0.1" value="0" disabled aria-label="Log position">
      <span class="drive-val" id="gauge-time">no log</span>
    </div>
    <div class="gauge-grid" id="gauge-radials"></div>
    <div class="panel bars-panel">
      <div class="panel-head"><h3>Channel bars</h3><span class="hint">every channel in the log · amber marks a warning level</span></div>
      <div class="bars-grid" id="gauge-bars"></div>
    </div>
    <div class="panel units-panel" id="gauge-units-panel" hidden>
      <div class="panel-head"><h3>Channel units</h3><span class="hint">pick the unit shown on the gauges and graphs</span></div>
      <div class="units-grid" id="gauge-units"></div>
    </div>
    <div class="panel graphs-panel">
      <div class="panel-head"><h3>Graphs</h3><span class="hint">one trace per channel · the blue line marks the play position</span></div>
      <div class="graph-grid" id="gauge-graphs"></div>
    </div>
  `;

  ui.source = el.querySelector('#gauge-source');
  ui.play = el.querySelector('#gauge-play');
  ui.scrub = el.querySelector('#gauge-scrub');
  ui.timeLabel = el.querySelector('#gauge-time');
  ui.radials = el.querySelector('#gauge-radials');
  ui.bars = el.querySelector('#gauge-bars');
  ui.graphs = el.querySelector('#gauge-graphs');
  ui.unitsPanel = el.querySelector('#gauge-units-panel');
  ui.units = el.querySelector('#gauge-units');

  ui.units.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-unit-key]');
    if (sel) setUnit(sel.dataset.unitKey, sel.value);
  });

  subscribeUnits(() => {
    const log = currentLog();
    rebuild(log);
    paint(log ? sampleAt(log, play.t) : {});
  });

  ui.source.addEventListener('change', () => setSource(ui.source.value));

  ui.play.addEventListener('click', () => {
    const log = currentLog();
    if (!log) return;
    const dur = logDuration(log);
    if (!play.playing && play.t >= dur) play.t = 0;
    play.playing = !play.playing;
    syncControls();
  });

  ui.scrub.addEventListener('input', () => {
    play.t = Number(ui.scrub.value) || 0;
    play.playing = false;
    syncControls();
    syncTimeLabel();
  });

  refreshSources();
  paint({});
  last = performance.now();
  timer = setInterval(frame, 20);
}

export function show() {
  if (!ui.root) return;
  refreshSources();
  last = performance.now();
}

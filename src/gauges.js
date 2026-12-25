// Gauges: radial gauges, bar gauges and per-channel graphs driven by playback of a saved or imported log.
// The user picks which channels show as gauges and which show as graphs, can show graphs one per
// channel or combined in one graph, can drag the play line on any graph, and can pick a gauge face
// (black, white, silver) with custom number and label colors.
import { clamp, fmt, escapeHtml, storageGet, storageSet } from './util.js';
import { getLogs, subscribe as subscribeLogs } from './logbook.js';
import { convert, unitsFor, canConvert, getUnit, setUnit, subscribeUnits, snapshotUnits, applyUnits } from './units.js';

const START = 135;
const SWEEP = 270;
const CX = 110;
const CY = 108;
const R = 82;
const SHIFT_LED_COUNT = 12;

// Preferred order for the big radial gauges. Other selected channels fill the rest.
const RADIAL_PREF = ['rpm', 'speed', 'boost', 'afr', 'target_afr'];
const RADIAL_COUNT = 4;

const COLORS = ['#38bdf8', '#60a5fa', '#22d3ee', '#818cf8', '#fbbf24', '#34d399', '#a78bfa', '#2dd4bf',
  '#fb7185', '#f472b6', '#f87171', '#fca5a5', '#93c5fd', '#67e8f9', '#c4b5fd', '#fde68a', '#6ee7b7', '#fda4af'];

// Default number and label colors for each gauge face.
const THEMES = {
  black: { num: '#f0f9ff', label: '#8fb6e6' },
  white: { num: '#0f172a', label: '#475569' },
  silver: { num: '#0b1220', label: '#1f2937' },
};

// Saved view options (theme, font colors, graph mode, hidden channels).
const saved = storageGet('gaugePrefs', {}) || {};
const hexOk = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const prefs = {
  theme: THEMES[saved.theme] ? saved.theme : 'black',
  numColor: hexOk(saved.numColor) ? saved.numColor : '',
  labelColor: hexOk(saved.labelColor) ? saved.labelColor : '',
  graphMode: saved.graphMode === 'combined' ? 'combined' : 'separate',
  hideGauge: Array.isArray(saved.hideGauge) ? saved.hideGauge.filter((k) => typeof k === 'string') : [],
  hideGraph: Array.isArray(saved.hideGraph) ? saved.hideGraph.filter((k) => typeof k === 'string') : [],
};

function savePrefs() {
  storageSet('gaugePrefs', prefs);
}

/* ---------- Presets ---------- */

// A preset stores the whole gauge setup: face, font colors, graph mode,
// which channels show as gauges and graphs, and the channel units.
const PRESET_KEY = 'gaugePresets.v1';
const ACTIVE_KEY = 'gaugePresetActive.v1';
const strList = (v) => (Array.isArray(v) ? v.filter((k) => typeof k === 'string') : []);

function loadPresets() {
  const raw = storageGet(PRESET_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && p.prefs && typeof p.prefs === 'object');
}

let presets = loadPresets();
let activePreset = storageGet(ACTIVE_KEY, '');
if (typeof activePreset !== 'string' || !presets.some((p) => p.id === activePreset)) activePreset = '';
let applyingPreset = false;

function savePresets() {
  storageSet(PRESET_KEY, presets);
  storageSet(ACTIVE_KEY, activePreset);
}

function capturePrefs() {
  return {
    theme: prefs.theme,
    numColor: prefs.numColor,
    labelColor: prefs.labelColor,
    graphMode: prefs.graphMode,
    hideGauge: prefs.hideGauge.slice(),
    hideGraph: prefs.hideGraph.slice(),
    units: snapshotUnits(),
  };
}

function applyPreset(p) {
  const sp = p.prefs || {};
  applyingPreset = true;
  prefs.theme = THEMES[sp.theme] ? sp.theme : 'black';
  prefs.numColor = hexOk(sp.numColor) ? sp.numColor : THEMES[prefs.theme].num;
  prefs.labelColor = hexOk(sp.labelColor) ? sp.labelColor : THEMES[prefs.theme].label;
  prefs.graphMode = sp.graphMode === 'combined' ? 'combined' : 'separate';
  prefs.hideGauge = strList(sp.hideGauge);
  prefs.hideGraph = strList(sp.hideGraph);
  savePrefs();
  applyTheme();
  applyUnits(sp.units && typeof sp.units === 'object' ? sp.units : {}); // triggers rebuild and paint
  applyingPreset = false;
  const log = currentLog();
  rebuild(log);
  paint(log ? sampleAt(log, play.t) : {});
}

function renderPresetOptions() {
  if (!ui.presetSelect) return;
  ui.presetSelect.innerHTML = '<option value="">Custom (not saved)</option>' + presets.map((p) =>
    `<option value="${escapeHtml(p.id)}"${p.id === activePreset ? ' selected' : ''}>${escapeHtml(p.name)}</option>`
  ).join('');
  ui.presetSelect.value = activePreset;
  ui.presetDelete.disabled = !activePreset;
}

function setPresetMsg(text) {
  if (ui.presetMsg) ui.presetMsg.textContent = text || '';
}

// The setup no longer matches a saved preset.
function markCustom() {
  if (applyingPreset || !activePreset) return;
  activePreset = '';
  savePresets();
  renderPresetOptions();
}

function doSavePreset() {
  const name = (ui.presetName.value || '').trim().slice(0, 40) || `Preset ${presets.length + 1}`;
  const data = capturePrefs();
  const existing = presets.find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    existing.prefs = data;
    activePreset = existing.id;
  } else {
    const id = 'p-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    presets.push({ id, name, prefs: data });
    activePreset = id;
  }
  savePresets();
  ui.presetName.value = '';
  renderPresetOptions();
  setPresetMsg(existing ? `Updated preset "${name}".` : `Saved preset "${name}".`);
}

function doDeletePreset() {
  const i = presets.findIndex((p) => p.id === activePreset);
  if (i < 0) return;
  const name = presets[i].name;
  presets.splice(i, 1);
  activePreset = '';
  savePresets();
  renderPresetOptions();
  setPresetMsg(`Deleted preset "${name}". The current setup stays as it is.`);
}

const ui = {};
let radials = [];
let bars = [];
let graphViews = []; // one per drawn graph card (single channel or combined)
let shiftLeds = [];
let sourceId = null; // log id, or null when no logs exist
let builtId = null;
let play = { t: 0, playing: false };
let drag = null; // { svg, pointerId } while a graph is being dragged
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
  lo = convert(lo, from, unit, col.key);
  hi = convert(hi, from, unit, col.key);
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
    ui.source.innerHTML = '<option value="">No logs — add one in Data Logging</option>';
    ui.source.value = '';
    ui.source.disabled = true;
  } else {
    ui.source.innerHTML = logs.map((log) =>
      `<option value="${escapeHtml(log.id)}"${log.id === sourceId ? ' selected' : ''}>${escapeHtml(log.name)}${log.imported ? ' (CSV)' : log.live ? ' (live)' : ''} · ${logDuration(log).toFixed(1)} s</option>`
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
  paint(log ? sampleAt(log, play.t) : {});
}

subscribeLogs(() => {
  if (ui.source) refreshSources();
});

/* ---------- Theme ---------- */

function applyTheme() {
  if (!ui.root) return;
  const t = THEMES[prefs.theme] || THEMES.black;
  if (!prefs.numColor) prefs.numColor = t.num;
  if (!prefs.labelColor) prefs.labelColor = t.label;
  for (const name of Object.keys(THEMES)) ui.root.classList.toggle('gauge-theme-' + name, name === prefs.theme);
  ui.root.style.setProperty('--g-num', prefs.numColor);
  ui.root.style.setProperty('--g-label', prefs.labelColor);
  if (ui.numColor) ui.numColor.value = prefs.numColor;
  if (ui.labelColor) ui.labelColor.value = prefs.labelColor;
}

function syncPrefsUi() {
  if (!ui.setup) return;
  for (const b of ui.setup.querySelectorAll('[data-theme]')) {
    b.classList.toggle('on', b.dataset.theme === prefs.theme);
  }
  for (const b of ui.setup.querySelectorAll('[data-graph-mode]')) {
    b.classList.toggle('on', b.dataset.graphMode === prefs.graphMode);
  }
}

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
  const k = escapeHtml(spec.key);

  return `
    <div class="gauge radial${spec.big ? ' big' : ''}" data-key="${k}">
      <svg viewBox="0 0 220 216" class="gauge-svg" role="img" aria-label="${name}">
        <defs>
          <radialGradient id="face-${k}" cx="50%" cy="40%" r="68%">
            <stop offset="0%" style="stop-color:var(--g-face-hi)"/>
            <stop offset="100%" style="stop-color:var(--g-face)"/>
          </radialGradient>
          <linearGradient id="grad-${k}" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#1d4ed8"/>
            <stop offset="55%" stop-color="${spec.color}"/>
            <stop offset="100%" stop-color="#bae6fd"/>
          </linearGradient>
        </defs>
        <circle cx="${CX}" cy="${CY}" r="101" fill="url(#face-${k})" class="gauge-face"/>
        <circle cx="${CX}" cy="${CY}" r="101" class="gauge-rim"/>
        <path d="${total}" class="gauge-track" pathLength="100"/>
        ${red}
        <path d="${total}" class="gauge-arc" pathLength="100" style="stroke:url(#grad-${k})"/>
        ${ticks}
        <text x="${CX}" y="92" class="gauge-name">${name}</text>
        <text x="${CX}" y="124" class="gauge-num">--</text>
        <text x="${CX}" y="143" class="gauge-unit">${escapeHtml(spec.unit)}</text>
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

// Line path for one channel inside a 300-wide, h-high viewBox.
function tracePath(samples, key, lo, hi, h = 80) {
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
    const y = 4 + (1 - clamp((v - lo) / span, 0, 1)) * (h - 8);
    d += (pen ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
    pen = true;
  }
  return d.trim();
}

function graphMarkup(spec, samples) {
  const sc = spec.range;
  const d = tracePath(samples, spec.key, sc.min, sc.max, 80);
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
        <line class="graph-cursor" x1="2" y1="0" x2="2" y2="80"/>
      </svg>
      <div class="graph-scale"><span>${fmt(sc.min, sc.labDec)}</span><span>${fmt(sc.max, sc.labDec)}</span></div>
    </div>`;
}

function combinedMarkup(specs, samples) {
  const lines = specs.map((sp) => {
    const sc = sp.range;
    const d = tracePath(samples, sp.key, sc.min, sc.max, 120);
    return `<path class="graph-line" d="${d}" style="stroke:${sp.color}"/>`;
  }).join('');
  const legend = specs.map((sp) => `
    <span class="graph-leg">
      <i style="background:${sp.color}"></i>
      <span>${escapeHtml(sp.label)}</span>
      <b data-leg="${escapeHtml(sp.key)}">--</b>
      <em>${escapeHtml(sp.unit)}</em>
    </span>`).join('');
  return `
    <div class="graph-card combined">
      <div class="graph-head">
        <span class="graph-name">Combined graph</span>
        <span class="hint">each line uses its own scale</span>
      </div>
      <svg class="graph-svg combined" viewBox="0 0 300 120" preserveAspectRatio="none" role="img" aria-label="Combined graph">
        <line x1="0" y1="119" x2="300" y2="119" class="graph-base"/>
        ${lines}
        <line class="graph-cursor" x1="2" y1="0" x2="2" y2="120"/>
      </svg>
      <div class="graph-legend">${legend}</div>
    </div>`;
}

// Build the gauge sets for one log. The user picks which channels go to gauges and to graphs.
function rebuild(log) {
  builtId = log ? log.id : null;
  radials = [];
  bars = [];
  graphViews = [];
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
      warn: col.warn != null ? convert(col.warn, baseUnit, unit, col.key) : null,
      redline: col.redline ?? null,
      range: rangeFor(col, unit),
      color,
    };
  });
  const byKey = new Map(specs.map((s) => [s.key, s]));
  const samples = log ? log.samples : [];

  // Channel pickers
  const chip = (kind, sp) => {
    const hidden = (kind === 'gauge' ? prefs.hideGauge : prefs.hideGraph).includes(sp.key);
    return `<button class="chip${hidden ? '' : ' on'}" data-pick="${kind}" data-key="${escapeHtml(sp.key)}" aria-pressed="${hidden ? 'false' : 'true'}"><i class="pick-dot" style="background:${sp.color}"></i>${escapeHtml(sp.label)}</button>`;
  };
  ui.pickGauges.innerHTML = specs.length
    ? specs.map((sp) => chip('gauge', sp)).join('')
    : '<span class="hint">No channels in this log.</span>';
  ui.pickGraphs.innerHTML = specs.length
    ? specs.map((sp) => chip('graph', sp)).join('')
    : '<span class="hint">No channels in this log.</span>';
  syncPrefsUi();

  // Gauges: selected channels. Preferred keys become radial gauges (up to 4), the rest bars.
  const gaugeSpecs = specs.filter((s) => !prefs.hideGauge.includes(s.key));
  const radialSpecs = [];
  for (const key of RADIAL_PREF) {
    if (radialSpecs.length >= RADIAL_COUNT) break;
    const sp = gaugeSpecs.find((s) => s.key === key);
    if (sp) radialSpecs.push(sp);
  }
  for (const sp of gaugeSpecs) {
    if (radialSpecs.length >= RADIAL_COUNT) break;
    if (!radialSpecs.includes(sp)) radialSpecs.push(sp);
  }
  if (radialSpecs.length) radialSpecs[0].big = true;
  const radialKeys = new Set(radialSpecs.map((s) => s.key));
  const barSpecs = gaugeSpecs.filter((s) => !radialKeys.has(s.key));

  ui.radials.innerHTML = radialSpecs.length
    ? radialSpecs.map(gaugeCard).join('')
    : '<div class="empty graph-empty">No gauges selected. Pick channels in "Gauges show" above.</div>';
  ui.bars.innerHTML = barSpecs.map(barMarkup).join('');
  ui.barsPanel.hidden = barSpecs.length === 0;

  // Graphs: selected channels, either one per card or combined in one card.
  const graphSpecs = specs.filter((s) => !prefs.hideGraph.includes(s.key));
  if (!graphSpecs.length) {
    ui.graphs.innerHTML = '<div class="empty graph-empty">No graphs selected. Pick channels in "Graphs show" above.</div>';
  } else if (prefs.graphMode === 'combined') {
    ui.graphs.innerHTML = combinedMarkup(graphSpecs, samples);
    const card = ui.graphs.querySelector('.graph-card');
    if (card) {
      graphViews.push({
        keys: graphSpecs.map((s) => s.key),
        specs: new Map(graphSpecs.map((s) => [s.key, s])),
        cursor: card.querySelector('.graph-cursor'),
        vals: new Map([...card.querySelectorAll('[data-leg]')].map((el) => [el.dataset.leg, el])),
      });
    }
  } else {
    ui.graphs.innerHTML = graphSpecs.map((sp) => graphMarkup(sp, samples)).join('');
    for (const card of ui.graphs.querySelectorAll('.graph-card')) {
      const sp = byKey.get(card.dataset.key);
      if (!sp) continue;
      graphViews.push({
        keys: [sp.key],
        specs: new Map([[sp.key, sp]]),
        cursor: card.querySelector('.graph-cursor'),
        vals: new Map([[sp.key, card.querySelector('.graph-val b')]]),
      });
    }
  }
  ui.graphHint.textContent = prefs.graphMode === 'combined'
    ? 'one graph with all selected channels · each line uses its own scale · drag the line to move the time'
    : 'one graph per selected channel · drag the line on any graph to move the time';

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
  shiftLeds = [...ui.radials.querySelectorAll('.shift-lights span')];

  // Unit pickers for every channel that has more than one unit.
  const convertible = specs.filter((s) => canConvert(s.baseUnit, s.key));
  ui.unitsPanel.hidden = !convertible.length;
  ui.units.innerHTML = convertible.map((s) => `
    <label class="unit-row">
      <span class="unit-name">${escapeHtml(s.label)}</span>
      <select class="value-input unit-select" data-unit-key="${escapeHtml(s.key)}" aria-label="${escapeHtml(s.label)} unit">
        ${unitsFor(s.baseUnit, s.key).map((u) => `<option value="${escapeHtml(u)}"${u === s.unit ? ' selected' : ''}>${escapeHtml(u)}</option>`).join('')}
      </select>
    </label>`).join('');
}

/* ---------- Paint ---------- */

function shownValue(spec, raw) {
  if (!Number.isFinite(raw)) return NaN;
  return convert(raw, spec.baseUnit, spec.unit, spec.key);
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
  for (const g of graphViews) {
    for (const key of g.keys) {
      const el = g.vals.get(key);
      if (!el) continue;
      const sp = g.specs.get(key);
      const raw = state[key];
      el.textContent = Number.isFinite(raw) ? fmt(shownValue(sp, raw), sp.dec) : '--';
    }
    if (g.cursor) {
      g.cursor.setAttribute('x1', x);
      g.cursor.setAttribute('x2', x);
    }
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
    if (play.playing && !drag) {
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

/* ---------- Graph dragging (move the time line) ---------- */

function scrubGraphTo(ev) {
  if (!drag) return;
  const log = currentLog();
  if (!log) return;
  const rect = drag.svg.getBoundingClientRect();
  if (!rect.width) return;
  const dur = Math.max(0.01, logDuration(log));
  const vbX = ((ev.clientX - rect.left) / rect.width) * 300;
  const frac = clamp((vbX - 2) / 296, 0, 1);
  play.t = frac * dur;
  syncControls();
  syncTimeLabel();
  paint(sampleAt(log, play.t));
}

function onGraphDown(ev) {
  const svg = ev.target && ev.target.closest ? ev.target.closest('svg.graph-svg') : null;
  if (!svg || !currentLog()) return;
  if (ev.button != null && ev.button !== 0) return;
  ev.preventDefault();
  drag = { svg, pointerId: ev.pointerId };
  try { svg.setPointerCapture(ev.pointerId); } catch { /* synthetic events have no active pointer */ }
  play.playing = false;
  syncControls();
  scrubGraphTo(ev);
}

function onGraphMove(ev) {
  if (!drag || ev.pointerId !== drag.pointerId) return;
  scrubGraphTo(ev);
}

function onGraphUp(ev) {
  if (!drag || ev.pointerId !== drag.pointerId) return;
  try { drag.svg.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
  drag = null;
}

/* ---------- Mount ---------- */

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
    <div class="panel gauge-setup" id="gauge-setup">
      <div class="panel-head"><h3>Gauge face &amp; layout</h3><span class="hint">pick what the gauges and graphs show</span></div>
      <div class="setup-row">
        <span class="setup-label">Face</span>
        <div class="chip-group" role="group" aria-label="Gauge face">
          <button class="chip" data-theme="black">Black</button>
          <button class="chip" data-theme="white">White</button>
          <button class="chip" data-theme="silver">Silver</button>
        </div>
        <label class="color-pick">Number color <input type="color" id="gauge-num-color" aria-label="Number color"></label>
        <label class="color-pick">Label color <input type="color" id="gauge-label-color" aria-label="Label color"></label>
        <span class="setup-label graphs-label">Graphs</span>
        <div class="chip-group" role="group" aria-label="Graph layout">
          <button class="chip" data-graph-mode="separate">Separate</button>
          <button class="chip" data-graph-mode="combined">Combined</button>
        </div>
      </div>
      <div class="setup-row">
        <span class="setup-label">Gauges show</span>
        <div class="chip-group pick-group" id="gauge-pick-gauges"></div>
      </div>
      <div class="setup-row">
        <span class="setup-label">Graphs show</span>
        <div class="chip-group pick-group" id="gauge-pick-graphs"></div>
      </div>
      <div class="setup-row">
        <span class="setup-label">Presets</span>
        <select class="value-input gauge-select" id="gauge-preset-select" aria-label="Gauge preset"></select>
        <input class="value-input preset-name" id="gauge-preset-name" placeholder="Preset name" maxlength="40" spellcheck="false" autocomplete="off" aria-label="Preset name">
        <button class="btn small" id="gauge-preset-save">Save preset</button>
        <button class="btn small" id="gauge-preset-delete" disabled>Delete</button>
        <span class="hint" id="gauge-preset-msg" role="status"></span>
      </div>
    </div>
    <div class="gauge-grid" id="gauge-radials"></div>
    <div class="panel bars-panel" id="gauge-bars-panel">
      <div class="panel-head"><h3>Channel bars</h3><span class="hint">gauges that are not dials · amber marks a warning level</span></div>
      <div class="bars-grid" id="gauge-bars"></div>
    </div>
    <div class="panel units-panel" id="gauge-units-panel" hidden>
      <div class="panel-head"><h3>Channel units</h3><span class="hint">pick the unit shown on the gauges and graphs</span></div>
      <div class="units-grid" id="gauge-units"></div>
    </div>
    <div class="panel graphs-panel">
      <div class="panel-head"><h3>Graphs</h3><span class="hint" id="gauge-graph-hint">drag the line on any graph to move the time</span></div>
      <div class="graph-grid" id="gauge-graphs"></div>
    </div>
  `;

  ui.source = el.querySelector('#gauge-source');
  ui.play = el.querySelector('#gauge-play');
  ui.scrub = el.querySelector('#gauge-scrub');
  ui.timeLabel = el.querySelector('#gauge-time');
  ui.setup = el.querySelector('#gauge-setup');
  ui.numColor = el.querySelector('#gauge-num-color');
  ui.labelColor = el.querySelector('#gauge-label-color');
  ui.pickGauges = el.querySelector('#gauge-pick-gauges');
  ui.pickGraphs = el.querySelector('#gauge-pick-graphs');
  ui.presetSelect = el.querySelector('#gauge-preset-select');
  ui.presetName = el.querySelector('#gauge-preset-name');
  ui.presetSave = el.querySelector('#gauge-preset-save');
  ui.presetDelete = el.querySelector('#gauge-preset-delete');
  ui.presetMsg = el.querySelector('#gauge-preset-msg');
  ui.radials = el.querySelector('#gauge-radials');
  ui.barsPanel = el.querySelector('#gauge-bars-panel');
  ui.bars = el.querySelector('#gauge-bars');
  ui.graphs = el.querySelector('#gauge-graphs');
  ui.graphHint = el.querySelector('#gauge-graph-hint');
  ui.unitsPanel = el.querySelector('#gauge-units-panel');
  ui.units = el.querySelector('#gauge-units');

  applyTheme();

  ui.setup.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.theme) {
      if (prefs.theme === b.dataset.theme) return;
      prefs.theme = b.dataset.theme;
      // A new face brings its own default number and label colors.
      prefs.numColor = THEMES[prefs.theme].num;
      prefs.labelColor = THEMES[prefs.theme].label;
      applyTheme();
      syncPrefsUi();
      savePrefs();
      markCustom();
      setPresetMsg('');
      return;
    }
    if (b.dataset.graphMode) {
      if (prefs.graphMode === b.dataset.graphMode) return;
      prefs.graphMode = b.dataset.graphMode;
      savePrefs();
      markCustom();
      setPresetMsg('');
      const log = currentLog();
      rebuild(log);
      paint(log ? sampleAt(log, play.t) : {});
      return;
    }
    if (b.dataset.pick) {
      const arr = b.dataset.pick === 'gauge' ? prefs.hideGauge : prefs.hideGraph;
      const key = b.dataset.key;
      const i = arr.indexOf(key);
      if (i >= 0) arr.splice(i, 1); else arr.push(key);
      savePrefs();
      markCustom();
      setPresetMsg('');
      const log = currentLog();
      rebuild(log);
      paint(log ? sampleAt(log, play.t) : {});
    }
  });

  ui.numColor.addEventListener('input', () => {
    if (hexOk(ui.numColor.value)) prefs.numColor = ui.numColor.value;
    applyTheme();
    savePrefs();
    markCustom();
    setPresetMsg('');
  });
  ui.labelColor.addEventListener('input', () => {
    if (hexOk(ui.labelColor.value)) prefs.labelColor = ui.labelColor.value;
    applyTheme();
    savePrefs();
    markCustom();
    setPresetMsg('');
  });

  // Presets: save the whole setup, load it again, or delete it.
  ui.presetSelect.addEventListener('change', () => {
    const id = ui.presetSelect.value;
    if (!id) {
      activePreset = '';
      savePresets();
      renderPresetOptions();
      setPresetMsg('');
      return;
    }
    const p = presets.find((x) => x.id === id);
    if (!p) return;
    activePreset = p.id;
    savePresets();
    applyPreset(p);
    renderPresetOptions();
    setPresetMsg(`Loaded preset "${p.name}".`);
  });
  ui.presetSave.addEventListener('click', doSavePreset);
  ui.presetName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      doSavePreset();
    }
  });
  ui.presetDelete.addEventListener('click', doDeletePreset);

  ui.units.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-unit-key]');
    if (!sel) return;
    markCustom();
    setPresetMsg('');
    setUnit(sel.dataset.unitKey, sel.value);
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

  // Drag the play line on any graph to move the log time.
  ui.graphs.addEventListener('pointerdown', onGraphDown);
  ui.graphs.addEventListener('pointermove', onGraphMove);
  ui.graphs.addEventListener('pointerup', onGraphUp);
  ui.graphs.addEventListener('pointercancel', onGraphUp);

  renderPresetOptions();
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

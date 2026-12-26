// Gauges: six tables driven by playback of a saved or imported log.
// Each table picks up to 4 channels and shows them as dial gauges, channel bars or line graphs
// (separate or combined). Each table has its own time slider. Channels not used in any table show
// as raw numbers at the bottom. A table setup can be saved as a named preset, and presets can be
// exported to and imported from a JSON file.
import { clamp, fmt, escapeHtml, storageGet, storageSet, download, readFileText } from './util.js';
import { getLogs, subscribe as subscribeLogs } from './logbook.js';
import { convert, unitsFor, canConvert, getUnit, setUnit, subscribeUnits, snapshotUnits, applyUnits } from './units.js';
import { CHANNELS } from './channels.js';

const START = 135;
const SWEEP = 270;
const CX = 110;
const CY = 108;
const R = 82;

const TABLE_COUNT = 6;
const MAX_VALUES = 4;
const MODES = ['gauges', 'bars', 'graph'];
const MODE_LABEL = { gauges: 'Gauges', bars: 'Channel bars', graph: 'Graph' };

// Preferred order for dial gauges in a legacy preset.
const RADIAL_PREF = ['rpm', 'speed', 'boost', 'afr', 'target_afr'];

// Starting setup for the 6 tables. Tables 4 to 6 start empty.
const DEFAULT_MODES = ['gauges', 'bars', 'graph', 'graph', 'gauges', 'bars'];
const DEFAULT_KEYS = [
  ['rpm', 'speed', 'boost', 'afr'],
  ['throttle', 'timing', 'maf', 'inj'],
  ['rpm', 'boost', 'afr', 'target_afr'],
  [],
  [],
  [],
];

const COLORS = ['#38bdf8', '#60a5fa', '#22d3ee', '#818cf8', '#fbbf24', '#34d399', '#a78bfa', '#2dd4bf',
  '#fb7185', '#f472b6', '#f87171', '#fca5a5', '#93c5fd', '#67e8f9', '#c4b5fd', '#fde68a', '#6ee7b7', '#fda4af'];

// Default number and label colors for each gauge face.
const THEMES = {
  black: { num: '#f0f9ff', label: '#8fb6e6' },
  white: { num: '#0f172a', label: '#475569' },
  silver: { num: '#0b1220', label: '#1f2937' },
};

const hexOk = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const strList = (v) => (Array.isArray(v) ? v.filter((k) => typeof k === 'string') : []);

function defaultTables() {
  return DEFAULT_MODES.map((mode, i) => ({ mode, combined: false, keys: DEFAULT_KEYS[i].slice() }));
}

function cleanTable(t, i) {
  const src = t && typeof t === 'object' ? t : {};
  return {
    mode: MODES.includes(src.mode) ? src.mode : DEFAULT_MODES[i % DEFAULT_MODES.length],
    combined: src.combined === true,
    keys: [...new Set(strList(src.keys))].slice(0, MAX_VALUES),
  };
}

function cleanTables(list) {
  const arr = Array.isArray(list) ? list : [];
  return Array.from({ length: TABLE_COUNT }, (_, i) => cleanTable(arr[i], i));
}

// Old presets stored hidden-channel lists and one graph mode. Turn that into the 6-table setup.
function tablesFromLegacy(src) {
  const hideGauge = new Set(strList(src.hideGauge));
  const hideGraph = new Set(strList(src.hideGraph));
  const allKeys = CHANNELS.map((c) => c.key);
  const gaugeKeys = allKeys.filter((k) => !hideGauge.has(k));
  const graphKeys = allKeys.filter((k) => !hideGraph.has(k));
  const ordered = [...RADIAL_PREF.filter((k) => gaugeKeys.includes(k)), ...gaugeKeys.filter((k) => !RADIAL_PREF.includes(k))];
  const tables = defaultTables();
  tables[0].keys = ordered.slice(0, MAX_VALUES);
  tables[1].keys = ordered.slice(MAX_VALUES, MAX_VALUES * 2);
  tables[2].mode = 'graph';
  tables[2].combined = src.graphMode === 'combined';
  tables[2].keys = graphKeys.slice(0, MAX_VALUES);
  for (let i = 3; i < TABLE_COUNT; i++) tables[i].keys = [];
  return tables;
}

function tablesFromSaved(src) {
  if (Array.isArray(src.tables)) return cleanTables(src.tables);
  if (Array.isArray(src.hideGauge) || Array.isArray(src.hideGraph)) return tablesFromLegacy(src);
  return defaultTables();
}

// Saved view options (theme, font colors, the 6 tables).
const saved = storageGet('gaugePrefs', {}) || {};
const prefs = {
  theme: THEMES[saved.theme] ? saved.theme : 'black',
  numColor: hexOk(saved.numColor) ? saved.numColor : '',
  labelColor: hexOk(saved.labelColor) ? saved.labelColor : '',
  tables: tablesFromSaved(saved),
};

function savePrefs() {
  storageSet('gaugePrefs', prefs);
}

/* ---------- Presets ---------- */

// A preset stores the whole gauge setup: face, font colors, the 6 tables and the channel units.
const PRESET_KEY = 'gaugePresets.v1';
const ACTIVE_KEY = 'gaugePresetActive.v1';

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
    tables: prefs.tables.map((t) => ({ mode: t.mode, combined: t.combined, keys: t.keys.slice() })),
    units: snapshotUnits(),
  };
}

function applyPreset(p) {
  const sp = p.prefs || {};
  applyingPreset = true;
  prefs.theme = THEMES[sp.theme] ? sp.theme : 'black';
  prefs.numColor = hexOk(sp.numColor) ? sp.numColor : THEMES[prefs.theme].num;
  prefs.labelColor = hexOk(sp.labelColor) ? sp.labelColor : THEMES[prefs.theme].label;
  prefs.tables = tablesFromSaved(sp);
  savePrefs();
  applyTheme();
  applyUnits(sp.units && typeof sp.units === 'object' ? sp.units : {}); // triggers rebuild and paint
  applyingPreset = false;
  const log = currentLog();
  rebuild(log);
  paintAll();
}

// Clean one saved prefs block. Bad or missing values fall back to defaults.
function cleanPrefs(sp) {
  const src = sp && typeof sp === 'object' ? sp : {};
  const theme = THEMES[src.theme] ? src.theme : 'black';
  const units = {};
  if (src.units && typeof src.units === 'object' && !Array.isArray(src.units)) {
    for (const [k, v] of Object.entries(src.units)) if (typeof v === 'string' && v) units[k] = v;
  }
  return {
    theme,
    numColor: hexOk(src.numColor) ? src.numColor : THEMES[theme].num,
    labelColor: hexOk(src.labelColor) ? src.labelColor : THEMES[theme].label,
    tables: tablesFromSaved(src),
    units,
  };
}

// Preset file for export and import. One file holds all saved presets.
const PRESET_FILE = 'nissanity-gauge-presets.json';

function exportPresets() {
  if (!presets.length) {
    setPresetMsg('No saved presets to export. Save a preset first.');
    return;
  }
  const payload = {
    app: 'nissanity',
    kind: 'gauge-presets',
    version: 1,
    exported: new Date().toISOString(),
    presets: presets.map((p) => ({ name: p.name, prefs: cleanPrefs(p.prefs) })),
  };
  download(PRESET_FILE, JSON.stringify(payload, null, 2) + '\n', 'application/json');
  setPresetMsg(`Exported ${presets.length} preset${presets.length === 1 ? '' : 's'} to ${PRESET_FILE}.`);
}

function parsePresetFile(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('The file is not valid JSON.');
  }
  const list = Array.isArray(data) ? data
    : data && Array.isArray(data.presets) ? data.presets
    : data && typeof data.name === 'string' && data.prefs ? [data]
    : null;
  if (!list) throw new Error('No gauge presets found in this file.');
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '';
    if (!name || !raw.prefs || typeof raw.prefs !== 'object') continue;
    out.push({ name, prefs: cleanPrefs(raw.prefs) });
  }
  if (!out.length) throw new Error('No gauge presets found in this file.');
  return out;
}

function doImportPresets(text) {
  let list;
  try {
    list = parsePresetFile(text);
  } catch (err) {
    setPresetMsg('Could not import presets: ' + (err && err.message ? err.message : 'unknown error'));
    return;
  }
  let added = 0;
  let updated = 0;
  let activeChanged = false;
  for (const item of list) {
    const existing = presets.find((p) => p.name.toLowerCase() === item.name.toLowerCase());
    if (existing) {
      existing.prefs = item.prefs;
      updated++;
      if (existing.id === activePreset) activeChanged = true;
    } else {
      const id = 'p-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      presets.push({ id, name: item.name, prefs: item.prefs });
      added++;
    }
  }
  // If the loaded preset was updated, the setup on screen no longer matches it.
  if (activeChanged) activePreset = '';
  savePresets();
  renderPresetOptions();
  const parts = [];
  if (added) parts.push(`added ${added}`);
  if (updated) parts.push(`updated ${updated}`);
  setPresetMsg(`Imported ${list.length} preset${list.length === 1 ? '' : 's'} (${parts.join(', ')}). Pick one in the list to load it.`);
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

/* ---------- Runtime state ---------- */

const ui = {};
let tableViews = []; // one view set per table: dials, bars, graphs
let tableInputs = []; // time slider per table
let tableLabels = []; // time label per table
let times = new Array(TABLE_COUNT).fill(0); // log time per table
let rawViews = []; // raw numbers at the bottom
let rawTime = 0; // log time of the raw data panel
let sourceId = null; // log id, or null when no logs exist
let builtId; // undefined until the first build, so the tables show before any log is loaded
let play = { t: 0, playing: false }; // top bar play time
let drag = null; // { svg, pointerId, table } while a graph is being dragged
let last = 0;
const ZOOM_FACTOR = 1.8;
let tableZoom = Array.from({ length: TABLE_COUNT }, () => ({ f0: 0, f1: 1 })); // graph view window per table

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

/* ---------- Markup helpers ---------- */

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
  const uid = escapeHtml(spec.uid || spec.key);

  return `
    <div class="gauge radial" data-key="${k}">
      <svg viewBox="0 0 220 216" class="gauge-svg" role="img" aria-label="${name}">
        <defs>
          <radialGradient id="face-${uid}" cx="50%" cy="40%" r="68%">
            <stop offset="0%" style="stop-color:var(--g-face-hi)"/>
            <stop offset="100%" style="stop-color:var(--g-face)"/>
          </radialGradient>
          <linearGradient id="grad-${uid}" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#1d4ed8"/>
            <stop offset="55%" stop-color="${spec.color}"/>
            <stop offset="100%" stop-color="#bae6fd"/>
          </linearGradient>
        </defs>
        <circle cx="${CX}" cy="${CY}" r="101" fill="url(#face-${uid})" class="gauge-face"/>
        <circle cx="${CX}" cy="${CY}" r="101" class="gauge-rim"/>
        <path d="${total}" class="gauge-track" pathLength="100"/>
        ${red}
        <path d="${total}" class="gauge-arc" pathLength="100" style="stroke:url(#grad-${uid})"/>
        ${ticks}
        <text x="${CX}" y="92" class="gauge-name">${name}</text>
        <text x="${CX}" y="124" class="gauge-num">--</text>
        <text x="${CX}" y="143" class="gauge-unit">${escapeHtml(spec.unit)}</text>
      </svg>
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

// Line path for one channel inside a 300-wide, h-high viewBox. win (seconds) is the visible time window.
function tracePath(samples, key, lo, hi, h = 80, win = null) {
  const n = samples.length;
  if (!n) return '';
  const wLo = win ? win.lo : samples[0].t;
  const wHi = win ? win.hi : samples[n - 1].t;
  const wSpan = wHi - wLo || 1;
  const span = hi - lo || 1;
  // Draw only the samples in the window, plus one neighbor on each side so the line reaches the edges.
  let i0 = 0;
  while (i0 < n && samples[i0].t < wLo) i0++;
  let i1 = n - 1;
  while (i1 >= 0 && samples[i1].t > wHi) i1--;
  const start = Math.max(0, i0 - 1);
  const end = Math.min(n - 1, i1 + 1);
  if (start > end) return '';
  const count = end - start + 1;
  const stepN = Math.max(1, Math.ceil(count / 600));
  let d = '';
  let pen = false;
  for (let i = start; i <= end; i++) {
    if ((i - start) % stepN !== 0 && i !== end) continue;
    const s = samples[i];
    const v = s[key];
    if (!Number.isFinite(v)) { pen = false; continue; }
    const x = 2 + ((s.t - wLo) / wSpan) * 296;
    const y = 4 + (1 - clamp((v - lo) / span, 0, 1)) * (h - 8);
    d += (pen ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
    pen = true;
  }
  return d.trim();
}

function graphMarkup(spec, samples, win) {
  const sc = spec.range;
  const d = tracePath(samples, spec.key, sc.min, sc.max, 80, win);
  const name = escapeHtml(spec.label);
  return `
    <div class="graph-card" data-key="${escapeHtml(spec.key)}">
      <div class="graph-head">
        <span class="graph-name">${name}</span>
        <span class="graph-val"><b>--</b><i>${escapeHtml(spec.unit)}</i></span>
      </div>
      <svg class="graph-svg" viewBox="0 0 300 80" preserveAspectRatio="none" role="img" aria-label="${name} graph">
        <line x1="0" y1="79" x2="300" y2="79" class="graph-base"/>
        <path class="graph-line" data-key="${escapeHtml(spec.key)}" d="${d}" style="stroke:${spec.color}"/>
        <line class="graph-cursor" x1="2" y1="0" x2="2" y2="80"/>
      </svg>
      <div class="graph-scale"><span>${fmt(sc.min, sc.labDec)}</span><span>${fmt(sc.max, sc.labDec)}</span></div>
    </div>`;
}

function combinedMarkup(specs, samples, win) {
  const lines = specs.map((sp) => {
    const sc = sp.range;
    const d = tracePath(samples, sp.key, sc.min, sc.max, 120, win);
    return `<path class="graph-line" data-key="${escapeHtml(sp.key)}" d="${d}" style="stroke:${sp.color}"/>`;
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

function rawMarkup(specs) {
  if (!specs.length) return '<div class="empty raw-empty">No other channels in this log. Every channel is in a table, or the log has no channels.</div>';
  return specs.map((sp) => `
    <div class="raw-item" data-key="${escapeHtml(sp.key)}">
      <span class="raw-name">${escapeHtml(sp.label)}</span>
      <span class="raw-val"><b>--</b><i>${escapeHtml(sp.unit)}</i></span>
    </div>`).join('');
}

/* ---------- Build the tables ---------- */

function tablePanel(i, specs, samples, log) {
  const t = prefs.tables[i];
  const present = t.keys.filter((k) => specs.some((s) => s.key === k)).slice(0, MAX_VALUES);
  const actSpecs = present.map((k) => specs.find((s) => s.key === k));

  // Picked channels as removable chips; channels not in the loaded log stay listed with a note.
  const picked = t.keys.map((k) => {
    const sp = specs.find((s) => s.key === k);
    const known = sp ? null : CHANNELS.find((c) => c.key === k);
    const label = sp ? sp.label : known ? known.label : k;
    const dot = sp ? `<i class="pick-dot" style="background:${sp.color}"></i>` : '';
    const miss = sp ? '' : '<span class="pick-missing">not in this log</span>';
    return `<span class="picked-chip${sp ? '' : ' missing'}">${dot}${escapeHtml(label)}${miss}<button class="picked-x" data-tremove="${escapeHtml(k)}" data-table="${i}" aria-label="Remove ${escapeHtml(label)} from table ${i + 1}" title="Remove ${escapeHtml(label)}">×</button></span>`;
  }).join('');

  const addable = specs.filter((sp) => !t.keys.includes(sp.key));
  let add;
  if (t.keys.length >= MAX_VALUES) {
    add = `<span class="hint table-full">Table full (${MAX_VALUES}/${MAX_VALUES}). Remove one to add another.</span>`;
  } else if (!addable.length) {
    add = `<span class="hint">${specs.length ? 'All channels are in this table.' : 'No channels in this log.'}</span>`;
  } else {
    add = `<select class="value-input table-add" data-tadd="${i}" aria-label="Add channel to table ${i + 1}">
      <option value="">+ Add channel…</option>
      ${addable.map((sp) => `<option value="${escapeHtml(sp.key)}">${escapeHtml(sp.label)}</option>`).join('')}
    </select>`;
  }

  const dur = log ? logDuration(log) : 1;
  const win = log ? zoomWindow(i, Math.max(0.001, dur)) : { lo: 0, hi: 1 };
  let body;
  if (!actSpecs.length) {
    body = '<div class="empty graph-empty">No values in this table. Pick up to 4 channels above.</div>';
  } else if (t.mode === 'gauges') {
    const dials = actSpecs.map((sp) => ({ ...sp, uid: `t${i}-${sp.key}` }));
    body = `<div class="table-dials cols-${Math.min(dials.length, 2)}">${dials.map(radialMarkup).join('')}</div>`;
  } else if (t.mode === 'bars') {
    body = `<div class="table-bars cols-${Math.min(actSpecs.length, 2)}">${actSpecs.map(barMarkup).join('')}</div>`;
  } else if (t.combined && actSpecs.length > 1) {
    body = `<div class="table-graphs single">${combinedMarkup(actSpecs, samples, win)}</div>`;
  } else {
    body = `<div class="table-graphs cols-${Math.min(actSpecs.length, 2)}">${actSpecs.map((sp) => graphMarkup(sp, samples, win)).join('')}</div>`;
  }

  const zoomRow = t.mode === 'graph' ? `
      <div class="zoom-row" data-zoom-row="${i}">
        <span class="setup-label" data-i18n="zoom.label">Zoom</span>
        <button class="btn small" type="button" data-zoom-in="${i}" title="Zoom in" data-i18n-title="zoom.in">＋</button>
        <button class="btn small" type="button" data-zoom-out="${i}" title="Zoom out" data-i18n-title="zoom.out">−</button>
        <input type="range" class="throttle-slider zoom-pan" data-zoom-pan="${i}" min="0" max="1000" step="1" value="0" aria-label="Zoom window position" data-i18n-aria="zoom.pan">
        <span class="drive-val zoom-label" data-zoom-label="${i}">--</span>
        <button class="btn small" type="button" data-zoom-reset="${i}" data-i18n="zoom.reset">Reset</button>
      </div>` : '';
  return `
    <div class="panel gauge-table" data-table="${i}">
      <div class="panel-head table-head">
        <h3>Table ${i + 1}</h3>
        <div class="chip-group" role="group" aria-label="Table ${i + 1} view">
          ${MODES.map((m) => `<button class="chip${t.mode === m ? ' on' : ''}" data-tmode="${m}" data-table="${i}">${MODE_LABEL[m]}</button>`).join('')}
        </div>
        ${t.mode === 'graph' ? `<div class="chip-group" role="group" aria-label="Table ${i + 1} graph layout">
          <button class="chip${t.combined ? '' : ' on'}" data-tcombined="separate" data-table="${i}">Separate</button>
          <button class="chip${t.combined ? ' on' : ''}" data-tcombined="combined" data-table="${i}">Combined</button>
        </div>` : ''}
        <span class="hint table-count">${t.keys.length}/${MAX_VALUES}</span>
      </div>
      <div class="setup-row table-pick">
        <span class="table-picked">${picked}</span>
        ${add}
      </div>
      <div class="table-body">${body}</div>
      ${zoomRow}
      <div class="table-slider-row">
        <input type="range" class="throttle-slider scrub table-scrub" data-table="${i}" min="0" max="${dur || 1}" step="${Math.max(0.01, dur / 1000)}" value="${times[i]}" aria-label="Table ${i + 1} log position"${log ? '' : ' disabled'}>
        <span class="drive-val table-time">no log</span>
      </div>
    </div>`;
}

// Build the 6 tables and the raw data panel for one log.
function rebuild(log) {
  builtId = log ? log.id : null;
  tableViews = [];
  tableInputs = [];
  tableLabels = [];
  rawViews = [];

  // With a log, the channels come from the log. Without a log, list the known channels so the
  // tables can be set up now; values show "--" until a log is loaded.
  const cols = columnsOf(log);
  const source = cols.length ? cols : CHANNELS;
  const specs = source.map((col, i) => {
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
  const samples = log && log.samples ? log.samples : [];

  ui.tables.innerHTML = prefs.tables.map((_, i) => tablePanel(i, specs, samples, log)).join('');

  const panels = [...ui.tables.querySelectorAll('.gauge-table')];
  for (let i = 0; i < TABLE_COUNT; i++) {
    const panel = panels[i];
    const t = prefs.tables[i];
    const body = panel.querySelector('.table-body');
    const tv = { dials: [], bars: [], graphs: [] };
    const active = t.keys.filter((k) => byKey.has(k)).slice(0, MAX_VALUES);

    if (t.mode === 'gauges') {
      tv.dials = [...body.querySelectorAll('.gauge.radial')].map((g) => ({
        spec: byKey.get(g.dataset.key),
        arc: g.querySelector('.gauge-arc'),
        num: g.querySelector('.gauge-num'),
      }));
    } else if (t.mode === 'bars') {
      tv.bars = [...body.querySelectorAll('.bar-gauge')].map((b) => ({
        spec: byKey.get(b.dataset.key),
        el: b,
        fill: b.querySelector('.bar-fill'),
        val: b.querySelector('.bar-val b'),
      }));
    } else if (t.combined && active.length > 1) {
      const card = body.querySelector('.graph-card');
      if (card) {
        tv.graphs.push({
          keys: active.slice(),
          specs: new Map(active.map((k) => [k, byKey.get(k)])),
          cursor: card.querySelector('.graph-cursor'),
          lines: new Map([...card.querySelectorAll('path.graph-line')].map((p) => [p.dataset.key, p])),
          vals: new Map([...card.querySelectorAll('[data-leg]')].map((el) => [el.dataset.leg, el])),
          h: 120,
        });
      }
    } else {
      for (const card of body.querySelectorAll('.graph-card')) {
        const sp = byKey.get(card.dataset.key);
        if (!sp) continue;
        tv.graphs.push({
          keys: [sp.key],
          specs: new Map([[sp.key, sp]]),
          cursor: card.querySelector('.graph-cursor'),
          lines: new Map([...card.querySelectorAll('path.graph-line')].map((p) => [p.dataset.key, p])),
          vals: new Map([[sp.key, card.querySelector('.graph-val b')]]),
          h: 80,
        });
      }
    }

    tableViews.push(tv);
    tableInputs.push(panel.querySelector('.table-scrub'));
    tableLabels.push(panel.querySelector('.table-time'));
  }

  // Raw data: every channel that is not picked in any table.
  const usedKeys = new Set();
  for (const t of prefs.tables) for (const k of t.keys) usedKeys.add(k);
  const rawSpecs = specs.filter((sp) => !usedKeys.has(sp.key));
  ui.raw.innerHTML = rawMarkup(rawSpecs);
  if (ui.rawPanel) ui.rawPanel.hidden = !log;
  rawViews = [...ui.raw.querySelectorAll('.raw-item')].map((el) => ({
    spec: byKey.get(el.dataset.key),
    val: el.querySelector('.raw-val b'),
  }));

  // Unit pickers for every channel that has more than one unit.
  const convertible = log ? specs.filter((s) => canConvert(s.baseUnit, s.key)) : [];
  ui.unitsPanel.hidden = !convertible.length;
  ui.units.innerHTML = convertible.map((s) => `
    <label class="unit-row">
      <span class="unit-name">${escapeHtml(s.label)}</span>
      <select class="value-input unit-select" data-unit-key="${escapeHtml(s.key)}" aria-label="${escapeHtml(s.label)} unit">
        ${unitsFor(s.baseUnit, s.key).map((u) => `<option value="${escapeHtml(u)}"${u === s.unit ? ' selected' : ''}>${escapeHtml(u)}</option>`).join('')}
      </select>
    </label>`).join('');

  syncPrefsUi();
  syncAllSliders();
  for (let i = 0; i < TABLE_COUNT; i++) syncZoomUi(i);
}

/* ---------- Sources ---------- */

function resetTimes() {
  times = new Array(TABLE_COUNT).fill(0);
  rawTime = 0;
  play.t = 0;
  play.playing = false;
  tableZoom = Array.from({ length: TABLE_COUNT }, () => ({ f0: 0, f1: 1 }));
}

/* ---------- Graph zoom (one view window per table) ---------- */

function zoomWindow(i, dur) {
  const z = tableZoom[i] || { f0: 0, f1: 1 };
  const span = Math.max(0.001, dur || 1);
  return { lo: z.f0 * span, hi: z.f1 * span };
}

function minZoomFrac(dur) {
  const span = Math.max(0.001, dur || 1);
  const minSec = Math.min(span, Math.max(0.05, span / 1000));
  return Math.max(1e-4, minSec / span);
}

function syncZoomUi(i) {
  if (!ui.tables) return;
  const row = ui.tables.querySelector(`[data-zoom-row="${i}"]`);
  if (!row) return;
  const log = currentLog();
  const dur = log ? Math.max(0.001, logDuration(log)) : 0;
  const z = tableZoom[i] || { f0: 0, f1: 1 };
  const spanFrac = z.f1 - z.f0;
  const full = !log || spanFrac >= 0.9999;
  const pos = spanFrac >= 0.9999 ? 0 : z.f0 / (1 - spanFrac);
  const pan = row.querySelector('[data-zoom-pan]');
  const label = row.querySelector('[data-zoom-label]');
  const zin = row.querySelector('[data-zoom-in]');
  const zout = row.querySelector('[data-zoom-out]');
  const zreset = row.querySelector('[data-zoom-reset]');
  if (pan) {
    pan.disabled = full;
    pan.value = String(Math.round(clamp(pos, 0, 1) * 1000));
  }
  if (label) label.textContent = log ? `${(z.f0 * dur).toFixed(1)}–${(z.f1 * dur).toFixed(1)} s` : '--';
  if (zout) zout.disabled = full;
  if (zreset) zreset.disabled = full;
  if (zin) zin.disabled = !log || spanFrac <= minZoomFrac(dur) + 1e-6;
}

function redrawGraphs(i) {
  const tv = tableViews[i];
  const log = currentLog();
  if (!tv) return;
  if (log) {
    const samples = log.samples || [];
    const dur = Math.max(0.001, logDuration(log));
    const win = zoomWindow(i, dur);
    for (const g of tv.graphs) {
      for (const [key, path] of g.lines) {
        const sp = g.specs.get(key);
        if (!sp || !path) continue;
        path.setAttribute('d', tracePath(samples, key, sp.range.min, sp.range.max, g.h, win));
      }
    }
  }
  paintAll();
}

function setTableZoom(i, f0, f1) {
  const log = currentLog();
  const dur = log ? Math.max(0.001, logDuration(log)) : 1;
  let a = clamp(Math.min(f0, f1), 0, 1);
  let b = clamp(Math.max(f0, f1), 0, 1);
  const minFrac = minZoomFrac(dur);
  if (b - a < minFrac) {
    const c = (a + b) / 2;
    a = clamp(c - minFrac / 2, 0, 1 - minFrac);
    b = a + minFrac;
  }
  tableZoom[i] = { f0: a, f1: b };
  if (log) {
    const win = zoomWindow(i, dur);
    if (times[i] < win.lo || times[i] > win.hi) {
      times[i] = clamp(times[i], win.lo, win.hi);
      setTableSlider(i, times[i]);
    }
  }
  syncZoomUi(i);
  redrawGraphs(i);
}

function zoomTableAt(i, centerSec, factor) {
  const log = currentLog();
  if (!log) return;
  const dur = Math.max(0.001, logDuration(log));
  const win = zoomWindow(i, dur);
  let c = centerSec;
  if (c == null) c = times[i] > win.lo && times[i] < win.hi ? times[i] : (win.lo + win.hi) / 2;
  const curSpan = win.hi - win.lo;
  const minSec = Math.min(dur, Math.max(0.05, dur / 1000));
  const newSpan = clamp(curSpan / factor, minSec, dur);
  let lo = c - ((c - win.lo) / curSpan) * newSpan;
  lo = clamp(lo, 0, dur - newSpan);
  setTableZoom(i, lo / dur, (lo + newSpan) / dur);
}

function resetTableZoom(i) {
  setTableZoom(i, 0, 1);
}

function refreshSources() {
  if (!ui.source) return;
  const logs = getLogs();
  if (sourceId && !logs.some((l) => l.id === sourceId)) {
    sourceId = null;
    resetTimes();
  }
  if (!sourceId && logs.length) {
    sourceId = logs[0].id;
    resetTimes();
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
  syncPlayButton();
  syncTimeLabel();
  paintAll();
}

function syncPlayButton() {
  if (!ui.play) return;
  ui.play.textContent = play.playing ? '❚❚ Pause' : '▶ Play';
  ui.play.disabled = !currentLog();
}

function syncTimeLabel() {
  const log = currentLog();
  if (!ui.timeLabel) return;
  if (!log) {
    ui.timeLabel.textContent = 'no log';
    return;
  }
  ui.timeLabel.textContent = `${play.t.toFixed(1)} / ${logDuration(log).toFixed(1)} s`;
}

function setTableSlider(i, val) {
  const inp = tableInputs[i];
  const lab = tableLabels[i];
  const log = currentLog();
  const dur = log ? logDuration(log) : 0;
  if (inp) {
    inp.disabled = !log;
    inp.max = String(dur || 1);
    inp.step = String(Math.max(0.01, (dur || 1) / 1000));
    inp.value = String(val);
  }
  if (lab) lab.textContent = log ? `${val.toFixed(1)} / ${dur.toFixed(1)} s` : 'no log';
}

function setRawSlider(val) {
  if (!ui.rawScrub) return;
  const log = currentLog();
  const dur = log ? logDuration(log) : 0;
  ui.rawScrub.disabled = !log;
  ui.rawScrub.max = String(dur || 1);
  ui.rawScrub.step = String(Math.max(0.01, (dur || 1) / 1000));
  ui.rawScrub.value = String(val);
  if (ui.rawTimeLabel) ui.rawTimeLabel.textContent = log ? `${val.toFixed(1)} / ${dur.toFixed(1)} s` : 'no log';
}

function syncAllSliders() {
  if (!ui.root) return;
  const log = currentLog();
  const dur = log ? logDuration(log) : 0;
  const topDur = dur || 1;
  if (ui.scrub) {
    ui.scrub.disabled = !log;
    ui.scrub.min = '0';
    ui.scrub.max = String(topDur);
    ui.scrub.step = String(Math.max(0.01, topDur / 1000));
    ui.scrub.value = String(clamp(play.t, 0, topDur));
  }
  for (let i = 0; i < TABLE_COUNT; i++) {
    times[i] = clamp(times[i], 0, dur);
    setTableSlider(i, times[i]);
  }
  rawTime = clamp(rawTime, 0, dur);
  setRawSlider(rawTime);
}

function setSource(id) {
  sourceId = id || null;
  resetTimes();
  if (ui.source) ui.source.value = sourceId || '';
  const log = currentLog();
  if ((log ? log.id : null) !== builtId) rebuild(log);
  syncPlayButton();
  syncTimeLabel();
  syncAllSliders();
  paintAll();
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
}

/* ---------- Paint ---------- */

function shownValue(spec, raw) {
  if (!Number.isFinite(raw)) return NaN;
  return convert(raw, spec.baseUnit, spec.unit, spec.key);
}

function paintViews(tv, state, t, dur, win) {
  for (const d of tv.dials) {
    const raw = state[d.spec.key];
    if (!Number.isFinite(raw)) {
      d.arc.style.strokeDashoffset = '100';
      d.num.textContent = '--';
      continue;
    }
    const val = shownValue(d.spec, raw);
    const sc = d.spec.range;
    const v = clamp(val, sc.min, sc.max);
    const frac = (v - sc.min) / (sc.max - sc.min);
    d.arc.style.strokeDashoffset = (100 - frac * 100).toFixed(2);
    d.num.textContent = fmt(val, d.spec.dec);
  }

  for (const b of tv.bars) {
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

  const w = win || { lo: 0, hi: dur };
  const wSpan = w.hi - w.lo || 1;
  const x = (2 + ((t - w.lo) / wSpan) * 296).toFixed(1);
  for (const g of tv.graphs) {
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

function paintAll() {
  const log = currentLog();
  const dur = log ? Math.max(0.01, logDuration(log)) : 1;
  for (let i = 0; i < TABLE_COUNT; i++) {
    const tv = tableViews[i];
    if (!tv) continue;
    const win = log ? zoomWindow(i, dur) : { lo: 0, hi: dur };
    paintViews(tv, log ? sampleAt(log, times[i]) : {}, times[i], dur, win);
  }
  const rawState = log ? sampleAt(log, rawTime) : {};
  for (const r of rawViews) {
    const raw = rawState[r.spec.key];
    r.val.textContent = Number.isFinite(raw) ? fmt(shownValue(r.spec, raw), r.spec.dec) : '--';
  }
}

function frame() {
  if (!ui.root) return;
  const now = performance.now();
  let dt = (now - last) / 1000;
  last = now;
  if (!(dt > 0)) dt = 0.016;
  dt = Math.min(dt, 0.1);

  const log = currentLog();
  if (log && log.samples.length && play.playing && !drag) {
    const dur = logDuration(log);
    play.t = Math.min(dur, play.t + dt);
    let allDone = play.t >= dur;
    for (let i = 0; i < TABLE_COUNT; i++) {
      times[i] = Math.min(dur, times[i] + dt);
      if (times[i] < dur) allDone = false;
      setTableSlider(i, times[i]);
    }
    rawTime = Math.min(dur, rawTime + dt);
    if (rawTime < dur) allDone = false;
    setRawSlider(rawTime);
    if (ui.scrub) ui.scrub.value = String(play.t);
    syncTimeLabel();
    if (allDone) {
      play.playing = false;
      syncPlayButton();
    }
  }
  paintAll();
}

/* ---------- Graph dragging (move that table's time line) ---------- */

function scrubGraphTo(ev) {
  if (!drag) return;
  const log = currentLog();
  if (!log) return;
  const rect = drag.svg.getBoundingClientRect();
  if (!rect.width) return;
  const dur = Math.max(0.01, logDuration(log));
  const win = zoomWindow(drag.table, dur);
  const vbX = ((ev.clientX - rect.left) / rect.width) * 300;
  const frac = clamp((vbX - 2) / 296, 0, 1);
  times[drag.table] = win.lo + frac * (win.hi - win.lo);
  setTableSlider(drag.table, times[drag.table]);
  paintAll();
}

function onGraphDown(ev) {
  const svg = ev.target && ev.target.closest ? ev.target.closest('svg.graph-svg') : null;
  if (!svg || !currentLog()) return;
  const panel = svg.closest('.gauge-table');
  if (!panel) return;
  if (ev.button != null && ev.button !== 0) return;
  ev.preventDefault();
  drag = { svg, pointerId: ev.pointerId, table: Number(panel.dataset.table) || 0 };
  try { svg.setPointerCapture(ev.pointerId); } catch { /* synthetic events have no active pointer */ }
  play.playing = false;
  syncPlayButton();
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

function afterPrefsChange() {
  savePrefs();
  markCustom();
  setPresetMsg('');
  rebuild(currentLog());
  paintAll();
}

export function mount(el) {
  ui.root = el;

  el.innerHTML = `
    <div class="drive-bar source-bar">
      <span class="drive-label" data-i18n="gauges.source">Gauge source</span>
      <select id="gauge-source" class="value-input gauge-select" aria-label="Gauge source"></select>
      <button class="btn small" id="gauge-play" disabled>▶ Play</button>
      <input type="range" id="gauge-scrub" class="throttle-slider scrub" min="0" max="1" step="0.1" value="0" disabled aria-label="Log position for all views">
      <span class="drive-val" id="gauge-time">no log</span>
    </div>
    <div class="panel gauge-setup" id="gauge-setup">
      <div class="panel-head"><h3 data-i18n="gauges.facePresets">Gauge face &amp; presets</h3><span class="hint" data-i18n="gauges.faceHint">pick the face and colors. Each table picks its own channels and view.</span></div>
      <div class="setup-row">
        <span class="setup-label" data-i18n="gauges.face">Face</span>
        <div class="chip-group" role="group" aria-label="Gauge face">
          <button class="chip" data-theme="black" data-i18n="gauges.black">Black</button>
          <button class="chip" data-theme="white" data-i18n="gauges.white">White</button>
          <button class="chip" data-theme="silver" data-i18n="gauges.silver">Silver</button>
        </div>
        <label class="color-pick"><span data-i18n="gauges.numColor">Number color</span> <input type="color" id="gauge-num-color" aria-label="Number color"></label>
        <label class="color-pick"><span data-i18n="gauges.labelColor">Label color</span> <input type="color" id="gauge-label-color" aria-label="Label color"></label>
      </div>
      <div class="setup-row">
        <span class="setup-label" data-i18n="gauges.presets">Presets</span>
        <select class="value-input gauge-select" id="gauge-preset-select" aria-label="Gauge preset"></select>
        <input class="value-input preset-name" id="gauge-preset-name" placeholder="Preset name" data-i18n-placeholder="gauges.presetName" maxlength="40" spellcheck="false" autocomplete="off" aria-label="Preset name">
        <button class="btn small" id="gauge-preset-save" data-i18n="gauges.savePreset">Save preset</button>
        <button class="btn small" id="gauge-preset-delete" disabled data-i18n="gauges.delete">Delete</button>
        <button class="btn small" id="gauge-preset-export" title="Save all presets to a JSON file" data-i18n="gauges.exportAll">Export all</button>
        <button class="btn small" id="gauge-preset-import" title="Load presets from a JSON file" data-i18n="gauges.import">Import</button>
        <input type="file" id="gauge-preset-file" accept=".json,application/json" hidden>
        <span class="hint" id="gauge-preset-msg" role="status"></span>
      </div>
    </div>
    <div class="gauge-tables" id="gauge-tables"></div>
    <div class="panel raw-panel" id="gauge-raw-panel">
      <div class="panel-head"><h3 data-i18n="gauges.rawData">Raw data</h3><span class="hint" data-i18n="gauges.rawHint">channels not shown in any table · numbers at the raw time</span></div>
      <div class="raw-grid" id="gauge-raw"></div>
      <div class="table-slider-row raw-slider-row">
        <input type="range" id="gauge-raw-scrub" class="throttle-slider scrub" min="0" max="1" step="0.1" value="0" disabled aria-label="Raw data log position">
        <span class="drive-val" id="gauge-raw-time">no log</span>
      </div>
    </div>
    <div class="panel units-panel" id="gauge-units-panel" hidden>
      <div class="panel-head"><h3 data-i18n="gauges.channelUnits">Channel units</h3><span class="hint" data-i18n="gauges.unitsHint">pick the unit shown in tables and raw data</span></div>
      <div class="units-grid" id="gauge-units"></div>
    </div>
  `;

  ui.source = el.querySelector('#gauge-source');
  ui.play = el.querySelector('#gauge-play');
  ui.scrub = el.querySelector('#gauge-scrub');
  ui.timeLabel = el.querySelector('#gauge-time');
  ui.setup = el.querySelector('#gauge-setup');
  ui.numColor = el.querySelector('#gauge-num-color');
  ui.labelColor = el.querySelector('#gauge-label-color');
  ui.presetSelect = el.querySelector('#gauge-preset-select');
  ui.presetName = el.querySelector('#gauge-preset-name');
  ui.presetSave = el.querySelector('#gauge-preset-save');
  ui.presetDelete = el.querySelector('#gauge-preset-delete');
  ui.presetExport = el.querySelector('#gauge-preset-export');
  ui.presetImport = el.querySelector('#gauge-preset-import');
  ui.presetFile = el.querySelector('#gauge-preset-file');
  ui.presetMsg = el.querySelector('#gauge-preset-msg');
  ui.tables = el.querySelector('#gauge-tables');
  ui.rawPanel = el.querySelector('#gauge-raw-panel');
  ui.raw = el.querySelector('#gauge-raw');
  ui.rawScrub = el.querySelector('#gauge-raw-scrub');
  ui.rawTimeLabel = el.querySelector('#gauge-raw-time');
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
    }
  });

  // Table controls: view mode, combined graphs, channel picks and time sliders.
  ui.tables.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.zoomIn != null) { zoomTableAt(Number(b.dataset.zoomIn), null, ZOOM_FACTOR); return; }
    if (b.dataset.zoomOut != null) { zoomTableAt(Number(b.dataset.zoomOut), null, 1 / ZOOM_FACTOR); return; }
    if (b.dataset.zoomReset != null) { resetTableZoom(Number(b.dataset.zoomReset)); return; }
    const i = Number(b.dataset.table);
    const t = prefs.tables[i];
    if (!t) return;
    if (b.dataset.tmode) {
      if (!MODES.includes(b.dataset.tmode) || t.mode === b.dataset.tmode) return;
      t.mode = b.dataset.tmode;
      afterPrefsChange();
      return;
    }
    if (b.dataset.tcombined) {
      const v = b.dataset.tcombined === 'combined';
      if (t.combined === v) return;
      t.combined = v;
      afterPrefsChange();
      return;
    }
    if (b.dataset.tremove) {
      const idx = t.keys.indexOf(b.dataset.tremove);
      if (idx < 0) return;
      t.keys.splice(idx, 1);
      afterPrefsChange();
    }
  });

  // Add a channel to one table from its Add channel list (4 values at most per table).
  ui.tables.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-tadd]');
    if (!sel || !sel.value) return;
    const i = Number(sel.dataset.tadd);
    const t = prefs.tables[i];
    if (!t || t.keys.includes(sel.value) || t.keys.length >= MAX_VALUES) return;
    t.keys.push(sel.value);
    afterPrefsChange();
  });

  el.addEventListener('input', (e) => {
    const t = e.target;
    const log = currentLog();
    if (!log) return;
    const dur = logDuration(log);
    if (t.classList && t.classList.contains('zoom-pan')) {
      const i = Number(t.dataset.zoomPan);
      const z = tableZoom[i] || { f0: 0, f1: 1 };
      const spanFrac = z.f1 - z.f0;
      if (spanFrac >= 0.9999 || !prefs.tables[i] || prefs.tables[i].mode !== 'graph') return;
      const pos = clamp(Number(t.value) / 1000, 0, 1) * (1 - spanFrac);
      setTableZoom(i, pos, pos + spanFrac);
      return;
    }
    if (t.classList && t.classList.contains('table-scrub')) {
      const i = Number(t.dataset.table);
      times[i] = clamp(Number(t.value) || 0, 0, dur);
      play.playing = false;
      syncPlayButton();
      setTableSlider(i, times[i]);
      paintAll();
    } else if (t === ui.rawScrub) {
      rawTime = clamp(Number(t.value) || 0, 0, dur);
      play.playing = false;
      syncPlayButton();
      setRawSlider(rawTime);
      paintAll();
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
  ui.presetExport.addEventListener('click', exportPresets);
  ui.presetImport.addEventListener('click', () => {
    ui.presetFile.value = '';
    ui.presetFile.click();
  });
  ui.presetFile.addEventListener('change', async () => {
    const file = ui.presetFile.files && ui.presetFile.files[0];
    if (!file) return;
    try {
      doImportPresets(await readFileText(file));
    } catch (err) {
      setPresetMsg('Could not read the file: ' + (err && err.message ? err.message : 'unknown error'));
    } finally {
      ui.presetFile.value = '';
    }
  });

  ui.units.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-unit-key]');
    if (!sel) return;
    markCustom();
    setPresetMsg('');
    setUnit(sel.dataset.unitKey, sel.value);
  });

  subscribeUnits(() => {
    rebuild(currentLog());
    paintAll();
  });

  ui.source.addEventListener('change', () => setSource(ui.source.value));

  ui.play.addEventListener('click', () => {
    const log = currentLog();
    if (!log) return;
    const dur = logDuration(log);
    if (!play.playing) {
      if (play.t >= dur) play.t = 0;
      // If every view sits at the end, start them all again from the top.
      if (times.every((x) => x >= dur) && rawTime >= dur) {
        times = new Array(TABLE_COUNT).fill(0);
        rawTime = 0;
        play.t = 0;
        syncAllSliders();
      }
      play.playing = true;
    } else {
      play.playing = false;
    }
    syncPlayButton();
  });

  ui.scrub.addEventListener('input', () => {
    const log = currentLog();
    if (!log) return;
    const dur = logDuration(log);
    play.t = clamp(Number(ui.scrub.value) || 0, 0, dur);
    play.playing = false;
    times = new Array(TABLE_COUNT).fill(play.t);
    rawTime = play.t;
    syncPlayButton();
    syncTimeLabel();
    syncAllSliders();
    paintAll();
  });

  // Drag the play line on any graph to move that table's time.
  ui.tables.addEventListener('pointerdown', onGraphDown);
  ui.tables.addEventListener('pointermove', onGraphMove);
  ui.tables.addEventListener('pointerup', onGraphUp);
  ui.tables.addEventListener('pointercancel', onGraphUp);

  // Mouse wheel over a graph zooms that table's graph around the pointer.
  ui.tables.addEventListener('wheel', (ev) => {
    const svg = ev.target && ev.target.closest ? ev.target.closest('svg.graph-svg') : null;
    if (!svg || !currentLog()) return;
    const panel = svg.closest('.gauge-table');
    if (!panel) return;
    const i = Number(panel.dataset.table);
    if (!prefs.tables[i] || prefs.tables[i].mode !== 'graph') return;
    ev.preventDefault();
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const vbX = ((ev.clientX - rect.left) / rect.width) * 300;
    const frac = clamp((vbX - 2) / 296, 0, 1);
    const dur = Math.max(0.001, logDuration(currentLog()));
    const win = zoomWindow(i, dur);
    const at = win.lo + frac * (win.hi - win.lo);
    zoomTableAt(i, at, ev.deltaY < 0 ? ZOOM_FACTOR : 1 / ZOOM_FACTOR);
  }, { passive: false });

  renderPresetOptions();
  refreshSources();
  last = performance.now();
  setInterval(frame, 20);
}

export function show() {
  if (!ui.root) return;
  refreshSources();
  last = performance.now();
}

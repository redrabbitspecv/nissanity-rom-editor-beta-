// Compare: overlay up to 3 CSV data logs on the same 8 graphs.
// Each graph picks up to 3 channels. Each log has its own color, its own time shift and its own
// time cursor. The global slider (and Play) moves every cursor to the same time so the logs line up.
// Each graph setup (the channels in the 8 graphs) can be saved as a named preset.
import { clamp, fmt, escapeHtml, storageGet, storageSet, download, readFileText } from './util.js';
import { parseLogCsv } from './logbook.js';
import { convert, unitsFor, canConvert, getUnit, setUnit, subscribeUnits } from './units.js';
import { CHANNELS } from './channels.js';

const SLOT_COUNT = 3;
const TABLE_COUNT = 8;
const MAX_CHANNELS = 3;
const DEFAULT_COLORS = ['#38bdf8', '#fbbf24', '#fb7185'];
const DASH = ['', '6 3', '2 3']; // one line style per channel inside a graph
const DEFAULT_KEYS = [
  ['rpm', 'boost', 'afr'],
  ['throttle', 'timing'],
  ['speed', 'maf'],
  ['inj', 'inj_pulse'],
  ['target_afr', 'afr'],
  ['ect', 'iat'],
  ['knock', 'knock_timing'],
  ['wb_aux', 'battery'],
];
const H = 140; // graph viewBox height; the width is 300

const hexOk = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const strList = (v) => (Array.isArray(v) ? v.filter((k) => typeof k === 'string') : []);

function defaultTables() {
  return DEFAULT_KEYS.map((keys) => ({ keys: keys.slice() }));
}

function cleanTable(t, i) {
  const src = t && typeof t === 'object' ? t : {};
  const keys = [...new Set(strList(src.keys))];
  if (src.keys === undefined) return { keys: DEFAULT_KEYS[i % DEFAULT_KEYS.length].slice(0, MAX_CHANNELS) };
  return { keys: keys.slice(0, MAX_CHANNELS) };
}

function cleanTables(list) {
  const arr = Array.isArray(list) ? list : [];
  return Array.from({ length: TABLE_COUNT }, (_, i) => cleanTable(arr[i], i));
}

/* ---------- Saved setup ---------- */

const saved = storageGet('comparePrefs', {}) || {};
const prefs = {
  colors: Array.from({ length: SLOT_COUNT }, (_, i) => (hexOk(saved.colors && saved.colors[i]) ? saved.colors[i] : DEFAULT_COLORS[i])),
  tables: cleanTables(saved.tables),
};

function savePrefs() {
  storageSet('comparePrefs', prefs);
}

/* ---------- Presets (the 8 graph channel picks) ---------- */

const PRESET_KEY = 'comparePresets.v1';
const ACTIVE_KEY = 'comparePresetActive.v1';

function loadPresets() {
  const raw = storageGet(PRESET_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.tables));
}

let presets = loadPresets();
let activePreset = storageGet(ACTIVE_KEY, '');
if (typeof activePreset !== 'string' || !presets.some((p) => p.id === activePreset)) activePreset = '';
let applyingPreset = false;

function savePresets() {
  storageSet(PRESET_KEY, presets);
  storageSet(ACTIVE_KEY, activePreset);
}

function captureTables() {
  return prefs.tables.map((t) => ({ keys: t.keys.slice() }));
}

function applyPreset(p) {
  applyingPreset = true;
  prefs.tables = cleanTables(p.tables);
  savePrefs();
  applyingPreset = false;
  renderAll();
}

function setPresetMsg(text) {
  if (ui.presetMsg) ui.presetMsg.textContent = text || '';
}

function markCustom() {
  if (applyingPreset || !activePreset) return;
  activePreset = '';
  savePresets();
  renderPresetOptions();
}

function renderPresetOptions() {
  if (!ui.presetSelect) return;
  ui.presetSelect.innerHTML = '<option value="">Custom (not saved)</option>' + presets.map((p) =>
    `<option value="${escapeHtml(p.id)}"${p.id === activePreset ? ' selected' : ''}>${escapeHtml(p.name)}</option>`
  ).join('');
  ui.presetSelect.value = activePreset;
  ui.presetDelete.disabled = !activePreset;
}

function doSavePreset() {
  const name = (ui.presetName.value || '').trim().slice(0, 40) || `Preset ${presets.length + 1}`;
  const existing = presets.find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    existing.tables = captureTables();
    activePreset = existing.id;
  } else {
    const id = 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    presets.push({ id, name, tables: captureTables() });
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

// Preset file for export and import. One file holds all saved compare presets.
const PRESET_FILE = 'nissanity-compare-presets.json';

function exportPresets() {
  if (!presets.length) {
    setPresetMsg('No saved presets to export. Save a preset first.');
    return;
  }
  const payload = {
    app: 'nissanity',
    kind: 'compare-presets',
    version: 1,
    exported: new Date().toISOString(),
    presets: presets.map((p) => ({ name: p.name, tables: cleanTables(p.tables) })),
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
    : data && typeof data.name === 'string' && Array.isArray(data.tables) ? [data]
    : null;
  if (!list) throw new Error('No compare presets found in this file.');
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '';
    if (!name || !Array.isArray(raw.tables)) continue;
    out.push({ name, tables: cleanTables(raw.tables) });
  }
  if (!out.length) throw new Error('No compare presets found in this file.');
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
      existing.tables = item.tables;
      updated++;
      if (existing.id === activePreset) activeChanged = true;
    } else {
      const id = 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      presets.push({ id, name: item.name, tables: item.tables });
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

/* ---------- Data helpers ---------- */

function logDuration(log) {
  const s = log && log.samples;
  return s && s.length ? s[s.length - 1].t : 0;
}

function columnsOf(log) {
  if (!log) return [];
  if (Array.isArray(log.columns) && log.columns.length) return log.columns;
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

// One spec per channel, shared by all loaded logs. A channel missing from one log still draws
// on the graph for the logs that have it.
function buildSpecs(logs) {
  const map = new Map();
  if (!logs.length) {
    for (const ch of CHANNELS) {
      map.set(ch.key, { key: ch.key, label: ch.label, baseUnit: ch.unit || '', dec: ch.dec ?? 1, min: ch.min, max: ch.max, dataMin: null, dataMax: null });
    }
  } else {
    for (const log of logs) {
      for (const col of columnsOf(log)) {
        let sp = map.get(col.key);
        if (!sp) {
          sp = { key: col.key, label: col.label, baseUnit: col.unit || '', dec: col.dec ?? 1, min: col.min, max: col.max, dataMin: col.dataMin ?? null, dataMax: col.dataMax ?? null };
          map.set(col.key, sp);
        } else if (col.min == null || col.max == null) {
          if (Number.isFinite(col.dataMin)) sp.dataMin = Number.isFinite(sp.dataMin) ? Math.min(sp.dataMin, col.dataMin) : col.dataMin;
          if (Number.isFinite(col.dataMax)) sp.dataMax = Number.isFinite(sp.dataMax) ? Math.max(sp.dataMax, col.dataMax) : col.dataMax;
        }
      }
    }
  }
  const specs = [];
  for (const sp of map.values()) {
    const unit = getUnit(sp.key, sp.baseUnit);
    let lo = sp.min;
    let hi = sp.max;
    if (lo == null || hi == null || !(hi > lo)) {
      const mn = Number.isFinite(sp.dataMin) ? sp.dataMin : 0;
      const mx = Number.isFinite(sp.dataMax) ? sp.dataMax : 1;
      lo = mn >= 0 ? 0 : mn - Math.abs(mn) * 0.05;
      hi = mx > lo ? mx + (mx - lo) * 0.05 : lo + 1;
    }
    const range = fitRange(convert(lo, sp.baseUnit, unit, sp.key), convert(hi, sp.baseUnit, unit, sp.key));
    specs.push({ ...sp, unit, range });
  }
  return specs;
}

function shownValue(spec, raw) {
  if (!Number.isFinite(raw)) return NaN;
  return convert(raw, spec.baseUnit, spec.unit, spec.key);
}

/* ---------- Runtime state ---------- */

const ui = {};
const slots = Array.from({ length: SLOT_COUNT }, (_, i) => ({
  index: i,
  log: null,
  color: prefs.colors[i],
  shift: 0, // seconds added to the log time
  t: 0, // cursor time in graph (axis) time
  keys: new Set(),
}));
let axis = { lo: 0, hi: 1 };
let viewZoom = { f0: 0, f1: 1 }; // visible part of the axis, as fractions
const ZOOM_FACTOR = 1.8;
let globalT = 0;
let specs = [];
let specByKey = new Map();
let tableViews = [];
const tInputs = new Array(SLOT_COUNT).fill(null);
const tLabels = new Array(SLOT_COUNT).fill(null);
const shiftInputs = new Array(SLOT_COUNT).fill(null);
const shiftLabels = new Array(SLOT_COUNT).fill(null);
const play = { playing: false };
let drag = null;
let last = 0;

function activeSlots() {
  return slots.filter((s) => s.log);
}

function computeAxis() {
  const act = activeSlots();
  if (!act.length) {
    axis = { lo: 0, hi: 1 };
    return;
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of act) {
    lo = Math.min(lo, s.shift);
    hi = Math.max(hi, s.shift + logDuration(s.log));
  }
  if (!(hi > lo)) hi = lo + 1;
  axis = { lo, hi };
}

/* ---------- Graph zoom (one shared view window for all 8 graphs) ---------- */

function viewWindow() {
  const span = axis.hi - axis.lo || 1;
  return { lo: axis.lo + viewZoom.f0 * span, hi: axis.lo + viewZoom.f1 * span };
}

function minViewFrac() {
  const span = axis.hi - axis.lo || 1;
  const minSec = Math.min(span, Math.max(0.05, span / 1000));
  return Math.max(1e-4, minSec / span);
}

function syncCompareZoom() {
  if (!ui.zoomPan) return;
  const hasLogs = activeSlots().length > 0;
  const spanFrac = viewZoom.f1 - viewZoom.f0;
  const full = !hasLogs || spanFrac >= 0.9999;
  const win = viewWindow();
  ui.zoomPan.disabled = full;
  ui.zoomPan.value = String(Math.round((full ? 0 : viewZoom.f0 / (1 - spanFrac)) * 1000));
  if (ui.zoomLabel) ui.zoomLabel.textContent = hasLogs ? `${win.lo.toFixed(1)}–${win.hi.toFixed(1)} s` : '--';
  if (ui.zoomReset) ui.zoomReset.disabled = full;
  if (ui.zoomOut) ui.zoomOut.disabled = full;
  if (ui.zoomIn) ui.zoomIn.disabled = !hasLogs || spanFrac <= minViewFrac() + 1e-6;
}

function redrawComparePaths() {
  if (!ui.root) return;
  const win = viewWindow();
  for (const tv of tableViews) {
    for (const p of tv.paths) {
      if (!p.slot || !p.spec) continue;
      p.el.setAttribute('d', tracePath(p.slot, p.spec));
    }
  }
  for (const el of ui.tables.querySelectorAll('[data-axis-lo]')) el.textContent = win.lo.toFixed(1) + ' s';
  for (const el of ui.tables.querySelectorAll('[data-axis-hi]')) el.textContent = win.hi.toFixed(1) + ' s';
  paint();
}

function setViewZoom(f0, f1) {
  let a = clamp(Math.min(f0, f1), 0, 1);
  let b = clamp(Math.max(f0, f1), 0, 1);
  const minFrac = minViewFrac();
  if (b - a < minFrac) {
    const c = (a + b) / 2;
    a = clamp(c - minFrac / 2, 0, 1 - minFrac);
    b = a + minFrac;
  }
  viewZoom = { f0: a, f1: b };
  if (activeSlots().length) {
    const win = viewWindow();
    globalT = clamp(globalT, win.lo, win.hi);
    for (const s of activeSlots()) s.t = clamp(s.t, win.lo, win.hi);
  }
  syncCompareZoom();
  redrawComparePaths();
}

function zoomCompareAt(centerSec, factor) {
  if (!activeSlots().length) return;
  const span = axis.hi - axis.lo || 1;
  const win = viewWindow();
  let c = centerSec;
  if (c == null) c = globalT > win.lo && globalT < win.hi ? globalT : (win.lo + win.hi) / 2;
  const curSpan = win.hi - win.lo;
  const minSec = Math.min(span, Math.max(0.05, span / 1000));
  const newSpan = clamp(curSpan / factor, minSec, span);
  let lo = c - ((c - win.lo) / curSpan) * newSpan;
  lo = clamp(lo, axis.lo, axis.hi - newSpan);
  setViewZoom((lo - axis.lo) / span, (lo + newSpan - axis.lo) / span);
}

function setMsg(text) {
  if (ui.msg) ui.msg.textContent = text || '';
}

/* ---------- Markup ---------- */

function slotMarkup(s) {
  const i = s.index;
  const color = `<input type="color" class="cmp-color" data-slot-color="${i}" value="${s.color}" aria-label="Log ${i + 1} color" title="Color for log ${i + 1}">`;
  if (!s.log) {
    return `<div class="cmp-log empty" data-slot="${i}">
      <span class="cmp-slot-n">Log ${i + 1}</span>
      ${color}
      <span class="hint">Empty. Upload a CSV log to use this slot.</span>
    </div>`;
  }
  const dur = logDuration(s.log);
  return `<div class="cmp-log" data-slot="${i}">
    <span class="cmp-slot-n">Log ${i + 1}</span>
    ${color}
    <span class="cmp-log-name" title="${escapeHtml(s.log.name)}">${escapeHtml(s.log.name)}</span>
    <span class="cmp-log-dur">${dur.toFixed(1)} s</span>
    <button class="btn small cmp-remove" data-slot-remove="${i}" aria-label="Remove log ${i + 1}">Remove</button>
    <label class="cmp-slider-l">Shift
      <input type="range" class="throttle-slider scrub cmp-shift" data-slot-shift="${i}" min="-1" max="1" step="any" value="${s.shift}" aria-label="Log ${i + 1} time shift in seconds">
      <span class="drive-val" data-shift-label="${i}">${s.shift >= 0 ? '+' : ''}${s.shift.toFixed(1)} s</span>
    </label>
    <label class="cmp-slider-l">Cursor
      <input type="range" class="throttle-slider scrub cmp-cursor-range" data-slot-time="${i}" min="0" max="1" step="0.01" value="${s.t}" disabled aria-label="Log ${i + 1} time cursor">
      <span class="drive-val" data-time-label="${i}">--</span>
    </label>
  </div>`;
}

function renderSlots() {
  ui.logs.innerHTML = slots.map(slotMarkup).join('');
  for (let i = 0; i < SLOT_COUNT; i++) {
    tInputs[i] = ui.logs.querySelector(`[data-slot-time="${i}"]`);
    tLabels[i] = ui.logs.querySelector(`[data-time-label="${i}"]`);
    shiftInputs[i] = ui.logs.querySelector(`[data-slot-shift="${i}"]`);
    shiftLabels[i] = ui.logs.querySelector(`[data-shift-label="${i}"]`);
  }
  const full = slots.every((s) => s.log);
  if (ui.upload) ui.upload.disabled = full;
  const maxDur = Math.max(1, ...activeSlots().map((s) => Math.ceil(logDuration(s.log))));
  for (const s of slots) {
    const si = shiftInputs[s.index];
    if (!si) continue;
    si.min = String(-maxDur);
    si.max = String(maxDur);
    si.step = 'any';
    if (document.activeElement !== si) si.value = String(s.shift);
    const sl = shiftLabels[s.index];
    if (sl) sl.textContent = `${s.shift >= 0 ? '+' : ''}${s.shift.toFixed(1)} s`;
  }
}

function tracePath(slot, sp) {
  const samples = slot.log.samples;
  const n = samples.length;
  if (!n) return '';
  const win = viewWindow();
  const loT = win.lo;
  const spanT = win.hi - win.lo || 1;
  const sc = sp.range;
  const span = sc.max - sc.min || 1;
  // Draw only the samples in the view window, plus one neighbor on each side so lines reach the edges.
  let i0 = 0;
  while (i0 < n && samples[i0].t + slot.shift < loT) i0++;
  let i1 = n - 1;
  while (i1 >= 0 && samples[i1].t + slot.shift > win.hi) i1--;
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
    const val = shownValue(sp, s[sp.key]);
    if (!Number.isFinite(val)) { pen = false; continue; }
    const x = 2 + ((s.t + slot.shift - loT) / spanT) * 296;
    const y = 4 + (1 - clamp((val - sc.min) / span, 0, 1)) * (H - 8);
    d += (pen ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
    pen = true;
  }
  return d.trim();
}

function graphBody(i, actSpecs) {
  const act = activeSlots();
  const paths = [];
  actSpecs.forEach((sp, ci) => {
    const dash = DASH[ci % DASH.length];
    for (const s of act) {
      if (!s.keys.has(sp.key)) continue;
      const d = tracePath(s, sp);
      if (!d) continue;
      paths.push(`<path class="graph-line" data-key="${escapeHtml(sp.key)}" data-slot="${s.index}" d="${d}" style="stroke:${s.color}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`);
    }
  });
  const cursors = act.map((s) => `<line class="graph-cursor cmp-gcursor" data-cursor="${s.index}" x1="2" x2="2" y1="0" y2="${H}" style="stroke:${s.color}"/>`).join('');
  const legend = actSpecs.map((sp, ci) => {
    const dash = DASH[ci % DASH.length];
    return `<span class="cmp-leg"><svg width="20" height="6" viewBox="0 0 20 6" aria-hidden="true"><line x1="0" y1="3" x2="20" y2="3" stroke="currentColor" stroke-width="2"${dash ? ` stroke-dasharray="${dash}"` : ''}/></svg>${escapeHtml(sp.label)}<em>${escapeHtml(sp.unit)}</em></span>`;
  }).join('');
  const heads = slots.map((s) => (s.log
    ? `<span class="cmp-ro-log" style="color:${s.color}" title="${escapeHtml(s.log.name)}">${escapeHtml(s.log.name)}</span>`
    : '<span class="cmp-ro-log"></span>')).join('');
  const rows = actSpecs.map((sp) => `<div class="cmp-ro-row">
      <span class="cmp-ro-name">${escapeHtml(sp.label)}<i>${escapeHtml(sp.unit)}</i></span>
      ${slots.map((s) => (s.log
        ? `<span class="cmp-ro-val" data-ro="${s.index}|${escapeHtml(sp.key)}" style="color:${s.color}">--</span>`
        : '<span class="cmp-ro-val"></span>')).join('')}
    </div>`).join('');
  return `<div class="cmp-graph" data-graph="${i}">
    <svg class="graph-svg cmp-svg" viewBox="0 0 300 ${H}" preserveAspectRatio="none" role="img" aria-label="Graph ${i + 1}">
      <line x1="0" y1="${H / 2}" x2="300" y2="${H / 2}" class="graph-base"/>
      <line x1="0" y1="${H - 1}" x2="300" y2="${H - 1}" class="graph-base"/>
      ${paths.join('')}
      ${cursors}
    </svg>
    <div class="cmp-axis"><span data-axis-lo>${viewWindow().lo.toFixed(1)} s</span><span data-axis-hi>${viewWindow().hi.toFixed(1)} s</span></div>
    <div class="cmp-legend">${legend}</div>
    <div class="cmp-readout">
      <div class="cmp-ro-row head"><span class="cmp-ro-name"></span>${heads}</div>
      ${rows}
    </div>
  </div>`;
}

function tablePanel(i) {
  const t = prefs.tables[i];
  const present = t.keys.filter((k) => specByKey.has(k)).slice(0, MAX_CHANNELS);
  const actSpecs = present.map((k) => specByKey.get(k));
  const hasLogs = activeSlots().length > 0;

  const picked = t.keys.map((k) => {
    const sp = specByKey.get(k);
    const known = sp ? null : CHANNELS.find((c) => c.key === k);
    const label = sp ? sp.label : known ? known.label : k;
    const miss = sp || !hasLogs ? '' : '<span class="pick-missing">not in these logs</span>';
    const ci = Math.max(0, t.keys.indexOf(k));
    const dash = DASH[ci % DASH.length];
    const sample = `<svg class="pick-line" width="16" height="6" viewBox="0 0 16 6" aria-hidden="true"><line x1="0" y1="3" x2="16" y2="3" stroke="currentColor" stroke-width="2"${dash ? ` stroke-dasharray="${dash}"` : ''}/></svg>`;
    return `<span class="picked-chip${sp || !hasLogs ? '' : ' missing'}">${sample}${escapeHtml(label)}${miss}<button class="picked-x" data-tremove="${escapeHtml(k)}" data-table="${i}" aria-label="Remove ${escapeHtml(label)} from graph ${i + 1}" title="Remove ${escapeHtml(label)}">×</button></span>`;
  }).join('');

  const addable = specs.filter((sp) => !t.keys.includes(sp.key));
  let add;
  if (t.keys.length >= MAX_CHANNELS) {
    add = `<span class="hint table-full">Graph full (${MAX_CHANNELS}/${MAX_CHANNELS}). Remove one to add another.</span>`;
  } else if (!addable.length) {
    add = `<span class="hint">${specs.length ? 'All channels are in this graph.' : 'No channels in these logs.'}</span>`;
  } else {
    add = `<select class="value-input table-add" data-tadd="${i}" aria-label="Add channel to graph ${i + 1}">
      <option value="">+ Add channel…</option>
      ${addable.map((sp) => `<option value="${escapeHtml(sp.key)}">${escapeHtml(sp.label)}</option>`).join('')}
    </select>`;
  }

  let body;
  if (!hasLogs) body = '<div class="empty graph-empty">Upload a CSV log above to draw this graph.</div>';
  else if (!actSpecs.length) body = '<div class="empty graph-empty">No channels in this graph. Pick up to 3 channels above.</div>';
  else body = graphBody(i, actSpecs);

  return `
    <div class="panel gauge-table cmp-table" data-table="${i}">
      <div class="panel-head table-head">
        <h3>Graph ${i + 1}</h3>
        <span class="hint table-count">${t.keys.length}/${MAX_CHANNELS}</span>
      </div>
      <div class="setup-row table-pick">
        <span class="table-picked">${picked}</span>
        ${add}
      </div>
      <div class="table-body">${body}</div>
    </div>`;
}

function renderTables() {
  ui.tables.innerHTML = prefs.tables.map((_, i) => tablePanel(i)).join('');
  tableViews = [];
  const panels = [...ui.tables.querySelectorAll('.cmp-table')];
  for (let i = 0; i < TABLE_COUNT; i++) {
    const panel = panels[i];
    const tv = { cursors: [], cells: [], paths: [] };
    if (panel) {
      for (const line of panel.querySelectorAll('[data-cursor]')) {
        tv.cursors.push({ slot: Number(line.dataset.cursor), line });
      }
      for (const el of panel.querySelectorAll('path.graph-line')) {
        const sp = specByKey.get(el.dataset.key);
        const slot = slots[Number(el.dataset.slot)];
        if (sp && slot) tv.paths.push({ el, spec: sp, slot });
      }
      for (const el of panel.querySelectorAll('[data-ro]')) {
        const [slotStr, key] = el.dataset.ro.split('|');
        const sp = specByKey.get(key);
        if (!sp) continue;
        tv.cells.push({ slot: Number(slotStr), spec: sp, el });
      }
    }
    tableViews.push(tv);
  }
}

function renderUnits() {
  const convertible = activeSlots().length ? specs.filter((s) => canConvert(s.baseUnit, s.key)) : [];
  ui.unitsPanel.hidden = !convertible.length;
  ui.units.innerHTML = convertible.map((s) => `
    <label class="unit-row">
      <span class="unit-name">${escapeHtml(s.label)}</span>
      <select class="value-input unit-select" data-unit-key="${escapeHtml(s.key)}" aria-label="${escapeHtml(s.label)} unit">
        ${unitsFor(s.baseUnit, s.key).map((u) => `<option value="${escapeHtml(u)}"${u === s.unit ? ' selected' : ''}>${escapeHtml(u)}</option>`).join('')}
      </select>
    </label>`).join('');
}

/* ---------- Paint (time-dependent parts only) ---------- */

function paint() {
  if (!ui.root) return;
  const win = viewWindow();
  const spanT = win.hi - win.lo || 1;
  const xOf = (t) => (2 + ((t - win.lo) / spanT) * 296).toFixed(1);

  for (const tv of tableViews) {
    for (const c of tv.cursors) {
      const s = slots[c.slot];
      if (!s || !s.log) continue;
      const x = xOf(s.t);
      c.line.setAttribute('x1', x);
      c.line.setAttribute('x2', x);
    }
    for (const cell of tv.cells) {
      const s = slots[cell.slot];
      if (!s || !s.log || !s.keys.has(cell.spec.key)) {
        cell.el.textContent = '--';
        continue;
      }
      const raw = sampleAt(s.log, s.t - s.shift)[cell.spec.key];
      cell.el.textContent = Number.isFinite(raw) ? fmt(shownValue(cell.spec, raw), cell.spec.dec) : '--';
    }
  }

  for (const s of slots) {
    const ti = tInputs[s.index];
    if (ti) {
      ti.disabled = !s.log;
      ti.min = String(win.lo);
      ti.max = String(win.hi);
      ti.step = String(Math.max(0.01, spanT / 1000));
      ti.value = String(clamp(s.t, win.lo, win.hi));
    }
    const tl = tLabels[s.index];
    if (tl) tl.textContent = s.log ? `${s.t.toFixed(1)} s` : '--';
    const sl = shiftLabels[s.index];
    if (sl) sl.textContent = s.log ? `${s.shift >= 0 ? '+' : ''}${s.shift.toFixed(1)} s` : '--';
  }

  if (ui.scrub) {
    const any = activeSlots().length > 0;
    ui.scrub.disabled = !any;
    ui.scrub.min = String(win.lo);
    ui.scrub.max = String(win.hi);
    ui.scrub.step = String(Math.max(0.01, spanT / 1000));
    ui.scrub.value = String(clamp(globalT, win.lo, win.hi));
  }
  if (ui.timeLabel) {
    ui.timeLabel.textContent = activeSlots().length ? `${globalT.toFixed(1)} / ${win.hi.toFixed(1)} s` : 'no logs';
  }
  if (ui.play) {
    ui.play.disabled = !activeSlots().length;
    ui.play.textContent = play.playing ? '❚❚ Pause' : '▶ Play';
  }
}

/* ---------- Build everything ---------- */

function renderAll() {
  if (!ui.root) return;
  computeAxis();
  globalT = clamp(globalT, axis.lo, axis.hi);
  for (const s of activeSlots()) s.t = clamp(s.t, axis.lo, axis.hi);
  for (const s of slots) s.color = prefs.colors[s.index];
  specs = buildSpecs(activeSlots().map((s) => s.log));
  specByKey = new Map(specs.map((s) => [s.key, s]));
  renderSlots();
  renderTables();
  renderUnits();
  syncCompareZoom();
  paint();
}

function afterTableChange() {
  savePrefs();
  markCustom();
  setPresetMsg('');
  renderAll();
}

/* ---------- Frame loop (Play) ---------- */

function frame() {
  if (!ui.root || !play.playing) return;
  if (!activeSlots().length) {
    play.playing = false;
    paint();
    return;
  }
  const now = performance.now();
  let dt = (now - last) / 1000;
  last = now;
  if (!(dt > 0)) dt = 0.016;
  dt = Math.min(dt, 0.1);
  const win = viewWindow();
  globalT = Math.min(win.hi, globalT + dt);
  for (const s of activeSlots()) s.t = globalT;
  if (globalT >= win.hi) play.playing = false;
  paint();
}

/* ---------- Mount ---------- */

export function mount(el) {
  ui.root = el;

  el.innerHTML = `
    <div class="panel cmp-logs-panel">
      <div class="panel-head">
        <h3 data-i18n="compare.dataLogs">Data logs</h3>
        <span class="hint" data-i18n="compare.logsHint">Upload up to 3 CSV logs. Pick a color for each log to tell them apart.</span>
        <button class="btn small" id="cmp-upload" data-i18n="compare.uploadCsv">Upload CSV logs</button>
        <input type="file" id="cmp-file" accept=".csv,text/csv" multiple hidden>
      </div>
      <div class="cmp-log-list" id="cmp-logs"></div>
      <div class="hint cmp-msg" id="cmp-msg" role="status"></div>
    </div>
    <div class="drive-bar source-bar">
      <span class="drive-label" data-i18n="compare.globalTime">Global time</span>
      <button class="btn small" id="cmp-play" disabled>▶ Play</button>
      <input type="range" id="cmp-scrub" class="throttle-slider scrub" min="0" max="1" step="0.01" value="0" disabled aria-label="Global time for all graphs">
      <span class="drive-val" id="cmp-time">no logs</span>
    </div>
    <div class="drive-bar zoom-bar" id="cmp-zoom-bar">
      <span class="drive-label" data-i18n="zoom.label">Zoom</span>
      <button class="btn small" id="cmp-zoom-out" title="Zoom out" data-i18n-title="zoom.out">−</button>
      <button class="btn small" id="cmp-zoom-in" title="Zoom in" data-i18n-title="zoom.in">＋</button>
      <input type="range" id="cmp-zoom-pan" class="throttle-slider zoom-pan" min="0" max="1000" step="1" value="0" disabled aria-label="Zoom window position" data-i18n-aria="zoom.pan">
      <span class="drive-val zoom-label" id="cmp-zoom-label">--</span>
      <button class="btn small" id="cmp-zoom-reset" data-i18n="zoom.reset">Reset</button>
      <span class="hint" data-i18n="zoom.hint">Use + and − or the mouse wheel on a graph. Drag the bar to move the view.</span>
    </div>
    <div class="panel gauge-setup" id="cmp-setup">
      <div class="panel-head"><h3 data-i18n="compare.setup">Compare setup</h3><span class="hint" data-i18n="compare.setupHint">8 graphs, up to 3 channels each. Each log has its own color, shift and cursor.</span></div>
      <div class="setup-row">
        <span class="setup-label" data-i18n="gauges.presets">Presets</span>
        <select class="value-input gauge-select" id="cmp-preset-select" aria-label="Compare preset"></select>
        <input class="value-input preset-name" id="cmp-preset-name" placeholder="Preset name" data-i18n-placeholder="gauges.presetName" maxlength="40" spellcheck="false" autocomplete="off" aria-label="Preset name">
        <button class="btn small" id="cmp-preset-save" data-i18n="gauges.savePreset">Save preset</button>
        <button class="btn small" id="cmp-preset-delete" disabled data-i18n="gauges.delete">Delete</button>
        <button class="btn small" id="cmp-preset-export" title="Save all presets to a JSON file" data-i18n="gauges.exportAll">Export all</button>
        <button class="btn small" id="cmp-preset-import" title="Load presets from a JSON file" data-i18n="gauges.import">Import</button>
        <input type="file" id="cmp-preset-file" accept=".json,application/json" hidden>
        <span class="hint" id="cmp-preset-msg" role="status"></span>
      </div>
    </div>
    <div class="gauge-tables cmp-tables" id="cmp-tables"></div>
    <div class="panel units-panel" id="cmp-units-panel" hidden>
      <div class="panel-head"><h3 data-i18n="compare.channelUnits">Channel units</h3><span class="hint" data-i18n="compare.unitsHint">pick the unit shown in the graphs</span></div>
      <div class="units-grid" id="cmp-units"></div>
    </div>
  `;

  ui.msg = el.querySelector('#cmp-msg');
  ui.logs = el.querySelector('#cmp-logs');
  ui.upload = el.querySelector('#cmp-upload');
  ui.file = el.querySelector('#cmp-file');
  ui.play = el.querySelector('#cmp-play');
  ui.scrub = el.querySelector('#cmp-scrub');
  ui.timeLabel = el.querySelector('#cmp-time');
  ui.zoomIn = el.querySelector('#cmp-zoom-in');
  ui.zoomOut = el.querySelector('#cmp-zoom-out');
  ui.zoomPan = el.querySelector('#cmp-zoom-pan');
  ui.zoomLabel = el.querySelector('#cmp-zoom-label');
  ui.zoomReset = el.querySelector('#cmp-zoom-reset');
  ui.presetSelect = el.querySelector('#cmp-preset-select');
  ui.presetName = el.querySelector('#cmp-preset-name');
  ui.presetSave = el.querySelector('#cmp-preset-save');
  ui.presetDelete = el.querySelector('#cmp-preset-delete');
  ui.presetExport = el.querySelector('#cmp-preset-export');
  ui.presetImport = el.querySelector('#cmp-preset-import');
  ui.presetFile = el.querySelector('#cmp-preset-file');
  ui.presetMsg = el.querySelector('#cmp-preset-msg');
  ui.tables = el.querySelector('#cmp-tables');
  ui.unitsPanel = el.querySelector('#cmp-units-panel');
  ui.units = el.querySelector('#cmp-units');

  // Upload up to 3 CSV logs, one into each empty log slot.
  ui.upload.addEventListener('click', () => {
    ui.file.value = '';
    ui.file.click();
  });
  ui.file.addEventListener('change', async () => {
    const files = [...(ui.file.files || [])];
    ui.file.value = '';
    if (!files.length) return;
    const msgs = [];
    for (const file of files) {
      const slot = slots.find((s) => !s.log);
      if (!slot) {
        msgs.push(`Skipped ${file.name}: all 3 log slots are full. Remove a log first.`);
        continue;
      }
      try {
        const log = parseLogCsv(await readFileText(file), file.name);
        slot.log = log;
        slot.shift = 0;
        slot.t = 0;
        slot.keys = new Set(columnsOf(log).map((c) => c.key));
        msgs.push(`Loaded ${log.name} (${logDuration(log).toFixed(1)} s) into Log ${slot.index + 1}.`);
      } catch (err) {
        msgs.push(`Could not read ${file.name}: ${err && err.message ? err.message : 'unknown error'}`);
      }
    }
    setMsg(msgs.join(' '));
    viewZoom = { f0: 0, f1: 1 };
    computeAxis();
    globalT = clamp(globalT, axis.lo, axis.hi);
    renderAll();
  });

  // Log slots: color, remove, shift slider, own cursor slider.
  ui.logs.addEventListener('click', (e) => {
    const b = e.target.closest('[data-slot-remove]');
    if (!b) return;
    const s = slots[Number(b.dataset.slotRemove)];
    if (!s || !s.log) return;
    const name = s.log.name;
    s.log = null;
    s.shift = 0;
    s.t = 0;
    s.keys = new Set();
    play.playing = false;
    viewZoom = { f0: 0, f1: 1 };
    setMsg(`Removed ${name} from Log ${s.index + 1}.`);
    renderAll();
  });
  ui.logs.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches('[data-slot-color]')) {
      const i = Number(t.dataset.slotColor);
      if (!hexOk(t.value)) return;
      prefs.colors[i] = t.value;
      slots[i].color = t.value;
      savePrefs();
      // Only rebuild the graphs, so the color picker stays open while the user picks.
      renderTables();
      paint();
      return;
    }
    if (t.matches('[data-slot-time]')) {
      const s = slots[Number(t.dataset.slotTime)];
      if (!s || !s.log) return;
      s.t = clamp(Number(t.value) || 0, axis.lo, axis.hi);
      play.playing = false;
      paint();
      return;
    }
    if (t.matches('[data-slot-shift]')) {
      const s = slots[Number(t.dataset.slotShift)];
      if (!s || !s.log) return;
      s.shift = Number(t.value) || 0;
      computeAxis();
      globalT = clamp(globalT, axis.lo, axis.hi);
      for (const o of activeSlots()) o.t = clamp(o.t, axis.lo, axis.hi);
      renderTables();
      syncCompareZoom();
      paint();
    }
  });

  // Graph channel picker (up to 3 channels per graph).
  ui.tables.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !b.dataset.tremove) return;
    const i = Number(b.dataset.table);
    const t = prefs.tables[i];
    if (!t) return;
    const idx = t.keys.indexOf(b.dataset.tremove);
    if (idx < 0) return;
    t.keys.splice(idx, 1);
    afterTableChange();
  });
  ui.tables.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-tadd]');
    if (!sel || !sel.value) return;
    const i = Number(sel.dataset.tadd);
    const t = prefs.tables[i];
    if (!t || t.keys.includes(sel.value) || t.keys.length >= MAX_CHANNELS) return;
    t.keys.push(sel.value);
    afterTableChange();
  });

  // Global time: slider, Play and dragging a graph line.
  ui.scrub.addEventListener('input', () => {
    if (!activeSlots().length) return;
    globalT = clamp(Number(ui.scrub.value) || 0, axis.lo, axis.hi);
    play.playing = false;
    for (const s of activeSlots()) s.t = globalT;
    paint();
  });
  ui.play.addEventListener('click', () => {
    if (!activeSlots().length) return;
    if (!play.playing) {
      const win = viewWindow();
      if (globalT < win.lo || globalT >= win.hi) {
        globalT = win.lo;
        for (const s of activeSlots()) s.t = globalT;
      }
      play.playing = true;
      last = performance.now();
    } else {
      play.playing = false;
    }
    paint();
  });

  // Zoom controls: buttons, pan bar and mouse wheel over a graph.
  ui.zoomIn.addEventListener('click', () => zoomCompareAt(null, ZOOM_FACTOR));
  ui.zoomOut.addEventListener('click', () => zoomCompareAt(null, 1 / ZOOM_FACTOR));
  ui.zoomReset.addEventListener('click', () => setViewZoom(0, 1));
  ui.zoomPan.addEventListener('input', () => {
    if (!activeSlots().length) return;
    const spanFrac = viewZoom.f1 - viewZoom.f0;
    if (spanFrac >= 0.9999) return;
    const pos = clamp(Number(ui.zoomPan.value) / 1000, 0, 1) * (1 - spanFrac);
    setViewZoom(pos, pos + spanFrac);
  });
  ui.tables.addEventListener('wheel', (ev) => {
    if (!activeSlots().length) return;
    const svg = ev.target && ev.target.closest ? ev.target.closest('svg.cmp-svg') : null;
    if (!svg) return;
    ev.preventDefault();
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const vbX = ((ev.clientX - rect.left) / rect.width) * 300;
    const frac = clamp((vbX - 2) / 296, 0, 1);
    const win = viewWindow();
    const at = win.lo + frac * (win.hi - win.lo);
    zoomCompareAt(at, ev.deltaY < 0 ? ZOOM_FACTOR : 1 / ZOOM_FACTOR);
  }, { passive: false });

  function scrubGraphTo(ev) {
    if (!drag) return;
    const rect = drag.svg.getBoundingClientRect();
    if (!rect.width) return;
    const vbX = ((ev.clientX - rect.left) / rect.width) * 300;
    const frac = clamp((vbX - 2) / 296, 0, 1);
    const win = viewWindow();
    globalT = win.lo + frac * (win.hi - win.lo);
    for (const s of activeSlots()) s.t = globalT;
    paint();
  }
  ui.tables.addEventListener('pointerdown', (ev) => {
    const svg = ev.target && ev.target.closest ? ev.target.closest('svg.cmp-svg') : null;
    if (!svg || !activeSlots().length) return;
    if (ev.button != null && ev.button !== 0) return;
    ev.preventDefault();
    drag = { svg, pointerId: ev.pointerId };
    try { svg.setPointerCapture(ev.pointerId); } catch { /* synthetic events have no active pointer */ }
    play.playing = false;
    scrubGraphTo(ev);
  });
  ui.tables.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    scrubGraphTo(ev);
  });
  const endDrag = (ev) => {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    try { drag.svg.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
    drag = null;
  };
  ui.tables.addEventListener('pointerup', endDrag);
  ui.tables.addEventListener('pointercancel', endDrag);

  // Presets: save the channels in the 8 graphs, load them again, or delete.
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

  // Channel units.
  ui.units.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-unit-key]');
    if (!sel) return;
    markCustom();
    setPresetMsg('');
    setUnit(sel.dataset.unitKey, sel.value);
  });
  subscribeUnits(() => renderAll());

  renderPresetOptions();
  renderAll();
  setInterval(frame, 30);
}

export function show() {
  if (!ui.root) return;
  paint();
}

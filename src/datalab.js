// DataLab tab: tools for data logs.
// Sections: Trim a data log (save a time range as CSV) and Performance times
// (0-60 mph, 30-50 mph, 40-60 mph, 1/8 mile and 1/4 mile from Vehicle Speed).
import { getLogs, subscribe, parseLogCsv } from './logbook.js';
import { t, translateDom } from './i18n.js';
import { clamp, download, escapeHtml, readFileText, storageGet, storageSet } from './util.js';

const ui = {};
let uploaded = null; // CSV loaded in this tab, not added to Data Logs
let selectedId = '';
let trim = { start: 0, end: 0 };
let perf = { start: 0, end: 0 };
let dyno = { start: 0, end: 0 };
let speedUnit = 'km/h'; // unit of the speed column in the loaded log

// Virtual dyno settings. Saved in this browser.
const DYNO_LIMITS = { weight: [200, 12000], loss: [0, 60], cda: [0, 50], smooth: [0.05, 3] };
const DYNO_DEFAULTS = { weight: 3200, loss: 15, cda: 7, smooth: 0.3 };
const AIR_RHO = 0.002377; // slug/ft³
const G_FT = 32.174; // ft/s²
const HP_FACTOR = 550; // ft·lb/s per hp

function loadDynoOpts() {
  const out = { ...DYNO_DEFAULTS };
  const saved = storageGet('datalab.dyno', null);
  if (!saved || typeof saved !== 'object') return out;
  for (const key of Object.keys(DYNO_DEFAULTS)) {
    const v = Number(saved[key]);
    if (Number.isFinite(v)) out[key] = clamp(v, DYNO_LIMITS[key][0], DYNO_LIMITS[key][1]);
  }
  return out;
}
let dynoOpts = loadDynoOpts();

const MPH_PER_KMH = 0.621371;
const FEET_PER_MPH_S = 5280 / 3600;
const STOP_MPH = 1;

function duration(log) {
  const s = log.samples;
  return s.length ? s[s.length - 1].t : 0;
}

function columnsOf(log) {
  if (Array.isArray(log.columns) && log.columns.length) return log.columns;
  const first = log.samples[0] || {};
  return Object.keys(first).filter((k) => k !== 't').map((key) => ({ key, label: key, unit: '' }));
}

function sources() {
  const list = [];
  if (uploaded) list.push({ ...uploaded, uploadedHere: true });
  for (const log of getLogs()) list.push(log);
  return list;
}

function selectedSource() {
  return sources().find((s) => s.id === selectedId) || null;
}

function resetWindows() {
  const log = selectedSource();
  const dur = log ? duration(log) : 0;
  trim = { start: 0, end: dur };
  perf = { start: 0, end: dur };
  dyno = { start: 0, end: dur };
}

/* ---------- Shared data log picker ---------- */

function refreshSources() {
  const list = sources();
  const changed = !list.some((s) => s.id === selectedId);
  if (changed) {
    selectedId = list.length ? list[0].id : '';
    resetWindows();
  }
  if (!ui.source) return changed;
  if (!list.length) {
    ui.source.innerHTML = `<option value="">${escapeHtml(t('datalab.trim.noLogs'))}</option>`;
    ui.source.disabled = true;
    return changed;
  }
  ui.source.disabled = false;
  ui.source.innerHTML = list.map((log) => {
    const dur = duration(log);
    const tag = log.uploadedHere ? ' (uploaded)' : '';
    return `<option value="${escapeHtml(log.id)}"${log.id === selectedId ? ' selected' : ''}>${escapeHtml(log.name)}${tag} · ${dur.toFixed(1)} s · ${log.samples.length} samples</option>`;
  }).join('');
  return changed;
}

/* ---------- Trim section ---------- */

function countKept(log) {
  const e = 1e-6;
  let n = 0;
  for (const s of log.samples) if (s.t >= trim.start - e && s.t <= trim.end + e) n++;
  return n;
}

function csvCell(v) {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function colHeader(c) {
  const label = String(c.label || c.key).trim() || c.key;
  const unit = String(c.unit || '').trim();
  if (!unit || label.toLowerCase().includes(unit.toLowerCase())) return label;
  return `${label} (${unit})`;
}

function buildTrimCsv(log) {
  const e = 1e-6;
  const kept = log.samples.filter((s) => s.t >= trim.start - e && s.t <= trim.end + e);
  if (!kept.length) return null;
  const cols = columnsOf(log);
  const t0 = kept[0].t;
  const lines = [['time_s', ...cols.map(colHeader)].map(csvCell).join(',')];
  for (const s of kept) {
    lines.push([
      (s.t - t0).toFixed(2),
      ...cols.map((c) => (Number.isFinite(s[c.key]) ? s[c.key].toFixed(2) : '')),
    ].join(','));
  }
  const safeName = String(log.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'log';
  const span = kept[kept.length - 1].t - t0;
  const filename = `nissanity-${safeName}-trimmed-${trim.start.toFixed(1)}s-${trim.end.toFixed(1)}s.csv`;
  return { csv: lines.join('\n') + '\n', kept: kept.length, span, filename };
}

function rangeMarkup(kind, startLabelKey, endLabelKey, startVal, endVal, dur) {
  const sLab = t(startLabelKey);
  const eLab = t(endLabelKey);
  return `
    <div class="dl-range-row">
      <div class="dl-field">
        <span data-i18n="${startLabelKey}">${escapeHtml(sLab)}</span>
        <div class="dl-ctl">
          <input class="throttle-slider dl-slider" type="range" data-dl-${kind}-start min="0" max="${dur}" step="any" value="${startVal}" aria-label="${escapeHtml(sLab)}">
          <input class="value-input dl-num" type="number" data-dl-${kind}-start-num min="0" max="${dur}" step="0.1" value="${startVal.toFixed(1)}" aria-label="${escapeHtml(sLab)}">
        </div>
      </div>
      <div class="dl-field">
        <span data-i18n="${endLabelKey}">${escapeHtml(eLab)}</span>
        <div class="dl-ctl">
          <input class="throttle-slider dl-slider" type="range" data-dl-${kind}-end min="0" max="${dur}" step="any" value="${endVal}" aria-label="${escapeHtml(eLab)}">
          <input class="value-input dl-num" type="number" data-dl-${kind}-end-num min="0" max="${dur}" step="0.1" value="${endVal.toFixed(1)}" aria-label="${escapeHtml(eLab)}">
        </div>
      </div>
    </div>`;
}

/* ---------- Trim graph: RPM and MPH over the whole log, selected window lit ---------- */

const GRAPH_W = 600;
const GRAPH_H = 160;
const RPM_COLOR = 'var(--accent)';
const MPH_COLOR = 'var(--amber)';

function toMph(v) {
  return speedUnit === 'mph' ? v : v * MPH_PER_KMH;
}

function niceMax(v, step) {
  return Math.max(step, Math.ceil(v / step) * step);
}

function graphPath(samples, key, toVal, min, max, xOf) {
  const span = max - min || 1;
  const step = Math.max(1, Math.floor(samples.length / 500));
  const idx = [];
  for (let i = 0; i < samples.length; i += step) idx.push(i);
  if (idx[idx.length - 1] !== samples.length - 1) idx.push(samples.length - 1);
  let d = '';
  let pen = false;
  for (const i of idx) {
    const raw = samples[i][key];
    if (!Number.isFinite(raw)) { pen = false; continue; }
    const v = clamp(toVal(raw), min, max);
    const x = xOf(samples[i].t);
    const y = GRAPH_H - 4 - ((v - min) / span) * (GRAPH_H - 8);
    d += (pen ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
    pen = true;
  }
  return d;
}

function trimGraphMarkup(log) {
  const samples = log.samples;
  const dur = duration(log) || 1;
  const hasRpm = samples.some((s) => Number.isFinite(s.rpm));
  const hasSpd = samples.some((s) => Number.isFinite(s.speed));
  if (!hasRpm && !hasSpd) {
    return '<div class="empty">This log has no Engine RPM or Vehicle Speed channel to draw.</div>';
  }
  const xOf = (t) => clamp((t / dur) * GRAPH_W, 0, GRAPH_W);
  let rpmMin = 0;
  let rpmMax = 0;
  let mphMax = 0;
  if (hasRpm) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of samples) {
      if (!Number.isFinite(s.rpm)) continue;
      if (s.rpm < lo) lo = s.rpm;
      if (s.rpm > hi) hi = s.rpm;
    }
    rpmMin = lo >= 0 ? 0 : Math.floor(lo / 1000) * 1000;
    rpmMax = niceMax(hi, 1000);
  }
  if (hasSpd) {
    let hi = 0;
    for (const s of samples) {
      if (Number.isFinite(s.speed)) {
        const m = toMph(s.speed);
        if (m > hi) hi = m;
      }
    }
    mphMax = niceMax(hi, 10);
  }

  const x0 = xOf(trim.start);
  const x1 = xOf(trim.end);
  const rpmD = hasRpm ? graphPath(samples, 'rpm', (v) => v, rpmMin, rpmMax, xOf) : '';
  const mphD = hasSpd ? graphPath(samples, 'speed', toMph, 0, mphMax, xOf) : '';

  const legend = [];
  if (hasRpm) legend.push(`<span class="dl-graph-leg"><i style="background:${RPM_COLOR}"></i>RPM <b>${rpmMin}–${rpmMax} rpm</b></span>`);
  if (hasSpd) legend.push(`<span class="dl-graph-leg"><i style="background:${MPH_COLOR}"></i>MPH <b>0–${mphMax} mph</b></span>`);

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => `<span>${(dur * f).toFixed(1)} s</span>`).join('');
  const dims = [];
  if (x0 > 0.5) dims.push(`<rect class="dl-graph-dim" x="0" y="0" width="${x0.toFixed(1)}" height="${GRAPH_H}"/>`);
  if (x1 < GRAPH_W - 0.5) dims.push(`<rect class="dl-graph-dim" x="${x1.toFixed(1)}" y="0" width="${(GRAPH_W - x1).toFixed(1)}" height="${GRAPH_H}"/>`);

  return `
    <div class="dl-graph">
      <svg class="dl-graph-svg" viewBox="0 0 ${GRAPH_W} ${GRAPH_H}" preserveAspectRatio="none" role="img" aria-label="RPM and speed graph">
        <line class="graph-base" x1="0" y1="${GRAPH_H - 1}" x2="${GRAPH_W}" y2="${GRAPH_H - 1}"/>
        ${hasRpm ? `<path class="graph-line" d="${rpmD}" style="stroke:${RPM_COLOR}"/>` : ''}
        ${hasSpd ? `<path class="graph-line" d="${mphD}" style="stroke:${MPH_COLOR}"/>` : ''}
        ${dims.join('')}
        <line class="dl-graph-edge" x1="${x0.toFixed(1)}" y1="0" x2="${x0.toFixed(1)}" y2="${GRAPH_H}"/>
        <line class="dl-graph-edge" x1="${x1.toFixed(1)}" y1="0" x2="${x1.toFixed(1)}" y2="${GRAPH_H}"/>
      </svg>
      <div class="dl-graph-axis">${ticks}</div>
      <div class="dl-graph-legend">${legend.join('')}<span class="dl-graph-win">Window ${trim.start.toFixed(1)}–${trim.end.toFixed(1)} s</span></div>
    </div>`;
}

function renderTrimEditor() {
  const log = selectedSource();
  if (!log) {
    ui.trimEditor.innerHTML = `<div class="empty">${escapeHtml(t('datalab.trim.noLogs'))}</div>`;
    return;
  }
  const dur = duration(log);
  const cols = columnsOf(log);
  ui.trimEditor.innerHTML = `
    <div class="dl-summary">${escapeHtml(log.name)} · ${log.samples.length} samples · ${dur.toFixed(2)} s · ${cols.length} channels</div>
    <div data-dl-graph></div>
    ${rangeMarkup('trim', 'datalab.trim.start', 'datalab.trim.end', trim.start, trim.end, dur)}
    <div class="dl-keep" data-dl-keep></div>
    <div class="dl-actions">
      <button class="btn primary" type="button" data-dl-save data-i18n="datalab.trim.save">${t('datalab.trim.save')}</button>
    </div>`;
  syncTrimUi(null);
}

function syncTrimUi(active) {
  const log = selectedSource();
  if (!log || !ui.trimEditor) return;
  const q = (sel) => ui.trimEditor.querySelector(sel);
  const rangeS = q('[data-dl-trim-start]');
  const rangeE = q('[data-dl-trim-end]');
  const numS = q('[data-dl-trim-start-num]');
  const numE = q('[data-dl-trim-end-num]');
  if (!rangeS || !rangeE || !numS || !numE) return;
  rangeS.value = trim.start;
  rangeE.value = trim.end;
  if (active !== numS) numS.value = trim.start.toFixed(1);
  if (active !== numE) numE.value = trim.end.toFixed(1);
  const keep = q('[data-dl-keep]');
  if (keep) {
    keep.textContent = `Keeps ${countKept(log)} of ${log.samples.length} samples · ${Math.max(0, trim.end - trim.start).toFixed(2)} s`;
  }
  const save = q('[data-dl-save]');
  if (save) save.disabled = countKept(log) === 0;
  const graph = q('[data-dl-graph]');
  if (graph) graph.innerHTML = trimGraphMarkup(log);
}

function setStart(v) {
  const log = selectedSource();
  if (!log || !Number.isFinite(v)) return;
  const dur = duration(log);
  if (v <= trim.end) trim.start = clamp(v, 0, dur);
  else {
    trim.start = clamp(v, 0, dur);
    trim.end = trim.start;
  }
}

function setEnd(v) {
  const log = selectedSource();
  if (!log || !Number.isFinite(v)) return;
  const dur = duration(log);
  if (v >= trim.start) trim.end = clamp(v, 0, dur);
  else {
    trim.end = clamp(v, 0, dur);
    trim.start = trim.end;
  }
}

function setTrimMsg(text, kind = '') {
  if (!ui.trimMsg) return;
  ui.trimMsg.textContent = text;
  ui.trimMsg.className = 'log-msg' + (kind ? ' ' + kind : '');
}

function onTrimInput(e) {
  const el = e.target;
  const log = selectedSource();
  if (!log) return;
  if (el.matches('[data-dl-trim-start]')) setStart(Number(el.value));
  else if (el.matches('[data-dl-trim-end]')) setEnd(Number(el.value));
  else if (el.matches('[data-dl-trim-start-num]')) {
    if (el.value === '') return;
    setStart(Number(el.value));
  } else if (el.matches('[data-dl-trim-end-num]')) {
    if (el.value === '') return;
    setEnd(Number(el.value));
  } else return;
  syncTrimUi(el);
}

function onTrimChange(e) {
  if (!e.target.matches('[data-dl-trim-start-num],[data-dl-trim-end-num]')) return;
  syncTrimUi(null);
}

function onTrimClick(e) {
  const save = e.target.closest('[data-dl-save]');
  if (!save) return;
  const log = selectedSource();
  if (!log) return;
  const out = buildTrimCsv(log);
  if (!out) {
    setTrimMsg('The selected time range has no samples. Move the start or end time.', 'error');
    return;
  }
  download(out.filename, out.csv, 'text/csv');
  setTrimMsg(`Saved ${out.filename}: ${out.kept} samples, ${out.span.toFixed(1)} s. Import it on the Data Logging tab to play it on the Gauges tab.`, 'ok');
}

/* ---------- Performance times section ---------- */

function hasSpeed(log) {
  return log.samples.some((s) => Number.isFinite(s.speed));
}

// Find the times for each performance measure inside the selected window.
// Speeds are changed to mph. Times use linear interpolation between samples.
function analyzePerformance(log, win, unit) {
  const samples = log.samples;
  const e = 1e-6;
  const dur = duration(log);
  const start = clamp(win.start, 0, dur);
  const end = clamp(win.end, 0, dur);
  let lo = samples.findIndex((s) => s.t >= start - e);
  if (lo < 0) lo = samples.length - 1;
  let hi = samples.length - 1;
  while (hi > lo && samples[hi].t > end + e) hi--;
  if (hi < lo) hi = lo;

  const toMph = unit === 'mph' ? (v) => v : (v) => v * MPH_PER_KMH;
  const sp = samples.map((s) => (Number.isFinite(s.speed) ? toMph(s.speed) : NaN));

  const crossUp = (target, firstLeft) => {
    for (let i = Math.max(firstLeft + 1, 1); i <= hi; i++) {
      const a = sp[i - 1];
      const b = sp[i];
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      if (a <= target && b >= target && b > a) {
        const f = (target - a) / (b - a);
        return { t: samples[i - 1].t + (samples[i].t - samples[i - 1].t) * f, i: i - 1 };
      }
    }
    return null;
  };

  // Launch: last sample at or below STOP_MPH just before the car first passes it.
  // If that sample is above 0 mph, step back to the time the speed leaves 0 mph.
  let launchIdx = -1;
  let launchT = null;
  let firstMove = -1;
  for (let i = lo; i <= hi; i++) {
    if (Number.isFinite(sp[i]) && sp[i] > STOP_MPH) { firstMove = i; break; }
  }
  if (firstMove >= 0) {
    for (let j = firstMove; j >= lo; j--) {
      if (!Number.isFinite(sp[j]) || sp[j] > STOP_MPH) continue;
      launchIdx = j;
      launchT = samples[j].t;
      if (sp[j] > 0) {
        let m = j + 1;
        while (m <= hi && (!Number.isFinite(sp[m]) || sp[m] <= sp[j])) m++;
        if (m <= hi) {
          launchT = samples[j].t + (samples[m].t - samples[j].t) * ((0 - sp[j]) / (sp[m] - sp[j]));
          if (launchT < samples[lo].t) launchT = samples[lo].t;
        }
      }
      break;
    }
  }

  // Drag distances from the launch point (trapezoid integration of speed).
  let eighth = null;
  let quarter = null;
  if (launchIdx >= 0) {
    let dist = 0;
    let prevT = samples[launchIdx].t;
    let prevV = Math.max(0, sp[launchIdx]);
    for (let i = launchIdx + 1; i <= hi; i++) {
      const cur = sp[i];
      if (!Number.isFinite(cur)) continue;
      const dt = samples[i].t - prevT;
      const v2 = Math.max(0, cur);
      if (dt > 0) {
        const d0 = dist;
        dist += ((prevV + v2) / 2) * FEET_PER_MPH_S * dt;
        if (eighth == null && dist >= 660 && dist > d0) {
          eighth = prevT + dt * ((660 - d0) / (dist - d0)) - launchT;
        }
        if (quarter == null && dist >= 1320 && dist > d0) {
          quarter = prevT + dt * ((1320 - d0) / (dist - d0)) - launchT;
        }
      }
      prevT = samples[i].t;
      prevV = v2;
      if (quarter != null) break;
    }
  }

  const c60 = crossUp(60, lo);
  const c30 = crossUp(30, lo);
  const c50 = c30 ? crossUp(50, c30.i) : null;
  const c40 = crossUp(40, lo);
  const c60b = c40 ? crossUp(60, c40.i) : null;

  const out = [];
  const fmtTime = (v, dec) => `${v.toFixed(dec)} s`;

  if (c60 && launchT != null) out.push({ label: '0–60 mph', value: fmtTime(c60.t - launchT, 2), note: `From the launch at ${launchT.toFixed(2)} s in the log.` });
  else if (!c60) out.push({ label: '0–60 mph', value: null, note: 'Speed did not reach 60 mph in the window.' });
  else out.push({ label: '0–60 mph', value: null, note: 'No stop before 60 mph. Start the window at the launch.' });

  if (c30 && c50) out.push({ label: '30–50 mph', value: fmtTime(c50.t - c30.t, 2), note: 'Between 30 mph and 50 mph.' });
  else out.push({ label: '30–50 mph', value: null, note: 'Speed did not pass 30 then 50 mph in the window.' });

  if (c40 && c60b) out.push({ label: '40–60 mph', value: fmtTime(c60b.t - c40.t, 2), note: 'Between 40 mph and 60 mph.' });
  else out.push({ label: '40–60 mph', value: null, note: 'Speed did not pass 40 then 60 mph in the window.' });

  if (eighth != null) out.push({ label: '1/8 mile', value: fmtTime(eighth, 3), note: 'From the launch to 660 ft.' });
  else if (launchIdx < 0) out.push({ label: '1/8 mile', value: null, note: 'No stop (launch) in the window.' });
  else out.push({ label: '1/8 mile', value: null, note: 'Distance did not reach 660 ft in the window.' });

  if (quarter != null) out.push({ label: '1/4 mile', value: fmtTime(quarter, 3), note: 'From the launch to 1320 ft.' });
  else if (launchIdx < 0) out.push({ label: '1/4 mile', value: null, note: 'No stop (launch) in the window.' });
  else out.push({ label: '1/4 mile', value: null, note: 'Distance did not reach 1320 ft in the window.' });

  return out;
}

function perfResultsMarkup(log) {
  const results = analyzePerformance(log, perf, speedUnit);
  return `<div class="dl-perf-grid">${results.map((r) => `
    <div class="dl-perf-card">
      <span class="dl-perf-label">${escapeHtml(r.label)}</span>
      <b class="dl-perf-val${r.value ? '' : ' missing'}">${escShort(r.value)}</b>
      <span class="dl-perf-note">${escapeHtml(r.note)}</span>
    </div>`).join('')}</div>`;
}

function escShort(v) {
  return v == null ? '--' : escapeHtml(v);
}

function renderPerfEditor() {
  const log = selectedSource();
  if (!log) {
    ui.perfEditor.innerHTML = `<div class="empty">${escapeHtml(t('datalab.trim.noLogs'))}</div>`;
    return;
  }
  if (!hasSpeed(log)) {
    ui.perfEditor.innerHTML = '<div class="empty">This log has no <b>Vehicle Speed</b> channel. Performance times need a Vehicle Speed column.</div>';
    return;
  }
  const dur = duration(log);
  ui.perfEditor.innerHTML = `
    <div class="dl-summary">${escapeHtml(log.name)} · ${log.samples.length} samples · ${dur.toFixed(2)} s</div>
    ${rangeMarkup('perf', 'datalab.perf.start', 'datalab.perf.end', perf.start, perf.end, dur)}
    <div data-dl-perf-results></div>`;
  syncPerfUi(null);
}

function syncPerfUi(active) {
  const log = selectedSource();
  if (!log || !ui.perfEditor) return;
  const q = (sel) => ui.perfEditor.querySelector(sel);
  const rangeS = q('[data-dl-perf-start]');
  const rangeE = q('[data-dl-perf-end]');
  const numS = q('[data-dl-perf-start-num]');
  const numE = q('[data-dl-perf-end-num]');
  if (!rangeS || !rangeE || !numS || !numE) return;
  rangeS.value = perf.start;
  rangeE.value = perf.end;
  if (active !== numS) numS.value = perf.start.toFixed(1);
  if (active !== numE) numE.value = perf.end.toFixed(1);
  const box = q('[data-dl-perf-results]');
  if (box) box.innerHTML = perfResultsMarkup(log);
}

function setPerfStart(v) {
  const log = selectedSource();
  if (!log || !Number.isFinite(v)) return;
  const dur = duration(log);
  if (v <= perf.end) perf.start = clamp(v, 0, dur);
  else {
    perf.start = clamp(v, 0, dur);
    perf.end = perf.start;
  }
}

function setPerfEnd(v) {
  const log = selectedSource();
  if (!log || !Number.isFinite(v)) return;
  const dur = duration(log);
  if (v >= perf.start) perf.end = clamp(v, 0, dur);
  else {
    perf.end = clamp(v, 0, dur);
    perf.start = perf.end;
  }
}

function onPerfInput(e) {
  const el = e.target;
  const log = selectedSource();
  if (!log) return;
  if (el.matches('[data-dl-perf-start]')) setPerfStart(Number(el.value));
  else if (el.matches('[data-dl-perf-end]')) setPerfEnd(Number(el.value));
  else if (el.matches('[data-dl-perf-start-num]')) {
    if (el.value === '') return;
    setPerfStart(Number(el.value));
  } else if (el.matches('[data-dl-perf-end-num]')) {
    if (el.value === '') return;
    setPerfEnd(Number(el.value));
  } else return;
  syncPerfUi(el);
}

function onPerfChange(e) {
  if (!e.target.matches('[data-dl-perf-start-num],[data-dl-perf-end-num]')) return;
  syncPerfUi(null);
}

function onUnitClick(e) {
  const unitBtn = e.target.closest('[data-dl-unit]');
  if (!unitBtn) return;
  speedUnit = unitBtn.dataset.dlUnit === 'mph' ? 'mph' : 'km/h';
  ui.unitGroup.querySelectorAll('[data-dl-unit]').forEach((b) => {
    b.classList.toggle('on', b.dataset.dlUnit === speedUnit);
  });
  syncTrimUi(null);
  syncPerfUi(null);
  syncDynoUi(null);
}

/* ---------- Virtual dyno section ---------- */

// Estimate engine power and torque from speed and RPM inside the window.
// Force at the wheels = mass × acceleration + drag. Power = force × speed.
// Torque uses the dyno relation TQ = HP × 5252 / RPM.
function analyzeDyno(log, win, opts) {
  const samples = log.samples;
  const e = 1e-6;
  const dur = duration(log);
  const start = clamp(win.start, 0, dur);
  const end = clamp(win.end, 0, dur);
  let lo = samples.findIndex((s) => s.t >= start - e);
  if (lo < 0) lo = samples.length - 1;
  let hi = samples.length - 1;
  while (hi > lo && samples[hi].t > end + e) hi--;
  if (hi < lo) hi = lo;

  const hasRpm = samples.some((s) => Number.isFinite(s.rpm));
  const hasSpd = samples.some((s) => Number.isFinite(s.speed));
  if (!hasRpm || !hasSpd) return { missing: !hasRpm && !hasSpd ? 'both' : !hasRpm ? 'rpm' : 'speed' };

  const vft = samples.map((s) => (Number.isFinite(s.speed) ? toMph(s.speed) * FEET_PER_MPH_S : NaN));
  const S = opts.smooth;
  const weight = opts.weight;
  const mass = weight / G_FT;
  const lossFrac = clamp(opts.loss, 0, 95) / 100;
  const points = [];

  for (let i = lo; i <= hi; i++) {
    const rpm = samples[i].rpm;
    const v = vft[i];
    if (!Number.isFinite(rpm) || !Number.isFinite(v) || rpm < 1000 || v <= 0) continue;
    // Speed change over roughly ±S seconds around this sample.
    let j1 = i;
    while (j1 > lo && samples[i].t - samples[j1 - 1].t <= S && Number.isFinite(vft[j1 - 1])) j1--;
    let j2 = i;
    while (j2 < hi && samples[j2 + 1].t - samples[i].t <= S && Number.isFinite(vft[j2 + 1])) j2++;
    const dt = samples[j2].t - samples[j1].t;
    if (dt <= 0) continue;
    const accel = (vft[j2] - vft[j1]) / dt;
    const drag = 0.5 * AIR_RHO * opts.cda * v * v + 0.015 * weight;
    const force = mass * accel + drag;
    const whp = (force * v) / HP_FACTOR;
    if (!(whp > 0)) continue;
    const hp = whp / (1 - lossFrac);
    const tq = (hp * 5252) / rpm;
    points.push({ rpm, hp, tq, whp, wtq: tq * (1 - lossFrac) });
  }

  if (!points.length) return { missing: null, points: [] };

  let peakHp = points[0];
  let peakTq = points[0];
  let maxRpm = 0;
  let maxVal = 0;
  for (const p of points) {
    if (p.hp > peakHp.hp) peakHp = p;
    if (p.tq > peakTq.tq) peakTq = p;
    if (p.rpm > maxRpm) maxRpm = p.rpm;
    if (p.hp > maxVal) maxVal = p.hp;
    if (p.tq > maxVal) maxVal = p.tq;
  }
  return {
    missing: null,
    points,
    peakHp,
    peakTq,
    xMax: Math.max(2000, Math.ceil(maxRpm / 1000) * 1000),
    yMax: Math.max(50, Math.ceil(maxVal / 50) * 50),
  };
}

function dynoResultsMarkup(log) {
  const res = analyzeDyno(log, dyno, dynoOpts);
  if (res.missing) {
    const what = res.missing === 'both' ? 'Engine RPM and Vehicle Speed' : res.missing === 'rpm' ? 'Engine RPM' : 'Vehicle Speed';
    return `<div class="empty">This log has no ${what} channel. The virtual dyno needs both Engine RPM and Vehicle Speed.</div>`;
  }
  if (!res.points.length) {
    return '<div class="empty">No power points in this window. Pick a pull where the car speeds up.</div>';
  }
  const W = GRAPH_W;
  const H = 200;
  const xOf = (r) => clamp((r / res.xMax) * W, 0, W);
  const yOf = (v) => H - 6 - clamp(v / res.yMax, 0, 1) * (H - 12);

  // Keep the path light on long logs.
  const step = Math.max(1, Math.floor(res.points.length / 450));
  let hpD = '';
  let tqD = '';
  for (let i = 0; i < res.points.length; i += step) {
    const p = res.points[i];
    const x = xOf(p.rpm).toFixed(1);
    hpD += (hpD ? 'L' : 'M') + x + ' ' + yOf(p.hp).toFixed(1);
    tqD += (tqD ? 'L' : 'M') + x + ' ' + yOf(p.tq).toFixed(1);
  }
  const last = res.points[res.points.length - 1];
  if ((res.points.length - 1) % step !== 0) {
    const x = xOf(last.rpm).toFixed(1);
    hpD += 'L' + x + ' ' + yOf(last.hp).toFixed(1);
    tqD += 'L' + x + ' ' + yOf(last.tq).toFixed(1);
  }

  const grid = [0.25, 0.5, 0.75].map((f) => `<line class="dl-dyno-grid" x1="0" y1="${yOf(res.yMax * f).toFixed(1)}" x2="${W}" y2="${yOf(res.yMax * f).toFixed(1)}"/>`).join('');
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => `<span>${Math.round(res.xMax * f)} rpm</span>`).join('');
  const lossNote = dynoOpts.loss > 0 ? `Before the ${dynoOpts.loss}% drivetrain loss` : 'At the wheels';

  return `
    <div class="dl-graph">
      <svg class="dl-graph-svg dyno" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Dyno graph: horsepower and torque">
        ${grid}
        <line class="graph-base" x1="0" y1="${H - 1}" x2="${W}" y2="${H - 1}"/>
        <path class="graph-line" d="${hpD}" style="stroke:var(--red)"/>
        <path class="graph-line" d="${tqD}" style="stroke:var(--accent)"/>
      </svg>
      <div class="dl-graph-axis">${xTicks}</div>
      <div class="dl-graph-legend">
        <span class="dl-graph-leg"><i style="background:var(--red)"></i>HP <b>0–${res.yMax} hp</b></span>
        <span class="dl-graph-leg"><i style="background:var(--accent)"></i>TQ <b>0–${res.yMax} lb-ft</b></span>
        <span class="dl-graph-win">${res.points.length} points</span>
      </div>
    </div>
    <div class="dl-perf-grid">
      <div class="dl-perf-card">
        <span class="dl-perf-label">Peak HP</span>
        <b class="dl-perf-val">${res.peakHp.hp.toFixed(0)} hp</b>
        <span class="dl-perf-note">At ${Math.round(res.peakHp.rpm)} rpm</span>
      </div>
      <div class="dl-perf-card">
        <span class="dl-perf-label">Peak torque</span>
        <b class="dl-perf-val">${res.peakTq.tq.toFixed(0)} lb-ft</b>
        <span class="dl-perf-note">At ${Math.round(res.peakTq.rpm)} rpm</span>
      </div>
      <div class="dl-perf-card">
        <span class="dl-perf-label">Wheel HP</span>
        <b class="dl-perf-val">${res.peakHp.whp.toFixed(0)} hp</b>
        <span class="dl-perf-note">${escapeHtml(lossNote)}</span>
      </div>
      <div class="dl-perf-card">
        <span class="dl-perf-label">Wheel torque</span>
        <b class="dl-perf-val">${res.peakTq.wtq.toFixed(0)} lb-ft</b>
        <span class="dl-perf-note">${escapeHtml(lossNote)}</span>
      </div>
    </div>`;
}

function renderDynoEditor() {
  const log = selectedSource();
  if (!log) {
    ui.dynoEditor.innerHTML = `<div class="empty">${escapeHtml(t('datalab.trim.noLogs'))}</div>`;
    return;
  }
  const dur = duration(log);
  const num = (key, min, max, step) => {
    const label = t('datalab.dyno.' + key);
    return `<div class="dl-field">
        <span data-i18n="datalab.dyno.${key}">${escapeHtml(label)}</span>
        <input class="value-input" type="number" data-dl-dyno-opt="${key}" min="${min}" max="${max}" step="${step}" value="${dynoOpts[key]}" aria-label="${escapeHtml(label)}">
      </div>`;
  };
  ui.dynoEditor.innerHTML = `
    <div class="dl-summary">${escapeHtml(log.name)} · ${log.samples.length} samples · ${dur.toFixed(2)} s</div>
    <div class="dl-dyno-inputs">
      ${num('weight', 200, 12000, 50)}
      ${num('loss', 0, 60, 1)}
      ${num('cda', 0, 50, 0.5)}
      ${num('smooth', 0.05, 3, 0.05)}
    </div>
    ${rangeMarkup('dyno', 'datalab.dyno.start', 'datalab.dyno.end', dyno.start, dyno.end, dur)}
    <div data-dl-dyno-results></div>`;
  syncDynoUi(null);
}

function syncDynoUi(active) {
  const log = selectedSource();
  if (!log || !ui.dynoEditor) return;
  const q = (sel) => ui.dynoEditor.querySelector(sel);
  const rangeS = q('[data-dl-dyno-start]');
  const rangeE = q('[data-dl-dyno-end]');
  const numS = q('[data-dl-dyno-start-num]');
  const numE = q('[data-dl-dyno-end-num]');
  if (!rangeS || !rangeE || !numS || !numE) return;
  rangeS.value = dyno.start;
  rangeE.value = dyno.end;
  if (active !== numS) numS.value = dyno.start.toFixed(1);
  if (active !== numE) numE.value = dyno.end.toFixed(1);
  const box = q('[data-dl-dyno-results]');
  if (box) box.innerHTML = dynoResultsMarkup(log);
}

function setDynoStart(v) {
  const log = selectedSource();
  if (!log || !Number.isFinite(v)) return;
  const dur = duration(log);
  if (v <= dyno.end) dyno.start = clamp(v, 0, dur);
  else {
    dyno.start = clamp(v, 0, dur);
    dyno.end = dyno.start;
  }
}

function setDynoEnd(v) {
  const log = selectedSource();
  if (!log || !Number.isFinite(v)) return;
  const dur = duration(log);
  if (v >= dyno.start) dyno.end = clamp(v, 0, dur);
  else {
    dyno.end = clamp(v, 0, dur);
    dyno.start = dyno.end;
  }
}

function onDynoInput(e) {
  const el = e.target;
  const log = selectedSource();
  if (!log) return;
  if (el.matches('[data-dl-dyno-start]')) setDynoStart(Number(el.value));
  else if (el.matches('[data-dl-dyno-end]')) setDynoEnd(Number(el.value));
  else if (el.matches('[data-dl-dyno-start-num]')) {
    if (el.value === '') return;
    setDynoStart(Number(el.value));
  } else if (el.matches('[data-dl-dyno-end-num]')) {
    if (el.value === '') return;
    setDynoEnd(Number(el.value));
  } else if (el.matches('[data-dl-dyno-opt]')) {
    const key = el.dataset.dlDynoOpt;
    const v = Number(el.value);
    if (!DYNO_LIMITS[key] || el.value === '' || !Number.isFinite(v)) return;
    dynoOpts[key] = clamp(v, DYNO_LIMITS[key][0], DYNO_LIMITS[key][1]);
    storageSet('datalab.dyno', dynoOpts);
    syncDynoUi(null);
    return;
  } else return;
  syncDynoUi(el);
}

function onDynoChange(e) {
  const el = e.target;
  if (el.matches('[data-dl-dyno-start-num],[data-dl-dyno-end-num]')) {
    syncDynoUi(null);
    return;
  }
  if (el.matches('[data-dl-dyno-opt]')) {
    const key = el.dataset.dlDynoOpt;
    if (key && dynoOpts[key] != null) el.value = dynoOpts[key];
  }
}

/* ---------- Source change, upload, mount ---------- */

function sourceChanged() {
  selectedId = ui.source.value;
  resetWindows();
  renderTrimEditor();
  renderPerfEditor();
  renderDynoEditor();
  setTrimMsg('', '');
}

async function onUpload(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const text = await readFileText(file);
    const log = parseLogCsv(text, file.name);
    uploaded = { ...log, id: 'datalab-' + log.id };
    selectedId = uploaded.id;
    resetWindows();
    refreshSources();
    renderTrimEditor();
    renderPerfEditor();
    renderDynoEditor();
    setTrimMsg(`Loaded ${log.name}: ${log.samples.length} samples, ${duration(log).toFixed(1)} s.`, 'ok');
  } catch (err) {
    setTrimMsg('Could not load CSV: ' + (err && err.message ? err.message : 'unknown error'), 'error');
  } finally {
    ui.file.value = '';
  }
}

function onLogsChange() {
  if (!ui.root) return;
  const changed = refreshSources();
  if (changed) {
    renderTrimEditor();
    renderPerfEditor();
    renderDynoEditor();
  }
}

export function mount(el) {
  ui.root = el;
  el.innerHTML = `
    <section class="panel datalab-panel">
      <div class="panel-head">
        <h3 data-i18n="datalab.source.title">${t('datalab.source.title')}</h3>
        <span class="hint" data-i18n="datalab.source.hint">${t('datalab.source.hint')}</span>
      </div>
      <div class="dl-body">
        <div class="dl-row">
          <div class="dl-field dl-field-grow">
            <span data-i18n="datalab.source.label">${t('datalab.source.label')}</span>
            <select class="value-input" id="dl-source"></select>
          </div>
          <div class="dl-field">
            <span data-i18n="datalab.source.unit">${t('datalab.source.unit')}</span>
            <div class="chip-group" id="dl-unit-group" role="group" aria-label="${escapeHtml(t('datalab.source.unit'))}">
              <button type="button" class="chip on" data-dl-unit="km/h">km/h</button>
              <button type="button" class="chip" data-dl-unit="mph">mph</button>
            </div>
          </div>
          <input type="file" id="dl-file" accept=".csv,text/csv" hidden>
          <button class="btn" id="dl-upload" data-i18n="datalab.trim.upload">${t('datalab.trim.upload')}</button>
        </div>
      </div>
    </section>

    <section class="panel datalab-panel">
      <div class="panel-head">
        <h3 data-i18n="datalab.trim.title">${t('datalab.trim.title')}</h3>
        <span class="hint" data-i18n="datalab.trim.hint">${t('datalab.trim.hint')}</span>
      </div>
      <div class="dl-body">
        <div id="dl-trim-editor"></div>
        <div class="log-msg" id="dl-msg" role="status"></div>
      </div>
      <div class="side-note" data-i18n="datalab.trim.note">${t('datalab.trim.note')}</div>
    </section>

    <section class="panel datalab-panel">
      <div class="panel-head">
        <h3 data-i18n="datalab.perf.title">${t('datalab.perf.title')}</h3>
        <span class="hint" data-i18n="datalab.perf.hint">${t('datalab.perf.hint')}</span>
      </div>
      <div class="dl-body">
        <div id="dl-perf-editor"></div>
      </div>
      <div class="side-note" data-i18n="datalab.perf.note">${t('datalab.perf.note')}</div>
    </section>

    <section class="panel datalab-panel">
      <div class="panel-head">
        <h3 data-i18n="datalab.dyno.title">${t('datalab.dyno.title')}</h3>
        <span class="hint" data-i18n="datalab.dyno.hint">${t('datalab.dyno.hint')}</span>
      </div>
      <div class="dl-body">
        <div id="dl-dyno-editor"></div>
      </div>
      <div class="side-note" data-i18n="datalab.dyno.note">${t('datalab.dyno.note')}</div>
    </section>`;

  ui.source = el.querySelector('#dl-source');
  ui.file = el.querySelector('#dl-file');
  ui.upload = el.querySelector('#dl-upload');
  ui.trimEditor = el.querySelector('#dl-trim-editor');
  ui.trimMsg = el.querySelector('#dl-msg');
  ui.perfEditor = el.querySelector('#dl-perf-editor');
  ui.dynoEditor = el.querySelector('#dl-dyno-editor');
  ui.unitGroup = el.querySelector('#dl-unit-group');

  ui.source.addEventListener('change', sourceChanged);
  ui.unitGroup.addEventListener('click', onUnitClick);
  ui.upload.addEventListener('click', () => {
    ui.file.value = '';
    ui.file.click();
  });
  ui.file.addEventListener('change', onUpload);
  ui.trimEditor.addEventListener('input', onTrimInput);
  ui.trimEditor.addEventListener('change', onTrimChange);
  ui.trimEditor.addEventListener('click', onTrimClick);
  ui.perfEditor.addEventListener('input', onPerfInput);
  ui.perfEditor.addEventListener('change', onPerfChange);
  ui.dynoEditor.addEventListener('input', onDynoInput);
  ui.dynoEditor.addEventListener('change', onDynoChange);

  subscribe(onLogsChange);
  translateDom(el);
  refreshSources();
  renderTrimEditor();
  renderPerfEditor();
  renderDynoEditor();
}

export function show() {
  if (!ui.root) return;
  const changed = refreshSources();
  if (changed || !ui.trimEditor.querySelector('.dl-summary')) renderTrimEditor();
  if (changed || !ui.perfEditor.querySelector('.dl-summary')) renderPerfEditor();
  if (changed || !ui.dynoEditor.querySelector('.dl-summary')) renderDynoEditor();
}

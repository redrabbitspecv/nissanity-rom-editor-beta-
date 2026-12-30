// Shared log book: imported CSV logs, plus the CSV reader.
// The reader keeps every numeric column, not only the known channels.
// Logs are saved on the device and stay after the app closes.
import { CHANNELS } from './channels.js';
import { storageGet, storageSet } from './util.js';

const logs = [];
const listeners = new Set();
const LOGS_KEY = 'logs.v1';
const NATIVE_FILE = 'nissanity-logs.json';

function isNativeApp() {
  try {
    const cap = typeof window !== 'undefined' ? window.Capacitor : null;
    return !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  } catch {
    return false;
  }
}

function emit() {
  for (const cb of listeners) cb();
}

/* ---------- Storage ---------- */

async function readNative() {
  try {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    const res = await Filesystem.readFile({ path: NATIVE_FILE, directory: Directory.Data, encoding: Encoding.UTF8 });
    const data = typeof res.data === 'string' ? JSON.parse(res.data) : null;
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

let writeChain = Promise.resolve();

function persist() {
  if (isNativeApp()) {
    const text = JSON.stringify(logs);
    writeChain = writeChain.then(async () => {
      const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
      await Filesystem.writeFile({ path: NATIVE_FILE, data: text, directory: Directory.Data, encoding: Encoding.UTF8 });
    }).catch(() => {
      // Storage failed (for example, the device is full). The app still works in memory.
    });
    return;
  }
  storageSet(LOGS_KEY, logs);
}

let loaded = false;

// Load the logs saved on the device. Safe to call more than once.
export async function loadLogs() {
  if (loaded) return logs;
  loaded = true;
  let saved = [];
  if (isNativeApp()) saved = await readNative();
  else {
    const data = storageGet(LOGS_KEY, []);
    saved = Array.isArray(data) ? data : [];
  }
  for (const log of saved) {
    if (log && log.id && Array.isArray(log.samples) && !logs.some((l) => l.id === log.id)) logs.push(log);
  }
  if (saved.length) emit();
  return logs;
}

void loadLogs();

export function getLogs() {
  return logs;
}

export function subscribe(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function addLog(log) {
  logs.unshift(log);
  persist();
  emit();
}

export function removeLog(id) {
  const i = logs.findIndex((l) => l.id === id);
  if (i < 0) return;
  logs.splice(i, 1);
  persist();
  emit();
}

/* ---------- CSV reader ---------- */

function splitLine(line, sep) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === sep) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function pickSeparator(headerLine) {
  let best = ',';
  let bestCount = 0;
  for (const sep of [',', ';', '\t']) {
    const n = headerLine.split(sep).length - 1;
    if (n > bestCount) { best = sep; bestCount = n; }
  }
  return best;
}

// Raw header text, lower case, single spaces. Used to match aliases.
function rawKey(h) {
  return String(h).replace(/\s+/g, ' ').replace(/\u00b0/g, 'deg ').trim().toLowerCase();
}

function normHeader(h) {
  return String(h)
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[([].*?[)\]]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function channelLookup() {
  const map = new Map();
  for (const ch of CHANNELS) {
    map.set(rawKey(ch.key), ch.key);
    map.set(rawKey(ch.key.replace(/_/g, ' ')), ch.key);
    map.set(normHeader(ch.key), ch.key);
    map.set(rawKey(ch.label), ch.key);
    map.set(normHeader(ch.label), ch.key);
    for (const a of ch.aliases || []) map.set(rawKey(a), ch.key);
  }
  return map;
}

const UNIT_NAMES = {
  '%': '%', percent: '%', ms: 'ms', v: 'V', volt: 'V', volts: 'V', rpm: 'rpm', afr: 'AFR',
  'g/s': 'g/s', 'gm/s': 'g/s', psi: 'psi', bar: 'bar', kpa: 'kPa', mph: 'mph', 'km/h': 'km/h',
  c: '°C', f: '°F', '°c': '°C', '°f': '°F', deg: '°', '°': '°',
};

function unitFromText(s) {
  const k = String(s).trim().toLowerCase();
  if (UNIT_NAMES[k]) return UNIT_NAMES[k];
  if (/deg|timing|advance/.test(k)) return '°';
  return '';
}

function knownColumn(ch, index) {
  return {
    index,
    key: ch.key,
    label: ch.label,
    unit: ch.unit,
    dec: ch.dec,
    min: ch.min,
    max: ch.max,
    warn: ch.warn ?? null,
    redline: ch.redline ?? null,
    radial: !!ch.radial,
    known: true,
  };
}

function unknownColumn(rawHeader, index, key) {
  const raw = String(rawHeader).trim();
  const m = raw.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  let label = raw;
  let unit = '';
  if (m && m[1].trim()) {
    label = m[1].trim();
    unit = unitFromText(m[2]);
  } else {
    unit = unitFromText(raw);
  }
  return { index, key, label: label || raw || key, unit, dec: null, min: null, max: null, warn: null, redline: null, radial: false, known: false };
}

export function parseLogCsv(text, fileName = 'Imported log') {
  const clean = String(text).replace(/^\uFEFF/, '').trim();
  if (!clean) throw new Error('The CSV file is empty.');
  let lines = clean.split(/\r?\n/).map((l) => l.trim()).filter((l) => l);
  if (lines.length < 2) throw new Error('The CSV file has no data rows.');

  // Markdown tables look like: | Time | RPM |  with a | --- | --- | row below.
  const md = lines[0].startsWith('|');
  const strip = (l) => (md ? l.replace(/^\|/, '').replace(/\|$/, '') : l);
  const sep = md ? '|' : pickSeparator(lines[0]);
  const isSepRow = (l) => /^\|?[\s:|-]+\|?$/.test(l) && l.includes('-');

  const rawHeaders = splitLine(strip(lines[0]), sep);
  const dataLines = lines.filter((l, i) => i > 0 && !isSepRow(l));

  const lookup = channelLookup();
  let timeCol = -1;
  const cols = [];
  const used = new Set();

  rawHeaders.forEach((raw, i) => {
    const h = normHeader(raw);
    if (timeCol < 0 && /^(time|t|sec|secs|seconds|timestamp|time_s|time_ms|time_sec|time_seconds)$/.test(h)) {
      timeCol = i;
      return;
    }
    const bare = String(raw).replace(/\s*\([^)]*\)\s*$/, '');
    const knownKey = lookup.get(rawKey(raw)) || lookup.get(rawKey(bare)) || lookup.get(h);
    const knownCh = knownKey ? CHANNELS.find((c) => c.key === knownKey) : null;
    if (knownCh && !used.has(knownKey)) {
      used.add(knownKey);
      cols.push(knownColumn(knownCh, i));
      return;
    }
    let key = 'x_' + (normHeader(raw) || 'col' + i);
    let n = 2;
    const base = key;
    while (used.has(key)) key = base + '_' + n++;
    used.add(key);
    cols.push(unknownColumn(raw, i, key));
  });

  if (!cols.length) {
    throw new Error('The CSV header has no data columns.');
  }

  const samples = [];
  const stats = new Map(); // key -> { min, max }
  for (const line of dataLines) {
    const cells = splitLine(strip(line), sep);
    if (cells.every((c) => c === '')) continue;
    let t = timeCol >= 0 ? Number(String(cells[timeCol]).replace(/,/g, '')) : NaN;
    if (!Number.isFinite(t)) t = samples.length / 10;
    const row = { t };
    let any = false;
    for (const c of cols) {
      const raw = cells[c.index];
      if (raw === undefined || raw === '') continue;
      const v = Number(String(raw).replace(/,/g, ''));
      if (!Number.isFinite(v)) continue;
      row[c.key] = v;
      any = true;
      const st = stats.get(c.key);
      if (!st) stats.set(c.key, { min: v, max: v });
      else {
        if (v < st.min) st.min = v;
        if (v > st.max) st.max = v;
      }
    }
    if (any) samples.push(row);
  }

  if (!samples.length) throw new Error('The CSV file has no numeric data.');

  samples.sort((a, b) => a.t - b.t);

  // Time column: find the unit from the header, or from the step size.
  let scale = 1;
  if (timeCol >= 0) {
    const th = rawKey(rawHeaders[timeCol] || '');
    const diffs = [];
    for (let i = 1; i < samples.length; i++) {
      const d = samples[i].t - samples[i - 1].t;
      if (d > 0) diffs.push(d);
    }
    diffs.sort((a, b) => a - b);
    const med = diffs.length ? diffs[diffs.length >> 1] : 1;
    if (/(^|\W)(ms|msec|millis|milliseconds)(\W|$)/.test(th)) scale = 0.001;
    else if (/(^|\W)(s|sec|secs|seconds)(\W|$)/.test(th)) scale = 1;
    else if (med >= 5) scale = 0.001; // plain "Time" with a step of ~47 is milliseconds
  }
  const t0 = samples[0].t * scale;
  for (const s of samples) s.t = +((s.t * scale - t0).toFixed(3));

  // Finish column metadata: data range and decimals for unknown columns.
  const columns = cols.map(({ index, ...c }) => {
    const st = stats.get(c.key);
    const dataMin = st ? st.min : null;
    const dataMax = st ? st.max : null;
    let dec = c.dec;
    if (dec == null) {
      const span = st ? st.max - st.min : 1;
      const mag = st ? Math.max(Math.abs(st.min), Math.abs(st.max)) : 1;
      dec = mag < 2 ? 2 : span < 5 && mag < 20 ? 2 : mag < 20 ? 1 : span < 20 ? 1 : 0;
    }
    return { ...c, dec, dataMin, dataMax };
  });

  // Readable peaks for the log table.
  let peakRpm = 0;
  let peakBoost = -Infinity;
  let peakKnock = -Infinity;
  let hasBoost = false;
  let hasKnock = false;
  for (const s of samples) {
    if (Number.isFinite(s.rpm) && s.rpm > peakRpm) peakRpm = s.rpm;
    if (Number.isFinite(s.boost)) { hasBoost = true; if (s.boost > peakBoost) peakBoost = s.boost; }
    const k = Number.isFinite(s.knock) ? s.knock : s.knock_str;
    if (Number.isFinite(k)) { hasKnock = true; if (k > peakKnock) peakKnock = k; }
  }

  const baseName = String(fileName).replace(/\.[^.]+$/, '') || 'Imported log';
  return {
    id: 'csv-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
    name: baseName,
    started: 'imported',
    imported: true,
    samples,
    columns,
    t0: 0,
    peaks: {
      rpm: peakRpm || null,
      boost: hasBoost ? peakBoost : null,
      knock: hasKnock ? peakKnock : null,
    },
  };
}

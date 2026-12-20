// Shared ROM store: definitions, loaded ROM bytes, table layouts and edits.
// The Map Editor and the ROM & Definitions tab both read and write this store.
import { clamp, storageGet, storageSet, readFileText, download } from './util.js';

const DEFS_KEY = 'romdefs.v1';
const ACTIVE_KEY = 'romdefs.active.v1';
const LAYOUT_KEY = 'romlayout.v1';
export const MAX_DIM = 64;

// The sample definition supplied with Nissanity (Nissan Sentra 8U92A, SH7055).
const SEED_XML = `<roms>
  <rom base="NISSAN_01">
    <romid>
      <xmlid>8U92A</xmlid>
      <hwid>5X61BECCNA</hwid>
      <internalidaddress>7dca</internalidaddress>
      <internalidstring>8U92A</internalidstring>
      <ecuid>8U92A</ecuid>
      <year>04</year>
      <market>CAN</market>
      <make>Nissan</make>
      <model>Sentra</model>
      <submodel>Base</submodel>
      <transmission>MT</transmission>
      <memmodel>SH7055</memmodel>
      <flashmethod>nisprog</flashmethod>
      <filesize>512kb</filesize>
    </romid>

    <table name="Timing1" storageaddress="0x6611">
      <table type="X Axis" storageaddress="0x8062" />
      <table type="Y Axis" storageaddress="0x8052" />
    </table>

    <table name="Timing Main Low Detonation" storageaddress="0x6711">
      <table type="X Axis" storageaddress="0x8062" />
      <table type="Y Axis" storageaddress="0x8052" />
    </table>

    <table name="Timing High Detonation" storageaddress="0x6811">
      <table type="X Axis" storageaddress="0x8062" />
      <table type="Y Axis" storageaddress="0x8052" />
    </table>

    <table name="Fuel Compensation" storageaddress="0x6aD1">
      <table type="X Axis" storageaddress="0x7f88" />
      <table type="Y Axis" storageaddress="0x7f44" />
    </table>

    <table name="Fuel Target" storageaddress="0x6ca1">
      <table type="X Axis" storageaddress="0x7e23" />
      <table type="Y Axis" storageaddress="0x7f2c" />
    </table>

    <table name="Intake Cam Timing (8x8)" storageaddress="0x6e11">
      <table type="X Axis" storageaddress="0x897a" />
      <table type="Y Axis" storageaddress="0x894e" />
    </table>

    <table name="Intake Cam Timing Cold (8x8)" storageaddress="0x6dd1">
      <table type="X Axis" storageaddress="0x896a" />
      <table type="Y Axis" storageaddress="0x8956" />
    </table>

    <table name="Rev Limit (Fuel Cut)" storageaddress="0x636A">
    </table>

    <table name="No Load Rev Limit (Fuel Cut)" storageaddress="0x636E">
    </table>

    <table name="MAF" storageaddress="0x8b36">
    </table>

    <table name="Idle Target" storageaddress="0x854c">
    </table>

    <table name="Fuel Injection Multiplier" storageaddress="0x6310">
    </table>

    <table name="Throttle Open" storageaddress="0x9888">
      <table type="X Axis" storageaddress="0x9b5c" />
      <table type="Y Axis" storageaddress="0x9acc" />
    </table>

    <table name="Throttle ? A" storageaddress="0x71dc">
      <table type="X Axis" storageaddress="0x8ac2" />
      <table type="Y Axis" storageaddress="0x8ae2" />
    </table>

    <table name="Throttle ? B" storageaddress="0x73dc">
      <table type="X Axis" storageaddress="0x8ac2" />
      <table type="Y Axis" storageaddress="0x8ae2" />
    </table>

    <checksum type="std" start="0" end="0x7FFFF" sumloc="0x6508" xorloc="0x6500" />
  </rom>
</roms>`;

/* ---------- byte readers ---------- */

export const TYPES = {
  u8: {
    bytes: 1, min: 0, max: 255,
    read: (b, a) => b[a],
    write: (b, a, v) => { b[a] = v & 0xff; },
  },
  i8: {
    bytes: 1, min: -128, max: 127,
    read: (b, a) => (b[a] << 24) >> 24,
    write: (b, a, v) => { b[a] = v & 0xff; },
  },
  u16be: {
    bytes: 2, min: 0, max: 65535,
    read: (b, a) => ((b[a] << 8) | b[a + 1]) >>> 0,
    write: (b, a, v) => { b[a] = (v >> 8) & 0xff; b[a + 1] = v & 0xff; },
  },
  u16le: {
    bytes: 2, min: 0, max: 65535,
    read: (b, a) => ((b[a + 1] << 8) | b[a]) >>> 0,
    write: (b, a, v) => { b[a] = v & 0xff; b[a + 1] = (v >> 8) & 0xff; },
  },
  i16be: {
    bytes: 2, min: -32768, max: 32767,
    read: (b, a) => {
      const v = (b[a] << 8) | b[a + 1];
      return v & 0x8000 ? v - 0x10000 : v;
    },
    write: (b, a, v) => { b[a] = (v >> 8) & 0xff; b[a + 1] = v & 0xff; },
  },
  u32be: {
    bytes: 4,
    read: (b, a) => ((((b[a] << 24) >>> 0) | (b[a + 1] << 16) | (b[a + 2] << 8) | b[a + 3]) >>> 0),
  },
  u32le: {
    bytes: 4,
    read: (b, a) => ((((b[a + 3] << 24) >>> 0) | (b[a + 2] << 16) | (b[a + 1] << 8) | b[a]) >>> 0),
  },
};

export const VALUE_TYPE_OPTIONS = [
  ['u8', '8-bit unsigned'],
  ['i8', '8-bit signed'],
  ['u16be', '16-bit big-endian'],
  ['u16le', '16-bit little-endian'],
  ['i16be', '16-bit signed BE'],
];

export const AXIS_TYPE_OPTIONS = [
  ['u16be', '16-bit big-endian'],
  ['u16le', '16-bit little-endian'],
  ['u8', '8-bit'],
  ['u32be', '32-bit big-endian'],
  ['u32le', '32-bit little-endian'],
];

export const ROMID_FIELDS = [
  ['xmlid', 'XML ID'],
  ['ecuid', 'ECU ID'],
  ['hwid', 'Hardware ID'],
  ['internalidstring', 'Internal ID'],
  ['internalidaddress', 'Internal ID addr'],
  ['year', 'Year'],
  ['market', 'Market'],
  ['make', 'Make'],
  ['model', 'Model'],
  ['submodel', 'Submodel'],
  ['transmission', 'Transmission'],
  ['memmodel', 'Memory'],
  ['flashmethod', 'Flash'],
  ['filesize', 'File size'],
];

/* ---------- state ---------- */

const state = {
  defs: [],          // parsed definitions: { id, xml, name, xmlid, romid, tables, checksum, fileSizeBytes }
  activeDefId: null,
  layouts: {},       // defId -> table index -> layout override
  rom: null,         // { name, bytes: Uint8Array, original: Uint8Array }
  romUndo: [],       // edits: { defId, tableIdx, patches: [{ addr, before, after }] }
  romRedo: [],
};

const listeners = new Set();

export function subscribe(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function emit() {
  for (const cb of [...listeners]) cb();
}

/* ---------- small helpers ---------- */

const newId = () => 'romdef_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export const hex = (v) => '0x' + (Number(v) >>> 0).toString(16).toUpperCase();

function baseName(fileName) {
  return String(fileName || 'Definition').replace(/\.[^.]+$/, '') || 'Definition';
}

export function formatBytes(n) {
  if (!Number.isFinite(n)) return '--';
  if (n >= 1048576) return (n / 1048576).toFixed(n % 1048576 ? 1 : 0) + ' MB';
  if (n >= 1024) return Math.round(n / 1024) + ' KB';
  return n + ' B';
}

export function fmtValue(v, d) {
  return Number.isFinite(v) ? v.toFixed(d) : '--';
}

function fmtAxis(v) {
  return String(Math.round(v * 100) / 100);
}

export function axisText(v, i) {
  return Number.isFinite(v) ? fmtAxis(v) : '#' + (i + 1);
}

export function decimalsOf(layout) {
  return Number.isInteger(layout.scale) && Number.isInteger(layout.offset) ? 0 : 2;
}

function parseAddress(value) {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (/^0x[0-9a-f]+$/i.test(s)) return parseInt(s.slice(2), 16);
  if (/^[0-9a-f]+h$/i.test(s)) return parseInt(s.slice(0, -1), 16);
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  if (/^[0-9a-f]+$/i.test(s)) return parseInt(s, 16);
  return null;
}

function parseSize(value) {
  if (value == null) return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*([km])?i?b?\s*$/i.exec(String(value));
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] || '').toLowerCase();
  if (unit === 'k') return Math.round(n * 1024);
  if (unit === 'm') return Math.round(n * 1024 * 1024);
  return Math.round(n);
}

/* ---------- definition parsing ---------- */

function parseRom(romEl) {
  const romid = {};
  let checksum = null;
  const tables = [];

  for (const child of Array.from(romEl.children)) {
    const tag = child.tagName.toLowerCase();
    if (tag === 'romid') {
      for (const field of Array.from(child.children)) {
        romid[field.tagName.toLowerCase()] = field.textContent.trim();
      }
    } else if (tag === 'checksum') {
      checksum = {};
      for (const attr of Array.from(child.attributes)) checksum[attr.name] = attr.value;
    } else if (tag === 'table') {
      const name = child.getAttribute('name');
      const address = parseAddress(child.getAttribute('storageaddress'));
      if (!name && address == null) continue;
      const axes = {};
      for (const sub of Array.from(child.children)) {
        if (sub.tagName.toLowerCase() !== 'table') continue;
        const type = (sub.getAttribute('type') || '').toUpperCase();
        const addr = parseAddress(sub.getAttribute('storageaddress'));
        if (type.startsWith('X')) axes.X = addr;
        else if (type.startsWith('Y')) axes.Y = addr;
      }
      tables.push({ name: name || `Table ${tables.length + 1}`, address, axes });
    }
  }

  if (!tables.length) throw new Error('The definition has no tables.');

  return {
    name: romid.xmlid || '',
    xmlid: romid.xmlid || '',
    romid,
    tables,
    checksum,
    fileSizeBytes: parseSize(romid.filesize),
    xml: new XMLSerializer().serializeToString(romEl),
  };
}

// Returns one parsed definition for each <rom> in the XML text. Throws on bad XML.
export function parseDefinitionXml(text) {
  if (typeof DOMParser === 'undefined') throw new Error('This browser cannot read XML.');
  const doc = new DOMParser().parseFromString(String(text), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('The file is not valid XML.');
  const roms = Array.from(doc.querySelectorAll('rom'));
  if (!roms.length) throw new Error('The file has no <rom> section.');
  return roms.map(parseRom);
}

/* ---------- layout (shape) per table ---------- */

export function getDefs() {
  return state.defs;
}

export function getActiveDefId() {
  return state.activeDefId;
}

export function activeDef() {
  return state.defs.find((d) => d.id === state.activeDefId) || null;
}

export function nextTableAddress(def, idx) {
  const cur = def.tables[idx];
  if (!cur || cur.address == null) return null;
  let next = null;
  for (const t of def.tables) {
    if (t.address != null && t.address > cur.address && (next == null || t.address < next)) next = t.address;
  }
  return next;
}

export function defaultLayout(def, idx) {
  const table = def.tables[idx];
  let cols = 16;
  let rows = 16;
  if (table) {
    const hint = /\((\d+)\s*[x×]\s*(\d+)\)/.exec(table.name || '');
    if (hint) {
      cols = clamp(parseInt(hint[1], 10) || 16, 1, MAX_DIM);
      rows = clamp(parseInt(hint[2], 10) || 16, 1, MAX_DIM);
    } else if (table.axes.X != null && table.axes.Y != null && table.address != null) {
      const next = nextTableAddress(def, idx);
      if (next != null) {
        const avail = next - table.address;
        if (avail > 0) rows = clamp(Math.floor(avail / cols), 1, MAX_DIM);
      }
    }
  }
  return { cols, rows, type: 'u8', axisType: 'u16be', scale: 1, offset: 0 };
}

export function layoutOf(def, idx) {
  const base = defaultLayout(def, idx);
  const saved = state.layouts[def.id] && state.layouts[def.id][idx];
  if (!saved || typeof saved !== 'object') return base;
  const out = { ...base };
  if (Number.isFinite(saved.cols)) out.cols = clamp(Math.round(saved.cols), 1, MAX_DIM);
  if (Number.isFinite(saved.rows)) out.rows = clamp(Math.round(saved.rows), 1, MAX_DIM);
  if (typeof saved.type === 'string' && TYPES[saved.type] && saved.type !== 'u32be' && saved.type !== 'u32le') out.type = saved.type;
  if (typeof saved.axisType === 'string' && TYPES[saved.axisType]) out.axisType = saved.axisType;
  if (Number.isFinite(saved.scale)) out.scale = saved.scale;
  if (Number.isFinite(saved.offset)) out.offset = saved.offset;
  return out;
}

export function hasLayoutOverride(def, idx) {
  return !!(state.layouts[def.id] && state.layouts[def.id][idx]);
}

export function saveLayout(def, idx, layout) {
  if (!state.layouts[def.id]) state.layouts[def.id] = {};
  state.layouts[def.id][idx] = layout;
  storageSet(LAYOUT_KEY, state.layouts);
  emit();
}

export function clearLayout(def, idx) {
  if (state.layouts[def.id]) {
    delete state.layouts[def.id][idx];
    if (!Object.keys(state.layouts[def.id]).length) delete state.layouts[def.id];
  }
  storageSet(LAYOUT_KEY, state.layouts);
  emit();
}

/* ---------- table reading ---------- */

function readAxis(base, count, type, bytes) {
  const t = TYPES[type] || TYPES.u16be;
  const out = [];
  for (let i = 0; i < count; i++) {
    if (base == null) { out.push(NaN); continue; }
    const addr = base + i * t.bytes;
    out.push(addr >= 0 && addr + t.bytes <= bytes.length ? t.read(bytes, addr) : NaN);
  }
  return out;
}

export function readTable(def, idx, layout, bytes) {
  const table = def.tables[idx];
  const vt = TYPES[layout.type] || TYPES.u8;
  const { cols, rows } = layout;
  const values = [];
  const raws = [];
  let lo = Infinity;
  let hi = -Infinity;
  let pastEnd = false;

  for (let r = 0; r < rows; r++) {
    const vRow = [];
    const rRow = [];
    for (let c = 0; c < cols; c++) {
      const addr = table.address == null ? NaN : table.address + (r * cols + c) * vt.bytes;
      if (!Number.isFinite(addr) || addr < 0 || addr + vt.bytes > bytes.length) {
        vRow.push(NaN);
        rRow.push(NaN);
        pastEnd = true;
        continue;
      }
      const raw = vt.read(bytes, addr);
      const value = raw * layout.scale + layout.offset;
      rRow.push(raw);
      vRow.push(value);
      if (value < lo) lo = value;
      if (value > hi) hi = value;
    }
    values.push(vRow);
    raws.push(rRow);
  }

  return {
    values,
    raws,
    xAxis: readAxis(table.axes.X, cols, layout.axisType, bytes),
    yAxis: readAxis(table.axes.Y, rows, layout.axisType, bytes),
    cols,
    rows,
    lo: Number.isFinite(lo) ? lo : 0,
    hi: Number.isFinite(hi) ? hi : 1,
    pastEnd,
    usedBytes: rows * cols * vt.bytes,
  };
}

/* ---------- ROM bytes ---------- */

export function getRom() {
  return state.rom;
}

export function changedByteCount(rom) {
  if (!rom || !rom.original) return 0;
  let n = 0;
  for (let i = 0; i < rom.bytes.length; i++) if (rom.bytes[i] !== rom.original[i]) n++;
  return n;
}

export function canUndo() {
  return state.romUndo.length > 0;
}

export function canRedo() {
  return state.romRedo.length > 0;
}

function pushHistory(entry) {
  state.romUndo.push(entry);
  if (state.romUndo.length > 500) state.romUndo.shift();
  state.romRedo = [];
}

// Writes a list of { r, c, value } edits into the ROM bytes at the table.
// Returns { changed, error }. Emits a change event when bytes changed.
export function applyChanges(def, idx, layout, changes) {
  const rom = state.rom;
  if (!rom || !def) return { changed: 0, error: 'Load a ROM file first.' };
  const table = def.tables[idx];
  if (!table || table.address == null) return { changed: 0, error: 'This table has no address.' };
  const vt = TYPES[layout.type] || TYPES.u8;
  if (!Number.isFinite(layout.scale) || layout.scale === 0) {
    return { changed: 0, error: 'The scale cannot be 0 when you edit a value.' };
  }
  const bytes = rom.bytes;
  const patches = [];
  let error = null;
  for (const ch of changes) {
    if (!Number.isFinite(ch.value)) continue;
    const addr = table.address + (ch.r * layout.cols + ch.c) * vt.bytes;
    if (!Number.isFinite(addr) || addr < 0 || addr + vt.bytes > bytes.length) {
      error = 'That cell is outside the ROM file.';
      continue;
    }
    const raw = Math.round((ch.value - layout.offset) / layout.scale);
    if (raw < vt.min || raw > vt.max) {
      const lo = fmtValue(vt.min * layout.scale + layout.offset, 2);
      const hi = fmtValue(vt.max * layout.scale + layout.offset, 2);
      error = `Value ${ch.value} is outside the range for ${layout.type}: ${lo} to ${hi}.`;
      continue;
    }
    if (vt.read(bytes, addr) === raw) continue;
    const before = bytes.slice(addr, addr + vt.bytes);
    vt.write(bytes, addr, raw);
    const after = bytes.slice(addr, addr + vt.bytes);
    patches.push({ addr, before, after });
  }
  if (patches.length) {
    pushHistory({ defId: def.id, tableIdx: idx, patches });
    emit();
  }
  return { changed: patches.length, error };
}

export function setCellValue(def, idx, layout, r, c, value) {
  return applyChanges(def, idx, layout, [{ r, c, value }]);
}

// Restores the table cells to the bytes of the loaded file.
export function resetTable(def, idx, layout) {
  const rom = state.rom;
  if (!rom || !rom.original) return { changed: 0, error: 'Load a ROM file first.' };
  const table = def.tables[idx];
  if (!table || table.address == null) return { changed: 0, error: 'This table has no address.' };
  const vt = TYPES[layout.type] || TYPES.u8;
  const bytes = rom.bytes;
  const orig = rom.original;
  const patches = [];
  for (let r = 0; r < layout.rows; r++) {
    for (let c = 0; c < layout.cols; c++) {
      const addr = table.address + (r * layout.cols + c) * vt.bytes;
      if (addr < 0 || addr + vt.bytes > bytes.length || addr + vt.bytes > orig.length) continue;
      let same = true;
      for (let k = 0; k < vt.bytes; k++) if (bytes[addr + k] !== orig[addr + k]) { same = false; break; }
      if (same) continue;
      const before = bytes.slice(addr, addr + vt.bytes);
      for (let k = 0; k < vt.bytes; k++) bytes[addr + k] = orig[addr + k];
      const after = bytes.slice(addr, addr + vt.bytes);
      patches.push({ addr, before, after });
    }
  }
  if (patches.length) {
    pushHistory({ defId: def.id, tableIdx: idx, patches });
    emit();
  }
  return { changed: patches.length, error: null };
}

function applyHistory(entry, direction) {
  const rom = state.rom;
  if (!rom) return;
  const bytes = rom.bytes;
  for (const p of entry.patches) {
    const src = direction === 'undo' ? p.before : p.after;
    for (let i = 0; i < src.length; i++) {
      if (p.addr + i < bytes.length) bytes[p.addr + i] = src[i];
    }
  }
}

export function undoEdit() {
  const entry = state.romUndo.pop();
  if (!entry) return false;
  applyHistory(entry, 'undo');
  state.romRedo.push(entry);
  emit();
  return true;
}

export function redoEdit() {
  const entry = state.romRedo.pop();
  if (!entry) return false;
  applyHistory(entry, 'redo');
  state.romUndo.push(entry);
  emit();
  return true;
}

export function revertRom() {
  const rom = state.rom;
  if (!rom || !rom.original) return false;
  rom.bytes.set(rom.original);
  state.romUndo = [];
  state.romRedo = [];
  emit();
  return true;
}

export function saveRom() {
  const rom = state.rom;
  if (!rom) return null;
  const base = rom.name.replace(/\.[^.]+$/, '') || 'rom';
  const name = base + '-edited.bin';
  download(name, rom.bytes, 'application/octet-stream');
  return name;
}

/* ---------- definitions and ROM file ---------- */

function persistDefs() {
  storageSet(DEFS_KEY, state.defs.map((d) => ({ id: d.id, xml: d.xml })));
}

function uniqueName(base) {
  let name = base;
  let n = 2;
  while (state.defs.some((d) => d.name === name)) name = `${base} (${n++})`;
  return name;
}

export async function addDefinitionFile(file) {
  const text = await readFileText(file);
  const parsedList = parseDefinitionXml(text);
  if (!parsedList.length) throw new Error('The file has no definitions.');
  let added = 0;
  let updated = 0;
  let firstId = null;
  for (const p of parsedList) {
    const existing = p.xmlid ? state.defs.find((d) => d.xmlid === p.xmlid) : null;
    if (existing) {
      Object.assign(existing, p, { id: existing.id });
      if (state.layouts[existing.id]) {
        delete state.layouts[existing.id];
        storageSet(LAYOUT_KEY, state.layouts);
      }
      firstId = firstId || existing.id;
      updated++;
    } else {
      const id = newId();
      const name = p.name || uniqueName(baseName(file.name));
      state.defs.push({ ...p, name, id });
      firstId = firstId || id;
      added++;
    }
  }
  if (firstId) {
    state.activeDefId = firstId;
    storageSet(ACTIVE_KEY, firstId);
  }
  persistDefs();
  emit();
  const parts = [];
  if (added) parts.push(`${added} added`);
  if (updated) parts.push(`${updated} updated`);
  return `Definition file loaded: ${parts.join(', ')}.`;
}

export async function loadRomFile(file) {
  const buf = await file.arrayBuffer();
  if (!buf || !buf.byteLength) throw new Error('The ROM file is empty.');
  if (state.rom && state.romUndo.length && !window.confirm('The loaded ROM has unsaved edits. Load the new file and drop them?')) {
    return { cancelled: true };
  }
  const bytes = new Uint8Array(buf);
  state.rom = { name: file.name, bytes, original: bytes.slice() };
  state.romUndo = [];
  state.romRedo = [];
  emit();
  const def = activeDef();
  const expect = def ? def.fileSizeBytes : null;
  const size = formatBytes(buf.byteLength);
  const msg = expect && expect !== buf.byteLength
    ? `Loaded ${file.name} (${size}). ${def.name} expects ${formatBytes(expect)}.`
    : `Loaded ${file.name} (${size}).`;
  return { message: msg, warn: !!(expect && expect !== buf.byteLength) };
}

export function selectDef(id) {
  if (id === state.activeDefId) return;
  if (!state.defs.some((d) => d.id === id)) return;
  state.activeDefId = id;
  storageSet(ACTIVE_KEY, id);
  emit();
}

export function removeDef(id) {
  const def = state.defs.find((d) => d.id === id);
  if (!def) return false;
  if (!window.confirm(`Remove definition "${def.name || 'Definition'}" from Nissanity?`)) return false;
  state.defs = state.defs.filter((d) => d.id !== id);
  delete state.layouts[id];
  storageSet(LAYOUT_KEY, state.layouts);
  if (state.activeDefId === id) {
    state.activeDefId = state.defs.length ? state.defs[0].id : null;
    storageSet(ACTIVE_KEY, state.activeDefId);
  }
  persistDefs();
  emit();
  return true;
}

/* ---------- init ---------- */

export function initStore() {
  state.defs = [];
  state.layouts = {};
  state.rom = null;
  state.romUndo = [];
  state.romRedo = [];

  const savedLayouts = storageGet(LAYOUT_KEY, {});
  if (savedLayouts && typeof savedLayouts === 'object' && !Array.isArray(savedLayouts)) state.layouts = savedLayouts;

  const stored = storageGet(DEFS_KEY, null);
  if (Array.isArray(stored)) {
    for (const entry of stored) {
      if (!entry || typeof entry.xml !== 'string') continue;
      try {
        const p = parseDefinitionXml(entry.xml)[0];
        state.defs.push({ ...p, id: typeof entry.id === 'string' && entry.id ? entry.id : newId() });
      } catch {
        // Skip a stored definition that no longer parses.
      }
    }
  } else {
    // First run: keep the sample 8U92A definition in the list.
    try {
      const p = parseDefinitionXml(SEED_XML)[0];
      state.defs.push({ ...p, id: 'romdef_8u92a' });
      persistDefs();
    } catch {
      // The seed is static text, so this should never happen.
    }
  }

  const savedActive = storageGet(ACTIVE_KEY, null);
  state.activeDefId = state.defs.some((d) => d.id === savedActive)
    ? savedActive
    : (state.defs[0] ? state.defs[0].id : null);
}

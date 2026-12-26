// Map Editor: shows tables from the loaded ROM file through the active XML definition.
// Every edit writes real bytes into the shared ROM store (same bytes as the ROM & Definitions tab).
import { clamp, fmt, roundTo, download, heatColor, escapeHtml } from './util.js';
import {
  TYPES, MAX_DIM, hex, axisText, decimalsOf, fmtValue,
  getDefs, activeDef, getActiveDefId, getRom, changedByteCount,
  layoutOf, readTable, nextTableAddress, applyChanges, resetTable,
  undoEdit, redoEdit, canUndo, canRedo, loadRomFile, subscribe as subscribeStore,
} from './romstore.js';

const state = {
  tableIdx: 0,
  sel: { r: 0, c: 0 },
  editing: false,
  msg: null,
};

let root = null;
let wrap = null;
const els = {};

function tableAddressOk(def, idx, rom) {
  const table = def.tables[idx];
  if (!table) return false;
  return table.address != null && table.address < rom.bytes.length;
}

function clampState() {
  const def = activeDef();
  if (!def || !def.tables.length) { state.tableIdx = 0; state.sel = { r: 0, c: 0 }; return; }
  state.tableIdx = clamp(state.tableIdx, 0, def.tables.length - 1);
  const layout = layoutOf(def, state.tableIdx);
  state.sel.r = clamp(state.sel.r, 0, layout.rows - 1);
  state.sel.c = clamp(state.sel.c, 0, layout.cols - 1);
}

function currentView() {
  const def = activeDef();
  const rom = getRom();
  if (!def || !rom) return null;
  const idx = state.tableIdx;
  const table = def.tables[idx];
  if (!table || !tableAddressOk(def, idx, rom)) return null;
  const layout = layoutOf(def, idx);
  const data = readTable(def, idx, layout, rom.bytes);
  return { def, rom, idx, table, layout, data };
}

function setMsg(text, kind = 'info') {
  state.msg = text ? { text, kind } : null;
  renderMsg();
}

function renderMsg() {
  if (!els.msg) return;
  els.msg.textContent = state.msg ? state.msg.text : '';
  els.msg.className = 'rom-msg' + (state.msg ? ' ' + state.msg.kind : '');
}

/* ---------- rendering ---------- */

function renderSidebar() {
  const def = activeDef();
  els.defName.textContent = def ? (def.name || 'Definition') : 'No definition';
  if (!def) {
    els.mapList.innerHTML = '<div class="empty">No definition yet.<br>Add one on the ROM &amp; Definitions tab.</div>';
    return;
  }
  els.mapList.innerHTML = def.tables.map((t, i) => {
    const l = layoutOf(def, i);
    const meta = `${l.cols} × ${l.rows} · ${t.address != null ? hex(t.address) : 'no address'}`;
    return `
      <button class="map-item${i === state.tableIdx ? ' active' : ''}" data-map="${i}">
        <span class="mi-name">${escapeHtml(t.name)}</span>
        <span class="mi-meta">${escapeHtml(meta)}</span>
      </button>`;
  }).join('');
}

function renderToolbar() {
  const u = canUndo();
  const r = canRedo();
  const hasRom = !!getRom();
  els.toolbar.innerHTML = `
    <button class="btn" data-action="undo" ${u ? '' : 'disabled'} title="Undo the last edit">↶ Undo</button>
    <button class="btn" data-action="redo" ${r ? '' : 'disabled'} title="Redo the last undone edit">↷ Redo</button>
    <span class="tool-sep"></span>
    <button class="btn" data-action="minus" ${hasRom ? '' : 'disabled'} title="Lower every cell by 5%">−5%</button>
    <button class="btn" data-action="plus" ${hasRom ? '' : 'disabled'} title="Raise every cell by 5%">+5%</button>
    <button class="btn" data-action="smooth" ${hasRom ? '' : 'disabled'} title="Blend each cell with its neighbours">Smooth</button>
    <button class="btn" data-action="reset" ${hasRom ? '' : 'disabled'} title="Restore this table from the loaded ROM file">Reset</button>
    <span class="tool-sep"></span>
    <button class="btn" data-action="export-csv" ${hasRom ? '' : 'disabled'} title="Save this table as CSV">Export CSV</button>
    <button class="btn primary" data-action="load-rom" title="Load a ROM tune file (.bin)">Load ROM file</button>
  `;
}

function renderTable() {
  const def = activeDef();
  const rom = getRom();

  if (!def) {
    els.title.textContent = 'Map Editor';
    els.sub.textContent = 'No definition file.';
    wrap.innerHTML = '<div class="empty">Add an XML definition on the <b>ROM &amp; Definitions</b> tab to see its tables here.</div>';
    els.footLeft.textContent = '';
    els.footRight.textContent = '';
    return;
  }

  const idx = state.tableIdx;
  const table = def.tables[idx];
  if (!table) {
    els.title.textContent = def.name || 'Map Editor';
    els.sub.textContent = '';
    wrap.innerHTML = '<div class="empty">Select a table.</div>';
    els.footLeft.textContent = '';
    els.footRight.textContent = '';
    return;
  }

  const layout = layoutOf(def, idx);

  if (!rom) {
    els.title.textContent = table.name;
    els.sub.textContent = `${def.name} · no ROM file loaded`;
    wrap.innerHTML = `<div class="empty">Load a ROM tune file to show and edit the real table bytes for <b>${escapeHtml(table.name)}</b>.<div class="empty-actions"><button class="btn primary" data-action="load-rom">Load ROM file</button></div></div>`;
    els.footLeft.textContent = '';
    els.footRight.textContent = '';
    return;
  }

  els.title.textContent = table.name;
  els.sub.textContent = `${def.name} · ${rom.name}${table.address != null ? ' · ' + hex(table.address) : ''} · ${layout.cols} × ${layout.rows}`;

  if (!tableAddressOk(def, idx, rom)) {
    wrap.innerHTML = `<div class="empty">Table address ${table.address != null ? '<b>' + hex(table.address) + '</b>' : 'is missing and'} is outside <b>${escapeHtml(rom.name)}</b> (${fmtValue(rom.bytes.length, 0)} bytes).<br>Check the table in the definition, or load the correct ROM file.</div>`;
    els.footLeft.textContent = 'No data to show for this table.';
    els.footRight.textContent = '';
    return;
  }

  const data = readTable(def, idx, layout, rom.bytes);
  const { cols, rows } = layout;
  const decimals = decimalsOf(layout);
  const vt = TYPES[layout.type] || TYPES.u8;
  const { r: selR, c: selC } = state.sel;
  const sl = wrap.scrollLeft;
  const st = wrap.scrollTop;
  const span = data.hi - data.lo;

  let html = '<table class="map-table"><thead><tr><th class="corner">Y \\ X</th>';
  for (let c = 0; c < cols; c++) html += `<th class="axis-x">${escapeHtml(axisText(data.xAxis[c], c))}</th>`;
  html += '</tr></thead><tbody>';

  for (let r = 0; r < rows; r++) {
    html += `<tr><th class="axis-y">${escapeHtml(axisText(data.yAxis[r], r))}</th>`;
    for (let c = 0; c < cols; c++) {
      const v = data.values[r][c];
      const raw = data.raws[r][c];
      const addr = table.address + (r * cols + c) * vt.bytes;
      const addrOk = Number.isFinite(raw);
      let changed = false;
      if (rom.original && addrOk) {
        for (let k = 0; k < vt.bytes; k++) {
          if (rom.bytes[addr + k] !== rom.original[addr + k]) { changed = true; break; }
        }
      }
      let style = 'background:rgba(10,26,52,0.7);color:#5c7fae';
      if (Number.isFinite(v)) {
        const t = span > 1e-9 ? (v - data.lo) / span : 0.5;
        const h = heatColor(t);
        style = `background:${h.rgb};color:${h.text}`;
      }
      const tip = `Row ${r + 1}, Col ${c + 1}${addrOk ? ' · ' + hex(addr) : ''} → ${fmtValue(v, decimals)}${addrOk ? ` (raw ${raw})` : ''}${changed ? ' · edited' : ''}`;
      const selected = r === selR && c === selC;
      html += `<td class="cell${selected ? ' selected' : ''}${changed ? ' edited' : ''}" data-r="${r}" data-c="${c}" style="${style}" title="${escapeHtml(tip)}">${fmtValue(v, decimals)}</td>`;
    }
    html += '</tr>';
  }
  html += '</tbody></table>';

  wrap.innerHTML = html;
  wrap.scrollLeft = sl;
  wrap.scrollTop = st;

  const next = nextTableAddress(def, idx);
  const space = next != null ? next - table.address : null;
  els.footLeft.textContent = data.pastEnd
    ? 'Some values are outside the ROM file and show --. Reduce the size or check the address on the ROM tab.'
    : 'Arrow keys move · Enter or type to edit · double click to edit · edits write to the ROM bytes';
  const changed = changedByteCount(rom);
  els.footRight.textContent = `${data.usedBytes} bytes${space != null ? ` of ${space} to next table` : ''}${changed ? ` · ${changed} byte${changed === 1 ? '' : 's'} edited in ROM` : ''}`;
}

function renderInfo() {
  const view = currentView();
  if (!view) {
    els.info.innerHTML = `
      <div class="panel-head"><h3 data-i18n="maps.cellInspector">Cell inspector</h3></div>
      <div class="side-note" data-i18n="maps.inspectorEmpty">Load a ROM file and select a table to see the cell values and their addresses.</div>`;
    return;
  }

  const { def, table, layout, data } = view;
  const { cols, rows } = layout;
  const { r, c } = state.sel;
  const vt = TYPES[layout.type] || TYPES.u8;
  const decimals = decimalsOf(layout);
  const value = data.values[r] ? data.values[r][c] : NaN;
  const raw = data.raws[r] ? data.raws[r][c] : NaN;
  const addr = table.address + (r * cols + c) * vt.bytes;
  const addrOk = Number.isFinite(addr) && addr + vt.bytes <= view.rom.bytes.length;
  const next = nextTableAddress(def, view.idx);
  const space = next != null ? next - table.address : null;
  const span = data.hi - data.lo;
  const t = Number.isFinite(value) && span > 1e-9 ? (value - data.lo) / span : 0.5;
  const h = Number.isFinite(value) ? heatColor(t) : null;
  const swatchStyle = h
    ? `flex:1;background:${h.rgb};color:${h.text}`
    : 'flex:1;background:rgba(10,26,52,0.7);color:#5c7fae';
  const minVal = vt.min * layout.scale + layout.offset;
  const maxVal = vt.max * layout.scale + layout.offset;
  const step = decimals ? (Math.abs(layout.scale) || 0.1) : 1;

  els.info.innerHTML = `
    <div class="panel-head"><h3 data-i18n="maps.cellInspector">Cell inspector</h3></div>
    <div class="inspector-grid">
      <div class="stat"><span class="k">Row</span><b>${r + 1} / ${rows}</b></div>
      <div class="stat"><span class="k">Column</span><b>${c + 1} / ${cols}</b></div>
      <div class="stat"><span class="k">Address</span><b>${addrOk ? hex(addr) : '<i>outside ROM</i>'}</b></div>
      <div class="stat"><span class="k">Raw value</span><b>${Number.isFinite(raw) ? raw : '--'}</b></div>
    </div>
    <div class="inspector-grid">
      <div class="stat"><span class="k">X axis</span><b>${escapeHtml(axisText(data.xAxis[c], c))}</b></div>
      <div class="stat"><span class="k">Y axis</span><b>${escapeHtml(axisText(data.yAxis[r], r))}</b></div>
      <div class="stat"><span class="k">Table address</span><b>${hex(table.address)}</b></div>
      <div class="stat"><span class="k">Bytes used</span><b>${data.usedBytes}${space != null ? ` <i>/ ${space}</i>` : ''}</b></div>
    </div>
    <label class="field-label" for="cell-value-input">Cell value</label>
    <div class="value-row">
      <input id="cell-value-input" class="value-input" type="number" step="${step}" min="${minVal}" max="${maxVal}" value="${Number.isFinite(value) ? Number(value.toFixed(decimals)) : ''}"${addrOk ? '' : ' disabled'}>
      <span class="value-swatch" style="${swatchStyle}">${fmtValue(value, decimals)}</span>
    </div>
    <div class="legend-block">
      <div class="legend-labels"><span>${fmt(minVal, decimals)}</span><span>${fmt(maxVal, decimals)}</span></div>
      <div class="legend-bar"></div>
    </div>
    <div class="side-note" data-i18n="maps.inspectorNote">Type a new value and press Enter. The ROM bytes change at this cell. Use the ROM tab to change the table shape, value type, scale or offset.</div>
  `;

  const inp = els.info.querySelector('#cell-value-input');
  if (inp) {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
      e.stopPropagation();
    });
    inp.addEventListener('change', () => {
      const nv = parseFloat(String(inp.value).replace(',', '.'));
      if (Number.isFinite(nv)) setCell(state.sel.r, state.sel.c, nv);
      else renderAll();
    });
  }
}

function renderAll() {
  clampState();
  renderSidebar();
  renderToolbar();
  renderTable();
  renderInfo();
  renderMsg();
}

/* ---------- editing ---------- */

function focusTable() {
  if (wrap) wrap.focus({ preventScroll: true });
}

function setCell(r, c, value) {
  const view = currentView();
  if (!view) return;
  state.sel = { r, c };
  const res = setCellResult(view, [{ r, c, value }]);
  if (res.error) setMsg(res.error, 'error');
  else state.msg = null;
  refresh();
}

function setCellResult(view, changes) {
  return applyChanges(view.def, view.idx, view.layout, changes);
}

function refresh() {
  renderAll();
  focusTable();
}

function moveSel(dr, dc) {
  const view = currentView();
  if (!view) return;
  state.sel.r = clamp(state.sel.r + dr, 0, view.layout.rows - 1);
  state.sel.c = clamp(state.sel.c + dc, 0, view.layout.cols - 1);
  renderTable();
  renderInfo();
}

function startEdit(initialChar) {
  if (state.editing) return;
  const view = currentView();
  if (!view) return;
  const { r, c } = state.sel;
  const value = view.data.values[r] ? view.data.values[r][c] : NaN;
  const td = wrap.querySelector(`td[data-r="${r}"][data-c="${c}"]`);
  if (!td || !Number.isFinite(value)) return;
  const decimals = decimalsOf(view.layout);
  state.editing = true;
  td.innerHTML = `<input class="cell-input" type="text" inputmode="decimal" value="${initialChar ?? Number(value.toFixed(decimals))}" aria-label="Cell value">`;
  const inp = td.querySelector('input');
  inp.focus();
  if (!initialChar) inp.select();
  else inp.setSelectionRange(inp.value.length, inp.value.length);

  const finish = (raw, dr, dc) => {
    if (!state.editing) return;
    state.editing = false;
    const v = currentView();
    if (v) {
      const nv = parseFloat(String(raw).replace(',', '.'));
      const rr = state.sel.r;
      const cc = state.sel.c;
      if (Number.isFinite(nv)) {
        const res = setCellResult(v, [{ r: rr, c: cc, value: nv }]);
        if (res.error) setMsg(res.error, 'error');
        else state.msg = null;
      }
      state.sel.r = clamp(rr + dr, 0, v.layout.rows - 1);
      state.sel.c = clamp(cc + dc, 0, v.layout.cols - 1);
    }
    refresh();
  };

  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(inp.value, 1, 0); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      state.editing = false;
      renderTable();
      focusTable();
    } else if (e.key === 'Tab') { e.preventDefault(); finish(inp.value, 0, e.shiftKey ? -1 : 1); }
  });
  inp.addEventListener('blur', () => finish(inp.value, 0, 0));
}

/* ---------- map operations ---------- */

function quantize(value, vt, layout) {
  const lo = vt.min * layout.scale + layout.offset;
  const hi = vt.max * layout.scale + layout.offset;
  const clamped = clamp(value, Math.min(lo, hi), Math.max(lo, hi));
  const raw = Math.round((clamped - layout.offset) / layout.scale);
  const q = clamp(raw, vt.min, vt.max);
  return Math.round((q * layout.scale + layout.offset) * 1e6) / 1e6;
}

function allChanges(view, mapFn) {
  const { layout, data } = view;
  const vt = TYPES[layout.type] || TYPES.u8;
  const out = [];
  for (let r = 0; r < layout.rows; r++) {
    for (let c = 0; c < layout.cols; c++) {
      const v = data.values[r][c];
      if (!Number.isFinite(v)) continue;
      const nv = quantize(mapFn(v, r, c), vt, layout);
      out.push({ r, c, value: nv });
    }
  }
  return out;
}

function smoothMap(view) {
  const vals = view.data.values;
  const rows = view.layout.rows;
  const cols = view.layout.cols;
  return (v, r, c) => {
    if (r === 0 || c === 0 || r === rows - 1 || c === cols - 1 || !Number.isFinite(v)) return v;
    let sum = 0;
    let n = 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const x = vals[r + dr][c + dc];
        if (Number.isFinite(x)) { sum += x; n++; }
      }
    }
    return n ? (v + sum / n) / 2 : v;
  };
}

function runBulk(mapFn, okText) {
  const view = currentView();
  if (!view) return;
  const changes = allChanges(view, mapFn);
  const res = setCellResult(view, changes);
  if (res.error) setMsg(res.error, 'error');
  else if (res.changed) setMsg(okText.replace('{n}', res.changed), 'ok');
  else state.msg = null;
  refresh();
}

function exportCsv() {
  const view = currentView();
  if (!view) return;
  const { def, table, layout, data } = view;
  const decimals = decimalsOf(layout);
  const header = ['Y \\ X', ...data.xAxis.map((_, i) => axisText(data.xAxis[i], i))].join(',');
  const lines = data.values.map((row, r) => [
    axisText(data.yAxis[r], r),
    ...row.map((v) => (Number.isFinite(v) ? v.toFixed(decimals) : '')),
  ].join(','));
  const safe = String(table.name || 'table').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'table';
  download(`nissanity-${safe}.csv`, [header, ...lines].join('\n') + '\n', 'text/csv');
  setMsg(`Saved nissanity-${safe}.csv from the ${def.name} table.`, 'ok');
}

function applyAction(action) {
  if (action === 'undo') {
    if (undoEdit()) setMsg('Undid the last edit.', 'info');
    state.editing = false;
    refresh();
    return;
  }
  if (action === 'redo') {
    if (redoEdit()) setMsg('Redid the edit.', 'info');
    state.editing = false;
    refresh();
    return;
  }
  if (action === 'plus') { runBulk((v) => v * 1.05, 'Raised {n} cells by 5%.'); return; }
  if (action === 'minus') { runBulk((v) => v * 0.95, 'Lowered {n} cells by 5%.'); return; }
  if (action === 'smooth') {
    const view = currentView();
    if (!view) return;
    runBulk(smoothMap(view), 'Smoothed {n} cells.');
    return;
  }
  if (action === 'reset') {
    const view = currentView();
    if (!view) return;
    const res = resetTable(view.def, view.idx, view.layout);
    if (res.error) setMsg(res.error, 'error');
    else if (res.changed) setMsg(`Restored ${res.changed} cell${res.changed === 1 ? '' : 's'} from the loaded ROM file.`, 'ok');
    else setMsg('This table already matches the loaded ROM file.', 'info');
    refresh();
    return;
  }
  if (action === 'export-csv') { exportCsv(); return; }
  if (action === 'load-rom') { els.file.click(); }
}

/* ---------- mount ---------- */

export function mount(el) {
  root = el;

  root.innerHTML = `
    <div class="map-layout">
      <aside class="panel map-side">
        <div class="panel-head"><h3 data-i18n="maps.romTables">ROM tables</h3><span class="hint" id="map-def-name"></span></div>
        <div class="map-list" id="map-list"></div>
        <div class="side-note" data-i18n="maps.sideNote">Values come from the loaded ROM file. Edits change the ROM bytes and also show on the ROM &amp; Definitions tab.</div>
      </aside>
      <section class="panel map-center">
        <div class="map-head">
          <div><h2 id="map-title"></h2><p id="map-sub" class="hint"></p></div>
          <div class="toolbar" id="map-toolbar"></div>
        </div>
        <div class="rom-msg" id="map-msg" role="status"></div>
        <div class="table-wrap" tabindex="0" id="table-wrap"></div>
        <div class="table-foot">
          <span id="map-foot-left"></span>
          <span id="map-foot-right"></span>
        </div>
      </section>
      <aside class="panel map-info" id="map-info"></aside>
    </div>
    <input type="file" id="map-rom-file" accept=".bin,.rom,.ori,.hex,.srf,.mod" hidden>
  `;

  els.defName = root.querySelector('#map-def-name');
  els.mapList = root.querySelector('#map-list');
  els.toolbar = root.querySelector('#map-toolbar');
  els.title = root.querySelector('#map-title');
  els.sub = root.querySelector('#map-sub');
  els.msgEl = root.querySelector('#map-msg');
  els.msg = els.msgEl;
  els.info = root.querySelector('#map-info');
  els.footLeft = root.querySelector('#map-foot-left');
  els.footRight = root.querySelector('#map-foot-right');
  els.file = root.querySelector('#map-rom-file');
  wrap = root.querySelector('#table-wrap');

  root.addEventListener('click', (e) => {
    const mapBtn = e.target.closest('[data-map]');
    if (mapBtn) {
      if (state.editing) return;
      state.tableIdx = Number(mapBtn.dataset.map) || 0;
      state.sel = { r: 0, c: 0 };
      state.msg = null;
      renderAll();
      focusTable();
      return;
    }
    const actBtn = e.target.closest('[data-action]');
    if (actBtn) {
      if (!actBtn.disabled && !state.editing) applyAction(actBtn.dataset.action);
      return;
    }
    const cell = e.target.closest('td.cell');
    if (cell && !state.editing) {
      state.sel = { r: Number(cell.dataset.r), c: Number(cell.dataset.c) };
      renderTable();
      renderInfo();
      focusTable();
    }
  });

  root.addEventListener('dblclick', (e) => {
    const cell = e.target.closest('td.cell');
    if (!cell || state.editing) return;
    state.sel = { r: Number(cell.dataset.r), c: Number(cell.dataset.c) };
    renderTable();
    renderInfo();
    startEdit();
  });

  root.addEventListener('change', async (e) => {
    if (!e.target || e.target.id !== 'map-rom-file') return;
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const res = await loadRomFile(file);
      if (res && res.cancelled) return;
      state.sel = { r: 0, c: 0 };
      if (res && res.message) setMsg(res.message, res.warn ? 'warn' : 'ok');
    } catch (err) {
      setMsg('Could not load ROM: ' + (err && err.message ? err.message : err), 'error');
    }
  });

  wrap.addEventListener('keydown', (e) => {
    if (state.editing) return;
    const k = e.key;
    if (k === 'ArrowUp') { e.preventDefault(); moveSel(-1, 0); }
    else if (k === 'ArrowDown') { e.preventDefault(); moveSel(1, 0); }
    else if (k === 'ArrowLeft') { e.preventDefault(); moveSel(0, -1); }
    else if (k === 'ArrowRight') { e.preventDefault(); moveSel(0, 1); }
    else if (k === 'Enter' || k === 'F2') { e.preventDefault(); startEdit(); }
    else if (k === 'Tab') { e.preventDefault(); moveSel(0, e.shiftKey ? -1 : 1); }
    else if ((k >= '0' && k <= '9') || k === '-' || k === '.' || k === ',') {
      e.preventDefault();
      startEdit(k === ',' ? '.' : k);
    } else if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'Z')) {
      e.preventDefault();
      applyAction(e.shiftKey ? 'redo' : 'undo');
    } else if ((e.ctrlKey || e.metaKey) && (k === 'y' || k === 'Y')) {
      e.preventDefault();
      applyAction('redo');
    }
  });

  let lastDefId = getActiveDefId();
  subscribeStore(() => {
    if (getActiveDefId() !== lastDefId) {
      lastDefId = getActiveDefId();
      state.tableIdx = 0;
      state.sel = { r: 0, c: 0 };
      state.msg = null;
    }
    renderAll();
  });

  renderAll();
}

export function show() {
  if (!root) return;
  renderAll();
}

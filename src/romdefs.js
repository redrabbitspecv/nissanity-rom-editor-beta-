// ROM & Definitions: import XML definition files and view or edit a ROM tune file with them.
import { clamp, heatColor, escapeHtml } from './util.js';
import {
  TYPES, MAX_DIM, VALUE_TYPE_OPTIONS, AXIS_TYPE_OPTIONS, ROMID_FIELDS,
  hex, formatBytes, fmtValue, axisText, decimalsOf,
  getDefs, activeDef, getActiveDefId, getRom, changedByteCount,
  layoutOf, hasLayoutOverride, readTable, nextTableAddress,
  saveLayout, clearLayout, setCellValue, undoEdit, redoEdit, revertRom, saveRom,
  addDefinitionFile, loadRomFile, selectDef, removeDef, canUndo, canRedo,
  subscribe as subscribeStore,
} from './romstore.js';

const state = {
  activeTable: 0,
  sel: { r: 0, c: 0 },
  view: null,        // last rendered table data
  msg: null,         // { text, kind }
};

let root = null;
let editing = false;
const els = {};

/* ---------- active table helpers ---------- */

function activeTableDef() {
  const def = activeDef();
  if (!def) return null;
  const idx = state.activeTable;
  return def.tables[idx] || null;
}

function clampSel() {
  const def = activeDef();
  if (!def) { state.sel = { r: 0, c: 0 }; return; }
  if (!Number.isInteger(state.activeTable) || state.activeTable < 0 || state.activeTable >= def.tables.length) {
    state.activeTable = 0;
  }
  const layout = layoutOf(def, state.activeTable);
  state.sel.r = clamp(state.sel.r, 0, layout.rows - 1);
  state.sel.c = clamp(state.sel.c, 0, layout.cols - 1);
}

/* ---------- rendering ---------- */

function setMsg(text, kind = 'info') {
  state.msg = text ? { text, kind } : null;
  renderMsg();
}

function renderMsg() {
  if (!els.msg) return;
  els.msg.textContent = state.msg ? state.msg.text : '';
  els.msg.className = 'rom-msg' + (state.msg ? ' ' + state.msg.kind : '');
}

function renderDefs() {
  const defs = getDefs();
  const activeDefId = getActiveDefId();
  els.defCount.textContent = `${defs.length} file${defs.length === 1 ? '' : 's'}`;
  if (!defs.length) {
    els.defList.innerHTML = '<div class="empty">No definitions yet.<br>Add an XML definition file.</div>';
    return;
  }
  els.defList.innerHTML = defs.map((def) => {
    const info = [def.romid.make, def.romid.model, def.romid.memmodel].filter(Boolean).join(' · ');
    const n = def.tables.length;
    return `
      <div class="def-row">
        <button class="map-item def-item${def.id === activeDefId ? ' active' : ''}" data-def="${escapeHtml(def.id)}" title="Use this definition">
          <span class="mi-name">${escapeHtml(def.name || 'Definition')}</span>
          <span class="mi-meta">${escapeHtml(info || 'ROM definition')} · ${n} table${n === 1 ? '' : 's'}</span>
        </button>
        <button class="btn small def-del" data-del-def="${escapeHtml(def.id)}" title="Remove this definition" aria-label="Remove definition ${escapeHtml(def.name || '')}">✕</button>
      </div>`;
  }).join('');
}

function renderDetail() {
  const def = activeDef();
  const rom = getRom();
  const chips = [];
  if (def) {
    for (const [key, label] of ROMID_FIELDS) {
      if (def.romid[key]) chips.push([label, def.romid[key]]);
    }
    if (def.checksum && def.checksum.type) {
      const parts = [def.checksum.type];
      if (def.checksum.sumloc) parts.push('sum @ ' + def.checksum.sumloc);
      if (def.checksum.xorloc) parts.push('xor @ ' + def.checksum.xorloc);
      chips.push(['Checksum', parts.join(' · ')]);
    }
    chips.push(['Tables', String(def.tables.length)]);
  }
  if (rom) chips.push(['ROM file', `${rom.name} · ${formatBytes(rom.bytes.length)}`]);
  els.detail.innerHTML = chips.map(([k, v]) => `<span class="rom-chip"><b>${escapeHtml(k)}</b>${escapeHtml(v)}</span>`).join('');
}

function renderChips() {
  const def = activeDef();
  const rom = getRom();
  if (!def || !rom || !def.tables.length) {
    els.tables.innerHTML = '';
    return;
  }
  els.tables.innerHTML = def.tables.map((t, i) => {
    const l = layoutOf(def, i);
    const tip = `${t.name} · ${l.cols} × ${l.rows}${t.address != null ? ' · ' + hex(t.address) : ' · no address'}`;
    return `<button class="chip rom-chip-btn${i === state.activeTable ? ' on' : ''}" data-table="${i}" title="${escapeHtml(tip)}">${escapeHtml(t.name)}<span class="chip-dim">${l.cols}×${l.rows}</span></button>`;
  }).join('');
}

function subtitleOf(def) {
  const bits = [def.romid.make, def.romid.model, def.romid.memmodel, def.romid.filesize].filter(Boolean);
  return bits.join(' · ') || 'ROM definition';
}

function renderTable() {
  const def = activeDef();
  const rom = getRom();

  if (!def) {
    els.title.textContent = rom ? rom.name : 'ROM & Definitions';
    els.sub.textContent = 'Add a definition file to view ROM tables.';
    els.tableWrap.innerHTML = `<div class="empty">Select <b>Add definition</b> to import an XML definition file.${rom ? ' The ROM file is loaded and waits for a definition.' : ''}</div>`;
    els.footLeft.textContent = '';
    els.footRight.textContent = '';
    state.view = null;
    return;
  }

  if (!rom) {
    els.title.textContent = def.name || 'Definition';
    els.sub.textContent = subtitleOf(def);
    els.tableWrap.innerHTML = `<div class="empty">Load a ROM tune file to view its tables with <b>${escapeHtml(def.name || 'this definition')}</b>.<div class="empty-actions"><button class="btn primary" data-rom-action="load-rom">Load ROM file</button></div></div>`;
    els.footLeft.textContent = '';
    els.footRight.textContent = '';
    state.view = null;
    return;
  }

  clampSel();
  const idx = state.activeTable;
  const table = def.tables[idx];
  const layout = layoutOf(def, idx);
  const bytes = rom.bytes;

  if (!table) {
    els.title.textContent = def.name;
    els.sub.textContent = `${def.name} · ${rom.name}`;
    els.tableWrap.innerHTML = '<div class="empty">Select a table.</div>';
    state.view = null;
    return;
  }

  els.title.textContent = table.name;
  els.sub.textContent = `${def.name} · ${rom.name}${table.address != null ? ' · ' + hex(table.address) : ''} · ${layout.cols} × ${layout.rows}`;

  if (table.address == null || table.address >= bytes.length) {
    els.tableWrap.innerHTML = `<div class="empty">Table address ${table.address != null ? '<b>' + hex(table.address) + '</b>' : 'is missing and'} is outside <b>${escapeHtml(rom.name)}</b> (${formatBytes(bytes.length)}).<br>Check the table in the definition, or load the correct ROM file.</div>`;
    els.footLeft.textContent = 'No data to show for this table.';
    els.footRight.textContent = '';
    state.view = null;
    return;
  }

  const data = readTable(def, idx, layout, bytes);
  state.view = { def, idx, table, layout, data, rom };
  const { cols, rows } = layout;
  const decimals = decimalsOf(layout);
  const vt = TYPES[layout.type] || TYPES.u8;
  const { r: selR, c: selC } = state.sel;
  const span = data.hi - data.lo;
  const sl = els.tableWrap.scrollLeft;
  const st = els.tableWrap.scrollTop;

  let html = `<table class="map-table"><thead><tr><th class="corner">Y \\ X</th>`;
  for (let c = 0; c < cols; c++) html += `<th class="axis-x">${escapeHtml(axisText(data.xAxis[c], c))}</th>`;
  html += '</tr></thead><tbody>';

  for (let r = 0; r < rows; r++) {
    html += `<tr><th class="axis-y">${escapeHtml(axisText(data.yAxis[r], r))}</th>`;
    for (let c = 0; c < cols; c++) {
      const v = data.values[r][c];
      const raw = data.raws[r][c];
      let style = 'background:rgba(10,26,52,0.7);color:#5c7fae';
      if (Number.isFinite(v)) {
        const t = span > 1e-9 ? (v - data.lo) / span : 0.5;
        const h = heatColor(t);
        style = `background:${h.rgb};color:${h.text}`;
      }
      const addr = table.address + (r * cols + c) * vt.bytes;
      const addrOk = Number.isFinite(raw);
      let changed = false;
      if (rom.original && addrOk) {
        for (let k = 0; k < vt.bytes; k++) {
          if (bytes[addr + k] !== rom.original[addr + k]) { changed = true; break; }
        }
      }
      const tip = `Row ${r + 1}, Col ${c + 1}${addrOk ? ' · ' + hex(addr) : ''} → ${fmtValue(v, decimals)}${addrOk ? ` (raw ${raw})` : ''}${changed ? ' · edited' : ''}`;
      const selected = r === selR && c === selC;
      html += `<td class="cell${selected ? ' selected' : ''}${changed ? ' edited' : ''}" data-r="${r}" data-c="${c}" style="${style}" title="${escapeHtml(tip)}">${fmtValue(v, decimals)}</td>`;
    }
    html += '</tr>';
  }
  html += '</tbody></table>';

  els.tableWrap.innerHTML = html;
  els.tableWrap.scrollLeft = sl;
  els.tableWrap.scrollTop = st;

  const next = nextTableAddress(def, idx);
  const space = next != null ? next - table.address : null;
  els.footLeft.textContent = data.pastEnd
    ? 'Some values are outside the ROM file and show --. Reduce the size or check the address.'
    : 'Click a cell, then double-click it or use the Value box to change it. Edited cells get an amber border. Ctrl+Z undoes.';
  const changed = changedByteCount(rom);
  els.footRight.textContent = `Table at ${hex(table.address)} · ${data.usedBytes} bytes${space != null ? ` of ${space} to next table` : ''}${changed ? ` · ${changed} byte${changed === 1 ? '' : 's'} edited` : ''}`;
}

function typeOptions(list, current) {
  return list.map(([value, label]) => `<option value="${value}"${value === current ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
}

function renderInfo() {
  const view = state.view;
  if (!view) {
    els.info.innerHTML = `
      <div class="panel-head"><h3 data-i18n="rom.tableSettings">Table settings</h3></div>
      <div class="side-note" data-i18n="rom.tableEmpty">Select a table to see its shape settings and the selected cell.</div>`;
    return;
  }

  const { def, idx, table, layout, data, rom } = view;
  const { cols, rows } = layout;
  const { r, c } = state.sel;
  const vt = TYPES[layout.type] || TYPES.u8;
  const decimals = decimalsOf(layout);
  const value = data.values[r] ? data.values[r][c] : NaN;
  const raw = data.raws[r] ? data.raws[r][c] : NaN;
  const addr = table.address + (r * cols + c) * vt.bytes;
  const addrOk = Number.isFinite(addr) && addr + vt.bytes <= rom.bytes.length;
  const next = nextTableAddress(def, idx);
  const space = next != null ? next - table.address : null;
  const hasOverride = hasLayoutOverride(def, idx);
  const span = data.hi - data.lo;
  const t = Number.isFinite(value) && span > 1e-9 ? (value - data.lo) / span : 0.5;
  const h = Number.isFinite(value) ? heatColor(t) : null;
  const swatchStyle = h
    ? `flex:1;background:${h.rgb};color:${h.text}`
    : 'flex:1;background:rgba(10,26,52,0.7);color:#5c7fae';

  els.info.innerHTML = `
    <div class="panel-head"><h3 data-i18n="rom.tableSettings">Table settings</h3></div>
    <div class="inspector-grid">
      <div class="stat"><span class="k">Table address</span><b>${table.address != null ? hex(table.address) : '<i>none</i>'}</b></div>
      <div class="stat"><span class="k">Bytes used</span><b>${data.usedBytes}${space != null ? ` <i>/ ${space}</i>` : ''}</b></div>
      <div class="stat"><span class="k">X axis</span><b>${table.axes.X != null ? hex(table.axes.X) : '<i>none</i>'}</b></div>
      <div class="stat"><span class="k">Y axis</span><b>${table.axes.Y != null ? hex(table.axes.Y) : '<i>none</i>'}</b></div>
    </div>
    <div class="layout-grid">
      <label>Columns<input class="value-input" type="number" min="1" max="${MAX_DIM}" step="1" data-layout="cols" value="${cols}"></label>
      <label>Rows<input class="value-input" type="number" min="1" max="${MAX_DIM}" step="1" data-layout="rows" value="${rows}"></label>
      <label>Value type<select class="value-input" data-layout="type">${typeOptions(VALUE_TYPE_OPTIONS, layout.type)}</select></label>
      <label>Axis type<select class="value-input" data-layout="axisType">${typeOptions(AXIS_TYPE_OPTIONS, layout.axisType)}</select></label>
      <label>Scale<input class="value-input" type="number" step="any" data-layout="scale" value="${layout.scale}"></label>
      <label>Offset<input class="value-input" type="number" step="any" data-layout="offset" value="${layout.offset}"></label>
    </div>
    <div class="layout-actions">
      <button class="btn small" data-rom-action="reset-layout" ${hasOverride ? '' : 'disabled'} title="Restore the guessed shape for this table">Reset layout</button>
    </div>
    <div class="panel-head"><h3 data-i18n="rom.cellInspector">Cell inspector</h3></div>
    <div class="inspector-grid">
      <div class="stat"><span class="k">Row</span><b>${r + 1} / ${rows}</b></div>
      <div class="stat"><span class="k">Column</span><b>${c + 1} / ${cols}</b></div>
      <div class="stat"><span class="k">Address</span><b>${addrOk ? hex(addr) : '<i>outside ROM</i>'}</b></div>
      <div class="stat"><span class="k">Raw value</span><b>${Number.isFinite(raw) ? raw : '--'}</b></div>
    </div>
    <label class="field-label" for="rom-value-input">Value</label>
    <div class="value-row">
      <input id="rom-value-input" class="value-input" type="number" step="any" value="${Number.isFinite(value) ? Number(value.toFixed(decimals)) : ''}"${addrOk ? '' : ' disabled'} aria-label="Cell value">
      <span class="value-swatch" style="${swatchStyle}">${fmtValue(value, decimals)}</span>
    </div>
    <div class="side-note" data-i18n="rom.inspectorNote">Type a new value and press Enter. The ROM bytes change at this cell. Use Save ROM to keep a copy.</div>
  `;

  const vin = els.info.querySelector('#rom-value-input');
  if (vin) {
    vin.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); vin.blur(); }
      e.stopPropagation();
    });
    vin.addEventListener('change', () => {
      const nv = parseFloat(String(vin.value).replace(',', '.'));
      if (Number.isFinite(nv)) setRomCell(state.sel.r, state.sel.c, nv);
      else renderInfo();
    });
  }
}

function focusTable() {
  if (els.tableWrap) els.tableWrap.focus({ preventScroll: true });
}

function renderAll() {
  clampSel();
  renderDefs();
  renderDetail();
  renderChips();
  renderTable();
  renderInfo();
  renderMsg();
  if (els.undoBtn) els.undoBtn.disabled = !canUndo();
  if (els.redoBtn) els.redoBtn.disabled = !canRedo();
  if (els.revertBtn) els.revertBtn.disabled = !canUndo();
  if (els.saveBtn) els.saveBtn.disabled = !getRom();
}

/* ---------- actions ---------- */

async function handleDefFile(file) {
  const text = await addDefinitionFile(file);
  state.activeTable = 0;
  state.sel = { r: 0, c: 0 };
  setMsg(text, 'ok');
}

async function handleRomFile(file) {
  const res = await loadRomFile(file);
  if (!res || res.cancelled) return;
  editing = false;
  state.activeTable = 0;
  state.sel = { r: 0, c: 0 };
  setMsg(res.message, res.warn ? 'warn' : 'ok');
}

async function pickDef(id) {
  if (id === getActiveDefId()) return;
  selectDef(id);
  state.activeTable = 0;
  state.sel = { r: 0, c: 0 };
  state.msg = null;
}

function dropDef(id) {
  const def = getDefs().find((d) => d.id === id);
  if (!def) return;
  if (!removeDef(id)) return;
  state.activeTable = 0;
  state.sel = { r: 0, c: 0 };
  setMsg(`Removed definition ${def.name || ''}.`.replace(' .', '.'), 'info');
}

/* ---------- editing ROM bytes ---------- */

function setRomCell(r, c, value) {
  const view = state.view;
  if (!view) return;
  state.sel = { r, c };
  const res = setCellValue(view.def, view.idx, view.layout, r, c, value);
  if (res.error) setMsg(res.error, 'error');
  else state.msg = null;
  if (res.changed) focusTable();
  else renderAll();
}

function doUndo() {
  editing = false;
  if (undoEdit()) state.msg = null;
  focusTable();
}

function doRedo() {
  editing = false;
  if (redoEdit()) state.msg = null;
  focusTable();
}

function doRevert() {
  if (!getRom() || !canUndo()) return;
  if (!window.confirm('Drop all edits and restore the loaded ROM bytes?')) return;
  revertRom();
  setMsg('All edits reverted. The ROM matches the loaded file.', 'info');
}

function doSave() {
  const name = saveRom();
  if (!name) return;
  setMsg(`Saved ${name} (${formatBytes(getRom().bytes.length)}). The checksum is not recalculated.`, 'ok');
}

function moveSel(dr, dc) {
  const view = state.view;
  if (!view) return;
  state.sel.r = clamp(state.sel.r + dr, 0, view.layout.rows - 1);
  state.sel.c = clamp(state.sel.c + dc, 0, view.layout.cols - 1);
  renderTable();
  renderInfo();
  const td = els.tableWrap.querySelector('td.cell.selected');
  if (td && td.scrollIntoView) td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function startRomEdit(initialChar) {
  if (editing || !state.view || !getRom()) return;
  const { r, c } = state.sel;
  const layout = state.view.layout;
  const value = state.view.data.values[r] ? state.view.data.values[r][c] : NaN;
  const td = els.tableWrap.querySelector(`td[data-r="${r}"][data-c="${c}"]`);
  if (!td || !Number.isFinite(value)) return;
  editing = true;
  const decimals = decimalsOf(layout);
  td.innerHTML = `<input class="cell-input" type="text" inputmode="decimal" value="${initialChar ?? Number(value.toFixed(decimals))}" aria-label="Cell value">`;
  const inp = td.querySelector('input');
  inp.focus();
  if (!initialChar) inp.select();
  else inp.setSelectionRange(inp.value.length, inp.value.length);

  const finish = (rawInput, dr, dc) => {
    if (!editing) return;
    editing = false;
    const rr = state.sel.r;
    const cc = state.sel.c;
    const nv = parseFloat(String(rawInput).replace(',', '.'));
    if (Number.isFinite(nv)) setRomCell(rr, cc, nv);
    else { renderTable(); renderInfo(); }
    const view = state.view;
    if (view) {
      state.sel.r = clamp(rr + dr, 0, view.layout.rows - 1);
      state.sel.c = clamp(cc + dc, 0, view.layout.cols - 1);
      renderTable();
      renderInfo();
    }
    focusTable();
  };

  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(inp.value, 1, 0); }
    else if (e.key === 'Escape') { e.preventDefault(); editing = false; renderTable(); focusTable(); }
    else if (e.key === 'Tab') { e.preventDefault(); finish(inp.value, 0, e.shiftKey ? -1 : 1); }
  });
  inp.addEventListener('blur', () => finish(inp.value, 0, 0));
}

function updateLayout(el) {
  const def = activeDef();
  if (!def) return;
  const idx = state.activeTable;
  const cur = layoutOf(def, idx);
  const next = { ...cur };
  const key = el.dataset.layout;
  const val = el.value;

  if (key === 'cols' || key === 'rows') {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) { renderAll(); return; }
    next[key] = clamp(n, 1, MAX_DIM);
  } else if (key === 'type') {
    if (!TYPES[val] || val === 'u32be' || val === 'u32le') { renderAll(); return; }
    next.type = val;
  } else if (key === 'axisType') {
    if (!TYPES[val]) { renderAll(); return; }
    next.axisType = val;
  } else if (key === 'scale' || key === 'offset') {
    const n = Number(val);
    if (!Number.isFinite(n)) { renderAll(); return; }
    next[key] = n;
  } else {
    return;
  }

  saveLayout(def, idx, next);
}

/* ---------- mount ---------- */

export function mount(el) {
  root = el;
  state.activeTable = 0;
  state.sel = { r: 0, c: 0 };
  state.view = null;
  state.msg = null;
  editing = false;

  root.innerHTML = `
    <div class="map-layout">
      <aside class="panel map-side">
        <div class="panel-head"><h3 data-i18n="rom.definitions">Definitions</h3><span class="hint" id="def-count"></span></div>
        <div class="def-actions">
          <button class="btn primary" data-rom-action="add-def" title="Add a ROM definition file (.xml)" data-i18n="rom.addDefinition">＋ Add definition</button>
        </div>
        <div class="rom-msg" id="rom-msg" role="status"></div>
        <div class="map-list def-list" id="def-list"></div>
        <div class="side-note" data-i18n="rom.defNote">Definition files are XML. Added files stay in this browser. Select a file to use it.</div>
      </aside>
      <section class="panel map-center">
        <div class="map-head">
          <div><h2 id="rom-title"></h2><p id="rom-sub" class="hint"></p></div>
          <div class="toolbar">
            <button class="btn" data-rom-action="undo-edit" disabled title="Undo the last ROM edit" data-i18n="rom.undo">↶ Undo</button>
            <button class="btn" data-rom-action="redo-edit" disabled title="Redo the last undone edit" data-i18n="rom.redo">↷ Redo</button>
            <button class="btn" data-rom-action="revert-rom" disabled title="Drop all edits and restore the loaded file" data-i18n="rom.revert">Revert all</button>
            <span class="tool-sep"></span>
            <button class="btn primary" data-rom-action="load-rom" title="Load a ROM tune file (.bin)" data-i18n="rom.loadRom">Load ROM file</button>
            <button class="btn primary" data-rom-action="save-rom" disabled title="Download the edited ROM file (.bin)" data-i18n="rom.saveRom">Save ROM</button>
          </div>
        </div>
        <div class="rom-chips" id="rom-detail"></div>
        <div class="rom-tables" id="rom-tables"></div>
        <div class="table-wrap" tabindex="0" id="rom-table-wrap"></div>
        <div class="table-foot"><span id="rom-foot-left"></span><span id="rom-foot-right"></span></div>
      </section>
      <aside class="panel map-info" id="rom-info"></aside>
    </div>
    <input type="file" id="rom-def-file" accept=".xml,text/xml,application/xml" hidden>
    <input type="file" id="rom-file" accept=".bin,.rom,.ori,.hex,.srf,.mod" hidden>
  `;

  els.defCount = root.querySelector('#def-count');
  els.defList = root.querySelector('#def-list');
  els.msg = root.querySelector('#rom-msg');
  els.detail = root.querySelector('#rom-detail');
  els.tables = root.querySelector('#rom-tables');
  els.tableWrap = root.querySelector('#rom-table-wrap');
  els.title = root.querySelector('#rom-title');
  els.sub = root.querySelector('#rom-sub');
  els.info = root.querySelector('#rom-info');
  els.footLeft = root.querySelector('#rom-foot-left');
  els.footRight = root.querySelector('#rom-foot-right');
  els.defFile = root.querySelector('#rom-def-file');
  els.romFile = root.querySelector('#rom-file');
  els.undoBtn = root.querySelector('[data-rom-action="undo-edit"]');
  els.redoBtn = root.querySelector('[data-rom-action="redo-edit"]');
  els.revertBtn = root.querySelector('[data-rom-action="revert-rom"]');
  els.saveBtn = root.querySelector('[data-rom-action="save-rom"]');

  root.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-del-def]');
    if (delBtn) { dropDef(delBtn.dataset.delDef); return; }
    const defBtn = e.target.closest('[data-def]');
    if (defBtn) { pickDef(defBtn.dataset.def); return; }
    const tabBtn = e.target.closest('[data-table]');
    if (tabBtn) {
      const idx = Number(tabBtn.dataset.table);
      const def = activeDef();
      if (def && def.tables[idx]) {
        state.activeTable = idx;
        state.sel = { r: 0, c: 0 };
        renderChips();
        renderTable();
        renderInfo();
      }
      return;
    }
    const actBtn = e.target.closest('[data-rom-action]');
    if (actBtn) {
      const action = actBtn.dataset.romAction;
      if (action === 'add-def') els.defFile.click();
      else if (action === 'load-rom') els.romFile.click();
      else if (action === 'save-rom') doSave();
      else if (action === 'undo-edit') doUndo();
      else if (action === 'redo-edit') doRedo();
      else if (action === 'revert-rom') doRevert();
      else if (action === 'reset-layout') {
        const def = activeDef();
        if (def) clearLayout(def, state.activeTable);
      }
      return;
    }
    const cell = e.target.closest('td.cell');
    if (cell && state.view && !editing) {
      state.sel = { r: Number(cell.dataset.r), c: Number(cell.dataset.c) };
      renderTable();
      renderInfo();
      focusTable();
    }
  });

  root.addEventListener('dblclick', (e) => {
    const cell = e.target.closest('td.cell');
    if (!cell || editing || !state.view) return;
    state.sel = { r: Number(cell.dataset.r), c: Number(cell.dataset.c) };
    renderTable();
    renderInfo();
    startRomEdit();
  });

  els.tableWrap.addEventListener('keydown', (e) => {
    if (editing || !state.view) return;
    const k = e.key;
    if (k === 'ArrowUp') { e.preventDefault(); moveSel(-1, 0); }
    else if (k === 'ArrowDown') { e.preventDefault(); moveSel(1, 0); }
    else if (k === 'ArrowLeft') { e.preventDefault(); moveSel(0, -1); }
    else if (k === 'ArrowRight') { e.preventDefault(); moveSel(0, 1); }
    else if (k === 'Enter' || k === 'F2') { e.preventDefault(); startRomEdit(); }
    else if (k === 'Tab') { e.preventDefault(); moveSel(0, e.shiftKey ? -1 : 1); }
    else if ((k >= '0' && k <= '9') || k === '-' || k === '.' || k === ',') {
      e.preventDefault();
      startRomEdit(k === ',' ? '.' : k);
    } else if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) doRedo(); else doUndo();
    } else if ((e.ctrlKey || e.metaKey) && (k === 'y' || k === 'Y')) {
      e.preventDefault(); doRedo();
    }
  });

  root.addEventListener('change', async (e) => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'rom-def-file') {
      const file = t.files && t.files[0];
      t.value = '';
      if (!file) return;
      try {
        await handleDefFile(file);
      } catch (err) {
        setMsg('Could not add definition: ' + (err && err.message ? err.message : err), 'error');
      }
      return;
    }
    if (t.id === 'rom-file') {
      const file = t.files && t.files[0];
      t.value = '';
      if (!file) return;
      try {
        await handleRomFile(file);
      } catch (err) {
        setMsg('Could not load ROM: ' + (err && err.message ? err.message : err), 'error');
      }
      return;
    }
    if (t.dataset && t.dataset.layout) updateLayout(t);
  });

  let lastDefId = getActiveDefId();
  subscribeStore(() => {
    if (getActiveDefId() !== lastDefId) {
      lastDefId = getActiveDefId();
      state.activeTable = 0;
      state.sel = { r: 0, c: 0 };
    }
    renderAll();
  });

  renderAll();
}

export function show() {
  if (root) renderAll();
}

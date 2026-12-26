// Flash & Dump: connect to a Nissan ECU over K-line, dump the ROM, check blocks and reflash them.
// Normal mode works on a stock ECU (read only: ECU ID and slow ROM dump).
// Kernel mode needs the npkern kernel already running (start it with NisProg first).
import { escapeHtml, download, nowTime } from './util.js';
import { getRom, activeDef, loadRomFile, formatBytes, subscribe } from './romstore.js';
import { Link, SimEcu, DEVICES, KERNEL_SPEED } from './ecu.js';
import { SerialTransport, requestSerialPort } from './serial.js';

const state = {
  source: 'serial',   // 'serial' | 'sim'
  device: '7055',
  mode: 'normal',     // 'normal' | 'kernel'
  speed: 10400,
  link: null,
  status: 'idle',     // 'idle' | 'connected' | 'busy'
  ecuId: '',
  kernelId: '',
  dumpBytes: null,
  dumpName: '',
  kernelFile: null,   // { name, bytes }
  s27Key: '',         // hex text, this tab only
  s36Key: '',
  blockPlan: null,
  selected: new Set(),
  verified: {},       // block number -> true (same as ECU) / false (differs)
  progress: null,     // { label, done, total, note }
  msg: null,
  abort: false,
};

const logs = [];
let root = null;
const els = {};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hex6 = (n) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(6, '0');

/* ---------- log and message ---------- */

function log(text, kind = 'info') {
  logs.push({ t: nowTime(), text, kind });
  if (logs.length > 400) logs.shift();
  renderLog();
}

function renderLog() {
  if (!els.logList) return;
  els.logList.innerHTML = logs.map((l) => (
    `<li class="${l.kind}"><time>${escapeHtml(l.t)}</time>${escapeHtml(l.text)}</li>`
  )).join('');
  els.logList.scrollTop = els.logList.scrollHeight;
}

function setMsg(text, kind = 'info') {
  state.msg = text ? { text, kind } : null;
}

/* ---------- block plan ---------- */

function blockDiffers(a, b, block) {
  for (let i = block.start; i < block.start + block.len; i++) if (a[i] !== b[i]) return true;
  return false;
}

function refreshPlan() {
  const rom = getRom();
  const dev = DEVICES[state.device];
  const sizeOk = !!rom && rom.bytes.length === dev.size;
  const changed = dev.blocks.map((b) => (sizeOk ? blockDiffers(rom.original, rom.bytes, b) : false));
  const prev = state.blockPlan;
  const reset = !prev || prev.rom !== rom || prev.device !== state.device || prev.sizeOk !== sizeOk;
  state.blockPlan = { rom, device: state.device, sizeOk, changed, fileSize: rom ? rom.bytes.length : 0 };
  if (reset) {
    state.verified = {};
    state.selected = new Set(changed.map((c, i) => (c ? i : -1)).filter((i) => i >= 0));
  } else {
    // Keep manual ticks, but follow new edits: a block that just became edited is ticked,
    // and a block that is no longer edited is unticked.
    const prevChanged = prev.changed || [];
    changed.forEach((c, i) => {
      if (c && !prevChanged[i]) state.selected.add(i);
      else if (!c && prevChanged[i]) state.selected.delete(i);
    });
  }
}

/* ---------- connect / disconnect ---------- */

function friendlyError(err) {
  if (err && err.name === 'NotFoundError') return 'No serial port was picked.';
  return err && err.message ? err.message : String(err);
}

async function doConnect() {
  if (state.status !== 'idle') return;
  state.status = 'busy';
  state.abort = false;
  state.msg = null;
  state.ecuId = '';
  state.kernelId = '';
  renderAll();
  const mode = state.mode;
  try {
    let transport;
    if (state.source === 'sim') {
      transport = new SimEcu({ device: state.device, async: true });
      log(`Simulated ECU started (${DEVICES[state.device].name}, ${formatBytes(DEVICES[state.device].size)}).`);
    } else {
      const port = await requestSerialPort();
      const speed = mode === 'kernel' ? KERNEL_SPEED : state.speed;
      transport = new SerialTransport(port, { baudRate: speed });
      await transport.open();
      log(`Serial port open at ${speed} baud.`);
    }
    const link = new Link(transport, { log: (t) => log(t) });
    if (mode === 'kernel') {
      log('Looking for the kernel (62500 baud, short headers)...');
      state.kernelId = await link.connectKernel();
      log('Kernel found: ' + state.kernelId, 'ok');
      setMsg('Connected to the kernel. Dump, check and reflash are ready.', 'ok');
    } else {
      log('Sending the wake-up pulse and StartCommunication...');
      await link.connectNormal();
      log('ECU answered StartCommunication.');
      state.ecuId = await link.readEcuId();
      log('ECU ID: ' + state.ecuId, 'ok');
      setMsg('Connected to the ECU. ROM dump is ready. Reflash needs the kernel.', 'ok');
    }
    state.link = link;
    state.status = 'connected';
  } catch (err) {
    const text = friendlyError(err);
    log('Connect failed: ' + text, 'err');
    setMsg('Connect failed: ' + text, 'err');
    state.status = 'idle';
    state.ecuId = '';
    state.kernelId = '';
  }
  renderAll();
}

async function doDisconnect(silent = false) {
  const link = state.link;
  const mode = state.mode;
  state.link = null;
  state.status = 'idle';
  state.ecuId = '';
  state.kernelId = '';
  state.progress = null;
  if (link) {
    try { await link.close(); } catch { /* ignore */ }
  }
  if (!silent) {
    if (mode === 'kernel') log('Disconnected. The kernel keeps running in the ECU until the ECU is reset.', 'warn');
    else log('Disconnected.');
    setMsg('Disconnected.', 'info');
  }
  renderAll();
}

/* ---------- dump ---------- */

function formatDuration(sec) {
  if (sec < 90) return Math.round(sec) + ' s';
  if (sec < 5400) return Math.round(sec / 60) + ' min';
  return (sec / 3600).toFixed(1) + ' h';
}

async function doDump() {
  const link = state.link;
  if (!link || state.status !== 'connected') return;
  const dev = DEVICES[state.device];
  const kernel = state.mode === 'kernel';
  state.status = 'busy';
  state.abort = false;
  state.dumpBytes = null;
  state.progress = { label: 'ROM dump', done: 0, total: dev.size, note: kernel ? 'kernel mode' : 'normal mode (slow)' };
  renderAll();
  log(`Dump start: ${hex6(0)} to ${hex6(dev.size - 1)} (${formatBytes(dev.size)}) in ${kernel ? 'kernel' : 'normal'} mode.`);
  const t0 = performance.now();
  try {
    let lastLog = 0;
    const bytes = await link.dump(0, dev.size, (done) => {
      state.progress.done = done;
      updateProgress();
      const now = performance.now();
      if (now - lastLog > 5000) {
        lastLog = now;
        const rate = Math.round(done / Math.max(0.1, (now - t0) / 1000));
        log(`Dumped ${formatBytes(done)} of ${formatBytes(dev.size)} (${rate} B/s).`);
      }
    }, () => state.abort);
    const secs = Math.max(1, (performance.now() - t0) / 1000);
    state.dumpBytes = bytes;
    state.dumpName = `ecu-dump-${(state.ecuId || 'nissan').replace(/[^a-z0-9]+/gi, '') || 'nissan'}-${state.device}.bin`;
    log(`Dump done: ${formatBytes(bytes.length)} in ${formatDuration(secs)}.`, 'ok');
    setMsg(`Dump done (${formatBytes(bytes.length)}). Save it, or load it into the Map Editor.`, 'ok');
  } catch (err) {
    log('Dump stopped: ' + friendlyError(err), 'err');
    setMsg('Dump stopped: ' + friendlyError(err), 'err');
  }
  state.progress = null;
  state.status = state.link ? 'connected' : 'idle';
  renderAll();
}

function doStop() {
  if (state.status === 'busy') state.abort = true;
}

function doSaveDump() {
  if (!state.dumpBytes) return;
  download(state.dumpName, state.dumpBytes, 'application/octet-stream');
  log('Saved ' + state.dumpName + '.', 'ok');
}

async function doLoadDump() {
  if (!state.dumpBytes) return;
  try {
    const file = new File([state.dumpBytes], state.dumpName, { type: 'application/octet-stream' });
    const res = await loadRomFile(file);
    if (res && res.cancelled) {
      setMsg('Kept the ROM already in the editor.', 'info');
      return;
    }
    setMsg(`Loaded ${state.dumpName} into the Map Editor. Edit it there, then come back to reflash.`, 'ok');
    log(`Dump loaded into the Map Editor as ${state.dumpName}.`, 'ok');
  } catch (err) {
    setMsg('Could not load the dump: ' + friendlyError(err), 'err');
  }
  renderAll();
}

/* ---------- kernel upload ---------- */

function parseKey(text) {
  const s = String(text || '').trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{8}$/.test(s)) return null;
  return parseInt(s, 16) >>> 0;
}

function uploadReady() {
  return state.status === 'connected' && state.mode === 'normal' && !!state.kernelFile
    && parseKey(state.s27Key) != null && parseKey(state.s36Key) != null;
}

function uploadHint() {
  if (state.status !== 'connected') return 'Connect in Stock ECU (normal) mode first.';
  if (state.mode !== 'normal') return 'Kernel mode is active.';
  if (!state.kernelFile) return 'Pick a kernel file.';
  if (parseKey(state.s27Key) == null || parseKey(state.s36Key) == null) return 'Type both keys (8 hex digits each).';
  return 'Ready to upload.';
}

// Update only the upload button and its hint while the user types a key.
function updateUploadButton() {
  if (!root) return;
  const btn = root.querySelector('[data-flash-action="upload-kernel"]');
  if (btn) btn.disabled = !uploadReady();
  const hint = root.querySelector('[data-upload-hint]');
  if (hint) hint.textContent = uploadHint();
}

async function doUploadKernel() {
  const link = state.link;
  const file = state.kernelFile;
  if (!link || state.status !== 'connected' || state.mode !== 'normal') return;
  const s27 = parseKey(state.s27Key);
  const s36 = parseKey(state.s36Key);
  if (!file) {
    setMsg('Pick an npkern.bin file first.', 'warn');
    renderAll();
    return;
  }
  if (s27 == null || s36 == null) {
    setMsg('Type both keys as 8 hex digits.', 'warn');
    renderAll();
    return;
  }
  const ok = window.confirm(
    `Send ${file.name} (${formatBytes(file.bytes.length)}) to the ECU now and run it from RAM?\n\n` +
    'Use a kernel made for your chip (SH7051 / SH7055 / SH7058).\n' +
    'Keep the laptop on power. If the kernel jump fails, cycle the ignition to reset the ECU.'
  );
  if (!ok) {
    setMsg('Kernel upload cancelled. Nothing was sent.', 'info');
    renderAll();
    return;
  }
  state.status = 'busy';
  state.abort = false;
  state.msg = null;
  state.progress = { label: 'Kernel upload', done: 0, total: Math.ceil(file.bytes.length / 32) + 5, note: '' };
  renderAll();
  log(`Kernel upload start: ${file.name} (${file.bytes.length} bytes).`);
  try {
    const id = await link.uploadKernel(file.bytes, {
      s27Key: s27,
      s36Key: s36,
      onProgress: (done, total, note) => {
        state.progress.done = done;
        state.progress.total = total;
        state.progress.note = note || '';
        updateProgress();
      },
      shouldStop: () => state.abort,
    });
    state.mode = 'kernel';
    state.kernelId = id;
    log('Kernel is running: ' + id, 'ok');
    setMsg('Kernel uploaded and running. The link is now in kernel mode: dump, check and reflash are ready.', 'ok');
  } catch (err) {
    log('Kernel upload failed: ' + friendlyError(err), 'err');
    if (link.kernelStarted) {
      state.mode = 'kernel';
      setMsg(
        'Kernel upload failed after the jump: ' + friendlyError(err) +
        ' The ECU may be running the kernel. Try "Connect" in Kernel running mode, or cycle the ignition to reset the ECU.',
        'err'
      );
    } else {
      setMsg('Kernel upload failed: ' + friendlyError(err) + ' The kernel did not start. The ECU flash was not changed.', 'err');
    }
  }
  state.progress = null;
  state.status = state.link ? 'connected' : 'idle';
  renderAll();
}

/* ---------- verify ---------- */

async function doVerify() {
  const link = state.link;
  const rom = getRom();
  const dev = DEVICES[state.device];
  if (!link || state.mode !== 'kernel' || state.status !== 'connected') return;
  if (!rom || rom.bytes.length !== dev.size) return;
  state.status = 'busy';
  state.abort = false;
  state.verified = {};
  state.progress = { label: 'Check blocks', done: 0, total: dev.blocks.length, note: 'read only' };
  renderAll();
  log(`Checking the ECU ROM against ${rom.name} (read only).`);
  try {
    let same = 0;
    let diff = 0;
    for (let i = 0; i < dev.blocks.length; i++) {
      if (state.abort) throw new Error('Stopped.');
      state.progress.note = `block ${i} (${hex6(dev.blocks[i].start)})`;
      updateProgress();
      const ok = await link.verifyBlockCrc(rom.bytes, dev.blocks[i]);
      state.verified[i] = ok;
      if (ok) same++; else diff++;
      state.progress.done = i + 1;
      updateProgress();
      renderReflow();
    }
    log(`Check done: ${same} block(s) the same, ${diff} different.`, diff ? 'warn' : 'ok');
    setMsg(`Check done: ${same} block(s) the same as the ECU ROM, ${diff} different.`, diff ? 'warn' : 'ok');
  } catch (err) {
    log('Check stopped: ' + friendlyError(err), 'err');
    setMsg('Check stopped: ' + friendlyError(err), 'err');
  }
  state.progress = null;
  state.status = state.link ? 'connected' : 'idle';
  renderAll();
}

/* ---------- reflash ---------- */

async function doFlash() {
  const link = state.link;
  const rom = getRom();
  const dev = DEVICES[state.device];
  if (!link || state.mode !== 'kernel' || state.status !== 'connected') return;
  if (!rom || rom.bytes.length !== dev.size) return;
  const blocks = [...state.selected].sort((a, b) => a - b);
  if (!blocks.length) {
    setMsg('Tick at least one block before you reflash.', 'warn');
    renderAll();
    return;
  }
  const warn = blocks.includes(0)
    ? '\n\nBlock 0 holds the reset vectors and boot code. A bad or interrupted write here can make the ECU unusable.'
    : '';
  const ok = window.confirm(
    `Write ${blocks.length} block(s) (${blocks.join(', ')}) to the ECU now?${warn}\n\n` +
    'Keep the laptop on power. Do not touch the cable or switch the ignition until this ends.\n' +
    'An interrupted or wrong write can make the ECU unusable.'
  );
  if (!ok) {
    setMsg('Reflash cancelled. Nothing was written.', 'info');
    renderAll();
    return;
  }
  const typed = window.prompt('Type FLASH in capital letters to start the write:');
  if (typed !== 'FLASH') {
    setMsg('Reflash cancelled. Nothing was written.', 'info');
    renderAll();
    return;
  }
  state.status = 'busy';
  state.abort = false;
  state.msg = null;
  state.progress = { label: 'Reflash', done: 0, total: blocks.length, note: '' };
  renderAll();
  log(`Reflash start: block(s) ${blocks.join(', ')} from ${rom.name}.`);
  try {
    for (let n = 0; n < blocks.length; n++) {
      const bi = blocks[n];
      if (state.abort) throw new Error('Stopped by the user.');
      const b = dev.blocks[bi];
      log(`Block ${bi} (${hex6(b.start)}-${hex6(b.start + b.len - 1)}) started.`);
      await link.flashBlock(bi, rom.bytes, dev, (frac) => {
        state.progress.done = n + frac;
        state.progress.note = `block ${bi}: ${Math.floor(frac * 100)}%`;
        updateProgress();
      }, () => state.abort);
      log(`Block ${bi} written.`, 'ok');
      state.progress.done = n + 1;
      updateProgress();
    }
    await link.finishFlash();
    log('Reflash done. Nissanity left write mode with StartCommunication.');
    setMsg('Reflash done. Run "Check against ECU" to confirm, then reset the ECU with "Stop kernel".', 'ok');
  } catch (err) {
    log('Reflash stopped: ' + friendlyError(err), 'err');
    setMsg(
      'Reflash stopped: ' + friendlyError(err) + ' Do not remove power. The kernel is likely still running. ' +
      'Retry the block or run "Check against ECU", then reset the ECU when it is safe.',
      'err'
    );
  }
  state.progress = null;
  state.status = state.link ? 'connected' : 'idle';
  renderAll();
}

async function doStopKernel() {
  const link = state.link;
  if (!link || state.mode !== 'kernel' || state.status !== 'connected') return;
  const ok = window.confirm(
    'Reset the ECU to stop the kernel?\n\nThe ECU restarts as a normal ECU. Trouble codes and self-learn values may be lost.'
  );
  if (!ok) return;
  state.status = 'busy';
  renderAll();
  try {
    await link.resetEcu();
    log('ECU reset sent. The kernel is stopped.', 'ok');
  } catch (err) {
    log('Reset failed: ' + friendlyError(err), 'err');
  }
  await doDisconnect(true);
  setMsg('ECU reset and disconnected.', 'ok');
  renderAll();
}

/* ---------- rendering ---------- */

function updateProgress() {
  const p = state.progress;
  if (!p) return;
  const bar = root.querySelector('[data-progress-bar]');
  const text = root.querySelector('[data-progress-text]');
  const note = root.querySelector('[data-progress-note]');
  if (bar) bar.style.width = (p.total ? Math.min(100, (p.done / p.total) * 100) : 0).toFixed(1) + '%';
  if (text) text.textContent = `${formatBytes(p.done)} / ${formatBytes(p.total)}`;
  if (note) note.textContent = p.note || '';
}

// Update only the "selected / verified" labels and button state after a block check.
function renderReflow() {
  if (!root) return;
  const table = root.querySelector('.flash-blocks');
  if (!table) return;
  const plan = state.blockPlan;
  if (!plan) return;
  const rows = table.querySelectorAll('tr[data-block-row]');
  rows.forEach((tr) => {
    const i = Number(tr.dataset.blockRow);
    const tag = tr.querySelector('[data-block-tag]');
    if (tag) tag.innerHTML = blockTag(i);
  });
  const flashBtn = root.querySelector('[data-flash-action="flash"]');
  if (flashBtn) flashBtn.disabled = !(state.status === 'connected' && state.mode === 'kernel' && state.selected.size);
}

function blockTag(i) {
  const plan = state.blockPlan;
  const parts = [];
  if (plan && plan.sizeOk && plan.changed[i]) parts.push('<span class="flash-tag bad">edited</span>');
  const v = state.verified[i];
  if (v === true) parts.push('<span class="flash-tag ok">same as ECU</span>');
  else if (v === false) parts.push('<span class="flash-tag bad">differs from ECU</span>');
  return parts.join(' ');
}

function renderLink() {
  const connected = state.status !== 'idle';
  const busy = state.status === 'busy';
  const lock = connected || busy ? 'disabled' : '';
  const kernel = state.mode === 'kernel';
  const speeds = [4800, 10400, 15625];
  els.link.innerHTML = `
    <div class="panel-head">
      <h3 data-i18n="flash.ecuLink">ECU link</h3>
      <span class="hint">${state.status === 'connected' ? 'connected' : busy ? 'working' : 'not connected'}</span>
    </div>
    <div class="flash-form">
      <label>Connection
        <select class="value-input" data-flash-field="source" ${lock}>
          <option value="serial"${state.source === 'serial' ? ' selected' : ''}>USB K-line adapter (Web Serial)</option>
          <option value="sim"${state.source === 'sim' ? ' selected' : ''}>Simulated ECU (no cable)</option>
        </select>
      </label>
      <label>ECU mode
        <select class="value-input" data-flash-field="mode" ${lock}>
          <option value="normal"${!kernel ? ' selected' : ''}>Stock ECU (normal mode, read only)</option>
          <option value="kernel"${kernel ? ' selected' : ''}>Kernel running (dump + reflash)</option>
        </select>
      </label>
      <label>Flash chip
        <select class="value-input" data-flash-field="device" ${lock}>
          ${Object.keys(DEVICES).map((k) => `<option value="${k}"${state.device === k ? ' selected' : ''}>${DEVICES[k].name} · ${formatBytes(DEVICES[k].size)}</option>`).join('')}
        </select>
      </label>
      <label>Link speed
        <select class="value-input" data-flash-field="speed" ${kernel || connected || busy ? 'disabled' : ''}>
          ${speeds.map((s) => `<option value="${s}"${state.speed === s ? ' selected' : ''}>${s} baud</option>`).join('')}
          ${kernel ? '<option selected>62500 baud (kernel)</option>' : ''}
        </select>
      </label>
    </div>
    <div class="flash-actions">
      ${connected
    ? `<button class="btn" data-flash-action="disconnect" ${busy ? 'disabled' : ''} data-i18n="flash.disconnect">Disconnect</button>`
    : `<button class="btn primary" data-flash-action="connect" ${busy ? 'disabled' : ''} data-i18n="flash.connect">Connect</button>`}
    </div>
    <div class="inspector-grid">
      <div class="stat"><span class="k">ECU ID</span><b>${escapeHtml(state.ecuId || '--')}</b></div>
      <div class="stat"><span class="k">Kernel</span><b title="${escapeHtml(state.kernelId)}">${escapeHtml(state.kernelId || '--')}</b></div>
    </div>
    <div class="flash-note">
      <b>Normal mode</b> needs a stock ECU and a simple USB-to-K-line adapter. It reads the ECU ID and dumps the ROM slowly.<br>
      <b>Kernel mode</b> needs the npkern kernel already running in the ECU (start it with NisProg first, then quit NisProg).
      Nissanity does not upload a kernel or security keys.<br>
      A dump is about 1-3 hours in normal mode and 1-3 minutes in kernel mode.
    </div>
  `;
}

function renderUpload() {
  const kernel = state.mode === 'kernel';
  const busy = state.status === 'busy';
  const file = state.kernelFile;
  const sim = state.source === 'sim';
  if (kernel) {
    els.upload.innerHTML = `
      <h3 data-i18n="flash.kernelUpload">Kernel upload</h3>
      <p class="flash-ok">Kernel mode is active${state.kernelId ? ' (' + escapeHtml(state.kernelId) + ')' : ''}. No upload is needed now.</p>`;
    return;
  }
  els.upload.innerHTML = `
    <h3 data-i18n="flash.kernelUpload">Kernel upload</h3>
    <p>Send an npkern kernel file to the stock ECU over the normal-mode link. The ECU stores it in RAM and starts it. Nissanity then switches the link to kernel mode at 62500 baud. After this, reflash works without NisProg.</p>
    <div class="flash-upload-grid">
      <div class="flash-file-row">
        <button class="btn" data-flash-action="pick-kernel" ${busy ? 'disabled' : ''}>Choose npkern.bin</button>
        <span class="flash-file-name">${file ? escapeHtml(file.name) + ' · ' + formatBytes(file.bytes.length) : 'No kernel file picked'}</span>
      </div>
      <label>SID 27 key (8 hex digits)
        <input class="value-input" data-flash-text="s27" value="${escapeHtml(state.s27Key)}" placeholder="9851EB85" maxlength="10" spellcheck="false" autocomplete="off" ${busy ? 'disabled' : ''}>
      </label>
      <label>SID 36 key (8 hex digits)
        <input class="value-input" data-flash-text="s36" value="${escapeHtml(state.s36Key)}" placeholder="B4395810" maxlength="10" spellcheck="false" autocomplete="off" ${busy ? 'disabled' : ''}>
      </label>
    </div>
    ${file && file.bytes.length > 10 * 1024 ? '<p class="flash-warn">This file is larger than 10 KB. A normal kernel is much smaller. Check that it is the right file.</p>' : ''}
    <div class="flash-row" style="margin-top:10px">
      <button class="btn primary" data-flash-action="upload-kernel" ${uploadReady() && !busy ? '' : 'disabled'}>Upload kernel and run it</button>
      <span class="hint" data-upload-hint>${escapeHtml(uploadHint())}</span>
    </div>
    <p class="flash-key-note">Two 32-bit keys are needed. The <b>SID 27 key</b> unlocks the ECU for the download. The <b>SID 36 key</b> encrypts the kernel bytes. They belong to your ECU firmware: use the key set from the NisProg list for your ECU ID, or your own keys. Nissanity ships no keys and does not save them.${sim ? ' For the Simulated ECU, use <b>9851EB85</b> and <b>B4395810</b>.' : ''}</p>`;
}

function renderDump() {
  const kernel = state.mode === 'kernel';
  const canOp = state.status === 'connected';
  const busy = state.status === 'busy';
  const dump = state.dumpBytes;
  els.dump.innerHTML = `
    <h3 data-i18n="flash.romDump">ROM dump</h3>
    <p>Read the full ROM from the ECU into a <b>.bin</b> file. ${kernel
    ? 'Kernel mode is fast: about 1-3 minutes for 1 MB.'
    : 'Normal mode is slow: about 1-3 hours for 512 KB. Keep the laptop on power and the cable connected. Do not drive the car during a dump.'}</p>
    <div class="flash-row">
      <button class="btn primary" data-flash-action="dump" ${canOp ? '' : 'disabled'} data-i18n="flash.readRom">Read ROM from ECU</button>
      ${busy ? '<button class="btn recording" data-flash-action="stop" data-i18n="flash.stop">Stop</button>' : ''}
      ${dump ? '<button class="btn" data-flash-action="save-dump" data-i18n="flash.saveDump">Save dump (.bin)</button><button class="btn" data-flash-action="load-dump" data-i18n="flash.loadIntoEditor">Load into Map Editor</button>' : ''}
    </div>
    ${dump ? `<p class="flash-ok">Dump ready: <b>${escapeHtml(state.dumpName)}</b> · ${formatBytes(dump.length)}</p>` : ''}
  `;
}

function renderFlash() {
  const kernel = state.mode === 'kernel';
  const busy = state.status === 'busy';
  const rom = getRom();
  const dev = DEVICES[state.device];
  const plan = state.blockPlan;
  const canKernel = state.status === 'connected' && kernel;
  const selectedCount = state.selected.size;

  let body = '';
  if (!kernel) {
    body += '<p>Reflashing needs the kernel running: start npkern with NisProg, disconnect NisProg, then connect here in <b>Kernel running</b> mode at 62500 baud.</p>';
  }
  if (!rom) {
    body += '<p>No ROM is loaded. Load a ROM file in the Map Editor or the ROM &amp; Definitions tab first.</p>';
  } else if (plan && !plan.sizeOk) {
    body += `<p class="flash-warn">The ROM in Nissanity is ${formatBytes(rom.bytes.length)}, but the ${dev.name} needs exactly ${formatBytes(dev.size)}. Load or resize the correct file first.</p>`;
  } else if (plan && plan.sizeOk) {
    const changedBytes = plan.changed.filter(Boolean).length;
    body += `
      <p><b>${escapeHtml(rom.name)}</b> · ${formatBytes(rom.bytes.length)} · ${changedBytes
    ? `${changedBytes} erase block${changedBytes === 1 ? '' : 's'} edited vs the loaded file`
    : 'no edits vs the loaded file'}. Tick the blocks to write.</p>
      <div class="flash-table-wrap">
        <table class="flash-blocks">
          <thead><tr><th></th><th>#</th><th>Start</th><th>End</th><th>Size</th><th>State</th></tr></thead>
          <tbody>
            ${dev.blocks.map((b, i) => `
              <tr data-block-row="${i}" class="${plan.changed[i] ? 'changed' : 'same'}">
                <td><input type="checkbox" data-block="${i}" aria-label="Block ${i}" ${state.selected.has(i) ? 'checked' : ''} ${busy ? 'disabled' : ''}></td>
                <td>${i}</td>
                <td>${hex6(b.start)}</td>
                <td>${hex6(b.start + b.len - 1)}</td>
                <td>${formatBytes(b.len)}</td>
                <td data-block-tag>${blockTag(i)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="flash-row" style="margin-top:10px">
        <button class="btn small" data-flash-action="select-changed" ${busy ? 'disabled' : ''} data-i18n="flash.selectEdited">Ticked = edited</button>
        <button class="btn small" data-flash-action="select-all" ${busy ? 'disabled' : ''} data-i18n="flash.all">All</button>
        <button class="btn small" data-flash-action="select-none" ${busy ? 'disabled' : ''} data-i18n="flash.none">None</button>
        <span class="tool-sep"></span>
        <button class="btn" data-flash-action="verify" ${canKernel ? '' : 'disabled'} title="Compare the ROM in Nissanity with the ECU ROM (read only)" data-i18n="flash.checkEcu">Check against ECU</button>
        <button class="btn primary" data-flash-action="flash" ${canKernel && selectedCount && !busy ? '' : 'disabled'}>Reflash ticked blocks (${selectedCount})</button>
      </div>`;
  }
  if (kernel && state.status !== 'idle') {
    body += `<div class="flash-row" style="margin-top:10px"><button class="btn" data-flash-action="stop-kernel" ${busy ? 'disabled' : ''} data-i18n="flash.stopKernel">Stop kernel (ECU reset)</button></div>`;
  }

  els.flash.innerHTML = `<h3 data-i18n="flash.reflash">Reflash</h3>${body}`;
}

function renderProgress() {
  const p = state.progress;
  if (!p) {
    els.progress.innerHTML = '';
    return;
  }
  els.progress.innerHTML = `
    <div class="flash-progress">
      <div class="flash-prog-head"><span>${escapeHtml(p.label)}</span><span data-progress-note>${escapeHtml(p.note || '')}</span></div>
      <div class="flash-bar"><i data-progress-bar style="width:${p.total ? Math.min(100, (p.done / p.total) * 100).toFixed(1) : 0}%"></i></div>
      <div class="flash-prog-text"><span data-progress-text>${formatBytes(p.done)} / ${formatBytes(p.total)}</span><span>${p.total ? Math.floor((p.done / p.total) * 100) : 0}%</span></div>
    </div>`;
}

function renderMsg() {
  if (!els.msg) return;
  els.msg.textContent = state.msg ? state.msg.text : '';
  els.msg.className = 'rom-msg' + (state.msg ? ' ' + state.msg.kind : '');
}

function renderAll() {
  if (!root) return;
  renderLink();
  renderUpload();
  renderDump();
  renderFlash();
  renderProgress();
  renderMsg();
  renderLog();
}

/* ---------- events ---------- */

function onClick(e) {
  const btn = e.target.closest('[data-flash-action]');
  if (!btn || btn.disabled) return;
  const action = btn.dataset.flashAction;
  if (action === 'connect') { doConnect(); return; }
  if (action === 'disconnect') { doDisconnect(); return; }
  if (action === 'dump') { doDump(); return; }
  if (action === 'stop') { doStop(); return; }
  if (action === 'pick-kernel') { els.kernelFileInput.click(); return; }
  if (action === 'upload-kernel') { doUploadKernel(); return; }
  if (action === 'save-dump') { doSaveDump(); return; }
  if (action === 'load-dump') { doLoadDump(); return; }
  if (action === 'verify') { doVerify(); return; }
  if (action === 'flash') { doFlash(); return; }
  if (action === 'stop-kernel') { doStopKernel(); return; }
  const plan = state.blockPlan;
  if (action === 'select-all') {
    state.selected = new Set(plan ? plan.changed.map((_, i) => i) : []);
    renderAll();
  } else if (action === 'select-changed') {
    state.selected = new Set(plan ? plan.changed.map((c, i) => (c ? i : -1)).filter((i) => i >= 0) : []);
    renderAll();
  } else if (action === 'select-none') {
    state.selected = new Set();
    renderAll();
  }
}

function onInput(e) {
  const t = e.target;
  if (!t || !t.dataset || !t.dataset.flashText) return;
  if (t.dataset.flashText === 's27') state.s27Key = t.value;
  else if (t.dataset.flashText === 's36') state.s36Key = t.value;
  updateUploadButton();
}

function onChange(e) {
  const t = e.target;
  if (!t) return;
  if (t.id === 'flash-kernel-file') {
    const f = t.files && t.files[0];
    t.value = '';
    if (!f) return;
    f.arrayBuffer().then((buf) => {
      state.kernelFile = { name: f.name, bytes: new Uint8Array(buf) };
      state.msg = null;
      log(`Kernel file picked: ${f.name} (${formatBytes(buf.byteLength)}).`);
      renderAll();
    }).catch((err) => {
      setMsg('Could not read the kernel file: ' + friendlyError(err), 'err');
      renderAll();
    });
    return;
  }
  if (t.dataset && t.dataset.flashField) {
    const f = t.dataset.flashField;
    if (f === 'source') state.source = t.value;
    else if (f === 'mode') state.mode = t.value;
    else if (f === 'speed') state.speed = Number(t.value) || 10400;
    else if (f === 'device') {
      state.device = t.value;
      state.dumpBytes = null;
      state.dumpName = '';
      refreshPlan();
    }
    state.msg = null;
    renderAll();
    return;
  }
  if (t.dataset && t.dataset.block != null) {
    const i = Number(t.dataset.block);
    if (t.checked) state.selected.add(i);
    else state.selected.delete(i);
    renderAll();
  }
}

/* ---------- mount ---------- */

export function mount(el) {
  root = el;
  logs.length = 0;
  state.link = null;
  state.status = 'idle';
  state.ecuId = '';
  state.kernelId = '';
  state.msg = null;
  state.progress = null;
  state.blockPlan = null;
  state.verified = {};
  state.dumpBytes = null;
  state.dumpName = '';
  state.kernelFile = null;
  state.s27Key = '';
  state.s36Key = '';

  root.innerHTML = `
    <div class="flash-layout">
      <aside class="panel flash-side" id="flash-link"></aside>
      <section class="panel flash-center" id="flash-center">
        <div class="rom-msg" id="flash-msg" role="status"></div>
        <div id="flash-progress"></div>
        <div class="flash-section" id="flash-upload"></div>
        <div class="flash-section" id="flash-dump"></div>
        <div class="flash-section" id="flash-reflash"></div>
      </section>
      <aside class="panel flash-log">
        <div class="panel-head"><h3 data-i18n="flash.linkLog">Link log</h3><span class="hint" data-i18n="flash.newestLast">newest at the end</span></div>
        <ul class="flash-log-list" id="flash-log-list" aria-live="polite"></ul>
      </aside>
    </div>
    <input type="file" id="flash-kernel-file" accept=".bin,application/octet-stream" hidden>`;

  els.link = root.querySelector('#flash-link');
  els.msg = root.querySelector('#flash-msg');
  els.progress = root.querySelector('#flash-progress');
  els.upload = root.querySelector('#flash-upload');
  els.dump = root.querySelector('#flash-dump');
  els.flash = root.querySelector('#flash-reflash');
  els.logList = root.querySelector('#flash-log-list');
  els.kernelFileInput = root.querySelector('#flash-kernel-file');

  const def = activeDef();
  const guess = def && def.romid ? String(def.romid.memmodel || '').toLowerCase().replace(/^sh/, '') : '';
  if (DEVICES[guess]) state.device = guess;

  refreshPlan();

  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  subscribe(() => {
    refreshPlan();
    renderAll();
  });

  renderAll();
}

export function show() {
  if (!root) return;
  refreshPlan();
  renderAll();
}

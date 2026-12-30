// Data Logging: live OBD-II logging through an ELM327 adapter, import CSV logs,
// list them, export or delete them. Logs are used on the Gauges tab.
import { CHANNELS } from './channels.js';
import { addLog, removeLog, getLogs, parseLogCsv, subscribe as subscribeLogs, loadLogs } from './logbook.js';
import { download, nowTime, readFileText, escapeHtml, fmt } from './util.js';
import {
  OBD_CHANNELS, channelColumn, Elm327, LiveLogger, isNativeApp,
  SerialObdTransport, BleObdTransport, BridgeObdTransport, SimElmTransport, ObdError,
} from './obd.js';

const ui = {};
let loading = false;

// Live logging state. Keys stay in this module; nothing here is saved except finished logs.
const live = {
  transport: null,
  elm: null,
  connected: false,
  busy: false,
  running: false,
  logger: null,
  supported: null, // Set of PIDs, or null when the ECU did not list them
  channels: [],
  ticks: new Set(),
  baro: 101.325,
  lastLog: null,
};

function setMsg(text, kind = '') {
  if (!ui.msg) return;
  ui.msg.textContent = text;
  ui.msg.className = 'log-msg' + (kind ? ' ' + kind : '');
}

function setLiveMsg(text, kind = '') {
  if (!ui.liveMsg) return;
  ui.liveMsg.textContent = text;
  ui.liveMsg.className = 'log-msg' + (kind ? ' ' + kind : '');
}

function errText(err) {
  return err && err.message ? err.message : String(err);
}

function exportLog(log) {
  if (!log || !log.samples.length) return;
  const cols = Array.isArray(log.columns) && log.columns.length
    ? log.columns
    : CHANNELS;
  const head = ['time_s', ...cols.map((c) => c.key)];
  const lines = [head.join(',')];
  for (const s of log.samples) {
    lines.push([
      s.t.toFixed(2),
      ...cols.map((c) => (Number.isFinite(s[c.key]) ? s[c.key].toFixed(2) : '')),
    ].join(','));
  }
  const safeName = String(log.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'log';
  download(`nissanity-${safeName}.csv`, lines.join('\n') + '\n', 'text/csv');
}

function renderLogs() {
  const logs = getLogs();
  ui.logCount.textContent = logs.length ? `${logs.length} saved` : '';
  if (!logs.length) {
    ui.logsBody.innerHTML = '<div class="empty" data-i18n-html="log.empty">No logs yet. Use <b>Live logging</b> above, or press <b>Import CSV</b> to add a data log. Open it on the Gauges tab.</div>';
    return;
  }
  const rows = logs.map((log) => {
    const s = log.samples;
    const dur = s.length ? s[s.length - 1].t : 0;
    let peakRpm = 0;
    let peakBoost = -Infinity;
    let peakKnock = -Infinity;
    let hasBoost = false;
    let hasKnock = false;
    for (const x of s) {
      if (Number.isFinite(x.rpm) && x.rpm > peakRpm) peakRpm = x.rpm;
      if (Number.isFinite(x.boost)) { hasBoost = true; if (x.boost > peakBoost) peakBoost = x.boost; }
      if (Number.isFinite(x.knock)) { hasKnock = true; if (x.knock > peakKnock) peakKnock = x.knock; }
    }
    const tag = log.live ? '<span class="log-tag live">LIVE</span>' : log.imported ? '<span class="log-tag">CSV</span>' : '';
    return `<tr>
      <td><span class="log-name">${escapeHtml(log.name)}${tag}</span></td>
      <td>${escapeHtml(log.started)}</td>
      <td>${dur.toFixed(1)} s</td>
      <td>${s.length}</td>
      <td>${(log.columns || []).length || '--'}</td>
      <td>${peakRpm > 0 ? Math.round(peakRpm) : '--'}</td>
      <td>${hasBoost ? peakBoost.toFixed(1) : '--'}</td>
      <td>${hasKnock ? peakKnock.toFixed(1) : '--'}</td>
      <td class="row-actions">
        <button class="btn small" data-log-export="${log.id}" ${s.length ? '' : 'disabled'} data-i18n="log.exportCsv">Export CSV</button>
        <button class="btn small" data-log-delete="${log.id}" data-i18n="log.delete">Delete</button>
      </td>
    </tr>`;
  }).join('');
  ui.logsBody.innerHTML = `
    <table class="logs-table">
      <thead><tr><th>Log</th><th>Started</th><th>Duration</th><th>Samples</th><th>Channels</th><th>Peak RPM</th><th>Peak boost</th><th>Peak knock</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

/* ---------- Live logging view ---------- */

function updateConnFields() {
  if (!ui.liveConn) return;
  const v = ui.liveConn.value;
  for (const el of ui.liveRoot.querySelectorAll('[data-live-conn]')) {
    el.hidden = el.dataset.liveConn !== v;
  }
}

function updateLiveButtons() {
  if (!ui.liveConnect) return;
  const connected = live.connected;
  const busy = live.busy;
  ui.liveConnect.disabled = busy || connected;
  ui.liveConnect.textContent = busy ? 'Connecting...' : connected ? 'Adapter connected' : 'Connect adapter';
  ui.liveDisconnect.disabled = busy || !connected || live.running;
  ui.liveStart.disabled = busy || !connected || live.running || live.ticks.size === 0;
  ui.liveStop.disabled = !live.running;
  ui.liveSave.disabled = live.running || !live.lastLog;
  ui.liveConn.disabled = busy || connected;
  ui.liveBaud.disabled = busy || connected;
  ui.liveHost.disabled = busy || connected;
  ui.livePort.disabled = busy || connected;
  ui.liveState.textContent = live.running
    ? 'logging'
    : connected ? 'adapter connected' : busy ? 'working' : 'not connected';
  ui.liveState.className = 'hint' + (live.running ? ' live-on' : '');
}

function renderLiveChannels() {
  if (!live.connected || !live.channels.length) {
    ui.liveChannels.innerHTML = '';
    return;
  }
  const tiles = live.channels.map((ch) => `
    <label class="obd-channel">
      <input type="checkbox" data-live-ch="${ch.key}" ${live.ticks.has(ch.key) ? 'checked' : ''} ${live.running ? 'disabled' : ''}>
      <span>${escapeHtml(ch.label)}</span>
      <span class="obd-pid">PID ${ch.pid.toString(16).toUpperCase().padStart(2, '0')}</span>
    </label>`).join('');
  ui.liveChannels.innerHTML = `<div class="obd-channels">${tiles}</div>`;
}

function renderLiveValues() {
  const channels = live.channels.filter((ch) => live.ticks.has(ch.key));
  if (!channels.length) {
    ui.liveValues.innerHTML = '';
    return;
  }
  ui.liveValues.innerHTML = `<div class="obd-values">${channels.map((ch) => `
    <div class="obd-value">
      <span class="obd-v-label">${escapeHtml(ch.label)}</span>
      <span class="obd-v-read"><span class="obd-v-num" data-live-val="${ch.key}">--</span><span class="obd-v-unit">${escapeHtml(ch.unit)}</span></span>
    </div>`).join('')}</div>`;
}

function updateLiveSample(row, n) {
  for (const ch of live.channels) {
    if (!(ch.key in row)) continue;
    const el = ui.liveValues.querySelector(`[data-live-val="${ch.key}"]`);
    if (el) el.textContent = fmt(row[ch.key], ch.dec);
  }
  ui.liveStats.textContent = `${n} samples · ${row.t.toFixed(1)} s · ${(n / Math.max(0.2, row.t)).toFixed(1)} samples/s`;
}

function buildLiveLog({ name, startedAt, columns, samples }) {
  const stats = new Map();
  let peakRpm = 0;
  let peakBoost = -Infinity;
  let hasBoost = false;
  for (const s of samples) {
    for (const c of columns) {
      const v = s[c.key];
      if (!Number.isFinite(v)) continue;
      const st = stats.get(c.key);
      if (!st) stats.set(c.key, { min: v, max: v });
      else {
        if (v < st.min) st.min = v;
        if (v > st.max) st.max = v;
      }
    }
    if (Number.isFinite(s.rpm) && s.rpm > peakRpm) peakRpm = s.rpm;
    if (Number.isFinite(s.boost)) { hasBoost = true; if (s.boost > peakBoost) peakBoost = s.boost; }
  }
  const cols = columns.map((c) => {
    const st = stats.get(c.key);
    const dataMin = st ? st.min : null;
    const dataMax = st ? st.max : null;
    return {
      ...c,
      min: c.min == null ? dataMin : c.min,
      max: c.max == null ? dataMax : c.max,
      dataMin,
      dataMax,
    };
  });
  return {
    id: 'live-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
    name,
    started: startedAt.toLocaleString(),
    imported: false,
    live: true,
    samples,
    columns: cols,
    t0: 0,
    peaks: { rpm: peakRpm || null, boost: hasBoost ? peakBoost : null, knock: null },
  };
}

function liveGone() {
  if (!live.connected) return;
  live.connected = false;
  if (live.logger) live.logger.stop();
  setLiveMsg('The adapter disconnected. Connect again to keep logging.', 'error');
  renderLiveChannels();
  updateLiveButtons();
}

async function doLiveConnect() {
  if (live.busy || live.connected) return;
  live.busy = true;
  updateLiveButtons();
  let transport = null;
  try {
    const conn = ui.liveConn.value;
    if (conn === 'usb') {
      transport = new SerialObdTransport({ baudRate: Number(ui.liveBaud.value) || 38400 });
    } else if (conn === 'wifi') {
      transport = new BridgeObdTransport({
        host: (ui.liveHost.value || '').trim() || '192.168.0.10',
        port: Number(ui.livePort.value) || 35000,
      });
    } else if (conn === 'ble') {
      transport = new BleObdTransport();
    } else {
      transport = new SimElmTransport();
    }
    setLiveMsg(conn === 'sim' ? 'Starting the simulated ELM327...' : 'Opening the adapter...', '');
    await transport.open();
    const elm = new Elm327(transport);
    live.transport = transport;
    live.elm = elm;
    setLiveMsg('Resetting the adapter (ATZ)...', '');
    const banner = await elm.init();
    setLiveMsg('Reading the PIDs the ECU supports...', '');
    let supported = null;
    let detectNote = '';
    try {
      supported = await elm.detectSupported();
    } catch (err) {
      supported = null;
      detectNote = errText(err);
    }
    live.baro = 101.325;
    if (supported && supported.has(0x33)) {
      try {
        const b = await elm.readPid(0x33, 1);
        if (b[0] > 50 && b[0] < 120) live.baro = b[0];
      } catch {
        // Keep the standard value.
      }
    }
    live.supported = supported;
    live.channels = OBD_CHANNELS.filter((ch) => !supported || supported.has(ch.pid));
    if (!live.channels.length) {
      throw new ObdError('The ECU lists no OBD-II PIDs that Nissanity knows. Use a Nissan with OBD-II support, or check the adapter.', 'NOPID');
    }
    live.ticks = new Set(live.channels.filter((ch) => ch.default).map((ch) => ch.key));
    if (!live.ticks.size) live.ticks.add(live.channels[0].key);
    live.connected = true;
    transport.onClose = () => liveGone();
    renderLiveChannels();
    renderLiveValues();
    ui.liveStats.textContent = '';
    const note = supported
      ? `${live.channels.length} channels supported by the ECU.`
      : `The ECU did not list its PIDs (${detectNote}). Tick the channels you need.`;
    setLiveMsg(`Connected: ${banner}. ${note} Press Start logging.`, 'ok');
  } catch (err) {
    try { if (live.elm) await live.elm.close(); } catch { /* ignore */ }
    try { if (transport) await transport.close(); } catch { /* ignore */ }
    live.elm = null;
    live.transport = null;
    live.connected = false;
    live.supported = null;
    live.channels = [];
    live.ticks = new Set();
    renderLiveChannels();
    renderLiveValues();
    setLiveMsg(errText(err), 'error');
  }
  live.busy = false;
  updateLiveButtons();
}

async function doLiveDisconnect() {
  if (!live.connected && !live.elm) return;
  if (live.logger) live.logger.stop();
  for (let i = 0; live.running && i < 40; i++) await new Promise((r) => setTimeout(r, 100));
  try { if (live.elm) await live.elm.close(); } catch { /* ignore */ }
  live.elm = null;
  live.transport = null;
  live.connected = false;
  live.supported = null;
  live.channels = [];
  live.ticks = new Set();
  renderLiveChannels();
  renderLiveValues();
  ui.liveStats.textContent = '';
  setLiveMsg('Disconnected.', '');
  updateLiveButtons();
}

async function doLiveStart() {
  if (!live.connected || live.running || !live.elm) return;
  const channels = live.channels.filter((ch) => live.ticks.has(ch.key));
  if (!channels.length) {
    setLiveMsg('Tick at least one channel.', 'error');
    updateLiveButtons();
    return;
  }
  const startedAt = new Date();
  const name = `Live log ${startedAt.toLocaleTimeString([], { hour12: false }).replace(/:/g, '-')}`;
  const samples = [];
  const columns = channels.map(channelColumn);
  const logger = new LiveLogger(live.elm, {
    channels,
    ctx: { baro: live.baro },
    onSample: (row, n) => {
      samples.push(row);
      updateLiveSample(row, n);
    },
  });
  live.logger = logger;
  live.running = true;
  live.lastLog = null;
  renderLiveChannels(); // checkboxes off while logging
  setLiveMsg(`Logging ${channels.length} channels. Leave this tab open.`, '');
  updateLiveButtons();
  let error = null;
  try {
    await logger.run();
  } catch (err) {
    error = err;
  }
  live.running = false;
  live.logger = null;
  if (samples.length) {
    const log = buildLiveLog({ name, startedAt, columns, samples });
    addLog(log);
    live.lastLog = log;
    renderLogs();
    const dur = samples[samples.length - 1].t;
    if (error) {
      setLiveMsg(`Logging stopped: ${errText(error)} Saved "${log.name}" (${samples.length} samples, ${dur.toFixed(1)} s) in Data logs below.`, 'error');
    } else {
      setLiveMsg(`Saved "${log.name}": ${samples.length} samples, ${channels.length} channels, ${dur.toFixed(1)} s. It is in Data logs below (play it on the Gauges tab), or press Save CSV.`, 'ok');
    }
  } else {
    setLiveMsg(error ? 'Logging failed: ' + errText(error) : 'Logging stopped before the first sample.', 'error');
  }
  if (live.connected) renderLiveChannels();
  updateLiveButtons();
}

function doLiveSave() {
  if (live.lastLog) exportLog(live.lastLog);
}

/* ---------- Mount ---------- */

export function mount(el) {
  ui.root = el;

  el.innerHTML = `
    <div class="panel obd-panel" id="obd-panel">
      <div class="panel-head">
        <h3 data-i18n="log.liveLogging">Live logging</h3>
        <span class="hint" id="live-state">not connected</span>
      </div>
      <div id="live-root">
        <div class="obd-conn">
          <label>Connection
            <select class="value-input" id="live-conn">
              <option value="usb" data-i18n="log.connUsb">USB OBD-II cable (Serial)</option>
              <option value="wifi" data-i18n="log.connWifi">ELM327 WiFi</option>
              <option value="ble" data-i18n="log.connBle">ELM327 Bluetooth (BLE)</option>
              <option value="sim" data-i18n="log.connSim">Simulated ELM327 (demo)</option>
            </select>
          </label>
          <label data-live-conn="usb">Port speed
            <select class="value-input" id="live-baud">
              <option value="38400">38400</option>
              <option value="115200">115200</option>
            </select>
          </label>
          <label data-live-conn="wifi" hidden>WiFi adapter address
            <input class="value-input" id="live-host" value="192.168.0.10" spellcheck="false" autocomplete="off">
          </label>
          <label data-live-conn="wifi" hidden>Port
            <input class="value-input" id="live-port" value="35000" spellcheck="false" inputmode="numeric" autocomplete="off">
          </label>
          <button class="btn primary" id="live-connect" data-i18n="log.connect">Connect adapter</button>
          <button class="btn" id="live-disconnect" disabled data-i18n="log.disconnect">Disconnect</button>
        </div>
        <div class="log-msg" id="live-msg" role="status"></div>
        <div id="live-channels"></div>
        <div class="obd-controls">
          <button class="btn primary" id="live-start" disabled data-i18n="log.start">Start logging</button>
          <button class="btn recording" id="live-stop" disabled data-i18n="log.stop">Stop logging</button>
          <button class="btn" id="live-save" disabled data-i18n="log.saveCsv">Save CSV</button>
          <span class="hint" id="live-stats"></span>
        </div>
        <div id="live-values"></div>
        <div class="side-note" data-i18n-html="log.liveNote">Live logging reads standard OBD-II data (Mode 01) through an ELM327-compatible adapter. USB OBD-II cables use the serial port (Chrome or Edge). ELM327 Bluetooth <b>LE</b> adapters use Web Bluetooth. ELM327 WiFi needs the Nissanity desktop app, because a web page cannot open a network socket by itself. Pick <b>Simulated ELM327 (demo)</b> to try it without a car.</div>
      </div>
    </div>

    <div class="panel logs-panel">
      <div class="panel-head">
        <h3 data-i18n="log.dataLogs">Data logs</h3>
        <div class="head-actions">
          <span class="hint" id="log-count"></span>
          <input type="file" id="log-import" accept=".csv,text/csv" hidden>
          <button class="btn primary" id="log-import-btn" data-i18n="log.importCsv">Import CSV</button>
        </div>
      </div>
      <div class="log-msg" id="log-msg" role="status"></div>
      <div id="logs-body"></div>
      <div class="side-note" data-i18n="log.logsNote">Every log (live or imported) stays in this tab. Export CSV saves it to your computer. Play any log on the Gauges tab.</div>
    </div>
  `;

  ui.logsBody = el.querySelector('#logs-body');
  ui.logCount = el.querySelector('#log-count');
  ui.importBtn = el.querySelector('#log-import-btn');
  ui.importInput = el.querySelector('#log-import');
  ui.msg = el.querySelector('#log-msg');

  ui.liveRoot = el.querySelector('#live-root');
  ui.liveConn = el.querySelector('#live-conn');
  ui.liveBaud = el.querySelector('#live-baud');
  ui.liveHost = el.querySelector('#live-host');
  ui.livePort = el.querySelector('#live-port');
  ui.liveConnect = el.querySelector('#live-connect');
  ui.liveDisconnect = el.querySelector('#live-disconnect');
  ui.liveStart = el.querySelector('#live-start');
  ui.liveStop = el.querySelector('#live-stop');
  ui.liveSave = el.querySelector('#live-save');
  ui.liveStats = el.querySelector('#live-stats');
  ui.liveState = el.querySelector('#live-state');
  ui.liveMsg = el.querySelector('#live-msg');
  ui.liveChannels = el.querySelector('#live-channels');
  ui.liveValues = el.querySelector('#live-values');

  if (isNativeApp()) {
    const usb = ui.liveConn.querySelector('option[value="usb"]');
    if (usb) usb.remove();
    ui.liveConn.value = 'ble';
  }

  subscribeLogs(() => renderLogs());
  renderLogs();
  void loadLogs();
  updateConnFields();
  updateLiveButtons();

  ui.liveConn.addEventListener('change', updateConnFields);
  ui.liveConnect.addEventListener('click', doLiveConnect);
  ui.liveDisconnect.addEventListener('click', doLiveDisconnect);
  ui.liveStart.addEventListener('click', doLiveStart);
  ui.liveStop.addEventListener('click', () => {
    if (live.logger) live.logger.stop();
  });
  ui.liveSave.addEventListener('click', doLiveSave);
  ui.liveChannels.addEventListener('change', (e) => {
    const cb = e.target.closest('[data-live-ch]');
    if (!cb) return;
    if (cb.checked) live.ticks.add(cb.dataset.liveCh);
    else live.ticks.delete(cb.dataset.liveCh);
    renderLiveValues();
    updateLiveButtons();
  });

  ui.importBtn.addEventListener('click', () => {
    ui.importInput.value = '';
    ui.importInput.click();
  });

  ui.importInput.addEventListener('change', async () => {
    const file = ui.importInput.files && ui.importInput.files[0];
    if (!file) return;
    if (loading) return;
    loading = true;
    try {
      const text = await readFileText(file);
      const log = parseLogCsv(text, file.name);
      addLog(log);
      renderLogs();
      const dur = log.samples.length ? log.samples[log.samples.length - 1].t : 0;
      setMsg(`Loaded ${log.name} at ${nowTime()}: ${log.samples.length} samples, ${log.columns.length} channels, ${dur.toFixed(1)} s. Show it on the Gauges tab.`, 'ok');
    } catch (err) {
      setMsg('Could not import CSV: ' + (err && err.message ? err.message : 'unknown error'), 'error');
    } finally {
      loading = false;
      ui.importInput.value = '';
    }
  });

  ui.logsBody.addEventListener('click', (e) => {
    const exp = e.target.closest('[data-log-export]');
    if (exp) {
      const log = getLogs().find((l) => l.id === exp.dataset.logExport);
      exportLog(log);
      return;
    }
    const del = e.target.closest('[data-log-delete]');
    if (del) {
      removeLog(del.dataset.logDelete);
      renderLogs();
    }
  });
}

export function show() {
  if (!ui.root) return;
  renderLogs();
}

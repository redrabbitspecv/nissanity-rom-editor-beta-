// Data Logging: import CSV logs, list them, export or delete them.
// Logs are used on the Gauges tab for playback. There is no live engine stream.
import { CHANNELS } from './channels.js';
import { addLog, removeLog, getLogs, parseLogCsv } from './logbook.js';
import { download, nowTime, readFileText, escapeHtml } from './util.js';

const ui = {};
let loading = false;

function setMsg(text, kind = '') {
  if (!ui.msg) return;
  ui.msg.textContent = text;
  ui.msg.className = 'log-msg' + (kind ? ' ' + kind : '');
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
  const safeName = log.name.toLowerCase().replace(/\s+/g, '-');
  download(`nissanity-${safeName}.csv`, lines.join('\n') + '\n', 'text/csv');
}

function renderLogs() {
  const logs = getLogs();
  ui.logCount.textContent = logs.length ? `${logs.length} saved` : '';
  if (!logs.length) {
    ui.logsBody.innerHTML = '<div class="empty">No logs yet. Press <b>Import CSV</b> to add a data log, then open it on the Gauges tab.</div>';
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
    return `<tr>
      <td><span class="log-name">${escapeHtml(log.name)}${log.imported ? '<span class="log-tag">CSV</span>' : ''}</span></td>
      <td>${escapeHtml(log.started)}</td>
      <td>${dur.toFixed(1)} s</td>
      <td>${s.length}</td>
      <td>${(log.columns || []).length || '--'}</td>
      <td>${peakRpm > 0 ? Math.round(peakRpm) : '--'}</td>
      <td>${hasBoost ? peakBoost.toFixed(1) : '--'}</td>
      <td>${hasKnock ? peakKnock.toFixed(1) : '--'}</td>
      <td class="row-actions">
        <button class="btn small" data-log-export="${log.id}" ${s.length ? '' : 'disabled'}>Export CSV</button>
        <button class="btn small" data-log-delete="${log.id}">Delete</button>
      </td>
    </tr>`;
  }).join('');
  ui.logsBody.innerHTML = `
    <table class="logs-table">
      <thead><tr><th>Log</th><th>Started</th><th>Duration</th><th>Samples</th><th>Channels</th><th>Peak RPM</th><th>Peak boost</th><th>Peak knock</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

export function mount(el) {
  ui.root = el;

  el.innerHTML = `
    <div class="panel logs-panel">
      <div class="panel-head">
        <h3>Data logs</h3>
        <div class="head-actions">
          <span class="hint" id="log-count"></span>
          <input type="file" id="log-import" accept=".csv,text/csv" hidden>
          <button class="btn primary" id="log-import-btn">Import CSV</button>
        </div>
      </div>
      <div class="log-msg" id="log-msg" role="status"></div>
      <div id="logs-body"></div>
      <div class="side-note">Nissanity has no live engine connection. Add a data log with Import CSV, then play it on the Gauges tab.</div>
    </div>
  `;

  ui.logsBody = el.querySelector('#logs-body');
  ui.logCount = el.querySelector('#log-count');
  ui.importBtn = el.querySelector('#log-import-btn');
  ui.importInput = el.querySelector('#log-import');
  ui.msg = el.querySelector('#log-msg');

  renderLogs();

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

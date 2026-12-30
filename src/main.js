// Nissanity mobile app shell: tabs, clock and module wiring.
import { mount as mountLog, show as showLog } from './datalog.js';
import { mount as mountGauges, show as showGauges } from './gauges.js';
import { mount as mountDataLab, show as showDataLab } from './datalab.js';
import { initSettings, mount as mountSettings, show as showSettings } from './settings.js';
import { translateDom } from './i18n.js';

initSettings();

mountLog(document.querySelector('#view-log'));
mountGauges(document.querySelector('#view-gauges'));
mountDataLab(document.querySelector('#view-datalab'));
mountSettings(document.querySelector('#view-settings'));
translateDom(document);

const tabs = [...document.querySelectorAll('.tab')];

function activate(name) {
  tabs.forEach((t) => {
    const on = t.dataset.tab === name;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('active', v.id === 'view-' + name);
  });
  if (name === 'log') showLog();
  if (name === 'gauges') showGauges();
  if (name === 'datalab') showDataLab();
  if (name === 'settings') showSettings();
}

tabs.forEach((t) => t.addEventListener('click', () => activate(t.dataset.tab)));

activate('log');

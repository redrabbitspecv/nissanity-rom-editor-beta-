// Nissanity app shell: tabs, clock and module wiring.
import { initStore } from './romstore.js';
import { mount as mountMaps, show as showMaps } from './maps.js';
import { mount as mountLog, show as showLog } from './datalog.js';
import { mount as mountGauges, show as showGauges } from './gauges.js';
import { mount as mountCompare, show as showCompare } from './compare.js';
import { mount as mountDataLab, show as showDataLab } from './datalab.js';
import { mount as mountRom, show as showRom } from './romdefs.js';
import { mount as mountFlash, show as showFlash } from './flashtool.js';
import { initSettings, mount as mountSettings, show as showSettings } from './settings.js';
import { translateDom } from './i18n.js';
import { nowTime } from './util.js';

initSettings();
initStore();

mountMaps(document.querySelector('#view-maps'));
mountLog(document.querySelector('#view-log'));
mountGauges(document.querySelector('#view-gauges'));
mountCompare(document.querySelector('#view-compare'));
mountDataLab(document.querySelector('#view-datalab'));
mountRom(document.querySelector('#view-rom'));
mountFlash(document.querySelector('#view-flash'));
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
  if (name === 'maps') showMaps();
  if (name === 'log') showLog();
  if (name === 'gauges') showGauges();
  if (name === 'compare') showCompare();
  if (name === 'datalab') showDataLab();
  if (name === 'rom') showRom();
  if (name === 'flash') showFlash();
  if (name === 'settings') showSettings();
}

tabs.forEach((t) => t.addEventListener('click', () => activate(t.dataset.tab)));

const clock = document.querySelector('#clock');
const paintClock = () => { clock.textContent = nowTime(); };
paintClock();
setInterval(paintClock, 1000);

activate('maps');

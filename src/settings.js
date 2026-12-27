// Settings tab: language, color theme and app updates.
// Language and theme are saved in this browser. Updates replace the desktop exe.
import { escapeHtml, storageGet, storageSet } from './util.js';
import { THEMES, DEFAULT_THEME, themeById, themeName } from './themes.js';
import { LANGS, getLang, normalizeLang, setLang, t, translateDom, initI18n } from './i18n.js';

let root = null;
let extraMsg = '';

export function getTheme() {
  const saved = storageGet('theme', DEFAULT_THEME);
  return themeById(saved).id;
}

export function applyTheme(id) {
  const theme = themeById(id);
  if (theme.id === DEFAULT_THEME) document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme.id);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme.swatches[0]);
  return theme.id;
}

export function setTheme(id) {
  const theme = themeById(id);
  applyTheme(theme.id);
  storageSet('theme', theme.id);
  render();
  window.dispatchEvent(new CustomEvent('nissanity:themechange', { detail: { theme: theme.id } }));
}

export function initSettings() {
  initI18n();
  applyTheme(getTheme());
}

// ---------- App updates ----------
// The desktop exe serves /__app and /__update/*. The browser site has no updater.
const U = {
  phase: 'loading', // loading | web | source | idle | checking | uptodate | available | downloading | downloaded | installing | reload | error
  current: '',
  latest: '',
  url: '',
  asset: null,
  received: 0,
  total: 0,
  error: '',
  timer: null,
};

let updateStarted = false;

async function initUpdate() {
  try {
    const res = await fetch('./__app', { cache: 'no-store' });
    if (!res.ok) throw new Error('not desktop');
    const info = await res.json();
    if (!info || typeof info.version !== 'string') throw new Error('not desktop');
    U.current = info.version;
    U.phase = info.canUpdate ? 'idle' : 'source';
  } catch {
    U.phase = 'web';
  }
  updatePanel();
}

function fill(tpl, v) {
  return String(tpl).replace('{v}', v == null ? '' : String(v));
}

function fmtSize(n) {
  return (n / (1024 * 1024)).toFixed(1);
}

function pct() {
  if (!U.total) return 0;
  return Math.min(100, Math.round((U.received / U.total) * 100));
}

function progressText() {
  if (!U.total) return `${fmtSize(U.received)} MB`;
  return `${fmtSize(U.received)} / ${fmtSize(U.total)} MB (${pct()}%)`;
}

async function checkForUpdate() {
  if (U.phase === 'checking') return;
  U.phase = 'checking';
  U.error = '';
  updatePanel();
  try {
    const res = await fetch('./__update/check', { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(data.error || t('settings.update.failed'));
    U.current = data.current || U.current;
    U.latest = data.latest || '';
    U.url = data.url || '';
    U.asset = data.asset || null;
    if (!data.newer) U.phase = 'uptodate';
    else if (!data.asset) {
      U.phase = 'error';
      U.error = t('settings.update.noAsset');
    } else U.phase = 'available';
  } catch (err) {
    U.phase = 'error';
    const msg = err && err.message ? err.message : '';
    U.error = msg && msg !== 'Failed to fetch' && msg !== 'Load failed' ? msg : t('settings.update.network');
  }
  updatePanel();
}

async function downloadUpdate() {
  U.phase = 'downloading';
  U.received = 0;
  U.total = U.asset ? U.asset.size : 0;
  U.error = '';
  updatePanel();
  try {
    const res = await fetch('./__update/download', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(data.error || t('settings.update.failed'));
  } catch (err) {
    U.phase = 'error';
    U.error = (err && err.message) || t('settings.update.failed');
    updatePanel();
    return;
  }
  pollProgress();
}

function pollProgress() {
  clearTimeout(U.timer);
  const tick = async () => {
    try {
      const res = await fetch('./__update/progress', { cache: 'no-store' });
      const data = await res.json();
      if (data.latest) U.latest = data.latest;
      U.received = data.received || 0;
      U.total = data.total || U.total;
      if (data.phase === 'downloaded') {
        U.phase = 'downloaded';
        updatePanel();
        return;
      }
      if (data.phase === 'downloading') {
        paintProgress();
        U.timer = setTimeout(tick, 400);
        return;
      }
      U.phase = 'error';
      U.error = data.error || t('settings.update.failed');
      updatePanel();
    } catch {
      U.phase = 'error';
      U.error = t('settings.update.network');
      updatePanel();
    }
  };
  U.timer = setTimeout(tick, 250);
}

function paintProgress() {
  const bar = root && root.querySelector('#upd-bar');
  const text = root && root.querySelector('#upd-progress');
  if (bar) bar.style.width = pct() + '%';
  if (text) text.textContent = progressText();
}

async function installUpdate() {
  U.phase = 'installing';
  U.error = '';
  updatePanel();
  try {
    const res = await fetch('./__update/install', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      U.phase = 'error';
      U.error = data.error || t('settings.update.installFailed');
      updatePanel();
      return;
    }
  } catch {
    // The server can stop before it sends the answer. Wait for it to come back.
  }
  waitForRestart();
}

function waitForRestart() {
  clearTimeout(U.timer);
  const started = Date.now();
  const expected = U.latest;
  const tick = async () => {
    try {
      const res = await fetch('./__app', { cache: 'no-store' });
      if (res.ok) {
        const info = await res.json();
        const fresh = expected ? info.version === expected : info.version !== U.current;
        if (fresh) {
          location.reload();
          return;
        }
      }
    } catch {
      // The app is still restarting.
    }
    if (Date.now() - started > 30000) {
      U.phase = 'reload';
      updatePanel();
      return;
    }
    U.timer = setTimeout(tick, 600);
  };
  U.timer = setTimeout(tick, 900);
}

function updateInner() {
  const v = (s) => escapeHtml(String(s == null ? '' : s));
  const cur = U.current ? `<p class="upd-line">${t('settings.update.current')} <b>${v(U.current)}</b></p>` : '';
  switch (U.phase) {
    case 'loading':
      return `<p class="upd-note">${t('settings.update.loading')}</p>`;
    case 'web':
      return `<p class="upd-note">${t('settings.update.webOnly')}</p>`;
    case 'source':
      return `${cur}<p class="upd-note">${t('settings.update.sourceOnly')}</p>`;
    case 'idle':
      return `${cur}<div class="upd-actions"><button class="btn primary" data-update-action="check">${t('settings.update.check')}</button></div>`;
    case 'checking':
      return `${cur}<div class="upd-actions"><button class="btn primary" disabled>${t('settings.update.checking')}</button></div>`;
    case 'uptodate':
      return `${cur}<p class="upd-msg ok">${v(fill(t('settings.update.upToDate'), U.current))}</p>
        <div class="upd-actions"><button class="btn" data-update-action="check">${t('settings.update.again')}</button></div>`;
    case 'available':
      return `${cur}<p class="upd-msg">${v(fill(t('settings.update.available'), U.latest))}</p>
        <div class="upd-actions">
          <button class="btn primary" data-update-action="download">${t('settings.update.download')}</button>
          <button class="btn" data-update-action="check">${t('settings.update.again')}</button>
          ${U.url ? `<a class="upd-link" href="${v(U.url)}" target="_blank" rel="noopener">${t('settings.update.releaseNotes')}</a>` : ''}
        </div>`;
    case 'downloading':
      return `${cur}<p class="upd-msg">${v(fill(t('settings.update.downloading'), U.latest))}</p>
        <div class="upd-bar"><span id="upd-bar" style="width:${pct()}%"></span></div>
        <p class="upd-note" id="upd-progress">${v(progressText())}</p>`;
    case 'downloaded':
      return `${cur}<p class="upd-msg ok">${v(fill(t('settings.update.downloaded'), U.latest))}</p>
        <div class="upd-actions"><button class="btn primary" data-update-action="install">${t('settings.update.install')}</button></div>`;
    case 'installing':
      return `${cur}<p class="upd-msg">${t('settings.update.installing')}</p>`;
    case 'reload':
      return `${cur}<p class="upd-msg err">${t('settings.update.reloadHint')}</p>`;
    case 'error':
      return `${cur}<p class="upd-msg err">${v(U.error || t('settings.update.failed'))}</p>
        <div class="upd-actions"><button class="btn primary" data-update-action="check">${t('settings.update.again')}</button></div>`;
    default:
      return '';
  }
}

function updatePanel() {
  const body = root && root.querySelector('#upd-body');
  if (body) body.innerHTML = updateInner();
}

function render() {
  if (!root) return;
  const lang = getLang();
  const theme = getTheme();

  root.innerHTML = `
    <div class="settings-grid">
      <section class="panel settings-panel">
        <div class="panel-head">
          <h3 data-i18n="settings.language.title">${t('settings.language.title')}</h3>
        </div>
        <div class="settings-body">
          <p class="settings-note" data-i18n="settings.language.hint">${t('settings.language.hint')}</p>
          <div class="lang-group" role="group" aria-label="${t('settings.language.group')}">
            ${LANGS.map((l) => `
              <button class="lang-btn${l.id === lang ? ' active' : ''}" data-lang="${l.id}" aria-pressed="${l.id === lang ? 'true' : 'false'}">
                <span class="lang-code">${l.id.toUpperCase()}</span>
                <span>${l.label}</span>
              </button>`).join('')}
          </div>
        </div>
      </section>

      <section class="panel settings-panel">
        <div class="panel-head">
          <h3 data-i18n="settings.theme.title">${t('settings.theme.title')}</h3>
          <span class="hint" data-i18n="settings.theme.hint">${t('settings.theme.hint')}</span>
        </div>
        <div class="theme-grid" role="group" aria-label="${t('settings.theme.group')}">
          ${THEMES.map((th) => `
            <button class="theme-card${th.id === theme ? ' active' : ''}" data-theme-id="${th.id}" aria-pressed="${th.id === theme ? 'true' : 'false'}">
              <span class="theme-swatches">${th.swatches.map((c) => `<span style="background:${c}"></span>`).join('')}</span>
              <span class="theme-name">${themeName(th, lang)}</span>
              ${th.id === DEFAULT_THEME ? `<span class="theme-tag">${lang === 'fr' ? 'Par défaut' : lang === 'es' ? 'Predeterminado' : 'Default'}</span>` : ''}
            </button>`).join('')}
        </div>
      </section>

      <section class="panel settings-panel settings-update">
        <div class="panel-head">
          <h3 data-i18n="settings.update.title">${t('settings.update.title')}</h3>
          <span class="hint" data-i18n="settings.update.hint">${t('settings.update.hint')}</span>
        </div>
        <div class="settings-body upd-body" id="upd-body">${updateInner()}</div>
      </section>

      <section class="panel settings-panel settings-update">
        <div class="settings-body upd-body">
          <div class="upd-actions">
            <button class="btn" data-extra="fast">make your car fast</button>
            <button class="btn" data-extra="bdso">bdso</button>
            <a class="btn" href="https://www.youtube.com/@red_rabbit_specv" target="_blank" rel="noopener">Red Rabbit SpecV</a>
          </div>
          <p class="upd-msg" id="extra-msg">${escapeHtml(extraMsg)}</p>
        </div>
      </section>
    </div>`;

  translateDom(root);
}

function onClick(e) {
  const langBtn = e.target.closest('[data-lang]');
  if (langBtn) {
    if (langBtn.dataset.lang !== getLang()) setLang(langBtn.dataset.lang);
    render();
    return;
  }
  const themeBtn = e.target.closest('[data-theme-id]');
  if (themeBtn) {
    if (themeBtn.dataset.themeId !== getTheme()) setTheme(themeBtn.dataset.themeId);
    else render();
    return;
  }
  const act = e.target.closest('[data-update-action]');
  if (act) {
    const name = act.dataset.updateAction;
    if (name === 'check') checkForUpdate();
    else if (name === 'download') downloadUpdate();
    else if (name === 'install') installUpdate();
    return;
  }
  const extraBtn = e.target.closest('[data-extra]');
  if (extraBtn) {
    extraMsg = extraBtn.dataset.extra === 'fast'
      ? 'easy button disabled'
      : 'I knew you were going to click this';
    const msg = root.querySelector('#extra-msg');
    if (msg) msg.textContent = extraMsg;
  }
}

export function mount(el) {
  root = el;
  root.addEventListener('click', onClick);
  if (!updateStarted) {
    updateStarted = true;
    initUpdate();
  }
  render();
}

export function show() {
  render();
}

export { normalizeLang };

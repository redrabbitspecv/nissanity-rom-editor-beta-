// Settings tab: language and color theme.
// Both choices are saved on this device.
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
  document.documentElement.setAttribute('data-theme', theme.id);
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
  render();
}

export function show() {
  render();
}

export { normalizeLang };

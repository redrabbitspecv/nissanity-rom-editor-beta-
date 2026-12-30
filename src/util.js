// Shared helpers for Nissanity.

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;

export function roundTo(v, d) {
  const p = 10 ** d;
  return Math.round(v * p) / p;
}

export function fmt(v, d = 1) {
  return Number.isFinite(v) ? v.toFixed(d) : '--';
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function isNativeApp() {
  try { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); } catch { return false; }
}

// Save a file. On phones the file goes to the share sheet so the user can keep it
// or send it to another app. In a browser it is a normal download.
export async function download(filename, content, type = 'application/json') {
  if (isNativeApp()) {
    try {
      const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
      const { Share } = await import('@capacitor/share');
      const res = await Filesystem.writeFile({
        path: filename,
        data: content,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({ title: filename, url: res.uri, dialogTitle: filename });
      return;
    } catch {
      // Fall through to the browser download.
    }
  }
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function readFileText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

export function storageGet(key, fallback) {
  try {
    const raw = localStorage.getItem('nissanity.' + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function storageSet(key, value) {
  try {
    localStorage.setItem('nissanity.' + key, JSON.stringify(value));
  } catch {
    // Storage can be full or blocked. The app still works in memory.
  }
}

export function nowTime() {
  return new Date().toLocaleTimeString([], { hour12: false });
}

// Heat map: low values are blue, mid values go green then yellow, high values are red.
const HEAT_STOPS = [
  [0.0, [10, 30, 66]],
  [0.16, [20, 74, 148]],
  [0.36, [30, 160, 80]],
  [0.68, [240, 204, 40]],
  [1.0, [222, 44, 44]],
];

export function heatColor(t) {
  const x = clamp(t, 0, 1);
  let a = HEAT_STOPS[0];
  let b = HEAT_STOPS[HEAT_STOPS.length - 1];
  for (let i = 0; i < HEAT_STOPS.length - 1; i++) {
    if (x >= HEAT_STOPS[i][0] && x <= HEAT_STOPS[i + 1][0]) {
      a = HEAT_STOPS[i];
      b = HEAT_STOPS[i + 1];
      break;
    }
  }
  const k = (x - a[0]) / Math.max(1e-6, b[0] - a[0]);
  const c = a[1].map((v, i) => Math.round(lerp(v, b[1][i], k)));
  return {
    rgb: `rgb(${c[0]}, ${c[1]}, ${c[2]})`,
    text: x > 0.24 ? '#06140c' : '#e6f4ff',
  };
}

// Display units per log channel. The choice is saved in the browser and used by gauges and graphs.
import { storageGet, storageSet } from './util.js';

const STORE_KEY = 'units.v1';
const prefs = storageGet(STORE_KEY, {});
const listeners = new Set();

// Each family holds units that can be changed into each other. The values use base units.
const FAMILIES = {
  temp: {
    units: ['°C', '°F'],
    toBase: { '°C': (v) => v, '°F': (v) => ((v - 32) * 5) / 9 },
    fromBase: { '°C': (v) => v, '°F': (v) => (v * 9) / 5 + 32 },
  },
  speed: {
    units: ['km/h', 'mph'],
    toBase: { 'km/h': (v) => v, mph: (v) => v / 0.621371 },
    fromBase: { 'km/h': (v) => v, mph: (v) => v * 0.621371 },
  },
  pressure: {
    units: ['kPa', 'psi', 'bar'],
    toBase: { kPa: (v) => v, psi: (v) => v * 6.894757, bar: (v) => v * 100 },
    fromBase: { kPa: (v) => v, psi: (v) => v / 6.894757, bar: (v) => v / 100 },
  },
};

const UNIT_FAMILY = {};
for (const [name, def] of Object.entries(FAMILIES)) {
  for (const u of def.units) UNIT_FAMILY[u] = name;
}

export function familyOf(unit) {
  return UNIT_FAMILY[unit] || null;
}

// Units the channel can be shown in. A plain unit with no family has only itself.
export function unitsFor(unit) {
  const fam = familyOf(unit);
  return fam ? FAMILIES[fam].units.slice() : [unit || ''];
}

export function canConvert(unit) {
  return !!familyOf(unit) && unitsFor(unit).length > 1;
}

export function convert(value, from, to) {
  if (from === to) return value;
  const fam = familyOf(from);
  if (!fam || UNIT_FAMILY[to] !== fam) return value;
  return FAMILIES[fam].fromBase[to](FAMILIES[fam].toBase[from](value));
}

export function getUnit(key, fallback) {
  const pick = prefs[key];
  if (pick && UNIT_FAMILY[pick] && UNIT_FAMILY[pick] === UNIT_FAMILY[fallback]) return pick;
  return fallback;
}

export function setUnit(key, unit) {
  if (prefs[key] === unit) return;
  prefs[key] = unit;
  storageSet(STORE_KEY, prefs);
  for (const cb of listeners) cb();
}

export function subscribeUnits(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

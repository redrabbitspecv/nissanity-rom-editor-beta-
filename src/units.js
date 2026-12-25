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
    units: ['kPa', 'psi', 'bar', 'inHg'],
    toBase: { kPa: (v) => v, psi: (v) => v * 6.894757, bar: (v) => v * 100, inHg: (v) => v * 3.386389 },
    fromBase: { kPa: (v) => v, psi: (v) => v / 6.894757, bar: (v) => v / 100, inHg: (v) => v / 3.386389 },
  },
};

// Channels whose raw values are a sensor voltage and need a linear scale to a measurement.
// Innovate Aux (2) is a 4-bar MAP sensor on the Innovate gauge: 1 V = -1 bar, 5 V = +3 bar
// (so 2 V is 0 bar, atmosphere). That gives -14.5 to 43.5 psi, or about -29.5 inHg vacuum to 43.5 psi boost.
const SPECIAL = {
  wb_aux: {
    units: ['psi', 'bar', 'kPa', 'inHg'],
    default: 'psi',
    fromVolts: (v) => (v - 2) * 100, // kPa: 1 V = -100 kPa (-1 bar), 5 V = 300 kPa (+3 bar)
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
// Pass the channel key for channels that have a sensor scale (see SPECIAL).
export function unitsFor(unit, key) {
  if (key && SPECIAL[key]) return SPECIAL[key].units.slice();
  const fam = familyOf(unit);
  return fam ? FAMILIES[fam].units.slice() : [unit || ''];
}

export function canConvert(unit, key) {
  if (key && SPECIAL[key]) return SPECIAL[key].units.length > 1;
  return !!familyOf(unit) && unitsFor(unit).length > 1;
}

export function convert(value, from, to, key) {
  if (from === to) return value;
  if (key && SPECIAL[key]) {
    // Raw value is volts from the gauge output. Convert to kPa first, then to the shown unit.
    if (!SPECIAL[key].units.includes(to)) return value;
    return convert(SPECIAL[key].fromVolts(value), 'kPa', to);
  }
  const fam = familyOf(from);
  if (!fam || UNIT_FAMILY[to] !== fam) return value;
  return FAMILIES[fam].fromBase[to](FAMILIES[fam].toBase[from](value));
}

export function getUnit(key, fallback) {
  const pick = prefs[key];
  if (SPECIAL[key]) return pick && SPECIAL[key].units.includes(pick) ? pick : SPECIAL[key].default;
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

// Copy of every channel's chosen unit (for gauge presets).
export function snapshotUnits() {
  return { ...prefs };
}

// Replace all chosen units with a saved map (from a gauge preset).
export function applyUnits(map) {
  for (const k of Object.keys(prefs)) delete prefs[k];
  if (map && typeof map === 'object') {
    for (const [k, v] of Object.entries(map)) {
      if (typeof v === 'string' && v) prefs[k] = v;
    }
  }
  storageSet(STORE_KEY, prefs);
  for (const cb of listeners) cb();
}

// App themes for Nissanity. The colors live in style.css under :root[data-theme="<id>"].
// Each entry lists the preview swatches shown in the Settings tab and the name in each language.

export const DEFAULT_THEME = 'carbon-fiber-silver-white';

export const THEMES = [
  {
    id: 'default',
    name: { en: 'Default blue', fr: 'Bleu par défaut', es: 'Azul predeterminado' },
    swatches: ['#030a16', '#0f2a52', '#38bdf8', '#7dd3fc'],
  },
  {
    id: 'red-silver-white',
    name: { en: 'Red, silver & white', fr: 'Rouge, argent et blanc', es: 'Rojo, plata y blanco' },
    swatches: ['#121014', '#3a2024', '#ef4444', '#e2e8f0'],
  },
  {
    id: 'black-silver-white',
    name: { en: 'Black, silver & white', fr: 'Noir, argent et blanc', es: 'Negro, plata y blanco' },
    swatches: ['#000000', '#1c1c21', '#d4d4d8', '#ffffff'],
  },
  {
    id: 'carbon-fiber-silver-white',
    name: { en: 'Carbon fiber, silver & white', fr: 'Carbone, argent et blanc', es: 'Fibra de carbono, plata y blanco' },
    swatches: ['#0b0b0d', '#242428', '#cbd5e1', '#f8fafc'],
  },
  {
    id: 'army-green-brown-white',
    name: { en: 'Army green, brown & white', fr: 'Vert armée, marron et blanc', es: 'Verde militar, marrón y blanco' },
    swatches: ['#14180f', '#2b3320', '#a3b18a', '#c19a6b'],
  },
  {
    id: 'white-black-red',
    name: { en: 'White, black & red', fr: 'Blanc, noir et rouge', es: 'Blanco, negro y rojo' },
    swatches: ['#ffffff', '#f1f1f3', '#111827', '#dc2626'],
  },
  {
    id: 'christmas',
    name: { en: 'Christmas', fr: 'Noël', es: 'Navidad' },
    swatches: ['#05100a', '#10301d', '#dc2626', '#fde68a'],
  },
  {
    id: 'canada',
    name: { en: 'Canada', fr: 'Canada', es: 'Canadá' },
    swatches: ['#120305', '#2e0c12', '#ef3340', '#ffffff'],
  },
  {
    id: 'mexico',
    name: { en: 'Mexico', fr: 'Mexique', es: 'México' },
    swatches: ['#04120a', '#0d3018', '#16a34a', '#dc2626'],
  },
  {
    id: 'st-patricks',
    name: { en: "St Patrick's Day", fr: 'Saint-Patrick', es: 'San Patricio' },
    swatches: ['#03110a', '#0b321c', '#22c55e', '#fbbf24'],
  },
  {
    id: 'fourth-of-july',
    name: { en: '4th of July', fr: '4 Juillet', es: '4 de Julio' },
    swatches: ['#040b1e', '#0d2357', '#ef4444', '#ffffff'],
  },
  {
    id: 'new-years',
    name: { en: "New Year's", fr: 'Nouvel An', es: 'Año Nuevo' },
    swatches: ['#07050f', '#1a1236', '#fbbf24', '#a855f7'],
  },
];

export function themeById(id) {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}

export function themeName(theme, lang) {
  return (theme.name && (theme.name[lang] || theme.name.en)) || theme.id;
}

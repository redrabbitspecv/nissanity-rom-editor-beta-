// Tiny translation layer for Nissanity.
// Static HTML carries data-i18n keys. translateDom() fills them in, and a
// MutationObserver looks after markup that modules insert later.
import { storageGet, storageSet } from './util.js';

export const LANGS = [
  { id: 'en', label: 'English' },
  { id: 'fr', label: 'Français' },
  { id: 'es', label: 'Español' },
];

const DICT = {
  en: {
    'shell.tagline': 'Nissan tuning & data logging',
    'shell.sections': 'Sections',
    'tab.maps': 'Map Editor',
    'tab.log': 'Data Logging',
    'tab.gauges': 'Gauges',
    'tab.compare': 'Compare',
    'tab.rom': 'ROM & Definitions',
    'tab.flash': 'Flash & Dump',
    'tab.settings': 'Settings',

    'settings.language.title': 'Language',
    'settings.language.hint': 'Select the language for the Nissanity screens.',
    'settings.language.group': 'Interface language',
    'settings.theme.title': 'Theme',
    'settings.theme.hint': 'Select a color theme. The language and the theme are saved in this browser.',
    'settings.theme.group': 'Color theme',
    'settings.theme.saved': 'Theme saved.',

    'maps.romTables': 'ROM tables',
    'maps.sideNote': 'Values come from the loaded ROM file. Edits change the ROM bytes and also show on the ROM & Definitions tab.',
    'maps.cellInspector': 'Cell inspector',
    'maps.inspectorEmpty': 'Load a ROM file and select a table to see the cell values and their addresses.',
    'maps.inspectorNote': 'Type a new value and press Enter. The ROM bytes change at this cell. Use the ROM tab to change the table shape, value type, scale or offset.',

    'log.liveLogging': 'Live logging',
    'log.dataLogs': 'Data logs',
    'log.connection': 'Connection',
    'log.connUsb': 'USB OBD-II cable (Serial)',
    'log.connWifi': 'ELM327 WiFi',
    'log.connBle': 'ELM327 Bluetooth (BLE)',
    'log.connSim': 'Simulated ELM327 (demo)',
    'log.portSpeed': 'Port speed',
    'log.wifiHost': 'WiFi adapter address',
    'log.port': 'Port',
    'log.connect': 'Connect adapter',
    'log.disconnect': 'Disconnect',
    'log.start': 'Start logging',
    'log.stop': 'Stop logging',
    'log.saveCsv': 'Save CSV',
    'log.importCsv': 'Import CSV',
    'log.exportCsv': 'Export CSV',
    'log.delete': 'Delete',
    'log.liveNote': 'Live logging reads standard OBD-II data (Mode 01) through an ELM327-compatible adapter. USB OBD-II cables use the serial port (Chrome or Edge). ELM327 Bluetooth <b>LE</b> adapters use Web Bluetooth. ELM327 WiFi needs the Nissanity desktop app, because a web page cannot open a network socket by itself. Pick <b>Simulated ELM327 (demo)</b> to try it without a car.',
    'log.logsNote': 'Every log (live or imported) stays in this tab. Export CSV saves it to your computer. Play any log on the Gauges tab.',
    'log.empty': 'No logs yet. Use <b>Live logging</b> above, or press <b>Import CSV</b> to add a data log. Open it on the Gauges tab.',

    'gauges.source': 'Gauge source',
    'gauges.facePresets': 'Gauge face & presets',
    'gauges.faceHint': 'pick the face and colors. Each table picks its own channels and view.',
    'gauges.face': 'Face',
    'gauges.black': 'Black',
    'gauges.white': 'White',
    'gauges.silver': 'Silver',
    'gauges.numColor': 'Number color',
    'gauges.labelColor': 'Label color',
    'gauges.presets': 'Presets',
    'gauges.presetName': 'Preset name',
    'gauges.savePreset': 'Save preset',
    'gauges.delete': 'Delete',
    'gauges.exportAll': 'Export all',
    'gauges.import': 'Import',
    'gauges.rawData': 'Raw data',
    'gauges.rawHint': 'channels not shown in any table · numbers at the raw time',
    'gauges.channelUnits': 'Channel units',
    'gauges.unitsHint': 'pick the unit shown in tables and raw data',
    'gauges.play': '▶ Play',

    'compare.dataLogs': 'Data logs',
    'compare.logsHint': 'Upload up to 3 CSV logs. Pick a color for each log to tell them apart.',
    'compare.uploadCsv': 'Upload CSV logs',
    'compare.globalTime': 'Global time',
    'compare.setup': 'Compare setup',
    'compare.setupHint': '8 graphs, up to 3 channels each. Each log has its own color, shift and cursor.',
    'compare.channelUnits': 'Channel units',
    'compare.unitsHint': 'pick the unit shown in the graphs',

    'rom.definitions': 'Definitions',
    'rom.addDefinition': '＋ Add definition',
    'rom.defNote': 'Definition files are XML. Added files stay in this browser. Select a file to use it.',
    'rom.undo': '↶ Undo',
    'rom.redo': '↷ Redo',
    'rom.revert': 'Revert all',
    'rom.loadRom': 'Load ROM file',
    'rom.saveRom': 'Save ROM',
    'rom.tableSettings': 'Table settings',
    'rom.cellInspector': 'Cell inspector',
    'rom.tableEmpty': 'Select a table to see its shape settings and the selected cell.',
    'rom.inspectorNote': 'Type a new value and press Enter. The ROM bytes change at this cell. Use Save ROM to keep a copy.',

    'flash.ecuLink': 'ECU link',
    'flash.kernelUpload': 'Kernel upload',
    'flash.romDump': 'ROM dump',
    'flash.reflash': 'Reflash',
    'flash.linkLog': 'Link log',
    'flash.newestLast': 'newest at the end',
    'flash.connect': 'Connect',
    'flash.disconnect': 'Disconnect',
    'flash.connection': 'Connection',
    'flash.ecuMode': 'ECU mode',
    'flash.flashChip': 'Flash chip',
    'flash.linkSpeed': 'Link speed',
    'flash.connSerial': 'USB K-line adapter (Web Serial)',
    'flash.connSim': 'Simulated ECU (no cable)',
    'flash.modeNormal': 'Stock ECU (normal mode, read only)',
    'flash.modeKernel': 'Kernel running (dump + reflash)',
    'flash.ecuId': 'ECU ID',
    'flash.kernel': 'Kernel',
    'flash.readRom': 'Read ROM from ECU',
    'flash.stop': 'Stop',
    'flash.saveDump': 'Save dump (.bin)',
    'flash.loadIntoEditor': 'Load into Map Editor',
    'flash.checkEcu': 'Check against ECU',
    'flash.selectEdited': 'Ticked = edited',
    'flash.all': 'All',
    'flash.none': 'None',
    'flash.stopKernel': 'Stop kernel (ECU reset)',

    'zoom.label': 'Zoom',
    'zoom.in': 'Zoom in',
    'zoom.out': 'Zoom out',
    'zoom.reset': 'Reset',
    'zoom.pan': 'Zoom window position',
    'zoom.hint': 'Use + and − or the mouse wheel on a graph. Drag the bar to move the view.',
  },

  fr: {
    'shell.tagline': 'Réglage Nissan et enregistrement de données',
    'shell.sections': 'Sections',
    'tab.maps': 'Éditeur de cartes',
    'tab.log': 'Journal de données',
    'tab.gauges': 'Cadrans',
    'tab.compare': 'Comparer',
    'tab.rom': 'ROM et définitions',
    'tab.flash': 'Flash et vidage',
    'tab.settings': 'Paramètres',

    'settings.language.title': 'Langue',
    'settings.language.hint': 'Choisissez la langue des écrans de Nissanity.',
    'settings.language.group': "Langue de l'interface",
    'settings.theme.title': 'Thème',
    'settings.theme.hint': 'Choisissez un thème de couleurs. La langue et le thème sont enregistrés dans ce navigateur.',
    'settings.theme.group': 'Thème de couleurs',
    'settings.theme.saved': 'Thème enregistré.',

    'maps.romTables': 'Tables ROM',
    'maps.sideNote': "Les valeurs viennent du fichier ROM chargé. Les modifications changent les octets de la ROM et s'affichent aussi dans l'onglet ROM et définitions.",
    'maps.cellInspector': 'Inspecteur de cellule',
    'maps.inspectorEmpty': "Chargez un fichier ROM et sélectionnez une table pour voir les valeurs des cellules et leurs adresses.",
    'maps.inspectorNote': "Saisissez une nouvelle valeur et appuyez sur Entrée. Les octets de la ROM changent à cette cellule. Utilisez l'onglet ROM pour changer la forme, le type de valeur, l'échelle ou le décalage de la table.",

    'log.liveLogging': 'Journal en direct',
    'log.dataLogs': 'Journaux de données',
    'log.connection': 'Connexion',
    'log.connUsb': 'Câble OBD-II USB (série)',
    'log.connWifi': 'ELM327 WiFi',
    'log.connBle': 'ELM327 Bluetooth (BLE)',
    'log.connSim': 'ELM327 simulé (démo)',
    'log.portSpeed': 'Vitesse du port',
    'log.wifiHost': "Adresse de l'adaptateur WiFi",
    'log.port': 'Port',
    'log.connect': "Connecter l'adaptateur",
    'log.disconnect': 'Déconnecter',
    'log.start': "Démarrer l'enregistrement",
    'log.stop': "Arrêter l'enregistrement",
    'log.saveCsv': 'Enregistrer CSV',
    'log.importCsv': 'Importer CSV',
    'log.exportCsv': 'Exporter CSV',
    'log.delete': 'Supprimer',
    'log.liveNote': "Le journal en direct lit les données OBD-II standard (Mode 01) par un adaptateur compatible ELM327. Les câbles OBD-II USB utilisent le port série (Chrome ou Edge). Les adaptateurs ELM327 Bluetooth <b>LE</b> utilisent Web Bluetooth. ELM327 WiFi demande l'application de bureau Nissanity, car une page web ne peut pas ouvrir seule une connexion réseau. Choisissez <b>ELM327 simulé (démo)</b> pour essayer sans voiture.",
    'log.logsNote': "Chaque journal (en direct ou importé) reste dans cet onglet. Exporter CSV l'enregistre sur votre ordinateur. Lisez un journal dans l'onglet Cadrans.",
    'log.empty': "Aucun journal pour l'instant. Utilisez <b>Journal en direct</b> ci-dessus, ou appuyez sur <b>Importer CSV</b> pour ajouter un journal de données. Ouvrez-le dans l'onglet Cadrans.",

    'gauges.source': 'Source des cadrans',
    'gauges.facePresets': 'Cadran et préréglages',
    'gauges.faceHint': "choisissez le cadran et les couleurs. Chaque table choisit ses propres canaux et sa vue.",
    'gauges.face': 'Cadran',
    'gauges.black': 'Noir',
    'gauges.white': 'Blanc',
    'gauges.silver': 'Argent',
    'gauges.numColor': 'Couleur des nombres',
    'gauges.labelColor': 'Couleur des libellés',
    'gauges.presets': 'Préréglages',
    'gauges.presetName': 'Nom du préréglage',
    'gauges.savePreset': 'Enregistrer',
    'gauges.delete': 'Supprimer',
    'gauges.exportAll': 'Tout exporter',
    'gauges.import': 'Importer',
    'gauges.rawData': 'Données brutes',
    'gauges.rawHint': "canaux non affichés dans une table · nombres à l'heure brute",
    'gauges.channelUnits': 'Unités des canaux',
    'gauges.unitsHint': 'choisissez l\'unité affichée dans les tables et les données brutes',
    'gauges.play': '▶ Lecture',

    'compare.dataLogs': 'Journaux de données',
    'compare.logsHint': 'Chargez jusqu\'à 3 journaux CSV. Choisissez une couleur pour chaque journal afin de les distinguer.',
    'compare.uploadCsv': 'Charger des journaux CSV',
    'compare.globalTime': 'Temps global',
    'compare.setup': 'Réglage de la comparaison',
    'compare.setupHint': "8 graphiques, jusqu'à 3 canaux chacun. Chaque journal a sa propre couleur, son décalage et son curseur.",
    'compare.channelUnits': 'Unités des canaux',
    'compare.unitsHint': 'choisissez l\'unité affichée dans les graphiques',

    'rom.definitions': 'Définitions',
    'rom.addDefinition': '＋ Ajouter une définition',
    'rom.defNote': 'Les fichiers de définition sont en XML. Les fichiers ajoutés restent dans ce navigateur. Sélectionnez un fichier pour l\'utiliser.',
    'rom.undo': '↶ Annuler',
    'rom.redo': '↷ Rétablir',
    'rom.revert': 'Tout rétablir',
    'rom.loadRom': 'Charger un fichier ROM',
    'rom.saveRom': 'Enregistrer la ROM',
    'rom.tableSettings': 'Réglages de la table',
    'rom.cellInspector': 'Inspecteur de cellule',
    'rom.tableEmpty': 'Sélectionnez une table pour voir ses réglages et la cellule sélectionnée.',
    'rom.inspectorNote': "Saisissez une nouvelle valeur et appuyez sur Entrée. Les octets de la ROM changent à cette cellule. Utilisez Enregistrer la ROM pour garder une copie.",

    'flash.ecuLink': 'Liaison ECU',
    'flash.kernelUpload': 'Envoi du noyau',
    'flash.romDump': 'Vidage de la ROM',
    'flash.reflash': 'Reprogrammation',
    'flash.linkLog': 'Journal de liaison',
    'flash.newestLast': 'les plus récents à la fin',
    'flash.connect': 'Connecter',
    'flash.disconnect': 'Déconnecter',
    'flash.connection': 'Connexion',
    'flash.ecuMode': 'Mode ECU',
    'flash.flashChip': 'Puce flash',
    'flash.linkSpeed': 'Vitesse de liaison',
    'flash.connSerial': 'Adaptateur K-line USB (Web Serial)',
    'flash.connSim': 'ECU simulé (sans câble)',
    'flash.modeNormal': 'ECU d\'origine (mode normal, lecture seule)',
    'flash.modeKernel': 'Noyau actif (vidage + reprogrammation)',
    'flash.ecuId': 'ID ECU',
    'flash.kernel': 'Noyau',
    'flash.readRom': "Lire la ROM de l'ECU",
    'flash.stop': 'Arrêter',
    'flash.saveDump': 'Enregistrer le vidage (.bin)',
    'flash.loadIntoEditor': "Charger dans l'éditeur de cartes",
    'flash.checkEcu': "Comparer à l'ECU",
    'flash.selectEdited': 'Coché = modifié',
    'flash.all': 'Tout',
    'flash.none': 'Aucun',
    'flash.stopKernel': "Arrêter le noyau (réinitialiser l'ECU)",

    'zoom.label': 'Zoom',
    'zoom.in': 'Zoom avant',
    'zoom.out': 'Zoom arrière',
    'zoom.reset': 'Réinitialiser',
    'zoom.pan': 'Position de la fenêtre de zoom',
    'zoom.hint': 'Utilisez + et − ou la molette de la souris sur un graphique. Faites glisser la barre pour déplacer la vue.',
  },

  es: {
    'shell.tagline': 'Ajuste y registro de datos Nissan',
    'shell.sections': 'Secciones',
    'tab.maps': 'Editor de mapas',
    'tab.log': 'Registro de datos',
    'tab.gauges': 'Indicadores',
    'tab.compare': 'Comparar',
    'tab.rom': 'ROM y definiciones',
    'tab.flash': 'Flash y volcado',
    'tab.settings': 'Ajustes',

    'settings.language.title': 'Idioma',
    'settings.language.hint': 'Elige el idioma de las pantallas de Nissanity.',
    'settings.language.group': 'Idioma de la interfaz',
    'settings.theme.title': 'Tema',
    'settings.theme.hint': 'Elige un tema de colores. El idioma y el tema se guardan en este navegador.',
    'settings.theme.group': 'Tema de colores',
    'settings.theme.saved': 'Tema guardado.',

    'maps.romTables': 'Tablas ROM',
    'maps.sideNote': 'Los valores vienen del archivo ROM cargado. Los cambios editan los bytes de la ROM y también aparecen en la pestaña ROM y definiciones.',
    'maps.cellInspector': 'Inspector de celdas',
    'maps.inspectorEmpty': 'Carga un archivo ROM y selecciona una tabla para ver los valores de las celdas y sus direcciones.',
    'maps.inspectorNote': 'Escribe un valor nuevo y pulsa Intro. Los bytes de la ROM cambian en esta celda. Usa la pestaña ROM para cambiar la forma, el tipo de valor, la escala o el desplazamiento de la tabla.',

    'log.liveLogging': 'Registro en vivo',
    'log.dataLogs': 'Registros de datos',
    'log.connection': 'Conexión',
    'log.connUsb': 'Cable OBD-II USB (serie)',
    'log.connWifi': 'ELM327 WiFi',
    'log.connBle': 'ELM327 Bluetooth (BLE)',
    'log.connSim': 'ELM327 simulado (demo)',
    'log.portSpeed': 'Velocidad del puerto',
    'log.wifiHost': 'Dirección del adaptador WiFi',
    'log.port': 'Puerto',
    'log.connect': 'Conectar adaptador',
    'log.disconnect': 'Desconectar',
    'log.start': 'Iniciar registro',
    'log.stop': 'Detener registro',
    'log.saveCsv': 'Guardar CSV',
    'log.importCsv': 'Importar CSV',
    'log.exportCsv': 'Exportar CSV',
    'log.delete': 'Eliminar',
    'log.liveNote': 'El registro en vivo lee datos OBD-II estándar (Modo 01) mediante un adaptador compatible con ELM327. Los cables OBD-II USB usan el puerto serie (Chrome o Edge). Los adaptadores ELM327 Bluetooth <b>LE</b> usan Web Bluetooth. ELM327 WiFi necesita la aplicación de escritorio Nissanity, porque una página web no puede abrir una conexión de red por sí sola. Elige <b>ELM327 simulado (demo)</b> para probarlo sin coche.',
    'log.logsNote': 'Cada registro (en vivo o importado) permanece en esta pestaña. Exportar CSV lo guarda en tu ordenador. Reproduce cualquier registro en la pestaña Indicadores.',
    'log.empty': 'Aún no hay registros. Usa <b>Registro en vivo</b> arriba, o pulsa <b>Importar CSV</b> para añadir un registro de datos. Ábrelo en la pestaña Indicadores.',

    'gauges.source': 'Origen de indicadores',
    'gauges.facePresets': 'Esfera y preajustes',
    'gauges.faceHint': 'elige la esfera y los colores. Cada tabla elige sus canales y su vista.',
    'gauges.face': 'Esfera',
    'gauges.black': 'Negro',
    'gauges.white': 'Blanco',
    'gauges.silver': 'Plata',
    'gauges.numColor': 'Color de los números',
    'gauges.labelColor': 'Color de las etiquetas',
    'gauges.presets': 'Preajustes',
    'gauges.presetName': 'Nombre del preajuste',
    'gauges.savePreset': 'Guardar preajuste',
    'gauges.delete': 'Eliminar',
    'gauges.exportAll': 'Exportar todo',
    'gauges.import': 'Importar',
    'gauges.rawData': 'Datos sin procesar',
    'gauges.rawHint': 'canales no mostrados en ninguna tabla · números en el tiempo sin procesar',
    'gauges.channelUnits': 'Unidades de canales',
    'gauges.unitsHint': 'elige la unidad que se muestra en las tablas y en los datos sin procesar',
    'gauges.play': '▶ Reproducir',

    'compare.dataLogs': 'Registros de datos',
    'compare.logsHint': 'Carga hasta 3 registros CSV. Elige un color para cada registro para distinguirlos.',
    'compare.uploadCsv': 'Cargar registros CSV',
    'compare.globalTime': 'Tiempo global',
    'compare.setup': 'Ajuste de comparación',
    'compare.setupHint': '8 gráficos, hasta 3 canales cada uno. Cada registro tiene su propio color, desplazamiento y cursor.',
    'compare.channelUnits': 'Unidades de canales',
    'compare.unitsHint': 'elige la unidad que se muestra en los gráficos',

    'rom.definitions': 'Definiciones',
    'rom.addDefinition': '＋ Añadir definición',
    'rom.defNote': 'Los archivos de definición son XML. Los archivos añadidos permanecen en este navegador. Selecciona un archivo para usarlo.',
    'rom.undo': '↶ Deshacer',
    'rom.redo': '↷ Rehacer',
    'rom.revert': 'Revertir todo',
    'rom.loadRom': 'Cargar archivo ROM',
    'rom.saveRom': 'Guardar ROM',
    'rom.tableSettings': 'Ajustes de tabla',
    'rom.cellInspector': 'Inspector de celdas',
    'rom.tableEmpty': 'Selecciona una tabla para ver sus ajustes y la celda seleccionada.',
    'rom.inspectorNote': 'Escribe un valor nuevo y pulsa Intro. Los bytes de la ROM cambian en esta celda. Usa Guardar ROM para conservar una copia.',

    'flash.ecuLink': 'Enlace ECU',
    'flash.kernelUpload': 'Subida del núcleo',
    'flash.romDump': 'Volcado de ROM',
    'flash.reflash': 'Regrabar',
    'flash.linkLog': 'Registro del enlace',
    'flash.newestLast': 'los más recientes al final',
    'flash.connect': 'Conectar',
    'flash.disconnect': 'Desconectar',
    'flash.connection': 'Conexión',
    'flash.ecuMode': 'Modo ECU',
    'flash.flashChip': 'Chip flash',
    'flash.linkSpeed': 'Velocidad del enlace',
    'flash.connSerial': 'Adaptador K-line USB (Web Serial)',
    'flash.connSim': 'ECU simulado (sin cable)',
    'flash.modeNormal': 'ECU de fábrica (modo normal, solo lectura)',
    'flash.modeKernel': 'Núcleo activo (volcado + regrabado)',
    'flash.ecuId': 'ID de ECU',
    'flash.kernel': 'Núcleo',
    'flash.readRom': 'Leer ROM de la ECU',
    'flash.stop': 'Detener',
    'flash.saveDump': 'Guardar volcado (.bin)',
    'flash.loadIntoEditor': 'Cargar en el editor de mapas',
    'flash.checkEcu': 'Comparar con la ECU',
    'flash.selectEdited': 'Marcado = editado',
    'flash.all': 'Todos',
    'flash.none': 'Ninguno',
    'flash.stopKernel': 'Detener núcleo (reiniciar ECU)',

    'zoom.label': 'Zoom',
    'zoom.in': 'Acercar',
    'zoom.out': 'Alejar',
    'zoom.reset': 'Restablecer',
    'zoom.pan': 'Posición de la ventana de zoom',
    'zoom.hint': 'Usa + y − o la rueda del ratón sobre un gráfico. Arrastra la barra para mover la vista.',
  },
};

let current = 'en';
let observer = null;

export function normalizeLang(id) {
  return DICT[id] ? id : 'en';
}

export function getLang() {
  return current;
}

export function t(key) {
  const dict = DICT[current] || DICT.en;
  if (Object.prototype.hasOwnProperty.call(dict, key)) return dict[key];
  if (Object.prototype.hasOwnProperty.call(DICT.en, key)) return DICT.en[key];
  return key;
}

function translateNode(el) {
  if (el.hasAttribute('data-i18n')) el.textContent = t(el.getAttribute('data-i18n'));
  if (el.hasAttribute('data-i18n-html')) el.innerHTML = t(el.getAttribute('data-i18n-html'));
  if (el.hasAttribute('data-i18n-placeholder')) el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
  if (el.hasAttribute('data-i18n-title')) el.setAttribute('title', t(el.getAttribute('data-i18n-title')));
  if (el.hasAttribute('data-i18n-aria')) el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
}

const SEL = '[data-i18n],[data-i18n-html],[data-i18n-placeholder],[data-i18n-title],[data-i18n-aria]';

export function translateDom(root = document) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  if (root.nodeType === 1 && root.matches(SEL)) translateNode(root);
  root.querySelectorAll(SEL).forEach(translateNode);
}

function watchDom() {
  if (observer || typeof MutationObserver === 'undefined' || !document.body) return;
  observer = new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        translateDom(n);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

export function initI18n() {
  current = normalizeLang(storageGet('lang', 'en'));
  document.documentElement.lang = current;
  translateDom(document);
  watchDom();
}

export function setLang(id) {
  current = normalizeLang(id);
  storageSet('lang', current);
  document.documentElement.lang = current;
  translateDom(document);
  window.dispatchEvent(new CustomEvent('nissanity:langchange', { detail: { lang: current } }));
  return current;
}

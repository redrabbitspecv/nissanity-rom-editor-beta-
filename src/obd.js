// OBD-II live logging: ELM327 command layer, Mode 01 PIDs, the poll loop and
// transports for a USB cable (Web Serial), ELM327 WiFi (local bridge or native
// TCP socket), and ELM327 Bluetooth LE (Web Bluetooth or native BLE).
// Also a simulated ELM327 for demos and tests.
export class ObdError extends Error {
  constructor(message, code = 'OBD') {
    super(message);
    this.name = 'ObdError';
    this.code = code;
  }
}

export function isNativeApp() {
  try {
    const cap = typeof window !== 'undefined' ? window.Capacitor : null;
    return !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  } catch {
    return false;
  }
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');

/* ---------- Mode 01 channels ---------- */

// bytes = number of data bytes in the reply (after the 41 <pid> header).
// decode(b, ctx) turns those bytes into the value in the column unit.
export const OBD_CHANNELS = [
  {
    key: 'rpm', pid: 0x0c, bytes: 2, label: 'Engine RPM', unit: 'rpm', dec: 0,
    min: 0, max: 8000, warn: null, redline: 6800, radial: true, known: true, default: true,
    decode: (b) => ((b[0] << 8) | b[1]) / 4,
  },
  {
    key: 'speed', pid: 0x0d, bytes: 1, label: 'Vehicle Speed', unit: 'km/h', dec: 0,
    min: 0, max: 280, warn: null, redline: null, radial: true, known: true, default: true,
    decode: (b) => b[0],
  },
  {
    key: 'throttle', pid: 0x11, bytes: 1, label: 'Throttle', unit: '%', dec: 0,
    min: 0, max: 100, warn: null, redline: null, radial: false, known: true, default: true,
    decode: (b) => (b[0] * 100) / 255,
  },
  {
    key: 'boost', pid: 0x0b, bytes: 1, label: 'Boost (MAP)', unit: 'psi', dec: 1,
    min: -15, max: 25, warn: null, redline: null, radial: true, known: true, default: true,
    decode: (b, ctx) => ((b[0] - (ctx && ctx.baro ? ctx.baro : 101.325)) * 0.1450377),
  },
  {
    key: 'timing', pid: 0x0e, bytes: 1, label: 'Ignition Timing', unit: '° BTDC', dec: 0,
    min: -10, max: 50, warn: null, redline: null, radial: false, known: true, default: true,
    decode: (b) => b[0] / 2 - 64,
  },
  {
    key: 'ect', pid: 0x05, bytes: 1, label: 'Coolant Temp', unit: '°F', dec: 0,
    min: 100, max: 250, warn: 220, redline: null, radial: false, known: true, default: false,
    decode: (b) => ((b[0] - 40) * 9) / 5 + 32,
  },
  {
    key: 'iat', pid: 0x0f, bytes: 1, label: 'Intake Air Temp', unit: '°F', dec: 0,
    min: 50, max: 150, warn: 140, redline: null, radial: false, known: true, default: false,
    decode: (b) => ((b[0] - 40) * 9) / 5 + 32,
  },
  {
    key: 'maf', pid: 0x10, bytes: 2, label: 'MAF', unit: 'g/s', dec: 1,
    min: 0, max: 250, warn: null, redline: null, radial: false, known: true, default: true,
    decode: (b) => ((b[0] << 8) | b[1]) / 100,
  },
  {
    key: 'obd_load', pid: 0x04, bytes: 1, label: 'Engine Load', unit: '%', dec: 0,
    min: 0, max: 100, warn: null, redline: null, radial: false, known: false, default: false,
    decode: (b) => (b[0] * 100) / 255,
  },
  {
    key: 'obd_stft', pid: 0x06, bytes: 1, label: 'OBD ST Fuel Trim', unit: '%', dec: 1,
    min: null, max: null, warn: null, redline: null, radial: false, known: false, default: false,
    decode: (b) => ((b[0] - 128) * 100) / 128,
  },
  {
    key: 'obd_ltft', pid: 0x07, bytes: 1, label: 'OBD LT Fuel Trim', unit: '%', dec: 1,
    min: null, max: null, warn: null, redline: null, radial: false, known: false, default: false,
    decode: (b) => ((b[0] - 128) * 100) / 128,
  },
  {
    key: 'battery', pid: 0x42, bytes: 2, label: 'Battery Voltage', unit: 'V', dec: 1,
    min: 10, max: 16, warn: null, redline: null, radial: false, known: true, default: false,
    decode: (b) => ((b[0] << 8) | b[1]) / 1000,
  },
];

export function channelColumn(ch) {
  return {
    key: ch.key, label: ch.label, unit: ch.unit, dec: ch.dec,
    min: ch.min, max: ch.max, warn: ch.warn, redline: ch.redline,
    radial: !!ch.radial, known: !!ch.known,
  };
}

/* ---------- ELM327 ---------- */

export class Elm327 {
  constructor(transport, { log = () => {}, timeoutMs = 2500 } = {}) {
    this.transport = transport;
    this.timeoutMs = timeoutMs;
    this.log = log;
    this.buf = '';
    this.pending = null;
    this.banner = '';
    transport.onData = (chunk) => this._data(chunk);
  }

  _data(chunk) {
    if (!this.pending) return; // Late bytes from a timed-out request. Drop them.
    const s = typeof chunk === 'string' ? chunk : new TextDecoder('ascii').decode(chunk);
    this.buf += s;
    const idx = this.buf.indexOf('>');
    if (idx < 0) return;
    const text = this.buf.slice(0, idx);
    this.buf = this.buf.slice(idx + 1);
    const p = this.pending;
    if (p) {
      this.pending = null;
      clearTimeout(p.timer);
      p.resolve(text);
    }
  }

  // Send one command and wait for the '>' prompt. Resolves with the text before the prompt.
  cmd(text, timeoutMs) {
    if (this.pending) {
      return Promise.reject(new ObdError('The adapter is busy with another command.', 'BUSY'));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending || this.pending.text !== text) return;
        this.pending = null;
        this.buf = '';
        reject(new ObdError(
          `The adapter did not answer "${text}". Check the cable or connection, the port speed and that the ignition is on.`,
          'TIMEOUT'
        ));
      }, timeoutMs || this.timeoutMs);
      this.pending = { resolve, reject, timer, text };
      this.buf = '';
      Promise.resolve()
        .then(() => this.transport.write(text + '\r'))
        .catch((err) => {
          if (!this.pending || this.pending.text !== text) return;
          clearTimeout(this.pending.timer);
          this.pending = null;
          reject(new ObdError('Could not send to the adapter: ' + (err && err.message ? err.message : err), 'WRITE'));
        });
    });
  }

  _lines(text, sent) {
    const out = [];
    const sentUp = String(sent || '').trim().toUpperCase();
    for (const raw of String(text).split(/[\r\n]+/)) {
      const s = raw.trim();
      if (!s) continue;
      if (s.toUpperCase() === sentUp) continue; // echo
      out.push(s);
    }
    return out;
  }

  // Reset the adapter and set it up: no echo, no line feeds, no spaces, auto protocol.
  async init() {
    const reset = await this.cmd('ATZ', 5000);
    const resetLines = this._lines(reset, 'ATZ');
    const banner = resetLines.find((l) => /ELM|STN|OBD|v\d/i.test(l)) || resetLines[0] || 'ELM327';
    for (const at of ['ATE0', 'ATL0', 'ATS0', 'ATSP0']) {
      const res = await this.cmd(at, 3000);
      const bad = this._lines(res, at).find((l) => /^(NO DATA|UNABLE|STOPPED|BUS|CAN ERROR|\?)/i.test(l));
      if (bad) throw new ObdError(`The adapter refused ${at}: ${bad}. It may not be an ELM327-compatible adapter.`, 'AT');
    }
    this.banner = banner;
    return banner;
  }

  // Find the data bytes of a Mode 01 reply: 41 <pid> <bytes...>
  _mode01(text, pid) {
    const want = '41' + hex2(pid);
    for (const raw of String(text).split(/[\r\n]+/)) {
      const hex = raw.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
      const at = hex.indexOf(want);
      if (at < 0) continue;
      const rest = hex.slice(at + want.length);
      const bytes = [];
      for (let i = 0; i + 1 < rest.length; i += 2) bytes.push(parseInt(rest.slice(i, i + 2), 16));
      return bytes;
    }
    return null;
  }

  _badReply(res) {
    const up = String(res).toUpperCase();
    if (/NO DATA|UNABLE TO CONNECT|CAN ERROR|BUS ERROR|STOPPED|^BUS INIT/i.test(up)) return true;
    return up.includes('?');
  }

  async readPid(pid, nbytes) {
    const res = await this.cmd('01' + hex2(pid));
    const bytes = this._mode01(res, pid);
    if (!bytes || bytes.length < nbytes) {
      if (this._badReply(res)) throw new ObdError('The ECU sent no data for PID ' + hex2(pid) + '.', 'NO_DATA');
      throw new ObdError('Bad answer for PID ' + hex2(pid) + ': ' + String(res).trim().slice(0, 40), 'BAD');
    }
    return bytes;
  }

  // Read the supported PID bitmaps (0100, 0120, 0140 ...).
  async detectSupported() {
    const supported = new Set();
    let base = 0x00;
    for (let guard = 0; guard < 8; guard++) {
      let bytes = null;
      try {
        const res = await this.cmd('01' + hex2(base));
        bytes = this._mode01(res, base);
        if (!bytes || bytes.length < 4) bytes = null;
      } catch (err) {
        if (base === 0) throw err;
        break;
      }
      if (!bytes) {
        if (base === 0) {
          throw new ObdError(
            'The ECU did not answer the OBD-II request (no data). Is the ignition on, and is this an OBD-II car?',
            'NO_DATA'
          );
        }
        break;
      }
      const bm = bytes.slice(0, 4);
      for (let i = 0; i < 32; i++) {
        if (bm[i >> 3] & (0x80 >> (i & 7))) supported.add(base + i + 1);
      }
      if (!(bm[3] & 0x01)) break; // PID base+0x20 is not listed, so there is no next range
      base += 0x20;
    }
    return supported;
  }

  async close() {
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(new ObdError('The adapter was closed.', 'CLOSED'));
      this.pending = null;
    }
    try { await this.transport.close(); } catch { /* ignore */ }
  }
}

/* ---------- Poll loop ---------- */

export class LiveLogger {
  constructor(elm, { channels, ctx = {}, onSample = () => {} }) {
    this.elm = elm;
    this.channels = channels;
    this.ctx = ctx;
    this.onSample = onSample;
    this.running = false;
    this.t0 = 0;
    this.samples = 0;
  }

  stop() {
    this.running = false;
  }

  // Poll each channel in turn. One full pass makes one sample row.
  // Ends when stop() is called or an error is thrown.
  async run() {
    this.running = true;
    this.t0 = now();
    this.samples = 0;
    let lastError = null;
    let badCycles = 0;
    while (this.running) {
      const row = { t: +((now() - this.t0) / 1000).toFixed(3) };
      let got = 0;
      for (const ch of this.channels) {
        if (!this.running) break;
        try {
          const b = await this.elm.readPid(ch.pid, ch.bytes);
          const v = ch.decode(b, this.ctx);
          if (Number.isFinite(v)) {
            row[ch.key] = +v.toFixed(3);
            got++;
          }
        } catch (err) {
          lastError = err;
          if (err && (err.code === 'WRITE' || err.code === 'CLOSED')) {
            this.running = false;
            break;
          }
        }
      }
      if (!this.running) break;
      if (got > 0) {
        badCycles = 0;
        this.samples++;
        this.onSample(row, this.samples);
      } else {
        badCycles++;
        if (badCycles >= 5) {
          this.running = false;
          throw new ObdError(
            'The ECU did not answer any channel 5 times in a row. ' +
            (lastError && lastError.message ? lastError.message : 'Check the ignition and the adapter.'),
            'LOST'
          );
        }
      }
    }
  }
}

/* ---------- Transports ---------- */

// USB OBD-II cable (ELM327 USB / USB-serial) with Web Serial. Chrome or Edge only.
export class SerialObdTransport {
  constructor({ baudRate = 38400 } = {}) {
    this.baudRate = baudRate;
    this.onData = null;
    this.onClose = null;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.closed = false;
  }

  static get supported() {
    return typeof navigator !== 'undefined' && !!navigator.serial;
  }

  async open() {
    if (!SerialObdTransport.supported) {
      throw new ObdError('This browser has no serial port support. Use Chrome or Edge, or the Nissanity desktop app.', 'UNSUPPORTED');
    }
    let port = null;
    try {
      port = await navigator.serial.requestPort();
    } catch {
      throw new ObdError('No serial port was picked.', 'CANCELLED');
    }
    if (!port) throw new ObdError('No serial port was picked.', 'CANCELLED');
    try {
      await port.open({ baudRate: this.baudRate, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none', bufferSize: 4096 });
    } catch (err) {
      throw new ObdError(
        'Could not open the serial port: ' + (err && err.message ? err.message : err) +
        '. Close other programs that use this COM port and check the port speed.',
        'OPEN'
      );
    }
    this.port = port;
    this.reader = port.readable.getReader();
    this.writer = port.writable.getWriter();
    this._loop();
    await sleep(150);
  }

  async _loop() {
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value && value.length && this.onData) this.onData(value);
      }
    } catch {
      // Port closed or adapter removed.
    }
    if (!this.closed) {
      this.closed = true;
      if (this.onClose) this.onClose();
    }
  }

  async write(text) {
    if (!this.writer) throw new Error('The serial port is not open.');
    await this.writer.write(new TextEncoder().encode(text));
  }

  async close() {
    if (this.closed && !this.port) return;
    this.closed = true;
    try { if (this.reader) await this.reader.cancel(); } catch { /* ignore */ }
    try { if (this.reader) this.reader.releaseLock(); } catch { /* ignore */ }
    try { if (this.writer) this.writer.releaseLock(); } catch { /* ignore */ }
    try { if (this.port) await this.port.close(); } catch { /* ignore */ }
    this.reader = null;
    this.writer = null;
    this.port = null;
  }
}

// ELM327 Bluetooth LE adapter with Web Bluetooth. The adapter must use a BLE serial service.
export class BleObdTransport {
  constructor() {
    this.onData = null;
    this.onClose = null;
    this.device = null;
    this.char = null;
    this.handler = null;
    this.native = null;
    this.closed = false;
  }

  static get supported() {
    if (isNativeApp()) return true;
    return typeof navigator !== 'undefined' && !!(navigator.bluetooth && navigator.bluetooth.requestDevice);
  }

  async open() {
    if (isNativeApp()) return this._openNative();
    if (!BleObdTransport.supported) {
      throw new ObdError('This browser has no Bluetooth support. Use Chrome or Edge on a computer with Bluetooth.', 'UNSUPPORTED');
    }
    let device = null;
    try {
      device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_SERVICES });
    } catch {
      throw new ObdError('No Bluetooth device was picked.', 'CANCELLED');
    }
    if (!device) throw new ObdError('No Bluetooth device was picked.', 'CANCELLED');
    this.device = device;
    device.addEventListener('gattserverdisconnected', () => this._gone());
    let server = null;
    try {
      server = await device.gatt.connect();
    } catch (err) {
      throw new ObdError('Could not connect to the Bluetooth adapter: ' + (err && err.message ? err.message : err), 'CONNECT');
    }
    let found = null;
    for (const uuid of BLE_SERVICES) {
      try {
        const svc = await server.getPrimaryService(uuid);
        const chars = await svc.getCharacteristics();
        found = chars.find((c) => (c.properties.notify || c.properties.indicate) && (c.properties.write || c.properties.writeWithoutResponse))
          || chars.find((c) => c.properties.notify || c.properties.indicate)
          || chars[0] || null;
        if (found) break;
      } catch {
        // Try the next known service.
      }
    }
    if (!found) {
      try { device.gatt.disconnect(); } catch { /* ignore */ }
      throw new ObdError(
        'This Bluetooth device has no serial service that Nissanity can use. Use an ELM327 Bluetooth LE (BLE) adapter. Classic Bluetooth ELM327 adapters show up as a COM port, not as BLE.',
        'NOSVC'
      );
    }
    this.char = found;
    this.handler = (e) => {
      const dv = e.target.value;
      if (this.onData && dv) this.onData(new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength));
    };
    found.addEventListener('characteristicvaluechanged', this.handler);
    try {
      await found.startNotifications();
    } catch {
      // Some adapters send without notify. The read loop will time out if so.
    }
    this.closed = false;
  }

  // Native Android / iOS: use the Capacitor Bluetooth LE plugin.
  async _openNative() {
    const { BleClient } = await import('@capacitor-community/bluetooth-le');
    try {
      await BleClient.initialize();
    } catch (err) {
      throw new ObdError('Could not start Bluetooth: ' + (err && err.message ? err.message : err), 'CONNECT');
    }
    let device = null;
    try {
      device = await BleClient.requestDevice({ optionalServices: BLE_SERVICES.map(bleUuid) });
    } catch {
      throw new ObdError('No Bluetooth device was picked.', 'CANCELLED');
    }
    if (!device || !device.deviceId) throw new ObdError('No Bluetooth device was picked.', 'CANCELLED');
    try {
      await BleClient.connect(device.deviceId, () => this._gone(), { timeout: 15000 });
    } catch (err) {
      throw new ObdError('Could not connect to the Bluetooth adapter: ' + (err && err.message ? err.message : err), 'CONNECT');
    }
    let found = null;
    try {
      const { services } = await BleClient.getServices(device.deviceId);
      const wanted = new Set(BLE_SERVICES.map(bleUuid));
      for (const svc of services || []) {
        if (!wanted.has(String(svc.uuid).toLowerCase())) continue;
        const chars = svc.characteristics || [];
        found = chars.find((c) => (c.properties.notify || c.properties.indicate) && (c.properties.write || c.properties.writeWithoutResponse))
          || chars.find((c) => c.properties.notify || c.properties.indicate)
          || chars[0] || null;
        if (found) { found.service = svc.uuid; break; }
      }
    } catch {
      // Treated as no usable service below.
    }
    if (!found) {
      try { await BleClient.disconnect({ deviceId: device.deviceId }); } catch { /* ignore */ }
      throw new ObdError(
        'This Bluetooth device has no serial service that Nissanity can use. Use an ELM327 Bluetooth LE (BLE) adapter. Classic Bluetooth ELM327 adapters are not supported.',
        'NOSVC'
      );
    }
    this.native = { BleClient, deviceId: device.deviceId, service: found.service, char: found };
    const dv = (value) => {
      if (this.onData && value) this.onData(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    };
    try {
      await BleClient.startNotifications(device.deviceId, found.service, found.uuid, dv);
    } catch {
      // Some adapters send without notify. The read loop will time out if so.
    }
    this.closed = false;
  }

  async write(text) {
    if (this.native) {
      const { BleClient, deviceId, service, char } = this.native;
      const bytes = new TextEncoder().encode(text);
      const value = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (char.properties.writeWithoutResponse) await BleClient.writeWithoutResponse(deviceId, service, char.uuid, value);
      else await BleClient.write(deviceId, service, char.uuid, value);
      return;
    }
    if (!this.char) throw new Error('The Bluetooth adapter is not connected.');
    const data = new TextEncoder().encode(text);
    if (this.char.properties.writeWithoutResponse && this.char.writeValueWithoutResponse) {
      await this.char.writeValueWithoutResponse(data);
    } else if (this.char.writeValue) {
      await this.char.writeValue(data);
    } else if (this.char.writeValueWithResponse) {
      await this.char.writeValueWithResponse(data);
    } else {
      throw new Error('This Bluetooth characteristic cannot be written.');
    }
  }

  _gone() {
    if (this.closed) return;
    this.closed = true;
    if (this.onClose) this.onClose();
  }

  async close() {
    this.closed = true;
    if (this.native) {
      const { BleClient, deviceId, service, char } = this.native;
      this.native = null;
      try { await BleClient.stopNotifications(deviceId, service, char.uuid); } catch { /* ignore */ }
      try { await BleClient.disconnect({ deviceId }); } catch { /* ignore */ }
      return;
    }
    try { if (this.char && this.handler) this.char.removeEventListener('characteristicvaluechanged', this.handler); } catch { /* ignore */ }
    try { if (this.device && this.device.gatt && this.device.gatt.connected) this.device.gatt.disconnect(); } catch { /* ignore */ }
    this.char = null;
    this.device = null;
  }
}

// Services and characteristics used by common ELM327 BLE adapters (Vgate iCar Pro BLE, LELink, clones).
export const BLE_SERVICES = [0xffe0, 0xfff0, 0xff00, 0x18f0, 0xffe5, 0xfff8, 0xffe8];

export function bleUuid(n) {
  return '0000' + Number(n).toString(16).padStart(4, '0') + '-0000-1000-8000-00805f9b34fb';
}

// ELM327 WiFi: the adapter opens a TCP server (usually 192.168.0.10:35000).
// A web page cannot open a TCP socket, so Nissanity talks to the local Nissanity
// server (desktop app or dev server) which forwards the socket over a WebSocket.
export class BridgeObdTransport {
  constructor({ host = '192.168.0.10', port = 35000 } = {}) {
    this.host = host;
    this.port = port;
    this.onData = null;
    this.onClose = null;
    this.ws = null;
    this.client = null;
    this._disconnectHandle = null;
    this.closed = true;
    this._settle = null;
  }

  static get supported() {
    if (isNativeApp()) return true;
    if (typeof location === 'undefined') return false;
    const h = location.hostname;
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
  }

  // Native Android / iOS: open the TCP socket directly with the Capacitor plugin.
  async openNative() {
    const { TcpSocket } = await import('@deedarb/capacitor-tcp-socket');
    try { await TcpSocket.requestPermissions(); } catch { /* not needed on older systems */ }
    let client = null;
    try {
      ({ client } = await TcpSocket.connect({ ipAddress: this.host, port: this.port, timeout: 6 }));
    } catch (err) {
      throw new ObdError(
        `Could not reach the WiFi adapter at ${this.host}:${this.port}. Check that the adapter is powered, that this device is on the adapter's Wi-Fi, and that the host and port are right.`,
        'CONNECT'
      );
    }
    this.client = client;
    this.closed = false;
    this._disconnectHandle = await TcpSocket.addListener('disconnection', (ev) => {
      if (ev && ev.client === client) this._goneNative();
    });
    this._readLoop(TcpSocket, client);
  }

  async _readLoop(TcpSocket, client) {
    while (!this.closed && this.client === client) {
      let res = null;
      try {
        res = await TcpSocket.read({ client, expectLen: 4096, timeout: 1 });
      } catch {
        break;
      }
      if (this.closed || this.client !== client) break;
      if (!res || !res.result) continue;
      try {
        const bin = atob(res.result);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        if (bytes.length && this.onData) this.onData(bytes);
      } catch {
        // Ignore a damaged chunk.
      }
    }
    if (!this.closed) this._goneNative();
  }

  _goneNative() {
    if (this.closed) return;
    this.closed = true;
    this.client = null;
    if (this.onClose) this.onClose();
  }

  async open() {
    if (isNativeApp()) return this.openNative();
    if (!BridgeObdTransport.supported) {
      throw new ObdError(
        'ELM327 WiFi needs the Nissanity desktop app (or the dev server on 127.0.0.1:4173). A web page cannot open a TCP socket to the adapter by itself. Use the desktop app for WiFi, or pick the USB or Bluetooth option here.',
        'UNSUPPORTED'
      );
    }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${location.host}/__obd?host=${encodeURIComponent(this.host)}&port=${encodeURIComponent(this.port)}`;
    await new Promise((resolve, reject) => {
      let ws = null;
      try {
        ws = new WebSocket(url);
      } catch {
        reject(new ObdError('Could not open the WiFi bridge.', 'BRIDGE'));
        return;
      }
      this.ws = ws;
      ws.binaryType = 'arraybuffer';
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch { /* ignore */ }
        reject(new ObdError(
          `No answer from the WiFi adapter at ${this.host}:${this.port}. Check that the adapter is powered, that this computer is on the adapter's Wi-Fi, and that the host and port are right.`,
          'TIMEOUT'
        ));
      }, 5000);
      const unreachable = () => new ObdError(
        `Could not reach the WiFi adapter at ${this.host}:${this.port}. Check the host and port, and that the adapter is connected to its Wi-Fi.`,
        'BRIDGE'
      );
      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.closed = false;
        // The bridge accepts the WebSocket first and then opens the TCP socket.
        // Wait a moment so a failed TCP connect (socket closes at once) is reported here.
        const settle = setTimeout(() => {
          if (this._settle === settle) {
            this._settle = null;
            resolve();
          }
        }, 150);
        this._settle = settle;
      };
      ws.onerror = () => {
        // onclose follows and rejects.
      };
      ws.onclose = () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(unreachable());
          return;
        }
        if (this._settle) {
          const t = this._settle;
          this._settle = null;
          clearTimeout(t);
          reject(unreachable());
          return;
        }
        if (!this.closed) {
          this.closed = true;
          if (this.onClose) this.onClose();
        }
      };
      ws.onmessage = (ev) => {
        if (!this.onData) return;
        if (ev.data instanceof ArrayBuffer) this.onData(new Uint8Array(ev.data));
        else if (typeof ev.data === 'string') this.onData(new TextEncoder().encode(ev.data));
      };
    });
  }

  async write(text) {
    if (this.client != null) {
      const { TcpSocket } = await import('@deedarb/capacitor-tcp-socket');
      await TcpSocket.send({ client: this.client, data: btoa(text) });
      return;
    }
    if (!this.ws || this.ws.readyState !== 1) throw new Error('The WiFi bridge is not open.');
    this.ws.send(text);
  }

  async close() {
    this.closed = true;
    const client = this.client;
    this.client = null;
    if (client != null) {
      try { if (this._disconnectHandle) await this._disconnectHandle.remove(); } catch { /* ignore */ }
      this._disconnectHandle = null;
      try {
        const { TcpSocket } = await import('@deedarb/capacitor-tcp-socket');
        await TcpSocket.disconnect({ client });
      } catch { /* ignore */ }
    }
    if (this._settle) {
      clearTimeout(this._settle);
      this._settle = null;
    }
    try { if (this.ws) this.ws.close(); } catch { /* ignore */ }
    this.ws = null;
  }
}

/* ---------- Simulated ELM327 ---------- */

// The simulated ECU lists these PIDs.
const SIM_PIDS = [0x04, 0x05, 0x06, 0x07, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x20, 0x33, 0x40, 0x42];

function simBytes(pid, t) {
  const m16 = (v) => { const n = Math.max(0, Math.min(0xffff, Math.round(v))); return [n >> 8, n & 0xff]; };
  const m8 = (v) => [Math.max(0, Math.min(255, Math.round(v)))];
  switch (pid) {
    case 0x04: return m8(((21 + 6 * Math.sin(t * 0.9)) * 255) / 100);          // engine load %
    case 0x05: return m8(88 + 1.5 * Math.sin(t * 0.05) + 40);                 // coolant °C + 40
    case 0x06: return m8((2.5 * Math.sin(t * 0.6)) * 1.28 + 128);             // short fuel trim %
    case 0x07: return m8((1.8 + Math.sin(t * 0.11)) * 1.28 + 128);            // long fuel trim %
    case 0x0b: return m8(34 + 8 * Math.sin(t * 1.1) + 2 * Math.sin(t * 2.7)); // MAP kPa
    case 0x0c: return m16((820 + 140 * Math.sin(t * 0.9) + 25 * Math.sin(t * 3.1)) * 4); // rpm
    case 0x0d: return m8(0);                                                  // speed km/h
    case 0x0e: return m8((14 + 6 * Math.sin(t * 0.8) + 64) * 2);              // timing
    case 0x0f: return m8(31 + Math.sin(t * 0.07) + 40);                       // intake °C + 40
    case 0x10: return m16((3.6 + 1.2 * Math.sin(t * 0.9)) * 100);             // MAF g/s
    case 0x11: return m8(((13.5 + 4 * Math.sin(t * 0.7) + 1.5 * Math.sin(t * 2.3)) * 255) / 100); // throttle %
    case 0x33: return m8(101);                                                // barometric kPa
    case 0x42: return m16((14.1 + 0.08 * Math.sin(t * 0.4)) * 1000);          // battery mV
    default: return null;
  }
}

const SIM_BITMAP = {
  0x00: '1E3F8001', // supports 04 05 06 07 0B 0C 0D 0E 0F 10 11 20
  0x20: '00002001', // supports 33 40
  0x40: '40000000', // supports 42
};

export class SimElmTransport {
  constructor() {
    this.onData = null;
    this.onClose = null;
    this.closed = false;
    this.timers = new Set();
    this.t0 = Date.now();
    this.delayMs = 10;
  }

  async open() {
    this.t0 = Date.now();
    this.closed = false;
  }

  async write(text) {
    for (const raw of String(text).split(/[\r\n]+/)) {
      const cmd = raw.trim();
      if (!cmd) continue;
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        if (!this.closed && this.onData) this.onData(new TextEncoder().encode(this._respond(cmd)));
      }, this.delayMs);
      this.timers.add(timer);
    }
  }

  _respond(cmd) {
    const u = cmd.toUpperCase().replace(/\s+/g, '');
    if (u === 'ATZ') return '\r\rELM327 v1.5\r\r>';
    if (u.startsWith('AT')) return 'OK\r\r>';
    if (/^01(00|20|40|60|80|A0|C0)$/.test(u)) {
      const bm = SIM_BITMAP[parseInt(u.slice(2, 4), 16)];
      return bm === undefined ? 'NO DATA\r\r>' : '41' + u.slice(2, 4) + bm + '\r\r>';
    }
    const m = u.match(/^01([0-9A-F]{2})$/);
    if (m) {
      const pid = parseInt(m[1], 16);
      if (!SIM_PIDS.includes(pid)) return 'NO DATA\r\r>';
      const data = simBytes(pid, (Date.now() - this.t0) / 1000);
      if (!data) return 'NO DATA\r\r>';
      return '41' + m[1] + data.map(hex2).join('') + '\r\r>';
    }
    return '?\r\r>';
  }

  async close() {
    this.closed = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}

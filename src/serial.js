// Web Serial transport for a simple USB-to-K-line adapter (for example a VAG-COM / KKL cable).
// Works in Chrome and Edge (the installed app and the GitHub Pages link).

export function serialSupported() {
  return typeof navigator !== 'undefined' && !!navigator.serial;
}

export async function requestSerialPort() {
  if (!serialSupported()) {
    throw new Error('This browser has no serial port support. Use Chrome or Edge.');
  }
  const port = await navigator.serial.requestPort();
  if (!port) throw new Error('No serial port was picked.');
  return port;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class SerialTransport {
  constructor(port, { baudRate = 10400 } = {}) {
    this.port = port;
    this.baudRate = baudRate;
    this.handler = null;
    this.writer = null;
    this.reader = null;
    this.closed = false;
  }

  onBytes(cb) {
    this.handler = cb;
  }

  async open() {
    await this.port.open({
      baudRate: this.baudRate,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      flowControl: 'none',
      bufferSize: 4096,
    });
    // K-line adapters want DTR set and RTS clear (RTS may drive the L line).
    try {
      await this.port.setSignals({ dataTerminalReady: true, requestToSend: false });
    } catch {
      // Not all drivers allow this. It is not required for K-line-only cables.
    }
    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();
    this._loop();
    await sleep(150);
  }

  async _loop() {
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value && value.length && this.handler) this.handler(value);
      }
    } catch {
      // Port closed or adapter removed.
    }
  }

  async write(bytes) {
    if (!this.writer) throw new Error('The serial port is not open.');
    await this.writer.write(bytes);
  }

  // ISO 14230 fast init: hold the K-line low for 25 ms, then leave it high, then send.
  async wake() {
    try {
      await this.port.setSignals({ break: true });
      await sleep(25);
      await this.port.setSignals({ break: false });
    } catch {
      throw new Error('The adapter refused the wake-up pulse. Close other programs that use this COM port and try again.');
    }
    await sleep(20);
  }

  async reset() {}

  async _closePort() {
    try { if (this.reader) await this.reader.cancel(); } catch { /* ignore */ }
    try { if (this.reader) this.reader.releaseLock(); } catch { /* ignore */ }
    try { if (this.writer) this.writer.releaseLock(); } catch { /* ignore */ }
    try { await this.port.close(); } catch { /* ignore */ }
    this.reader = null;
    this.writer = null;
  }

  // Reopen the port at a new speed (62500 baud after the kernel starts).
  async setSpeed(baudRate) {
    if (this.closed) throw new Error('The serial port is closed.');
    await this._closePort();
    this.baudRate = baudRate;
    await sleep(120);
    await this.open();
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    await this._closePort();
  }
}

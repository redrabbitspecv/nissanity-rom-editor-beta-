// Nissanity ECU link: ISO 14230 (K-line) framing and NisProg-style dump and reflash commands.
// The command bytes follow the public NisProg / npkern protocol notes. This is an independent
// JavaScript implementation. It holds no kernel code and no security-key data.
//
// Two modes:
//   normal - a stock ECU: StartCommunication, ReadECUId and a slow ROM dump (SID AC + 21).
//   kernel - the npkern kernel is already running (started with another tool): fast ROM dump
//            (SID BD), block CRC check (SID BE 03) and block erase/write (SID BC).

export const TARGET = 0x10; // ECU address
export const TESTER = 0xf1; // tester (tool) address

export const KERNEL_SPEED = 62500;

export const DEVICES = {
  '7051': {
    name: 'SH7051',
    size: 0x40000,
    blocks: [
      { start: 0x00000000, len: 0x8000 }, { start: 0x00008000, len: 0x8000 },
      { start: 0x00010000, len: 0x8000 }, { start: 0x00018000, len: 0x8000 },
      { start: 0x00020000, len: 0x8000 }, { start: 0x00028000, len: 0x8000 },
      { start: 0x00030000, len: 0x8000 }, { start: 0x00038000, len: 0x7000 },
      { start: 0x0003f000, len: 0x0400 }, { start: 0x0003f400, len: 0x0400 },
      { start: 0x0003f800, len: 0x0400 }, { start: 0x0003fc00, len: 0x0400 },
    ],
  },
  '7055': {
    name: 'SH7055',
    size: 0x80000,
    blocks: [
      { start: 0x00000000, len: 0x1000 }, { start: 0x00001000, len: 0x1000 },
      { start: 0x00002000, len: 0x1000 }, { start: 0x00003000, len: 0x1000 },
      { start: 0x00004000, len: 0x1000 }, { start: 0x00005000, len: 0x1000 },
      { start: 0x00006000, len: 0x1000 }, { start: 0x00007000, len: 0x1000 },
      { start: 0x00008000, len: 0x8000 }, { start: 0x00010000, len: 0x10000 },
      { start: 0x00020000, len: 0x10000 }, { start: 0x00030000, len: 0x10000 },
      { start: 0x00040000, len: 0x10000 }, { start: 0x00050000, len: 0x10000 },
      { start: 0x00060000, len: 0x10000 }, { start: 0x00070000, len: 0x10000 },
    ],
  },
  '7058': {
    name: 'SH7058',
    size: 0x100000,
    blocks: [
      { start: 0x00000000, len: 0x1000 }, { start: 0x00001000, len: 0x1000 },
      { start: 0x00002000, len: 0x1000 }, { start: 0x00003000, len: 0x1000 },
      { start: 0x00004000, len: 0x1000 }, { start: 0x00005000, len: 0x1000 },
      { start: 0x00006000, len: 0x1000 }, { start: 0x00007000, len: 0x1000 },
      { start: 0x00008000, len: 0x18000 }, { start: 0x00020000, len: 0x20000 },
      { start: 0x00040000, len: 0x20000 }, { start: 0x00060000, len: 0x20000 },
      { start: 0x00080000, len: 0x20000 }, { start: 0x000a0000, len: 0x20000 },
      { start: 0x000c0000, len: 0x20000 }, { start: 0x000e0000, len: 0x20000 },
    ],
  },
};

/* ---------- checksums ---------- */

// ISO 14230 checksum: make the byte sum of the frame (checksum included) equal 0 mod 256.
export function cks8(bytes) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) sum = (sum + bytes[i]) & 0xff;
  return (256 - sum) & 0xff;
}

// NisProg block checksum: add with end-around carry (one's complement).
export function cksAdd8(bytes) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) {
    sum += bytes[i];
    if (sum & 0x100) sum += 1;
    sum &= 0xff;
  }
  return sum;
}

// CRC-16 with reflected polynomial 0xBAAD (Koopman), start value 0. Same table as the kernel check.
const CRC_POLY = 0xbaad;
const CRC_TAB = (() => {
  const tab = new Uint16Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = 0;
    let c = i;
    for (let j = 0; j < 8; j++) {
      if ((crc ^ c) & 1) crc = (crc >>> 1) ^ CRC_POLY;
      else crc >>>= 1;
      c >>>= 1;
    }
    tab[i] = crc & 0xffff;
  }
  return tab;
})();

export function crc16(bytes) {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) {
    const idx = (crc ^ bytes[i]) & 0xff;
    crc = ((crc >>> 8) ^ CRC_TAB[idx]) & 0xffff;
  }
  return crc;
}

/* ---------- security key algorithm (SID 27 key and kernel payload) ---------- */

// The 32-bit "enc1" function: one half of a Nissan security word is scrambled with the
// other half and a 32-bit key (the SID 27 key, or the SID 36 key for kernel bytes).
function mess1(a, b, x) {
  const var2 = (x + b) & 0xffff;
  const var3 = (var2 << 2) >>> 0;
  const var6 = (var3 >>> 16) & 0xffff;
  const var2b = (var6 + var2 + var3 - 1) & 0xffff;
  return (var2b ^ a) & 0xffff;
}

function mess2(a, b, x) {
  const var0 = (x + b) & 0xffff;
  const var1 = (var0 << 1) >>> 0;
  const var2 = ((var1 >>> 16) + var0 + var1 - 1) & 0xffff;
  const var2b = (var2 << 4) >>> 0;
  const var3 = (var2b + (var2b >>> 16)) & 0xffff;
  return (a ^ var3 ^ var2) & 0xffff;
}

export function enc1(data, scode) {
  const mL = scode & 0xffff;
  const mH = (scode >>> 16) & 0xffff;
  const sL = data & 0xffff;
  const sH = (data >>> 16) & 0xffff;
  const kL = mess1(sH, sL, mH);
  const kH = mess2(sL, kL, mL);
  return (((kH << 16) >>> 0) | kL) >>> 0;
}

// The inverse function (used by the simulator to read the uploaded kernel blocks).
export function dec1(data, scode) {
  const scH = (scode >>> 16) & 0xffff;
  const scL = scode & 0xffff;
  let t0 = (data >>> 16) & 0xffff;
  let t1 = data & 0xffff;
  t0 = mess2(t0, t1, scL);
  const tx = t0;
  t0 = t1;
  t1 = tx;
  t0 = mess1(t0, t1, scH);
  return (((t0 << 16) >>> 0) | t1) >>> 0;
}

/* ---------- frames ---------- */

// Normal mode: 3-byte header (format, target, tester) + data + checksum.
export function frameNormal(data, { tester = TESTER, target = TARGET } = {}) {
  if (!data || data.length < 1 || data.length > 63) throw new Error('Normal-mode message must be 1 to 63 bytes.');
  const out = new Uint8Array(data.length + 4);
  out[0] = 0x80 | data.length;
  out[1] = target;
  out[2] = tester;
  out.set(data, 3);
  out[out.length - 1] = cks8(out.subarray(0, out.length - 1));
  return out;
}

// Kernel mode: one-byte length header ([length, data..., checksum]);
// long messages use [0x00, length, data..., checksum].
export function frameKernel(data) {
  if (!data || data.length < 1 || data.length > 255) throw new Error('Kernel message must be 1 to 255 bytes.');
  const long = data.length > 63;
  const out = new Uint8Array(data.length + (long ? 3 : 2));
  let off = 1;
  if (long) { out[0] = 0; out[1] = data.length; off = 2; } else out[0] = data.length;
  out.set(data, off);
  out[out.length - 1] = cks8(out.subarray(0, out.length - 1));
  return out;
}

const NRC_TEXT = {
  0x10: 'general reject',
  0x11: 'service not supported',
  0x12: 'sub-function not supported',
  0x13: 'wrong message length',
  0x22: 'conditions not correct',
  0x31: 'request out of range',
  0x35: 'invalid key',
  0x42: 'cannot download to this address',
  0x77: 'CRC mismatch',
  0x78: 'response pending',
  0x80: 'flash error',
  0x81: 'flash start failed',
  0x82: 'flash frequency error',
  0x83: 'flash branch error',
  0x88: 'write address out of range',
  0x89: 'write address not on a 128-byte boundary',
  0x8a: 'write length not a multiple of 128',
  0x8b: 'write verify failed',
  0x8c: 'bad block number',
  0x8d: 'erase verify failed',
  0x8e: 'wrong kernel for this chip',
  0x8f: 'too many write retries',
  0x90: 'bad block sequence',
  0x91: 'bad payload checksum',
  0x92: 'battery voltage too low',
  0x94: 'engine running',
  0x95: 'electrical loads active',
};

export function nrcText(code) {
  return NRC_TEXT[code] || 'error 0x' + code.toString(16).toUpperCase().padStart(2, '0');
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---------- byte queue ---------- */

class ByteQueue {
  constructor() {
    this.items = [];
    this.waiter = null;
  }

  push(bytes) {
    for (let i = 0; i < bytes.length; i++) this.items.push(bytes[i]);
    this._wake();
  }

  unshift(bytes) {
    for (let i = bytes.length - 1; i >= 0; i--) this.items.unshift(bytes[i]);
    this._wake();
  }

  flush() {
    this.items.length = 0;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      clearTimeout(w.timer);
      w.reject(new Error('Input cleared.'));
    }
  }

  take(n, timeoutMs) {
    if (this.items.length >= n) {
      return Promise.resolve(Uint8Array.from(this.items.splice(0, n)));
    }
    return new Promise((resolve, reject) => {
      const w = { n, resolve, reject, timer: null };
      this.waiter = w;
      w.timer = setTimeout(() => {
        if (this.waiter === w) {
          this.waiter = null;
          reject(new Error('Timeout.'));
        }
      }, Math.max(1, timeoutMs));
    });
  }

  _wake() {
    const w = this.waiter;
    if (w && this.items.length >= w.n) {
      this.waiter = null;
      clearTimeout(w.timer);
      w.resolve(Uint8Array.from(this.items.splice(0, w.n)));
    }
  }
}

/* ---------- link ---------- */

// A transport gives bytes and takes bytes:
//   write(Uint8Array): Promise<void>
//   onBytes(callback)               callback gets a Uint8Array chunk
//   wake(): Promise<void>           optional, normal mode fast-init pulse
//   reset(): Promise<void>          optional
//   close(): Promise<void>
export class Link {
  constructor(transport, { log = () => {}, tester = TESTER, p3 = 5 } = {}) {
    this.t = transport;
    this.log = log;
    this.tester = tester;
    this.p3 = p3;
    this.mode = 'normal';
    this.kernelStarted = false;
    this.q = new ByteQueue();
    this.closed = false;
    transport.onBytes((bytes) => this.q.push(bytes));
  }

  /* ---------- low-level ---------- */

  async sendFrame(data) {
    const frame = this.mode === 'kernel' ? frameKernel(data) : frameNormal(data, { tester: this.tester });
    this.q.flush();
    await this.t.write(frame);
    await this._probeEcho(frame);
    return frame;
  }

  // K-line adapters echo every sent frame back on the receive line. Consume that echo.
  // If the first byte back is not the first sent byte, it is the start of the reply.
  async _probeEcho(frame) {
    let first;
    try {
      first = (await this.q.take(1, 150))[0];
    } catch {
      return;
    }
    if (first !== frame[0]) {
      this.q.unshift([first]);
      return;
    }
    try {
      const rest = await this.q.take(frame.length - 1, 500);
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] !== frame[i + 1]) {
          this.log('Note: echo of the request did not match exactly.');
          break;
        }
      }
    } catch {
      // Treat a short echo as consumed.
    }
  }

  // Remove one complete, checksum-valid frame from the front of acc.
  _tryFrame(acc) {
    for (let guard = 0; guard < 400 && acc.length; guard++) {
      if (this.mode === 'kernel') {
        let hdr = 1;
        let len = acc[0];
        if (len === 0) {
          if (acc.length < 2) return null;
          len = acc[1];
          hdr = 2;
        }
        if (len === 0) { acc.shift(); continue; }
        const total = hdr + len + 1;
        if (acc.length < total) return null;
        if (cks8(acc.slice(0, total - 1)) !== acc[total - 1]) { acc.shift(); continue; }
        const data = Uint8Array.from(acc.slice(hdr, hdr + len));
        acc.splice(0, total);
        return data;
      }
      // Normal mode: 3-byte header (or 4-byte when the format byte is 0x80/0xC0 and length is 0).
      if ((acc[0] & 0xc0) !== 0x80) { acc.shift(); continue; }
      if (acc.length < 3) return null;
      if (acc[1] !== this.tester || acc[2] !== TARGET) { acc.shift(); continue; }
      let hdr = 3;
      let len = acc[0] & 0x3f;
      if (len === 0) {
        if (acc.length < 4) return null;
        len = acc[3];
        hdr = 4;
      }
      if (len === 0) { acc.shift(); continue; }
      const total = hdr + len + 1;
      if (acc.length < total) return null;
      if (cks8(acc.slice(0, total - 1)) !== acc[total - 1]) { acc.shift(); continue; }
      const data = Uint8Array.from(acc.slice(hdr, hdr + len));
      acc.splice(0, total);
      return data;
    }
    return null;
  }

  async readFrame(timeout = 600) {
    const deadline = Date.now() + timeout;
    const acc = [];
    for (;;) {
      const data = this._tryFrame(acc);
      if (data) {
        if (acc.length) this.q.unshift(acc);
        return data;
      }
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('No complete reply from the ECU.');
      let b;
      try {
        b = await this.q.take(1, left);
      } catch {
        throw new Error('No complete reply from the ECU.');
      }
      acc.push(b[0]);
      if (acc.length > 400) acc.shift();
    }
  }

  async request(data, { timeout = 650 } = {}) {
    await this.sendFrame(data);
    const reply = await this.readFrame(timeout);
    await sleep(this.p3);
    return reply;
  }

  /* ---------- connection ---------- */

  async connectNormal() {
    this.mode = 'normal';
    this.q.flush();
    if (typeof this.t.wake === 'function') await this.t.wake();
    const r = await this.request([0x81], { timeout: 1000 });
    if (r[0] !== 0xc1) throw new Error('The ECU did not answer StartCommunication (got ' + toHex(r) + ').');
    return { kb1: r[1], kb2: r[2] };
  }

  async readEcuId() {
    const r = await this.request([0x1a, 0x81], { timeout: 800 });
    if (r[0] !== 0x5a || r.length < 7) throw new Error('Bad ReadECUId reply (' + toHex(r) + ').');
    let id = '';
    for (let i = 2; i < 7; i++) id += String.fromCharCode(r[i]);
    return id.trim();
  }

  async connectKernel() {
    this.mode = 'kernel';
    this.q.flush();
    const r = await this.request([0x81], { timeout: 800 });
    if (r[0] !== 0xc1) throw new Error('No kernel answer on StartCommunication (got ' + toHex(r) + '). Start the kernel first, then connect in kernel mode.');
    return this.readKernelId();
  }

  async readKernelId() {
    const r = await this.request([0x1a], { timeout: 700 });
    if (r[0] !== 0x5a) throw new Error('Bad kernel ID reply (' + toHex(r) + ').');
    let id = '';
    for (let i = 1; i < r.length; i++) id += String.fromCharCode(r[i]);
    return id.trim();
  }

  // Send a kernel file to the stock ECU (normal-mode link), start it from RAM, switch the
  // link to kernel mode (62500 baud, short headers) and return the kernel ID.
  // Needs the SID 27 key (security access) and the SID 36 key (payload encryption) for this ECU.
  async uploadKernel(kernelBytes, { s27Key, s36Key, onProgress = () => {}, shouldStop = () => false } = {}) {
    if (this.mode !== 'normal') throw new Error('Kernel upload needs a normal-mode connection to a stock ECU.');
    if (!kernelBytes || !kernelBytes.length) throw new Error('The kernel file is empty.');
    const payloadLen = (kernelBytes.length + 31) & ~31;
    const nBlocks = payloadLen / 32;
    const total = nBlocks + 5;
    let done = 0;
    const tick = (note) => { done += 1; onProgress(done, total, note); };

    // 1. Security access (SID 27): read a seed, send the key made with the SID 27 key.
    let r = await this.request([0x27, 0x01], { timeout: 800 });
    if (r[0] === 0x7f) throw new Error('The ECU refused security access: ' + nrcText(r[2]));
    if (r[0] !== 0x67 || r[1] !== 0x01 || r.length < 6) throw new Error('Bad security seed reply (' + toHex(r) + ').');
    const seed = (((r[2] << 24) | (r[3] << 16) | (r[4] << 8) | r[5]) >>> 0);
    const key = enc1(seed, s27Key);
    r = await this.request(
      [0x27, 0x02, (key >>> 24) & 0xff, (key >>> 16) & 0xff, (key >>> 8) & 0xff, key & 0xff],
      { timeout: 800 }
    );
    if (r[0] === 0x7f) {
      if (r[2] === 0x35) throw new Error('The ECU did not accept the SID 27 key (invalid key). Check the key for your ECU.');
      throw new Error('The ECU refused the SID 27 key: ' + nrcText(r[2]));
    }
    if (r[0] !== 0x67) throw new Error('Bad security key reply (' + toHex(r) + ').');
    tick('security access');

    // 2. Request download (SID 34 80).
    r = await this.request([0x34, 0x80], { timeout: 800 });
    if (r[0] === 0x7f) throw new Error('The ECU refused the kernel download: ' + nrcText(r[2]));
    if (r[0] !== 0x74) throw new Error('Bad RequestDownload reply (' + toHex(r) + ').');
    tick('download request');

    // 3. Pad to 32 bytes, encrypt each 4-byte word with the SID 36 key, and add up the plain bytes.
    const enc = new Uint8Array(payloadLen);
    enc.set(kernelBytes);
    let cks = 0;
    for (let i = 0; i < payloadLen; i += 4) {
      cks = (cks + enc[i] + enc[i + 1] + enc[i + 2] + enc[i + 3]) & 0xffff;
      const w = enc1((((enc[i] << 24) | (enc[i + 1] << 16) | (enc[i + 2] << 8) | enc[i + 3]) >>> 0), s36Key);
      enc[i] = (w >>> 24) & 0xff;
      enc[i + 1] = (w >>> 16) & 0xff;
      enc[i + 2] = (w >>> 8) & 0xff;
      enc[i + 3] = w & 0xff;
    }

    // 4. Send 32-byte blocks (SID 36).
    const req = new Uint8Array(36);
    req[0] = 0x36;
    req[3] = 0x20;
    for (let b = 0; b < nBlocks; b++) {
      if (shouldStop()) throw new Error('Stopped before the kernel jump. The kernel did not start; try again.');
      req[1] = (b >> 8) & 0xff;
      req[2] = b & 0xff;
      req.set(enc.subarray(b * 32, b * 32 + 32), 4);
      await this.sendFrame(req);
      const rr = await this.readFrame(400);
      if (rr[0] === 0x7f) throw new Error('The ECU stopped the kernel transfer at block ' + b + ': ' + nrcText(rr[2]));
      if (rr[0] !== 0x76) throw new Error('Bad reply at kernel block ' + b + ' (' + toHex(rr) + ').');
      tick('send block ' + (b + 1) + ' of ' + nBlocks);
      await sleep(this.p3);
    }

    // 5. Transfer exit with the 16-bit checksum (SID 37).
    r = await this.request([0x37, (cks >> 8) & 0xff, cks & 0xff], { timeout: 800 });
    if (r[0] === 0x7f) throw new Error('The ECU refused the end of the kernel transfer: ' + nrcText(r[2]));
    if (r[0] !== 0x77) throw new Error('Bad transfer exit reply (' + toHex(r) + ').');
    tick('transfer exit');

    // 6. RAM jump check and jump (SID BF 00 / BF 01).
    r = await this.request([0xbf, 0x00], { timeout: 800 });
    if (r[0] !== 0xff) throw new Error('The ECU failed the RAM jump check (' + toHex(r) + ').');
    r = await this.request([0xbf, 0x01], { timeout: 800 });
    if (r[0] !== 0xff) throw new Error('The ECU failed the RAM jump (' + toHex(r) + ').');
    this.kernelStarted = true;
    tick('kernel jump');

    // 7. The kernel talks at 62500 baud with short headers.
    try {
      this.mode = 'kernel';
      this.q.flush();
      if (typeof this.t.setSpeed === 'function') await this.t.setSpeed(KERNEL_SPEED);
      this.q.flush();
      const id = await this.connectKernel();
      tick('kernel ready');
      return id;
    } catch (err) {
      throw new Error('The kernel jump was sent, but the kernel did not answer at 62500 baud: ' + err.message);
    }
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.q.flush();
    if (typeof this.t.close === 'function') await this.t.close();
  }

  /* ---------- ROM dump ---------- */

  // mode 'normal' or 'kernel'. Returns the full byte range.
  async dump(start, len, onProgress = () => {}, shouldStop = () => false) {
    this.q.flush();
    if (this.mode === 'kernel') return this._dumpKernel(start, len, onProgress, shouldStop);
    return this._dumpNormal(start, len, onProgress, shouldStop);
  }

  async _dumpNormal(start, len, onProgress, shouldStop) {
    const out = new Uint8Array(len);
    let pos = 0;
    while (pos < len) {
      if (shouldStop()) throw new Error('Stopped.');
      const n = Math.min(12, len - pos);
      let ok = false;
      let lastErr = null;
      for (let attempt = 0; attempt < 4 && !ok; attempt++) {
        try {
          const req = [0xac, 0x81];
          for (let i = 0; i < n; i++) {
            const a = start + pos + i;
            req.push(0x83, (a >>> 24) & 0xff, (a >>> 16) & 0xff, (a >>> 8) & 0xff, a & 0xff);
          }
          await this.sendFrame(req);
          const r1 = await this.readFrame(450);
          if (r1.length !== 2 || r1[0] !== 0xec || r1[1] !== 0x81) {
            throw new Error('The ECU refused the read request (' + toHex(r1) + ').');
          }
          await this.sendFrame([0x21, 0x81, 0x04, 0x01]);
          const r2 = await this.readFrame(450);
          if (r2.length !== 2 + n || r2[0] !== 0x61 || r2[1] !== 0x81) {
            throw new Error('The ECU sent a short or bad read reply (' + r2.length + ' bytes).');
          }
          out.set(r2.subarray(2), pos);
          pos += n;
          ok = true;
        } catch (err) {
          lastErr = err;
          this.q.flush();
          if (shouldStop()) throw new Error('Stopped.');
          if (attempt < 3) await sleep(150);
        }
      }
      if (!ok) {
        const at = '0x' + (start + pos).toString(16).toUpperCase().padStart(6, '0');
        throw new Error('Read failed at ' + at + ' after 4 tries: ' + (lastErr ? lastErr.message : 'unknown error'));
      }
      onProgress(pos, len);
      await sleep(this.p3);
    }
    return out;
  }

  async _dumpKernel(start, len, onProgress, shouldStop) {
    const out = new Uint8Array(len);
    const firstBlock = Math.floor(start / 32);
    let skip = start - firstBlock * 32;
    let block = firstBlock;
    let willget = Math.ceil((skip + len) / 32) * 32;
    let done = 0;
    while (willget > 0) {
      if (shouldStop()) throw new Error('Stopped.');
      const nblocks = Math.min(8, willget / 32);
      try {
        await this.sendFrame([0xbd, 0x01, (nblocks >> 8) & 0xff, nblocks & 0xff, (block >> 8) & 0xff, block & 0xff]);
        for (let i = 0; i < nblocks; i++) {
          const r = await this.readFrame(700);
          if (r.length !== 33 || r[0] !== 0xfd) {
            const at = '0x' + ((block + i) * 32).toString(16).toUpperCase().padStart(6, '0');
            throw new Error('Bad dump reply at ' + at + '.');
          }
          let bytes = r.subarray(1);
          if (skip) {
            bytes = bytes.subarray(skip);
            skip = 0;
          }
          const room = len - done;
          if (room > 0) {
            const take = Math.min(bytes.length, room);
            out.set(bytes.subarray(0, take), done);
            done += take;
          }
        }
      } catch (err) {
        const at = '0x' + (block * 32).toString(16).toUpperCase().padStart(6, '0');
        throw new Error('Dump stopped at ' + at + ': ' + err.message);
      }
      block += nblocks;
      willget -= nblocks * 32;
      onProgress(done, len);
      await sleep(this.p3);
    }
    return out;
  }

  /* ---------- kernel: verify and reflash ---------- */

  // Compare a block in the ECU ROM with the given bytes (read-only, SID BE 03).
  // Returns true when the block is the same, false when it differs.
  async verifyBlockCrc(romBytes, block) {
    for (let off = 0; off < block.len; off += 1024) {
      const a = block.start + off;
      const chunk = Math.floor(a / 256);
      const req = new Uint8Array(14);
      req[0] = 0xbe;
      req[1] = 0x03;
      req[2] = (chunk >> 8) & 0xff;
      req[3] = chunk & 0xff;
      for (let i = 0; i < 4; i++) {
        const c = crc16(romBytes.subarray(a + i * 256, a + i * 256 + 256));
        req[4 + i * 2] = (c >> 8) & 0xff;
        req[5 + i * 2] = c & 0xff;
      }
      await this.sendFrame(req);
      const r = await this.readFrame(700);
      if (r[0] === 0xfe) continue;
      if (r[0] === 0x7f && r[1] === 0xbe && r[2] === 0x77) return false;
      if (r[0] === 0x7f) throw new Error('ECU error while checking block: ' + nrcText(r[2]));
      throw new Error('Unexpected reply while checking block (' + toHex(r) + ').');
    }
    await sleep(this.p3);
    return true;
  }

  _expect(reply, code, what) {
    if (reply[0] === code) return;
    if (reply[0] === 0x7f) throw new Error('ECU refused ' + what + ': ' + nrcText(reply[2]));
    throw new Error('Unexpected reply to ' + what + ' (' + toHex(reply) + ').');
  }

  // Erase and write one flash block. Writes 128-byte chunks until done.
  async flashBlock(blockNo, romBytes, device, onProgress = () => {}, shouldStop = () => false) {
    const block = device.blocks[blockNo];
    if (!block) throw new Error('Block ' + blockNo + ' is not in this chip.');
    // 1. Request download (enter flash mode).
    let r = await this.request([0x34], { timeout: 700 });
    this._expect(r, 0x74, 'RequestDownload');
    // 2. Unprotect (enable erase and write).
    r = await this.request([0xbc, 0x55, 0xaa], { timeout: 700 });
    this._expect(r, 0xfc, 'Unprotect');
    // 3. Erase the block. This can take up to 1.8 s.
    r = await this.request([0xbc, 0x01, blockNo], { timeout: 4000 });
    this._expect(r, 0xfc, 'erase of block ' + blockNo);
    // 4. Write 128-byte chunks.
    const payload = new Uint8Array(134);
    for (let off = 0; off < block.len; off += 128) {
      if (shouldStop()) throw new Error('Stopped.');
      const addr = block.start + off;
      payload[0] = 0xbc;
      payload[1] = 0x02;
      payload[2] = (addr >> 16) & 0xff;
      payload[3] = (addr >> 8) & 0xff;
      payload[4] = addr & 0xff;
      payload.set(romBytes.subarray(addr, addr + 128), 5);
      payload[133] = cksAdd8(payload.subarray(2, 133));
      await this.sendFrame(payload);
      const rr = await this.readFrame(1500);
      this._expect(rr, 0xfc, 'write at 0x' + addr.toString(16).toUpperCase().padStart(6, '0'));
      onProgress((off + 128) / block.len);
      await sleep(this.p3);
    }
    await sleep(this.p3);
  }

  // Leave flash mode after a good write (StartCommunication, as NisProg does).
  async finishFlash() {
    await this.request([0x81], { timeout: 800 });
  }

  // Reset the ECU (stops the kernel). No reply is expected.
  async resetEcu() {
    await this.sendFrame([0x11]);
    await sleep(80);
  }
}

/* ---------- simulated ECU (demo and tests) ---------- */

export function makeSimRom(size, seed = 0x1234abcd) {
  const rom = new Uint8Array(size);
  let x = seed >>> 0;
  for (let i = 0; i < size; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    rom[i] = (x >>> 24) & 0xff;
  }
  return rom;
}

function asciiBytes(s) {
  return Array.from(String(s), (ch) => ch.charCodeAt(0) & 0xff);
}

// A small K-line ECU model that speaks the same frames as a real one (normal and kernel commands).
// It is used for the "Simulated ECU" choice in the app and for the checks in scripts.
export class SimEcu {
  constructor({ device = '7055', rom = null, ecuId = '8U92A', kernelId = 'npkern-sim 0.1', s27Key = 0x9851eb85, s36Key = 0xb4395810, async = false } = {}) {
    const dev = DEVICES[device];
    if (!dev) throw new Error('Unknown chip ' + device);
    this.device = device;
    this.dev = dev;
    this.rom = rom ? Uint8Array.from(rom) : makeSimRom(dev.size);
    if (this.rom.length !== dev.size) throw new Error('Simulated ROM must be ' + dev.size + ' bytes.');
    this.ecuId = ecuId;
    this.kernelId = kernelId;
    this.keys = { s27: s27Key >>> 0, s36: s36Key >>> 0 };
    this.useTimers = !!async;
    this.handler = null;
    this.unprotected = false;
    this.pending = null;
    this.seed = 0x55aa00ff;
    this.unlocked = false;
    this.download = null;
    this.kernelPayload = null;
    this.kernelRunning = false;
    this.stats = { erased: 0, written: 0, kernelRuns: 0 };
  }

  onBytes(cb) { this.handler = cb; }
  async reset() {}
  async wake() {}
  async setSpeed() {}
  async close() {}

  write(bytes) {
    const frame = Uint8Array.from(bytes);
    const reply = this._handle(Array.from(frame));
    const deliver = () => {
      if (this.handler) this.handler(frame); // echo, like a K-line adapter
      if (this.handler && reply && reply.length) this.handler(Uint8Array.from(reply));
    };
    if (this.useTimers) setTimeout(deliver, 1);
    else deliver();
  }

  _handle(b) {
    const normal = (b[0] & 0xc0) === 0x80;
    let data;
    if (normal) {
      const len = b[0] & 0x3f;
      data = b.slice(3, 3 + len);
    } else if (b[0] === 0) {
      const len = b[1];
      data = b.slice(2, 2 + len);
    } else {
      const len = b[0];
      data = b.slice(1, 1 + len);
    }
    if (!data.length) return [];

    const reply = normal
      ? (d) => Array.from(frameNormal(d, { tester: TARGET, target: b[2] }))
      : (d) => Array.from(frameKernel(Uint8Array.from(d)));

    const sid = data[0];

    if (normal) {
      if (sid === 0x81) return reply([0xc1, 0xef, 0x8f]);
      if (sid === 0x1a && data[1] === 0x81) {
        const id = asciiBytes(String(this.ecuId).padEnd(5, ' ').slice(0, 5));
        return reply([0x5a, 0x31, ...id]);
      }
      if (sid === 0x27 && data[1] === 0x01) {
        return reply([0x67, 0x01, 0x55, 0xaa, 0x00, 0xff]);
      }
      if (sid === 0x27 && data[1] === 0x02) {
        const k = (((data[2] << 24) | (data[3] << 16) | (data[4] << 8) | data[5]) >>> 0);
        if (k === enc1(this.seed, this.keys.s27)) {
          this.unlocked = true;
          this.download = null;
          return reply([0x67, 0x02]);
        }
        return reply([0x7f, 0x27, 0x35]);
      }
      if (sid === 0x34 && data[1] === 0x80) {
        if (!this.unlocked) return reply([0x7f, 0x34, 0x22]);
        this.download = { next: 0, bytes: [], cks: 0, done: false };
        return reply([0x74]);
      }
      if (sid === 0x36) {
        if (!this.unlocked || !this.download) return reply([0x7f, 0x36, 0x22]);
        const blk = (data[1] << 8) | data[2];
        if (blk !== this.download.next || data[3] !== 0x20 || data.length !== 36) return reply([0x7f, 0x36, 0x90]);
        for (let i = 4; i < 36; i += 4) {
          const w = (((data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3]) >>> 0);
          const d = dec1(w, this.keys.s36);
          for (const v of [(d >>> 24) & 0xff, (d >>> 16) & 0xff, (d >>> 8) & 0xff, d & 0xff]) {
            this.download.bytes.push(v);
            this.download.cks = (this.download.cks + v) & 0xffff;
          }
        }
        this.download.next += 1;
        return reply([0x76]);
      }
      if (sid === 0x37) {
        if (!this.download) return reply([0x7f, 0x37, 0x22]);
        const cks = (data[1] << 8) | data[2];
        if (cks !== this.download.cks) return reply([0x7f, 0x37, 0x91]);
        this.download.done = true;
        this.kernelPayload = Uint8Array.from(this.download.bytes);
        return reply([0x77]);
      }
      if (sid === 0xbf && data[1] === 0x00) return reply([0xff]);
      if (sid === 0xbf && data[1] === 0x01) {
        if (!this.download || !this.download.done) return reply([0x7f, 0xbf, 0x22]);
        this.kernelRunning = true;
        this.stats.kernelRuns += 1;
        return reply([0xff]);
      }
      if (sid === 0xac && data[1] === 0x81) {
        const addrs = [];
        for (let i = 2; i + 4 < data.length; i += 5) {
          if (data[i] === 0x83) {
            addrs.push((((data[i + 1] << 24) >>> 0) + (data[i + 2] << 16) + (data[i + 3] << 8) + data[i + 4]) >>> 0);
          }
        }
        this.pending = addrs;
        return reply([0xec, 0x81]);
      }
      if (sid === 0x21 && data[1] === 0x81) {
        if (!this.pending) return reply([0x7f, 0x21, 0x22]);
        const vals = this.pending.map((a) => (a < this.rom.length ? this.rom[a] : 0xff));
        this.pending = null;
        return reply([0x61, 0x81, ...vals]);
      }
      return reply([0x7f, sid, 0x11]);
    }

    // Kernel commands (short header).
    switch (sid) {
      case 0x81:
        return reply([0xc1, 0xef, 0x8f]);
      case 0x1a:
        return reply([0x5a, ...asciiBytes(this.kernelId)]);
      case 0x3e:
        return reply([0x7e]);
      case 0xbd: {
        if (data[1] !== 0x01) return reply([0x7f, 0xbd, 0x12]);
        const nblocks = (data[2] << 8) | data[3];
        const cur = (data[4] << 8) | data[5];
        const all = [];
        for (let i = 0; i < nblocks; i++) {
          const a = (cur + i) * 32;
          const d = new Array(33);
          d[0] = 0xfd;
          for (let k = 0; k < 32; k++) d[1 + k] = a + k < this.rom.length ? this.rom[a + k] : 0xff;
          for (const v of frameKernel(Uint8Array.from(d))) all.push(v);
        }
        return all;
      }
      case 0xbe: {
        if (data[1] !== 0x03) return reply([0x7f, 0xbe, 0x12]);
        const chunk = (data[2] << 8) | data[3];
        let ok = true;
        for (let i = 0; i < 4; i++) {
          const a = (chunk + i) * 256;
          const got = crc16(this.rom.subarray(a, Math.min(a + 256, this.rom.length)));
          const want = (data[4 + i * 2] << 8) | data[5 + i * 2];
          if (got !== want) { ok = false; break; }
        }
        return reply(ok ? [0xfe] : [0x7f, 0xbe, 0x77]);
      }
      case 0x34:
        return reply([0x74]);
      case 0xbc: {
        const sub = data[1];
        if (sub === 0x55 && data[2] === 0xaa) {
          this.unprotected = true;
          return reply([0xfc]);
        }
        if (sub === 0x01) {
          if (!this.unprotected) return reply([0x7f, 0xbc, 0x22]);
          const block = this.dev.blocks[data[2]];
          if (!block) return reply([0x7f, 0xbc, 0x8c]);
          this.rom.fill(0xff, block.start, block.start + block.len);
          this.stats.erased++;
          return reply([0xfc]);
        }
        if (sub === 0x02) {
          if (!this.unprotected) return reply([0x7f, 0xbc, 0x22]);
          const addr = (data[2] << 16) | (data[3] << 8) | data[4];
          if (addr + 128 > this.rom.length) return reply([0x7f, 0xbc, 0x88]);
          if (cksAdd8(Uint8Array.from(data.slice(2, 133))) !== data[133]) return reply([0x7f, 0xbc, 0x91]);
          this.rom.set(data.slice(5, 133), addr);
          this.stats.written++;
          return reply([0xfc]);
        }
        return reply([0x7f, 0xbc, 0x12]);
      }
      case 0x11:
        this.unprotected = false;
        return []; // reset: no reply
      default:
        return reply([0x7f, sid, 0x11]);
    }
  }
}

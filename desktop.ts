// Nissanity desktop launcher.
// Serves the app from this computer and opens it in the default browser.
// The files of the app are packed into the exe by scripts/build-exe.ts.
// Run from source: bun run desktop.ts     Build exe: bun run app
import { rename, unlink } from "node:fs/promises";

const args = process.argv.slice(2);
function argValue(name: string): string | null {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}
const noOpen = args.includes("--no-open");
// Stop the server this long after the last ping from the open app tab.
const LINGER_MS = 45000;
// Version from package.json, set at build time (scripts/build-exe.ts).
const APP_VERSION = process.env.NISSANITY_VERSION || "source";
const REPO = "redrabbitspecv/nissanity-rom-editor-beta-";
const RELEASES_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const MIN_EXE_BYTES = 1024 * 1024;

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  ico: "image/x-icon",
};

const embedded = new Map<string, Blob>();
for (const f of ((Bun as any).embeddedFiles ?? []) as Blob[]) {
  embedded.set(f.name.replace(/\\/g, "/"), f);
}
// The app only replaces itself when it runs as the built exe.
const compiled = embedded.size > 0;

// Remove leftovers of an earlier update (.new download, .old replaced exe).
async function cleanupUpdateFiles() {
  const exe = process.execPath;
  for (let i = 0; i < 12; i++) {
    try {
      await unlink(exe + ".old");
      break;
    } catch (err: any) {
      if (err?.code === "ENOENT") break;
      await Bun.sleep(500);
    }
  }
  try {
    await unlink(exe + ".new");
  } catch {
    /* nothing to remove */
  }
}
if (compiled) void cleanupUpdateFiles();

// The page pings the server so the app can stop when the tab is closed.
const PING_SNIPPET =
  "<script>fetch('/__ping').catch(function(){});setInterval(function(){fetch('/__ping').catch(function(){})},15000);</script>";

async function assetResponse(path: string): Promise<Response | null> {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const headers = {
    "Content-Type": TYPES[ext] ?? "application/octet-stream",
    "Cache-Control": "no-store",
  };
  const blob = embedded.get(path);
  if (blob) {
    const body = path === "index.html" ? (await blob.text()).replace("</body>", PING_SNIPPET + "</body>") : blob;
    return new Response(body, { headers });
  }
  if (embedded.size > 0) return null;
  // Not built: serve the files from disk next to this script.
  const file = Bun.file(`${import.meta.dir}/${path}`);
  if (!(await file.exists())) return null;
  const body = path === "index.html" ? (await file.text()).replace("</body>", PING_SNIPPET + "</body>") : file;
  return new Response(body, { headers });
}

// ELM327 WiFi bridge for live OBD-II logging: /__obd?host=..&port=..
// A web page cannot open a TCP socket, so this local server forwards the adapter
// socket over a WebSocket. It only forwards to addresses on your own network.
function privateHost(host: string): boolean {
  return (
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.)/.test(host) ||
    host === "localhost"
  );
}

type Bridge = { host: string; port: number; socket?: any };

const obdBridge = {
  async open(ws: any) {
    const d = ws.data as Bridge;
    try {
      d.socket = await Bun.connect({
        hostname: d.host,
        port: d.port,
        socket: {
          data(_s: any, data: Buffer) {
            try { ws.send(data); } catch { /* closed */ }
          },
          close() {
            try { ws.close(); } catch { /* closed */ }
          },
          error() {
            try { ws.close(); } catch { /* closed */ }
          },
        },
      });
    } catch {
      try { ws.close(); } catch { /* closed */ }
    }
  },
  message(ws: any, msg: any) {
    const d = ws.data as Bridge;
    try { d.socket?.write(msg); } catch { /* closed */ }
  },
  close(ws: any) {
    const d = ws.data as Bridge;
    try { d.socket?.end(); } catch { /* closed */ }
  },
};

let lastPing = 0;
let server: ReturnType<typeof Bun.serve> | null = null;

// ---------- App updater ----------
// The page asks this local server to check GitHub for a newer release, download the
// new Nissanity.exe, swap it with the current exe and start it again.

type ReleaseAsset = { name: string; size: number; url: string; digest: string };
type ReleaseInfo = { latest: string; url: string; asset: ReleaseAsset | null };

const update: {
  phase: "idle" | "downloading" | "downloaded" | "installing" | "error";
  received: number;
  total: number;
  error: string;
  latest: string;
  asset: ReleaseAsset | null;
} = { phase: "idle", received: 0, total: 0, error: "", latest: "", asset: null };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function verParts(v: string): number[] {
  return String(v).replace(/^v/i, "").split(/[.+-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
}

function isNewer(latest: string, current: string): boolean {
  const a = verParts(latest);
  const b = verParts(current);
  if (!a.length) return false;
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

async function fetchRelease(): Promise<ReleaseInfo> {
  const res = await fetch(RELEASES_API, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Nissanity-Updater" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  const rel = (await res.json()) as any;
  const raw = ((rel.assets ?? []) as any[]).find((a) => a.name === "Nissanity.exe");
  return {
    latest: String(rel.tag_name ?? "").replace(/^v/i, ""),
    url: String(rel.html_url ?? ""),
    asset: raw
      ? {
          name: String(raw.name),
          size: Number(raw.size) || 0,
          url: String(raw.browser_download_url ?? ""),
          digest: String(raw.digest ?? ""),
        }
      : null,
  };
}

async function checkUpdate(): Promise<Response> {
  const current = APP_VERSION;
  if (!compiled) return json({ current, canUpdate: false });
  try {
    const info = await fetchRelease();
    return json({
      current,
      canUpdate: true,
      latest: info.latest,
      newer: isNewer(info.latest, current),
      url: info.url,
      asset: info.asset ? { name: info.asset.name, size: info.asset.size } : null,
    });
  } catch {
    return json({ error: "Could not reach GitHub. Check your internet connection." }, 502);
  }
}

function trustedAssetUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (
      u.protocol === "https:" &&
      u.hostname.toLowerCase() === "github.com" &&
      u.pathname.startsWith(`/${REPO}/releases/download/`)
    );
  } catch {
    return false;
  }
}

async function runDownload(asset: ReleaseAsset) {
  const next = process.execPath + ".new";
  let sink: any = null;
  try {
    const res = await fetch(asset.url, {
      redirect: "follow",
      headers: { "User-Agent": "Nissanity-Updater" },
      signal: AbortSignal.timeout(15 * 60 * 1000),
    });
    if (!res.ok || !res.body) throw new Error(`GitHub answered ${res.status}.`);
    if (!update.total) update.total = Number(res.headers.get("content-length")) || 0;
    const hasher = new Bun.CryptoHasher("sha256");
    sink = Bun.file(next).writer();
    for await (const chunk of res.body as any) {
      const buf = chunk instanceof Uint8Array ? chunk : Buffer.from(chunk);
      hasher.update(buf);
      sink.write(buf);
      update.received += buf.length;
    }
    await sink.flush();
    await sink.end();
    sink = null;
    if (update.total && update.received !== update.total) throw new Error("The download stopped early.");
    if (update.received < MIN_EXE_BYTES) throw new Error("The update file is too small.");
    const head = new Uint8Array(await Bun.file(next).slice(0, 2).arrayBuffer());
    if (head[0] !== 0x4d || head[1] !== 0x5a) throw new Error("The update file is not a Windows app.");
    if (/^sha256:/i.test(asset.digest)) {
      const want = asset.digest.slice(7).toLowerCase();
      if (hasher.digest("hex").toLowerCase() !== want) throw new Error("The update file is damaged.");
    }
    update.phase = "downloaded";
  } catch (err: any) {
    try { if (sink) await sink.end(); } catch { /* closed */ }
    try { await unlink(next); } catch { /* not written */ }
    update.phase = "error";
    update.error = err?.message ? String(err.message) : "Download failed.";
  }
}

async function startDownload(): Promise<Response> {
  if (!compiled) return json({ error: "Updates work only in the built Nissanity app." }, 409);
  if (update.phase === "downloading" || update.phase === "installing") {
    return json({ error: "An update is already in progress." }, 409);
  }
  if (update.phase === "downloaded" && update.asset && (await Bun.file(process.execPath + ".new").exists())) {
    return json({ ok: true });
  }
  let info: ReleaseInfo;
  try {
    info = await fetchRelease();
  } catch {
    return json({ error: "Could not reach GitHub. Check your internet connection." }, 502);
  }
  if (!info.asset) return json({ error: "This release has no Nissanity.exe file." }, 502);
  if (!trustedAssetUrl(info.asset.url)) return json({ error: "The update file address is not valid." }, 502);

  update.phase = "downloading";
  update.received = 0;
  update.total = info.asset.size || 0;
  update.error = "";
  update.latest = info.latest;
  update.asset = info.asset;
  void runDownload(info.asset);
  return json({ ok: true });
}

function restartInto(exe: string) {
  const port = server?.port ?? 4173;
  // Let the answer to the install request go out first.
  setTimeout(async () => {
    // Stop the old server before the new copy starts. If the old server still
    // answers, the new copy thinks Nissanity is already open and exits.
    try { await server?.stop(true); } catch { /* already stopped */ }
    await Bun.sleep(150);
    try {
      if (process.platform === "win32") {
        // Windows ends child processes when this process exits, so start the new
        // copy through `cmd /c start`, which hands it off outside this process.
        const boot = Bun.spawn(["cmd.exe", "/c", "start", "", "/b", exe, "--no-open", "--port", String(port)], {
          stdio: ["ignore", "ignore", "ignore"],
          windowsHide: true,
        });
        await boot.exited;
      } else {
        const child = Bun.spawn([exe, "--no-open", "--port", String(port)], {
          stdio: ["ignore", "ignore", "ignore"],
          detached: true,
        });
        child.unref();
      }
    } catch {
      // If the new copy does not start, the user can open Nissanity again by hand.
    }
    process.exit(0);
  }, 400);
}

async function installUpdate(): Promise<Response> {
  if (!compiled) return json({ error: "Updates work only in the built Nissanity app." }, 409);
  if (update.phase !== "downloaded") return json({ error: "No update is downloaded." }, 409);
  const exe = process.execPath;
  const next = exe + ".new";
  const old = exe + ".old";
  try {
    if (!(await Bun.file(next).exists())) throw new Error("missing download");
    if (process.platform === "win32") {
      // A running exe can be renamed on Windows, then the new file takes its place.
      try { await unlink(old); } catch { /* no old copy */ }
      await rename(exe, old);
      try {
        await rename(next, exe);
      } catch (err) {
        try { await rename(old, exe); } catch { /* keep going */ }
        throw err;
      }
    } else {
      await rename(next, exe);
    }
  } catch {
    update.phase = "error";
    update.error = "Could not replace Nissanity.exe. Move Nissanity to a folder you can write to, then try again.";
    return json({ error: update.error }, 500);
  }
  update.phase = "installing";
  restartInto(exe);
  return json({ ok: true });
}

function localPost(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const host = new URL(origin).hostname;
    return host === "127.0.0.1" || host === "localhost";
  } catch {
    return false;
  }
}

async function handle(req: Request, srv: any): Promise<Response | undefined> {
  const url = new URL(req.url);
  if (url.pathname === "/__ping") {
    lastPing = Date.now();
    return new Response("ok", { headers: { "Cache-Control": "no-store" } });
  }
  if (url.pathname === "/__app") {
    return json({ version: APP_VERSION, canUpdate: compiled, platform: process.platform });
  }
  if (url.pathname === "/__update/check") {
    return checkUpdate();
  }
  if (url.pathname === "/__update/progress") {
    return json({
      phase: update.phase,
      received: update.received,
      total: update.total,
      error: update.error,
      latest: update.latest,
    });
  }
  if (url.pathname === "/__update/download" && req.method === "POST") {
    if (!localPost(req)) return new Response("Forbidden", { status: 403 });
    return startDownload();
  }
  if (url.pathname === "/__update/install" && req.method === "POST") {
    if (!localPost(req)) return new Response("Forbidden", { status: 403 });
    return installUpdate();
  }
  if (url.pathname === "/__obd") {
    const host = url.searchParams.get("host") ?? "";
    const target = Number(url.searchParams.get("port") || 35000);
    if (!privateHost(host) || !(target > 0 && target < 65536)) {
      return new Response(
        "Bad WiFi adapter address. Use the address of your adapter, for example 192.168.0.10.",
        { status: 400 }
      );
    }
    const ok = srv.upgrade(req, { data: { host, port: target } });
    return ok ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
  }
  let path = decodeURIComponent(url.pathname);
  if (path === "/") path = "/index.html";
  const safe = path
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part && part !== "..")
    .join("/");
  const res = await assetResponse(safe);
  return res ?? new Response("Not found", { status: 404 });
}

function openBrowser(url: string) {
  try {
    if (process.platform === "win32") {
      Bun.spawn(["cmd.exe", "/c", "start", "", url], { stdio: ["ignore", "ignore", "ignore"], windowsHide: true }).unref();
    } else if (process.platform === "darwin") {
      Bun.spawn(["open", url], { stdio: ["ignore", "ignore", "ignore"] }).unref();
    } else {
      Bun.spawn(["xdg-open", url], { stdio: ["ignore", "ignore", "ignore"] }).unref();
    }
  } catch {
    // If the browser does not open, the user can open the URL by hand.
  }
}

async function isNissanity(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) });
    return res.ok && (await res.text()).includes("NISSANITY");
  } catch {
    return false;
  }
}

const wanted = Number(argValue("--port") || process.env.PORT || 4173);
for (let port = wanted; port < wanted + 20; port++) {
  try {
    server = Bun.serve({ hostname: "127.0.0.1", port, websocket: obdBridge, fetch: handle });
    break;
  } catch (err) {
    if (port === wanted && (await isNissanity(wanted))) {
      // Already running. Just show it again.
      if (!noOpen) openBrowser(`http://127.0.0.1:${wanted}/`);
      process.exit(0);
    }
  }
}
if (!server) {
  console.error("Nissanity could not start: no free port.");
  process.exit(1);
}

const url = `http://127.0.0.1:${server.port}/`;
console.log(`Nissanity running at ${url}`);
console.log("Close the Nissanity browser tab to stop the app.");
if (!noOpen) openBrowser(url);

setInterval(() => {
  if (lastPing && Date.now() - lastPing > LINGER_MS) {
    server?.stop(true);
    process.exit(0);
  }
}, 5000);

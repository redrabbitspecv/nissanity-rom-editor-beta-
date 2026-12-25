// Nissanity desktop launcher.
// Serves the app from this computer and opens it in the default browser.
// The files of the app are packed into the exe by scripts/build-exe.ts.
// Run from source: bun run desktop.ts     Build exe: bun run app

const args = process.argv.slice(2);
function argValue(name: string): string | null {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}
const noOpen = args.includes("--no-open");
// Stop the server this long after the last ping from the open app tab.
const LINGER_MS = 45000;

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

async function handle(req: Request, srv: any): Promise<Response | undefined> {
  const url = new URL(req.url);
  if (url.pathname === "/__ping") {
    lastPing = Date.now();
    return new Response("ok", { headers: { "Cache-Control": "no-store" } });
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
let server: ReturnType<typeof Bun.serve> | null = null;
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

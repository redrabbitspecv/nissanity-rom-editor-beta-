// Tiny static file server for Nissanity (local use only).
// It also forwards ELM327 WiFi sockets for live OBD-II logging: /__obd?host=..&port=..
const root = import.meta.dir;
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "127.0.0.1";

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  ico: "image/x-icon",
};

// The WiFi bridge only forwards to addresses on your own network.
// The server itself listens on 127.0.0.1 only.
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

const server = Bun.serve({
  hostname: host,
  port,
  websocket: obdBridge,
  async fetch(req, srv) {
    const url = new URL(req.url);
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
    const file = Bun.file(`${root}/${safe}`);
    if (!(await file.exists())) {
      return new Response("Not found", { status: 404 });
    }
    const ext = safe.split(".").pop()?.toLowerCase() ?? "";
    return new Response(file, {
      headers: {
        "Content-Type": TYPES[ext] ?? "application/octet-stream",
        "Cache-Control": "no-store",
      },
    });
  },
});

console.log(`Nissanity running at http://${server.hostname}:${server.port}`);

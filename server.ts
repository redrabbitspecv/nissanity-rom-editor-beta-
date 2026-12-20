// Tiny static file server for Nissanity (local use only).
const root = import.meta.dir;
const port = Number(process.env.PORT || 4173);

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  ico: "image/x-icon",
};

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(req) {
    const url = new URL(req.url);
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

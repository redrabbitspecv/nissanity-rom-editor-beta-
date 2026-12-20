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

let lastPing = 0;

async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === "/__ping") {
    lastPing = Date.now();
    return new Response("ok", { headers: { "Cache-Control": "no-store" } });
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
    server = Bun.serve({ hostname: "127.0.0.1", port, fetch: handle });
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

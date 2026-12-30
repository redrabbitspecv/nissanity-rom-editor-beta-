// Build the web assets into dist/ for Capacitor (android and ios).
// Bundles src/main.js (with its imports), then copies the page, styles and assets.
import { cp, mkdir, rm } from "node:fs/promises";

const root = new URL("..", import.meta.url).pathname;
const dist = `${root}dist`;

await rm(dist, { recursive: true, force: true });
await mkdir(`${dist}/src`, { recursive: true });

const build = await Bun.build({
  entrypoints: [`${root}src/main.js`],
  outdir: `${dist}/src`,
  target: "browser",
  minify: true,
  sourcemap: "none",
});
if (!build.success) {
  for (const log of build.logs) console.error(log);
  process.exit(1);
}

await cp(`${root}index.html`, `${dist}/index.html`);
await cp(`${root}src/style.css`, `${dist}/src/style.css`);
await cp(`${root}assets`, `${dist}/assets`, { recursive: true });
console.log("Built web assets in dist/");

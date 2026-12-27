// Build the portable Windows app: release/Nissanity.exe
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const release = join(root, "release");
mkdirSync(release, { recursive: true });

const pkg = await Bun.file(join(root, "package.json")).json();
const icon = join(root, "assets", "icon.ico");
const out = join(release, "Nissanity.exe");
const args = [
  "build", join(root, "desktop.ts"),
  "--compile",
  "--asset", join(root, "index.html"),
  "--asset", join(root, "src"),
  "--asset", join(root, "assets"),
  "--define", `process.env.NISSANITY_VERSION=${JSON.stringify(pkg.version)}`,
  "--outfile", out,
  "--windows-hide-console",
  "--windows-title", "Nissanity",
];
if (existsSync(icon)) args.push("--windows-icon", icon);

const proc = Bun.spawnSync([process.execPath, ...args], { stdout: "inherit", stderr: "inherit" });
if (proc.exitCode !== 0) process.exit(proc.exitCode ?? 1);
console.log(`Built ${out}`);

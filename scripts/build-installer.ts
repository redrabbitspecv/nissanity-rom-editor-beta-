// Build release/Nissanity.exe and a Windows installer release/Nissanity-Setup-<version>.exe
// Needs NSIS (makensis). If it is not found, a portable NSIS copy is downloaded to .cache/nsis.
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const isWin = process.platform === "win32";

function run(cmd: string[], cwd = root) {
  const p = Bun.spawnSync(cmd, { cwd, stdout: "inherit", stderr: "inherit" });
  if (p.exitCode !== 0) process.exit(p.exitCode ?? 1);
}

run([process.execPath, join(root, "scripts", "build-exe.ts")]);

function findMakensis(): string | null {
  const envDir = process.env.NSIS_DIR;
  if (envDir) {
    const p = join(envDir, isWin ? "makensis.exe" : "makensis");
    if (existsSync(p)) return p;
  }
  return Bun.which(isWin ? "makensis.exe" : "makensis");
}

async function downloadNsis(): Promise<string> {
  const dir = join(root, ".cache", "nsis");
  mkdirSync(dir, { recursive: true });
  const exe = join(dir, "nsis-3.11", isWin ? "makensis.exe" : "makensis");
  if (existsSync(exe)) return exe;
  const url = "https://sourceforge.net/projects/nsis/files/NSIS%203/3.11/nsis-3.11.zip/download";
  console.log("Downloading portable NSIS (needed to make the installer)...");
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`NSIS download failed: ${res.status}`);
  const zip = join(dir, "nsis.zip");
  await Bun.write(zip, await res.arrayBuffer());
  if (isWin) {
    // Windows has no unzip in a fresh shell, and a GNU tar in PATH can fail on this zip.
    // Extract with .NET directly; this works in Windows PowerShell 5.1 and PowerShell 7.
    const ps = [
      "Add-Type -AssemblyName System.IO.Compression.FileSystem",
      `$z = [System.IO.Compression.ZipFile]::OpenRead('${zip}')`,
      `try { foreach ($e in $z.Entries) { $t = Join-Path '${dir}' $e.FullName; if ($e.Name -eq '') { New-Item -ItemType Directory -Force -Path $t | Out-Null } else { New-Item -ItemType Directory -Force -Path (Split-Path $t) | Out-Null; [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $t, $true) } } } finally { $z.Dispose() }`,
    ].join("; ");
    run(["powershell.exe", "-NoProfile", "-Command", ps]);
  } else {
    run(["unzip", "-o", zip, "-d", dir]);
  }
  if (!existsSync(exe)) throw new Error("NSIS extraction failed.");
  return exe;
}

const pkg = await Bun.file(join(root, "package.json")).json();
const makensis = findMakensis() ?? (await downloadNsis());
run([makensis, `/DVERSION=${pkg.version}`, join(root, "installer", "installer.nsi")]);
console.log(`Installer: ${join(root, "release", `Nissanity-Setup-${pkg.version}.exe`)}`);

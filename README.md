# Nissanity

An original blue-themed Nissan tuning and data-logging web app.

- **Map Editor** — view and edit ROM tables from your own XML definitions and ROM file. Edits write to the ROM bytes, with one undo history.
- **Data Logging** — import CSV or markdown-table logs and keep the history.
- **Gauges** — gauges, bars and graphs for every column in the selected log, with a unit picker for temperature, speed and pressure channels.
- **ROM & Definitions** — load XML definitions and a ROM, set table shape, type, scale and offset.

The app runs fully in your browser. No data leaves your computer. No ROM files, ROM definitions or third-party tuning software code are included. Use it only with files you have the right to use.

## Run from source

You need [Bun](https://bun.sh) (1.4 or newer).

```sh
bun run dev
```

Then open http://127.0.0.1:4173/.

## Build the Windows app

```sh
bun run exe
```

This makes `release/Nissanity.exe`. It is one file with everything inside. Double-click it to start: it serves the app on `http://127.0.0.1:4173/` and opens your default browser. The app stops by itself about 45 seconds after you close the Nissanity tab. Starting the exe again while it is open just shows the open app again.

Your settings (definitions, table layout, units) live in the browser storage for `127.0.0.1:4173`, so the port stays the same.

## Build the installer

```sh
bun run installer
```

This makes `release/Nissanity-Setup-<version>.exe`. It installs for the current user only, so it needs no admin rights. It adds Start Menu and Desktop shortcuts and an Uninstall entry. The installer script is `installer/installer.nsi` and uses NSIS. If NSIS is not on your PATH, the build downloads a portable copy to `.cache/nsis`.

The version number comes from `package.json`.

## Upload to GitHub

The repository is ready for GitHub:

1. Make a new empty repository on GitHub (do not add a README or .gitignore there).
2. In this folder, run:

   ```sh
   git init -b main
   git add .
   git commit -m "Initial commit"
   git remote add origin https://github.com/<you>/<repo>.git
   git push -u origin main
   ```

   Set `git config user.name` and `git config user.email` first if you have not set them.

3. To make a release, push a tag:

   ```sh
   git tag v0.1.0
   git push origin v0.1.0
   ```

   The workflow in `.github/workflows/release.yml` builds `Nissanity.exe` and `Nissanity-Setup-0.1.0.exe` on a Windows runner and attaches both to the GitHub release.

## Publish a browser link on GitHub Pages

The workflow in `.github/workflows/pages.yml` publishes the app as a static site. It runs on every push to `main` (and by hand from the Actions tab), and copies only `index.html` and `src/`; the server, launcher, build scripts and installer are not published.

1. Push the repository to GitHub.
2. In the repository on GitHub, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Open the **Actions** tab and wait for the **Pages** run to finish. The link is `https://<you>.github.io/<repo>/`.

All paths in the app are relative, so it works under the `/<repo>/` path. Browser storage (definitions, layout, units) is tied to the site address, so the Pages site and the installed app on `127.0.0.1:4173` keep separate settings.

`.gitignore` leaves out `release/`, `dist/`, `.cache/`, `.freebuff/` and `.cloud-attachments/`.

## Project files

| Path | What it does |
| --- | --- |
| `index.html` | Page shell and tabs |
| `src/main.js` | Starts the views and tabs |
| `src/maps.js` | Map Editor view |
| `src/romstore.js` | ROM bytes, undo history and edits |
| `src/romdefs.js` | ROM definitions and XML parsing |
| `src/datalog.js`, `src/logbook.js` | Log import, list and export |
| `src/gauges.js`, `src/channels.js`, `src/units.js` | Gauges, bars, graphs and unit picker |
| `src/util.js`, `src/style.css` | Shared helpers and styles |
| `server.ts` | Small static server for development |
| `desktop.ts` | Launcher for the built exe |
| `scripts/` | Build scripts and the icon drawer |
| `installer/installer.nsi` | Windows installer script |

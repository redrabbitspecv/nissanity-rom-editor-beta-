# Nissanity

An original blue-themed Nissan tuning and data-logging web app.

- **Map Editor** — view and edit ROM tables from your own XML definitions and ROM file. Edits write to the ROM bytes, with one undo history.
- **Data Logging** — live log from an ELM327 OBD-II adapter (USB, Bluetooth LE or WiFi), or import CSV or markdown-table logs, and keep the history. See "Live logging" below.
- **Gauges** — six tables. Each table picks up to 4 channels and shows them as dial gauges, channel bars or line graphs (separate or combined), with its own time slider. Channels not used in any table show as raw numbers at the bottom. Pick a black, white or silver gauge face and the font colors, with a unit picker for temperature, speed and pressure channels.
- **Compare** — upload up to 3 CSV data logs and put them on the same graphs in 8 tables. Each graph picks up to 3 channels. Give each log its own color, shift and time cursor, and use the global slider to line the logs up. See "Compare" below.
- **DataLab** — tools for data logs. Pick a log (from Data Logging or an uploaded CSV) once for all sections. **Trim a data log**: view RPM and MPH on a graph, choose a start and end time and save the smaller log as a CSV file that starts at 0 s. **Performance times**: 0–60 mph, 30–50 mph, 40–60 mph, 1/8 mile and 1/4 mile from the Vehicle Speed channel. **Virtual dyno**: estimate horsepower and torque from speed and RPM, with a dyno graph.
- **ROM & Definitions** — load XML definitions and a ROM, set table shape, type, scale and offset.
- **Flash & Dump** — read a ROM dump from the ECU over a USB K-line adapter, check which erase blocks differ, and reflash ticked blocks. See "Flash & Dump" below.
- **Settings** — pick the language (English, French or Spanish; English is the default) and the color theme (12 themes; the blue theme is the default). Both choices are saved in this browser. **Check for update** finds the newest GitHub release, downloads its `Nissanity.exe` and swaps it in place, then restarts the app. You do not need to uninstall first. See "Updates" below.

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

## Updates

In the built Windows app, open **Settings** and press **Check for update** in the **App update** panel.

1. **Check for update** asks GitHub for the latest Nissanity release and compares its version with the app. If the app is already the newest version, it says so.
2. When a newer version exists, press **Download update**. The app downloads `Nissanity.exe` from the release into its own folder and shows the progress.
3. Press **Install and restart**. The app renames its current exe, puts the new `Nissanity.exe` in its place, starts the new copy and the page reloads.

The update keeps your Start Menu and Desktop shortcuts, your settings and your installed location. The app must be able to write in the folder of `Nissanity.exe`; the installer installs in your user folder, so this works without admin rights. The update checks the file size, the Windows app header and the SHA-256 digest from GitHub before it installs.

The check uses the GitHub API anonymously (60 requests per hour per address). The app version comes from `package.json` at build time; update it and make a new tag to release. The browser site on GitHub Pages cannot update itself, so the panel there only shows a note. Running from source (`bun run dev` or `bun run desktop.ts`) also shows a note.

## Gauges

The **Gauges** tab plays a log from Data Logging (live, imported or CSV) in six tables.

- **Gauge face & presets** panel: pick the face: **Black**, **White** or **Silver**. **Number color** and **Label color** set the font colors on the dials and bars. A new face brings its own default colors; your chosen colors stay until you pick another face. The choices are saved in this browser.
- **Six tables**: each table (box) shows up to 4 values. Pick channels with the **+ Add channel** list at the top of the table. The picked channels show as small chips; press **×** on a chip to remove it. A table holds 4 values at most, and the list changes to "Table full (4/4)" until you remove one. All 6 tables work the same way. Without a log, the list shows the known channels so you can set up the tables first; the values show `--` until you load a log. If a loaded log does not have a picked channel, the chip says "not in this log".
- **View per table**: each table has its own view buttons: **Gauges** (dial gauges), **Channel bars** (bar gauges) or **Graph** (line graphs). The choice is independent for each table.
- **Combined graphs**: a table in **Graph** view shows **Separate** / **Combined**. Separate shows one line graph per value, each with its own value and scale. Combined shows the values as lines in one graph; each line uses its own scale and the legend shows the value of each channel at that table's time.
- **Time per table**: each table has its own slider under it to move the timeline in the log. Drag the time line on a graph in a table to move that table's time. The slider in the top bar and **Play** move all tables and the raw data together. Moving any slider or graph pauses playback.
- **Graph zoom**: each table in **Graph** view has its own zoom bar: **＋** zooms in, **−** zooms out, **Reset** shows the full log, and the slider moves the visible time window through the log. The mouse wheel over a graph also zooms around the pointer. Zoomed graphs show the time range under the controls; dragging a zoomed graph moves the time line inside the visible window.
- **Raw data** panel at the bottom: shows every channel that is not picked in any table, as plain numbers, with its own time slider.
- **Channel units** picks the unit shown in the tables and raw data for temperature, speed and pressure channels.
- **Presets**: the whole setup is saved under a name. Type a name and press **Save preset** to store: the face, the number and label colors, the view type, the combined option and the channels in each of the 6 tables, and the Channel units. Pick a saved preset in the **Presets** list to load it again. Saving with an existing name updates that preset. **Delete** removes the selected preset and leaves the current setup as it is. Any manual change switches the list back to "Custom (not saved)". Presets are saved in this browser. Old presets from the earlier gauge layout load into the 6 tables. **Export all** saves every preset to a file named `nissanity-gauge-presets.json`. **Import** reads that file in this browser app, the desktop app, or the published site. A preset with the same name is updated. A new name is added. Import does not change the setup on screen. Pick a preset in the list to load it.
- **Innovate Aux (2)** in a log is the Innovate gauge's 4-bar MAP sensor output, logged as volts (1-5 V). Gauges and graphs show it as pressure instead: 1 V = -1 bar, 5 V = +3 bar (so 2 V is 0 bar, atmosphere). The **Channel units** picker offers psi (default), bar, kPa and inHg. The full sensor range is -14.5 to 43.5 psi (-1 to +3 bar, about -29.5 inHg vacuum to 43.5 psi boost).

## DataLab

The **DataLab** tab holds tools for data logs.

### Data log

Pick a log from Data Logging, or press **Upload CSV** to load a CSV file from your computer. An uploaded file stays in this tab and does not go into Data Logs. The Trim and Performance sections both use this log.

**Speed unit in the log**: pick **km/h** or **mph**, whichever unit the log's speed column uses. The Trim graph and the Performance times show and use speed in mph.

### Trim a data log

- **Graph**: a line graph shows Engine RPM (blue) and speed in MPH (amber) for the whole log. The chosen trim window is bright, with dashed lines at the start and end; the parts that will be cut are dimmed. Each line has its own scale, shown in the legend. The graph follows the sliders as you move them.
- **Start time / End time**: drag the sliders or type the times in seconds. The line under them shows how many samples and seconds the selection keeps. When the start time passes the end time, the end time moves with it. When the end time passes the start time, the start time moves with it.
- **Save trimmed CSV**: saves the samples in the selected time range to `nissanity-<name>-trimmed-<start>s-<end>s.csv`. Time in the file starts at 0 s. Import that file on the Data Logging tab to play it on the Gauges tab or compare it on the Compare tab.

### Performance times

This section uses the **Vehicle Speed** channel of the log. It shows five times: **0–60 mph**, **30–50 mph**, **40–60 mph**, **1/8 mile** and **1/4 mile**.

- **Window start / Window end**: drag the sliders or type seconds to set the part of the log to check. Use it to pick one pull when the log has more than one.
- **0–60 mph**: time from the launch to 60 mph. The launch is the last sample at or below 1 mph before the car starts to move. If the car does not stop in the window, or does not reach 60 mph, the card shows `--` and why.
- **30–50 mph / 40–60 mph**: time between the first crossing of the lower speed and the next crossing of the higher speed in the window.
- **1/8 mile / 1/4 mile**: time from the launch to 660 ft (1/8 mile) and 1320 ft (1/4 mile). Distance comes from the speed over time (trapezoid sum). These times also need a launch in the window.
- Times use straight-line steps between samples, so a higher sample rate gives a more exact time. The test log's sample rate sets the smallest time step.

### Virtual dyno

This section estimates engine horsepower and torque from the log's **Vehicle Speed** and **Engine RPM** channels, and shows them on a dyno graph (HP in red, torque in blue, RPM along the bottom). It is an estimate, not a real dyno.

- **Vehicle weight (lb)**: the car with the driver and fuel. Saved in this browser.
- **Drivetrain loss (%)**: percent lost in the gearbox and drivetrain (default 15). Engine HP and torque include this loss; the Wheel HP and Wheel torque cards do not. Saved in this browser.
- **Drag Cd·A (ft²)**: drag coefficient times frontal area (default 7). Saved in this browser.
- **Smoothing (s)**: time span used to measure the speed change (default 0.3 s). A larger value gives a smoother, lower curve. Saved in this browser.
- **Pull start / Pull end**: the part of the log for one pull in one gear. Pick the window so the RPM rises through one gear only.

How the numbers are made:

- Speed changes to ft/s. Acceleration is the speed change over the smoothing span on each side of a sample.
- Force at the wheels (lb) = (weight / 32.174) × acceleration + drag. Drag = 0.5 × air density × Cd·A × speed² + 0.015 × weight.
- Wheel HP = force × speed / 550. Engine HP = wheel HP / (1 − drivetrain loss).
- Torque (lb-ft) = HP × 5252 / RPM.
- Points need RPM of 1000 or more and positive power. The cards show Peak HP, Peak torque, Wheel HP and Wheel torque, each with its RPM.

## Compare

The **Compare** tab puts up to 3 CSV data logs on the same 8 graphs. Graphs only, one graph per table.

- **Data logs** panel: press **Upload CSV logs** and pick 1 to 3 CSV files. Each file fills the next empty slot (Log 1, Log 2, Log 3). A fourth file is skipped with a message until you remove a log. **Remove** clears a slot. The logs stay in the page only, not in the Data logs list.
- **Colors**: each log has a color box. All lines from that log use its color on every graph.
- **Shift per log**: the **Shift** slider moves one log earlier or later in time (in seconds). Use it to line up the same event in two logs (for example, the start of a pull).
- **Cursor per log**: the **Cursor** slider moves the time line for one log only. The number boxes under each graph show each log's value at its own cursor.
- **Global slider**: the slider in the top bar, **Play** and dragging on a graph move every log's cursor to the same time. This keeps the logs lined up while you move through the run.
- **8 graphs**: each graph picks up to 3 channels with the **+ Add channel** list. Picked channels show as chips; press **×** to remove one. A graph holds 3 channels at most. The line style shows which channel is which: solid for the first channel, dashed for the second, dotted for the third. Each channel uses its own scale on the graph. A channel that is in one log but not another draws for the logs that have it. Without logs, the list shows the known channels so you can set up the graphs first.
- **Graph zoom**: the **Zoom** bar above the graphs zooms all 8 graphs together: **＋** zooms in, **−** zooms out, **Reset** shows the full log, and the slider moves the visible time window. The mouse wheel over a graph zooms around the pointer. While zoomed, the time sliders, dragging on a graph and **Play** work inside the visible window. The window resets when you add or remove a log.
- **Channel units** picks the unit shown in the graphs for temperature, speed and pressure channels. **Presets** saves the channel picks of the 8 graphs under a name, and loads or deletes them again. **Export all** saves every compare preset to a file named `nissanity-compare-presets.json`. **Import** reads that file in the browser app, the desktop app, or the published site. A preset with the same name is updated. A new name is added. Import does not change the setup on screen. Pick a preset in the list to load it.

## Live logging

The **Data Logging** tab has a **Live logging** panel. It reads standard OBD-II data (Mode 01) from the ECU through an ELM327-compatible adapter, shows the values live and saves each session as a log in the Data logs table. Play the log on the Gauges tab, or press **Save CSV** / **Export CSV** to save it to your computer.

1. Pick the **Connection**:
   - **USB OBD-II cable (Serial)** — an ELM327 USB cable or USB-to-OBD-II lead. Uses Web Serial, so it needs Chrome or Edge. Pick the port speed (38400 for most cables, 115200 for some).
   - **ELM327 WiFi** — type the adapter address (usually `192.168.0.10`) and port (`35000`). Connect this computer to the adapter's Wi-Fi first. This works in the Nissanity desktop app (and with `bun run dev`): the local Nissanity server forwards the adapter's TCP socket, because a web page cannot open a network socket by itself. The static GitHub Pages site cannot use WiFi.
   - **ELM327 Bluetooth (BLE)** — uses Web Bluetooth. The adapter must be a Bluetooth **LE** (BLE) ELM327 adapter (for example Vgate iCar Pro BLE or LELink). Classic Bluetooth ELM327 adapters show up as a COM port; they do not work in a browser.
   - **Simulated ELM327 (demo)** — no adapter or car needed. It answers like an ELM327 with a running engine at idle.
2. Press **Connect adapter**. Nissanity resets the adapter (ATZ), turns echo, spaces and line feeds off, and reads which PIDs the ECU supports (0100 / 0120 / 0140).
3. Tick the channels you want. Only channels the ECU lists are shown. Default: RPM, speed, throttle, boost (from MAP), timing, MAF. Also available: coolant temp, intake air temp, engine load, short and long fuel trim, battery voltage.
4. Press **Start logging**. Nissanity polls the PIDs one by one over the same serial link. Do not send other commands on that port at the same time.
5. Press **Stop logging**. The log is saved in Data logs below with a LIVE tag, ready for the Gauges tab. **Save CSV** (or the row's **Export CSV**) saves the file to your computer.

Limits:

- Mode 01 only gives standard OBD-II values. Nissan-only channels (knock, wideband AFR, injector duty, cam timing) are not in Mode 01. For those, use an imported log from another tool.
- Polling is one PID per request, so the sample rate depends on the adapter and protocol: expect a few samples per second with 6 channels.
- OBD-II needs the ignition on (engine running for real data). The ECU stops answering when the engine is off on some cars.
- The boost channel is MAP minus barometric pressure (read from the ECU when it supports PID 33, otherwise 101.3 kPa).
- No real adapter has been tested with this panel yet. Test with the Simulated ELM327 first.

## Flash & Dump

The **Flash & Dump** tab talks to a Nissan ECU over the OBD-II K-line with ISO 14230 frames, the same protocol family that NisProg uses. It needs Chrome or Edge (Web Serial) and a simple USB-to-K-line adapter (for example a VAG-COM / KKL cable). The app only runs these commands on your computer; no data leaves it.

There are two ECU modes:

- **Stock ECU (normal mode)** — sends the fast wake-up pulse, StartCommunication and ReadECUId, then dumps the ROM with the ECU's fast-read command (SID AC + 21). It only reads. A full dump is slow: about 1-3 hours for 512 KB. Choose the link speed (4800, 10400 or 15625 baud) that your ECU answers on.
- **Kernel running** — for an ECU that already runs the npkern kernel (started by NisProg, or by the upload button below) at 62500 baud. This mode dumps the ROM fast (about 1-3 minutes for 1 MB), checks blocks against the ECU ROM (SID BE 03, read only) and erases and writes ticked blocks (SID BC).

### Kernel upload (reflash without NisProg)

When you are connected to the stock ECU in normal mode, the **Kernel upload** section sends a kernel file to the ECU RAM, starts it, and switches the link to kernel mode (62500 baud, short headers). After that, dump, check and reflash work in Nissanity alone.

1. Connect to the stock ECU in **Stock ECU (normal mode)** and wait for the ECU ID.
2. Pick an `npkern.bin` built for your chip (SH7051 / SH7055 / SH7058). The file must be the npkern kernel from the NisProg project or another kernel written for it. Nissanity does not ship a kernel file.
3. Type the two 32-bit keys for your ECU, as 8 hex digits each:
   - **SID 27 key** — the security-access key. The ECU sends a random seed; Nissanity sends back a key made from that seed and this key. The ECU opens the download only for the right key.
   - **SID 36 key** — the key that encrypts the kernel bytes before they go to the ECU.
4. Press **Upload kernel and run it** and confirm.

What the step does, in order: SID 27 seed and key, SID 34 80 request download, 32-byte kernel blocks (SID 36, each 4-byte word encrypted with the SID 36 key, kernel padded with zeros to a multiple of 32 bytes), SID 37 transfer exit with a 16-bit sum, SID BF 00 / BF 01 RAM jump, then the link changes to 62500 baud and reads the kernel ID (SID 1A). This is the same sequence NisProg's `runkernel` sends.

Keys and limits:

- The keys are tied to the ECU firmware, not to Nissanity. Use the key set that matches your ECU ID from NisProg's known key list (its `setkeys` / `gk` commands show it), or your own keys. Nissanity ships no keys, does not guess them, and keeps typed keys in the tab only (not saved).
- A wrong SID 27 key gives "invalid key" from the ECU (code 0x35) and nothing is written. A wrong SID 36 key usually shows up as a checksum error at SID 37 (code 0x91) before the jump; the kernel does not start.
- The ECU may refuse SID 27 with 0x92 (battery voltage low), 0x94 (engine running) or 0x95 (electrical loads active). Turn the engine off, switch off big loads, and keep the battery on a charger.
- The kernel runs at 62500 baud. Nissanity changes the serial speed for the kernel step itself; if the jump is sent but the kernel does not answer at 62500, the ECU may still be running it: try **Connect** in kernel mode, or cycle the ignition to reset the ECU.
- The kernel stays in RAM until the ECU is reset (**Stop kernel**) or the ignition is cycled.
- For the **Simulated ECU**, the keys are `9851EB85` (SID 27) and `B4395810` (SID 36). Any kernel file of the right size works there.

The tab also has a **Simulated ECU** choice. It uses the same frames in memory, so you can try connect, dump, check and reflash without a cable.

Reflashing rules in Nissanity:

- The ROM must be exactly the size of the chip (SH7051 = 256 KB, SH7055 = 512 KB, SH7058 = 1 MB). If it was edited in Nissanity, edited erase blocks are ticked for you.
- "Check against ECU" is read only. It marks each block as the same as, or different from, the ROM in Nissanity.
- "Reflash ticked blocks" asks you to confirm, then asks you to type `FLASH`. It shows the block and percent while it works.
- If a write stops with an error, do not remove power. The kernel usually still runs: retry the block or run "Check against ECU", then use "Stop kernel (ECU reset)" when it is safe.

Limits:

- Nissanity does not ship a kernel file and holds no security keys. You supply both the `npkern.bin` file and the keys for your ECU.
- The kernel runs at 62500 baud with short headers. Nissanity does not switch the link speed during a session; pick the kernel mode before you connect.
- A fast wake-up pulse uses the serial port break signal. Some adapters or drivers do not support it.
- No real ECU has been tested with this tab yet. Test the flow with the Simulated ECU first, and keep a known-good ROM dump of your own ECU.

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
| `src/flashtool.js` | Flash & Dump view |
| `src/ecu.js` | ISO 14230 frames, dump and reflash commands, block tables, simulated ECU |
| `src/serial.js` | Web Serial transport for a USB K-line adapter |
| `src/datalog.js`, `src/logbook.js` | Live OBD logging view, log import, list and export |
| `src/obd.js` | ELM327 commands, Mode 01 PIDs, poll loop, USB / Bluetooth / WiFi / simulated transports |
| `src/gauges.js`, `src/channels.js`, `src/units.js` | Gauges, bars, graphs and unit picker |
| `src/compare.js` | Compare view: 3 logs on 8 overlay graphs |
| `src/datalab.js` | DataLab view: trim a data log, performance times (0–60 mph, 30–50 mph, 40–60 mph, 1/8 and 1/4 mile), virtual dyno |
| `src/settings.js` | Settings view: language, theme and app update |
| `src/util.js`, `src/style.css` | Shared helpers and styles |
| `server.ts` | Small static server for development, with the ELM327 WiFi bridge |
| `desktop.ts` | Launcher for the built exe: static server, ELM327 WiFi bridge and GitHub updater |
| `assets/logo.png` | Nissanity wordmark shown in the top bar |
| `scripts/` | Build scripts and the icon drawer (`scripts/make-icon.py` draws the brush-style N icon) |
| `installer/installer.nsi` | Windows installer script |

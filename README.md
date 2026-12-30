# Nissanity Mobile

A mobile data-logging app for Nissan cars, built with Capacitor for **Android** and **iOS**. It uses the Nissanity web app as a base and keeps only these tabs:

- **Data Logging** — live OBD-II logging through an ELM327 adapter (Bluetooth LE, WiFi, or a simulated adapter) or CSV import, with a saved log list and CSV export.
- **Gauges** — six configurable tables with dial gauges, bars or graphs, raw data, unit pickers and saved presets.
- **DataLab** — trim a log, performance times (0–60 mph, 30–50 mph, 40–60 mph, 1/8 and 1/4 mile) and a virtual dyno.
- **Settings** — language (English, French, Spanish) and 12 color themes.

The Map Editor, Compare, ROM & Definitions and Flash & Dump tabs are not included.

The app runs fully on the phone. No data leaves the device.

## Requirements

- [Node.js](https://nodejs.org) 20 or newer (or Bun 1.4+)
- For Android: Android Studio with Android SDK (compileSdk 37, minSdk 26, Java 21)
- For iOS: macOS with Xcode 16 or newer (iOS 16+)

## Install and build

```sh
npm install
npm run build      # builds the web app into dist/
npx cap sync       # copies dist/ and plugins into android/ and ios/
```

Then open a native project:

```sh
npx cap open android   # builds and runs in Android Studio
npx cap open ios       # builds and runs in Xcode (macOS only)
```

Or use the helper scripts:

```sh
npm run android        # build web, sync, open Android Studio
npm run ios            # build web, sync, open Xcode
```

After any change in `index.html`, `src/` or `assets/`, run `npm run sync` before building the native app.

## Live logging on a phone

- **ELM327 Bluetooth LE (BLE)** — uses `@capacitor-community/bluetooth-le`. Pick this for a BLE adapter such as a Vgate iCar Pro BLE or LELink. Classic Bluetooth ELM327 adapters are not supported.
- **ELM327 WiFi** — uses `@deedarb/capacitor-tcp-socket`. Join the adapter's WiFi network first, then enter its address (usually `192.168.0.10`) and port (`35000`). iOS asks for local network access the first time; Android 17+ asks for nearby devices access.
- **Simulated ELM327 (demo)** — works without an adapter or a car.
- **USB OBD-II cable** — not shown on phones (phones have no serial port).

CSV export opens the Android/iOS share sheet so you can save the file or send it to another app. Import CSV uses the system file picker.

The browser version (`npm run dev`, then open http://127.0.0.1:4173/) still has the USB and Web Bluetooth options for testing on a computer.

## Project files

| Path | What it does |
| --- | --- |
| `index.html` | Page shell and the four tabs |
| `src/main.js` | Starts the views and tabs |
| `src/datalog.js`, `src/logbook.js` | Live OBD logging view, log import, list and export |
| `src/obd.js` | ELM327 commands, Mode 01 PIDs, poll loop, USB / BLE / WiFi / simulated transports (web and native) |
| `src/gauges.js`, `src/channels.js`, `src/units.js` | Gauges, bars, graphs and unit picker |
| `src/datalab.js` | DataLab view: trim, performance times, virtual dyno |
| `src/settings.js`, `src/themes.js`, `src/i18n.js` | Settings: language, theme and translations |
| `src/util.js`, `src/style.css` | Shared helpers, styles and phone layout |
| `scripts/build-web.ts` | Builds the web assets into `dist/` for Capacitor |
| `scripts/make-app-icons.py` | Draws the Android and iOS app icons from `assets/logo.png` |
| `capacitor.config.json` | Capacitor app ID, name and web folder |
| `server.ts` | Small dev server for testing in a browser |
| `android/` | Android Studio project (permissions for Bluetooth and network are in `AndroidManifest.xml`) |
| `ios/` | Xcode project (Bluetooth and local network usage text is in `Info.plist`) |

## Notes

- App ID is `com.nissanity.mobile`. Change it in `capacitor.config.json` (and rebuild the native projects) to use your own.
- Logs are saved on the device and stay after the app closes. Press **Delete** on a log row to remove it. Use **Export CSV** to keep a copy as a file.
- The Android and iOS app icons are made from `assets/logo.png` on the carbon fiber background. Run `python scripts/make-app-icons.py` (needs Pillow) to make them again after a logo change. The launch splash screen is still the default Capacitor one.

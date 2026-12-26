# 09. Measuring desktop stacks: Tauri 2 and Electron

A small measurement of how much resident memory the krill desktop GUI would take if built with web technology. The same screen mockup (one HTML file) was put into Tauri 2 (Rust + the system WKWebView) and Electron (with Chromium bundled), started as release builds and compared. This document covers only the measurements and does not choose the GUI framework ("To decide in the next step" in 03 stays undecided).

For comparison, the idle footprint of the earlier native Rust gpui build of krill was about 57 MB. That value was not measured again this time.

## 1. Environment

| Item | Value |
| --- | --- |
| Device | Apple M3 Pro, 36 GB RAM, built-in Retina display (2x scale) |
| OS | macOS 27.2.1 (build 26B131) |
| System WebKit | 22625.2.8.11.9 (the WKWebView used by Tauri) |
| Electron | 45.8.2 (Chromium 156.0.8078.159), packaged with `@electron/packager` 20.3.1 |
| Tauri | `tauri` 2.13.1, `tauri-build` 2.8.1, `@tauri-apps/cli` 2.13.1, `wry` 0.58.2, `tao` 0.38.0 |
| Rust | 1.100.1 (pinned by `rust-toolchain.toml` in the spike folder) |
| Node | 26.13.1, npm 11.20.0 |

Both frameworks are the latest stable versions on npm and crates.io as of the measurement date (2026-12-18). The latest `tauri` on crates.io is 3.0.0-alpha, but the latest stable 2.x was chosen. Nothing was installed globally, and all code and builds were kept in project-local `node_modules` and `target` under `/tmp/krill-spike/`. Both are unsigned builds.

## 2. Test page and apps

- **Page:** the mockup of the main terminal screen, `ce2d926c-…html` (955 KB, a single file). The fonts, React 18.3.1 and assets are inside as gzip+base64. A built-in loader unpacks them with `DecompressionStream`, turns them into `blob:` URLs, and then replaces the document and draws it. It draws without a network.
- **Electron app:** one `BrowserWindow` (1440×900) opens the page with `loadFile('page.html')`. Only a preload for measuring was added to the default `webPreferences` (contextIsolation on, sandbox at its default). It was packaged with `--asar`.
- **Tauri app:** `WebviewWindowBuilder` (1440×900) opens the same file with `WebviewUrl::App("index.html")`. The page goes into the binary at build time. CSP was turned off (`csp: null`) and only an `initialization_script` for measuring was added. The release profile is `lto = true`, `opt-level = "s"`, `strip = true`, `panic = "abort"`, `codegen-units = 1`.
- With the environment variable `KRILL_SPIKE_WINDOWS=N`, both apps open N windows of the same page (one webview per window).

## 3. How it was measured

One run of the measuring script `measure.py` starts one app fresh and makes one sample. The order is as follows.

1. Before starting, save the full process list with `ps -axo pid,ppid,rss,comm`.
2. Start with `open -n -a <app> --env KRILL_SPIKE_WINDOWS=N --stdout <log>`. Starting through LaunchServices makes the app its own "responsible process". Running the binary directly from a terminal makes the terminal responsible, which blurs the identification in step 4 below.
3. Find the app's main PID as the process whose full executable path (`/private/tmp/krill-spike/…/Contents/MacOS/<name>`) matches exactly.
4. **Identify the processes that belong to the app.**
   - Electron: all descendants of the main PID (the GPU, network and renderer helpers have the main process as `ppid`).
   - Tauri/WKWebView: the WebKit XPC processes (`com.apple.WebKit.WebContent`, `.GPU`, `.Networking`) are children of launchd (`ppid=1`), so they do not appear in the ps tree. Therefore, among (a) new PIDs that were not in the list before starting, (b) those for which `responsibility_get_pid_responsible_for_pid(pid)` (a private function of libSystem, called with Python `ctypes`) returns the app's main PID were counted as belonging to the app. This is the same attribution that Activity Monitor uses to group XPC services under an app (assumption). The same criterion was applied to both apps.
   - Some system services were caught by this criterion too: `SetStoreUpdateService` (about 2 MB) in both apps, `com.apple.audio.SandboxHelper` (about 5 MB) in Tauri, and `MTLCompilerService` (the Metal shader compiler, 14–31 MB) in some Electron runs. The tables give both "total" (with these) and "app itself" (without these).
5. **Time to first display.** The same watching script was put into both apps. It looks at the DOM every 10 ms, and once the loader mark (`#__bundler_loading`) is gone and the tab name `zsh · st` is visible in the body, it waits for two `requestAnimationFrame` calls and sends `Date.now()` to the app (`ipcRenderer.send` in Electron, `invoke('ready')` in Tauri). The app writes it to stdout as `READY <ms>`, and the script takes the difference from the time just before `open`. This is an approximation, as it is "two frames after React built the screen" and not an actual compositor frame. With several windows, the times of the first and last window were both recorded.
6. Wait **30 seconds** after the last window is ready.
7. For each process that belongs to the app, record the RSS from ps and the physical footprint per process from `footprint -j <json> <pid…>`. The main metric is the sum of the footprints per process. The `total footprint` in the same json (counting shared parts once) is only 0.4–3 MB smaller and does not affect the conclusion.
8. Send `SIGTERM` only to the one main PID, and check every 0.1 seconds for up to 10 seconds that all PIDs belonging to the app are gone. In every run, ending the main PID alone ended all helper and XPC processes (0 PIDs left). `pkill`, `killall` and ending by pattern were not used. After measuring, it was confirmed that no process with a path under `/private/tmp/krill-spike/` remained.

Five samples with 1 window (alternating Tauri and Electron, waiting 3 seconds between runs) and three samples each with 3 windows were taken. The first trial run (t0, the first run right after the build) was left out of the tables. In that run Electron took 3,240 ms to first display and `MTLCompilerService` was 105 MB. Tauri took 613 ms.

## 4. Results

### 4.1 Idle memory with 1 window (30 seconds after load, 5 samples, median [min–max])

| Metric | Tauri 2 | Electron | Difference |
| --- | --- | --- | --- |
| **Sum of physical footprint, total** | **149.0 MB** [147.3–150.0] | **200.1 MB** [199.5–232.2] | Electron +51 MB (+34%) |
| Sum of physical footprint, app itself | 141.6 MB [140.0–142.5] | 198.0 MB [197.4–199.0] | Electron +56 MB (+40%) |
| Sum of RSS, total | 323.8 MB [320.5–325.9] | 523.7 MB [522.5–563.2] | Electron +200 MB |
| Sum of RSS, app itself | 303.6 MB [300.2–305.7] | 513.2 MB [507.0–514.3] | Electron +210 MB |
| Number of processes | 6 | 5–6 (6 in the 2 runs where `MTLCompilerService` remained) | |
| For reference: gpui krill (earlier measurement) | | | about 57 MB |

RSS counts the clean shared pages of the dyld shared cache and frameworks once for every process, so it comes out larger than the real burden. The footprint is used for judging.

The footprint per process (1 window, approximately the median) is as follows.

| Tauri 2 | MB | Electron | MB |
| --- | --- | --- | --- |
| App main (`krill-spike-tauri`) | 30.5 | Main (`krill-spike-electron`) | 39.5 |
| `com.apple.WebKit.WebContent` | 81.6 | `Helper (Renderer)` | 97.6 |
| `com.apple.WebKit.GPU` | 22.3 | `Helper` (assumed to be GPU) | 53.6 |
| `com.apple.WebKit.Networking` | 6.8 | `Helper` (assumed to be network utility) | 7.3 |
| `com.apple.audio.SandboxHelper` | 5.3 | `MTLCompilerService` (2 of 5 runs) | 22–31 |
| `SetStoreUpdateService` | 2.2 | `SetStoreUpdateService` | 2.1 |

The two Electron helpers have the same name in ps, so their roles were not confirmed directly. Judging by size, the 54 MB one was taken as GPU and the 7 MB one as network (assumption).

### 4.2 3 windows (3 windows of the same page, 3 samples)

| Metric | Tauri 2 | Electron |
| --- | --- | --- |
| Sum of physical footprint, total | 323.0 MB [321.6–324.5] | 390.2 MB [382.0–404.0] |
| Sum of physical footprint, app itself | 315.6 MB [314.2–317.1] | 388.0 MB [379.9–388.0] |
| Sum of RSS, total | 627.4 MB [623.2–637.2] | 859.6 MB [849.9–872.7] |
| Footprint for each window added ((3 windows − 1 window) ÷ 2) | about 87 MB | about 95 MB |
| Number of processes | 8 (3 WebContent) | 7–8 (3 Renderer) |

- Tauri gets one WebContent process per window, all about the same size at 80–82 MB. The GPU process (22→28 MB) and the app main process (30→37 MB) grow a little.
- Electron gets one Renderer per window, but the front window was 98 MB and the two covered windows behind it were 62–68 MB. This appears to come from Chromium's occlusion handling, which reduces the tile memory of covered windows (assumption). The GPU helper, on the other hand, doubled from 54 to 106 MB.

### 4.3 Start time and size

| Metric | Tauri 2 | Electron |
| --- | --- | --- |
| Launch → main process seen | 81–175 ms | 84–111 ms |
| **Launch → first display (content ready + 2 frames), 1 window** | **624 ms** [585–707] | **549 ms** [514–840] |
| Launch → last window displayed, 3 windows | 726 ms [695–761] | 563 ms [547–566] |
| First run right after the build (t0) | 613 ms | 3,240 ms |
| **App bundle size (`du -sk`)** | **4.3 MB** (4,428 KB; the page is in the 4.5 MB executable) | **253 MB** (259,436 KB, of which `Electron Framework.framework` is 250 MB) |

From the second run on, the OS file cache is warm, so this is closer to a warm start than a "cold start". A truly cold state, such as right after a reboot, was not measured.

### 4.4 Checking the rendering

The window of each app was captured with `screencapture -x -o -l <windowid>` (2880×1800, not put in the repository) and compared by eye. The window ID was chosen with `CGWindowListCopyWindowInfo` as the layer 0 window of the main PID.

- Both engines drew the mockup correctly. The top bar, the Agents list on the left (Korean names, status badges), the 5 tabs, the two terminal panes (monospaced font, ellipses) and the Tickets list on the right appear in the same places. There was no loader error mark (`#__bundler_err`).
- The differences are small. Rows in the left list are a few px tighter in Chromium, so the lower groups ("Platform", "Docs") sit slightly higher, and the Tickets list on the right differs by a few px too. This appears to come from differences in line height calculation and font metrics (assumption). Text rendering (weight, antialiasing) was hard to tell apart by eye.
- The window title shows the document title ("krill 워크스페이스", "krill workspace") in Electron and the configured title ("krill-spike-tauri") in Tauri. This is a difference in default behavior, not in the engine.
- In the captures with 3 windows too, all three windows drew the same screen in both apps.

## 5. Observations

1. **For the same screen, Tauri's footprint is 51 MB (about 25%) lighter than Electron's.** Most of the difference comes from Electron's GPU helper (54 MB against 22 MB for WebKit GPU) and renderer (98 MB against 82 MB for WebContent). The app main process is 9 MB smaller in Tauri too.
2. **Both web stacks are much heavier than gpui.** With 1 window, Tauri is about 2.6 times gpui (about 57 MB), or +92 MB, and Electron about 3.5 times, or +143 MB. The web content process that draws one page (80–98 MB) is by itself larger than the whole gpui app.
3. **Each webview added costs about 87–95 MB.** In Tauri every window gets a new WebContent process, so the added cost is almost constant. With a web stack, windows and panels have to be drawn inside one webview, not divided among several, to keep memory from growing (assumption).
4. **Bundle size differs by about 60 times** (4.3 MB against 253 MB). Electron ships all of Chromium. Tauri uses the WebKit of the OS, so rendering changes with the macOS version.
5. **Start times are similar, both at 0.5–0.7 seconds.** When warm, Electron was about 75 ms faster, but on the first run right after the build Electron took 3.2 seconds (assumed to be the first load of the Chromium framework and Metal shader compilation).

## 6. Limits of the measurement

- These values were measured once on one device (M3 Pro, 36 GB, Retina 2x). On a device with less RAM, memory compression and swap can change the makeup of the footprint.
- The page is a static mockup. The memory growth with streaming terminal output, long scrollback, an editor and several running tabs was not measured. Whether 30 seconds idle is a steady state after GC was not checked either.
- Both apps use default settings. Flags such as turning off the GPU or reducing the number of processes in Electron, and adjusting WKWebView settings, were not tried. Tuning could narrow or widen the difference.
- Attribution by responsible PID relies on a private API, and system services such as `SetStoreUpdateService`, `audio.SandboxHelper` and `MTLCompilerService` are mixed in. "Total" and "app itself" were therefore given separately. Conversely, costs counted outside the app, such as the memory WindowServer uses for window buffers, were not counted for either app.
- The footprint centers on dirty+compressed memory, so clean pages of the WebKit and Chromium frameworks shared by the system are left out. The disk cache burden may be larger for Electron (assumption).
- The time to first display is an approximation measured by watching the DOM and two `requestAnimationFrame` calls, and it includes the delay of `open` (LaunchServices). The measuring script runs `ps` every 10 ms and uses a little CPU. These conditions are the same for both apps.
- The 57 MB for gpui was measured at a different time with a different screen, so it is not a comparison under the same conditions.

## 7. Conclusion: Tauri and Electron for krill

Going by this measurement alone, if the desktop GUI is built with web technology, **Tauri 2 is better than Electron.** With the same screen in 1 window, the footprint is 149 MB against 200 MB (−51 MB, −25%), RSS is 324 MB against 524 MB, and the bundle is 4.3 MB against 253 MB. Start times are similar at around 0.6 seconds. With 3 windows Tauri is also lighter, at 323 MB against 390 MB.

If memory is krill's first criterion, though, both web stacks are heavier than the earlier gpui build (about 57 MB), by 92 MB (Tauri) to 143 MB (Electron). It also has to be considered that each webview added costs another 85–95 MB. The GUI framework is still for the user to decide.

## 8. How to run it again

All files are under `/tmp/krill-spike/`. The mockup is `/tmp/krill-design/out/ce2d926c-9cab-4ee0-aa6d-adc7885c5fb0.html`.

### 8.1 Electron app

```bash
mkdir -p /tmp/krill-spike/electron && cd /tmp/krill-spike/electron
cp /tmp/krill-design/out/ce2d926c-9cab-4ee0-aa6d-adc7885c5fb0.html page.html
echo '{ "name": "krill-spike-electron", "version": "0.0.1", "main": "main.js", "private": true }' > package.json
npm install --save-dev electron@45.8.2 @electron/packager@20.3.1
# write main.js and preload.js (below)
npx @electron/packager . krill-spike-electron --platform=darwin --arch=arm64 --out=dist \
  --overwrite --asar --ignore='^/dist' --ignore='^/node_modules'
```

`main.js`:

```js
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const n = parseInt(process.env.KRILL_SPIKE_WINDOWS || '1', 10);
ipcMain.on('ready', (_e, t) => { console.log('READY ' + t); });
app.whenReady().then(() => {
  for (let i = 0; i < n; i++) {
    const w = new BrowserWindow({ width: 1440, height: 900, x: 40 + i * 30, y: 40 + i * 30,
      title: 'krill-spike-electron',
      webPreferences: { preload: path.join(__dirname, 'preload.js') } });
    w.loadFile(path.join(__dirname, 'page.html'));
  }
});
app.on('window-all-closed', () => app.quit());
```

`preload.js`:

```js
const { ipcRenderer } = require('electron');
function check() {
  const b = document.body;
  if (b && b.innerText && b.innerText.indexOf('zsh · st') >= 0 && !document.getElementById('__bundler_loading')) {
    requestAnimationFrame(() => requestAnimationFrame(() => ipcRenderer.send('ready', Date.now())));
  } else { setTimeout(check, 10); }
}
check();
```

### 8.2 Tauri app

```bash
mkdir -p /tmp/krill-spike/tauri/{dist,src-tauri/src,src-tauri/icons,src-tauri/capabilities}
cd /tmp/krill-spike/tauri
cp /tmp/krill-design/out/ce2d926c-9cab-4ee0-aa6d-adc7885c5fb0.html dist/index.html
echo '{ "name": "krill-spike-tauri", "version": "0.0.1", "private": true }' > package.json
npm install --save-dev @tauri-apps/cli@2.13.1
# write the files under src-tauri/ (below); icons/icon.png is any 512×512 PNG
npx tauri build --bundles app
```

`src-tauri/rust-toolchain.toml` is `channel = "1.100.1"`, `src-tauri/build.rs` is `fn main() { tauri_build::build() }`, and `src-tauri/capabilities/default.json` is `{ "identifier": "default", "windows": ["*"], "permissions": ["core:default"] }`.

`src-tauri/Cargo.toml`:

```toml
[package]
name = "krill-spike-tauri"
version = "0.0.1"
edition = "2021"

[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
tauri = { version = "=2.13.1", features = [] }

[profile.release]
codegen-units = 1
lto = true
opt-level = "s"
panic = "abort"
strip = true
```

`src-tauri/tauri.conf.json`:

```json
{
  "$schema": "https://schema.tauri.app/config/2",
  "productName": "krill-spike-tauri",
  "version": "0.0.1",
  "identifier": "dev.krill.spike.tauri",
  "build": { "frontendDist": "../dist" },
  "app": { "windows": [], "security": { "csp": null } },
  "bundle": { "active": true, "targets": ["app"], "icon": ["icons/icon.png"] }
}
```

`src-tauri/src/main.rs`:

```rust
// Measurement spike: show a static page in N windows and report when content is painted.
use tauri::{WebviewUrl, WebviewWindowBuilder};

const READY_JS: &str = r#"
(function check() {
  const b = document.body;
  if (b && b.innerText && b.innerText.indexOf('zsh · st') >= 0 && !document.getElementById('__bundler_loading')) {
    requestAnimationFrame(() => requestAnimationFrame(() => window.__TAURI_INTERNALS__.invoke('ready', { t: Date.now() })));
  } else { setTimeout(check, 10); }
})();
"#;

#[tauri::command]
fn ready(t: f64) {
    println!("READY {t}");
}

fn main() {
    let n: usize = std::env::var("KRILL_SPIKE_WINDOWS").ok().and_then(|v| v.parse().ok()).unwrap_or(1);
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![ready])
        .setup(move |app| {
            for i in 0..n {
                let off = 40.0 + 30.0 * i as f64;
                WebviewWindowBuilder::new(app, format!("w{i}"), WebviewUrl::App("index.html".into()))
                    .title("krill-spike-tauri")
                    .inner_size(1440.0, 900.0)
                    .position(off, off)
                    .initialization_script(READY_JS)
                    .build()?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("tauri run failed");
}
```

### 8.3 Measuring

`/tmp/krill-spike/tools/winlist` is a Swift tool that prints the window ID, size, layer and on-screen state of a PID's windows with `CGWindowListCopyWindowInfo` (`swiftc -O winlist.swift -o winlist`). `measure.py` implements the procedure in section 3 as is. The core part is as follows.

```python
_resp = ctypes.CDLL(None).responsibility_get_pid_responsible_for_pid  # restype/argtypes = c_int
before = procs()                                   # ps -axo pid=,ppid=,rss=,comm=
subprocess.run(["open", "-n", "-a", app, "--stdout", log, "--stderr", log + ".err",
                "--env", f"KRILL_SPIKE_WINDOWS={nwin}"], check=True)
# main PID = the process whose comm equals the real executable path; wait until the log has nwin READY lines
time.sleep(30)
now = procs()
owned = {p for p in now if p not in before and _resp(p) == main_pid}
members = sorted({main_pid} | descendants(main_pid, now) | owned)
subprocess.run(["footprint", "-j", fp_json] + [str(p) for p in members])
# screencapture -x -o -l <windowid> <png> if needed
os.kill(main_pid, signal.SIGTERM)                  # end only the main PID; check for up to 10 seconds that members are gone
```

Order of running:

```bash
cd /tmp/krill-spike
for i in 1 2 3 4 5; do
  python3 -I tools/measure.py tauri 1 s$i;    sleep 3
  python3 -I tools/measure.py electron 1 s$i; sleep 3
done
for i in 1 2 3; do
  python3 -I tools/measure.py tauri 3 m$i;    sleep 3
  python3 -I tools/measure.py electron 3 m$i; sleep 3
done
du -sk electron/dist/*/krill-spike-electron.app tauri/src-tauri/target/release/bundle/macos/krill-spike-tauri.app
```

For each sample, `/tmp/krill-spike/results/<kind>-<label>.json` (PID, ppid, responsible PID, RSS and footprint per process, times, PIDs left after ending) and the original `footprint` json remain.

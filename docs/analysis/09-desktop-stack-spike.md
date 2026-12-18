# 09. 데스크톱 스택 측정: Tauri 2와 Electron

krill 데스크톱 GUI를 웹 기술로 만들면 상주 메모리가 얼마나 드는지 재 본 작은 측정이다. 같은 화면 시안(HTML 한 장)을 Tauri 2(Rust + 시스템 WKWebView)와 Electron(Chromium 동봉)에 각각 넣고 릴리스 빌드로 띄워 비교했다. 이 문서는 측정 결과만 다루며, GUI 프레임워크를 정하지 않는다(03의 "다음 단계에서 정할 것"은 그대로 미결정이다).

비교 기준으로, 이전에 만든 네이티브 Rust gpui 빌드 krill의 유휴 footprint는 약 57 MB였다. 이 값은 이번에 다시 재지 않았다.

## 1. 환경

| 항목 | 값 |
| --- | --- |
| 기기 | Apple M3 Pro, RAM 36 GB, 내장 Retina 디스플레이(배율 2x) |
| OS | macOS 27.2.1 (빌드 26B131) |
| 시스템 WebKit | 22625.2.8.11.9 (Tauri가 쓰는 WKWebView) |
| Electron | 45.8.2 (Chromium 156.0.8078.159), 패키징은 `@electron/packager` 20.3.1 |
| Tauri | `tauri` 2.13.1, `tauri-build` 2.8.1, `@tauri-apps/cli` 2.13.1, `wry` 0.58.2, `tao` 0.38.0 |
| Rust | 1.100.1 (스파이크 폴더의 `rust-toolchain.toml`로 고정) |
| Node | 26.13.1, npm 11.20.0 |

두 프레임워크 모두 측정일(2026-12-18) 기준 npm·crates.io의 최신 안정판이다(crates.io의 `tauri` 최신은 3.0.0-alpha지만 2.x 안정판 중 최신을 골랐다). 전역 설치는 하지 않았고, 모든 코드와 빌드는 `/tmp/krill-spike/` 아래 프로젝트 로컬 `node_modules`와 `target`에 두었다. 둘 다 서명하지 않은 빌드다.

## 2. 시험 페이지와 앱

- **페이지:** 메인 터미널 화면 시안 `ce2d926c-…html`(955 KB, 단일 파일). 글꼴, React 18.3.1, 자산이 gzip+base64로 들어 있고, 내장 로더가 `DecompressionStream`으로 풀어 `blob:` URL로 바꾼 뒤 문서를 교체해 그린다. 네트워크 없이 그려진다.
- **Electron 앱:** `BrowserWindow`(1440×900) 하나가 `loadFile('page.html')`로 페이지를 연다. 기본 `webPreferences`(contextIsolation 켬, sandbox 기본값)에 측정용 preload만 붙였다. `--asar`로 패키징했다.
- **Tauri 앱:** `WebviewWindowBuilder`(1440×900)가 `WebviewUrl::App("index.html")`로 같은 파일을 연다. 페이지는 빌드 때 바이너리에 들어간다. CSP는 끄고(`csp: null`) 측정용 `initialization_script`만 붙였다. 릴리스 프로필은 `lto = true`, `opt-level = "s"`, `strip = true`, `panic = "abort"`, `codegen-units = 1`이다.
- 두 앱 모두 환경 변수 `KRILL_SPIKE_WINDOWS=N`이면 같은 페이지 창을 N개 연다(창마다 웹뷰 하나).

## 3. 측정 방법

측정 스크립트 `measure.py` 한 번이 앱 하나를 새로 띄워 표본 하나를 만든다. 순서는 다음과 같다.

1. 띄우기 전에 `ps -axo pid,ppid,rss,comm`으로 전체 프로세스 목록을 저장한다.
2. `open -n -a <앱> --env KRILL_SPIKE_WINDOWS=N --stdout <log>`로 띄운다. LaunchServices로 띄워야 앱이 자기 자신의 "responsible process"가 된다. 터미널에서 바이너리를 바로 실행하면 터미널이 responsible이 돼 아래 4번의 판별이 흐려진다.
3. 앱의 메인 PID는 실행 파일 전체 경로(`/private/tmp/krill-spike/…/Contents/MacOS/<이름>`)가 정확히 같은 프로세스로 찾는다.
4. **앱 소속 프로세스 판별.**
   - Electron: 메인 PID의 자손 전체(GPU·network·renderer helper는 `ppid`가 메인이다).
   - Tauri/WKWebView: WebKit XPC 프로세스(`com.apple.WebKit.WebContent`, `.GPU`, `.Networking`)는 launchd(`ppid=1`)의 자식이라 ps 트리에 나오지 않는다. 그래서 (a) 띄우기 전 목록에 없던 새 PID 중 (b) `responsibility_get_pid_responsible_for_pid(pid)`(libSystem의 비공개 함수, Python `ctypes`로 호출)가 앱 메인 PID를 돌려주는 프로세스를 앱 소속으로 셌다. Activity Monitor가 XPC 서비스를 앱에 묶어 보여 줄 때 쓰는 것과 같은 귀속 정보다(추정). 이 기준을 두 앱에 똑같이 적용했다.
   - 이 기준으로 잡힌 시스템 서비스도 있다. 두 앱 모두 `SetStoreUpdateService`(약 2 MB), Tauri는 `com.apple.audio.SandboxHelper`(약 5 MB), Electron은 일부 실행에서 `MTLCompilerService`(Metal 셰이더 컴파일러, 14–31 MB)가 함께 잡혔다. 표에는 "전체"(이것 포함)와 "앱 본체"(이것 제외)를 함께 적었다.
5. **첫 표시 시간.** 두 앱에 같은 감시 스크립트를 넣었다. 10 ms마다 DOM을 보고, 로더 표시(`#__bundler_loading`)가 사라지고 본문에 탭 이름 `zsh · st`가 보이면 `requestAnimationFrame`을 두 번 기다린 뒤 `Date.now()`를 앱 쪽으로 보낸다(Electron은 `ipcRenderer.send`, Tauri는 `invoke('ready')`). 앱이 이를 stdout에 `READY <ms>`로 쓰고, 스크립트는 `open` 직전 시각과의 차이를 잰다. 실제 합성기 프레임이 아니라 "React가 화면을 만든 뒤 두 프레임"이므로 근사값이다. 창이 여러 개면 첫 창과 마지막 창의 시간을 모두 적었다.
6. 마지막 창이 준비된 뒤 **30초** 기다린다.
7. 소속 프로세스마다 ps의 RSS와 `footprint -j <json> <pid…>`의 프로세스별 physical footprint를 기록한다. 주 지표는 프로세스별 footprint의 합이다. 같은 json의 `total footprint`(공유분을 한 번만 센 값)도 0.4–3 MB만 작아 결론에 영향이 없다.
8. 메인 PID 하나에만 `SIGTERM`을 보내고, 소속 PID가 모두 사라졌는지 0.1초 간격으로 최대 10초 확인한다. 모든 실행에서 메인 PID 종료만으로 helper와 XPC 프로세스가 모두 끝났다(남은 PID 0개). `pkill`·`killall`·패턴 종료는 쓰지 않았다. 측정 뒤 `/private/tmp/krill-spike/` 경로의 프로세스가 없음을 확인했다.

1창 표본 5개(Tauri와 Electron을 번갈아 실행, 실행 사이 3초 대기)와 3창 표본 3개씩을 받았다. 첫 시험 실행(t0, 빌드 직후 첫 실행)은 표에서 뺐다. 이 실행에서 Electron은 첫 표시까지 3,240 ms가 걸렸고 `MTLCompilerService`가 105 MB였다. Tauri는 613 ms였다.

## 4. 결과

### 4.1 1창 유휴 메모리(로드 후 30초, 표본 5개, 중앙값 [최소–최대])

| 지표 | Tauri 2 | Electron | 차이 |
| --- | --- | --- | --- |
| **Physical footprint 합, 전체** | **149.0 MB** [147.3–150.0] | **200.1 MB** [199.5–232.2] | Electron +51 MB (+34%) |
| Physical footprint 합, 앱 본체 | 141.6 MB [140.0–142.5] | 198.0 MB [197.4–199.0] | Electron +56 MB (+40%) |
| RSS 합, 전체 | 323.8 MB [320.5–325.9] | 523.7 MB [522.5–563.2] | Electron +200 MB |
| RSS 합, 앱 본체 | 303.6 MB [300.2–305.7] | 513.2 MB [507.0–514.3] | Electron +210 MB |
| 프로세스 수 | 6 | 5–6 (`MTLCompilerService`가 남은 2회는 6) | |
| 참고: gpui krill(이전 측정) | | | 약 57 MB |

RSS는 dyld 공유 캐시와 프레임워크의 깨끗한 공유 페이지를 프로세스마다 중복해 세므로 실제 부담보다 크게 나온다. 판단은 footprint로 한다.

프로세스별 footprint(1창, 중앙값 근사)는 다음과 같다.

| Tauri 2 | MB | Electron | MB |
| --- | --- | --- | --- |
| 앱 메인(`krill-spike-tauri`) | 30.5 | 메인(`krill-spike-electron`) | 39.5 |
| `com.apple.WebKit.WebContent` | 81.6 | `Helper (Renderer)` | 97.6 |
| `com.apple.WebKit.GPU` | 22.3 | `Helper`(GPU로 추정) | 53.6 |
| `com.apple.WebKit.Networking` | 6.8 | `Helper`(network utility로 추정) | 7.3 |
| `com.apple.audio.SandboxHelper` | 5.3 | `MTLCompilerService`(5회 중 2회) | 22–31 |
| `SetStoreUpdateService` | 2.2 | `SetStoreUpdateService` | 2.1 |

Electron helper 두 개는 ps에서 이름이 같아 역할을 직접 확인하지 않았다. 크기로 미루어 54 MB 쪽을 GPU, 7 MB 쪽을 network로 봤다(추정).

### 4.2 3창(같은 페이지 창 3개, 표본 3개)

| 지표 | Tauri 2 | Electron |
| --- | --- | --- |
| Physical footprint 합, 전체 | 323.0 MB [321.6–324.5] | 390.2 MB [382.0–404.0] |
| Physical footprint 합, 앱 본체 | 315.6 MB [314.2–317.1] | 388.0 MB [379.9–388.0] |
| RSS 합, 전체 | 627.4 MB [623.2–637.2] | 859.6 MB [849.9–872.7] |
| 창 하나를 더할 때 드는 footprint ((3창 − 1창) ÷ 2) | 약 87 MB | 약 95 MB |
| 프로세스 수 | 8 (WebContent 3개) | 7–8 (Renderer 3개) |

- Tauri는 창마다 WebContent 프로세스가 하나씩 생기고 크기가 80–82 MB로 거의 같다. GPU 프로세스(22→28 MB)와 앱 메인(30→37 MB)이 조금 는다.
- Electron은 Renderer가 창마다 하나씩 생기는데, 맨 앞 창은 98 MB, 뒤에 가린 두 창은 62–68 MB였다. 가린 창의 타일 메모리를 줄이는 Chromium의 가림(occlusion) 처리 때문으로 보인다(추정). 대신 GPU helper가 54→106 MB로 두 배가 됐다.

### 4.3 시작 시간과 크기

| 지표 | Tauri 2 | Electron |
| --- | --- | --- |
| 실행→메인 프로세스 확인 | 81–175 ms | 84–111 ms |
| **실행→첫 표시(콘텐츠 준비 + 2프레임), 1창** | **624 ms** [585–707] | **549 ms** [514–840] |
| 실행→마지막 창 표시, 3창 | 726 ms [695–761] | 563 ms [547–566] |
| 빌드 직후 첫 실행(t0) | 613 ms | 3,240 ms |
| **앱 번들 크기(`du -sk`)** | **4.3 MB** (4,428 KB, 실행 파일 4.5 MB에 페이지 포함) | **253 MB** (259,436 KB, 그중 `Electron Framework.framework` 250 MB) |

두 번째 실행부터는 OS 파일 캐시가 데워진 상태라 "콜드 스타트"라기보다 웜 스타트에 가깝다. 재부팅 직후 같은 진짜 콜드 상태는 재지 않았다.

### 4.4 렌더링 확인

각 앱의 창을 `screencapture -x -o -l <windowid>`로 찍어(2880×1800, 저장소에 넣지 않음) 눈으로 비교했다. 창 ID는 `CGWindowListCopyWindowInfo`로 메인 PID의 layer 0 창을 골랐다.

- 두 엔진 모두 시안을 제대로 그렸다. 상단 바, 왼쪽 Agents 목록(한글 이름·상태 배지), 탭 5개, 터미널 두 칸(고정폭 글꼴, 말줄임), 오른쪽 Tickets 목록이 같은 자리에 나온다. 로더 오류 표시(`#__bundler_err`)는 없었다.
- 차이는 작다. 왼쪽 목록의 행 높이가 Chromium에서 몇 px 촘촘해 아래쪽 그룹("Platform", "Docs")이 약간 위에 놓이고, 오른쪽 Tickets 목록도 몇 px 차이가 난다. 줄 높이 계산과 글꼴 메트릭 차이로 보인다(추정). 글자 렌더링(굵기·안티앨리어싱)은 눈으로 구분하기 어려웠다.
- 창 제목은 Electron이 문서 제목("krill 워크스페이스")을, Tauri가 설정한 제목("krill-spike-tauri")을 보여 준다. 엔진 차이가 아니라 기본 동작 차이다.
- 3창 캡처에서도 두 앱 모두 세 창이 같은 화면을 그렸다.

## 5. 관찰

1. **같은 화면에서 Tauri가 Electron보다 footprint 51 MB(약 25%) 가볍다.** 차이는 대부분 Electron의 GPU helper(54 MB 대 WebKit GPU 22 MB)와 renderer(98 MB 대 WebContent 82 MB)에서 나온다. 앱 메인도 Tauri가 9 MB 작다.
2. **두 웹 스택 모두 gpui보다 훨씬 무겁다.** 1창 기준 Tauri는 gpui(약 57 MB)의 약 2.6배(+92 MB), Electron은 약 3.5배(+143 MB)다. 페이지 하나를 그리는 웹 콘텐츠 프로세스(80–98 MB)만으로 gpui 앱 전체보다 크다.
3. **웹뷰를 하나 더할 때마다 약 87–95 MB가 든다.** Tauri는 창마다 WebContent 프로세스가 새로 생겨 더하는 비용이 거의 일정하다. 웹 스택을 쓴다면 창·패널을 웹뷰 여러 개로 나누지 않고, 웹뷰 하나 안에서 그려야 메모리가 늘지 않는다(추정).
4. **번들 크기는 약 60배 차이**(4.3 MB 대 253 MB). Electron은 Chromium 전체를 싣는다. Tauri는 OS의 WebKit을 쓰므로 렌더링이 macOS 버전을 따라 바뀐다.
5. **시작 시간은 둘 다 0.5–0.7초로 비슷하다.** 웜 상태에서는 Electron이 약 75 ms 빨랐지만, 빌드 직후 첫 실행에서는 Electron이 3.2초 걸렸다(Chromium 프레임워크 첫 로드와 Metal 셰이더 컴파일로 추정).

## 6. 측정의 한계

- 한 기기(M3 Pro, 36 GB, Retina 2x)에서 한 번에 잰 값이다. RAM이 적은 기기에서는 메모리 압축·스왑으로 footprint 구성이 달라질 수 있다.
- 페이지는 정적인 시안이다. 실제 터미널 출력 스트리밍, 긴 스크롤백, 에디터, 여러 탭이 돌아가는 상황의 메모리 증가는 재지 않았다. 유휴 30초가 GC 이후 정상 상태인지도 확인하지 않았다.
- 두 앱 모두 기본 설정이다. Electron의 GPU 끄기·프로세스 수 줄이기 같은 플래그나 WKWebView 설정 조정은 시험하지 않았다. 조정하면 차이가 줄거나 늘 수 있다.
- responsible PID 귀속은 비공개 API에 기대며, `SetStoreUpdateService`·`audio.SandboxHelper`·`MTLCompilerService` 같은 시스템 서비스가 섞인다. 그래서 "전체"와 "앱 본체"를 따로 적었다. 반대로 WindowServer가 창 버퍼에 쓰는 메모리처럼 앱 밖에 잡히는 비용은 두 앱 모두 세지 않았다.
- footprint는 dirty+compressed 메모리 중심이라, 시스템이 공유하는 WebKit·Chromium 프레임워크의 깨끗한 페이지는 빠진다. 디스크 캐시 부담은 Electron이 더 클 수 있다(추정).
- 첫 표시 시간은 DOM 감시와 `requestAnimationFrame` 두 번으로 잰 근사값이고, `open`(LaunchServices) 지연이 들어간다. 측정 스크립트가 10 ms마다 `ps`를 돌려 CPU를 조금 쓴다. 이 조건은 두 앱에 똑같다.
- gpui 57 MB는 다른 시점·다른 화면에서 잰 값이라 같은 조건의 비교가 아니다.

## 7. 결론: krill에서 Tauri와 Electron

이 측정만 놓고 보면, 웹 기술로 데스크톱 GUI를 만든다면 **Electron보다 Tauri 2가 낫다.** 같은 화면을 1창으로 띄웠을 때 footprint가 149 MB 대 200 MB(−51 MB, −25%), RSS가 324 MB 대 524 MB이고, 번들은 4.3 MB 대 253 MB다. 시작 시간은 둘 다 0.6초 안팎으로 비슷하다. 3창에서도 323 MB 대 390 MB로 Tauri가 가볍다.

다만 메모리가 krill의 첫째 기준이라면 두 웹 스택 모두 이전 gpui 빌드(약 57 MB)보다 92 MB(Tauri)에서 143 MB(Electron) 더 무겁다. 웹뷰를 하나 더할 때마다 85–95 MB가 늘어나는 구조라는 점도 고려해야 한다. GUI 프레임워크는 아직 사용자가 정할 항목이다.

## 8. 다시 실행하는 방법

모든 파일은 `/tmp/krill-spike/` 아래에 있다. 시안은 `/tmp/krill-design/out/ce2d926c-9cab-4ee0-aa6d-adc7885c5fb0.html`이다.

### 8.1 Electron 앱

```bash
mkdir -p /tmp/krill-spike/electron && cd /tmp/krill-spike/electron
cp /tmp/krill-design/out/ce2d926c-9cab-4ee0-aa6d-adc7885c5fb0.html page.html
echo '{ "name": "krill-spike-electron", "version": "0.0.1", "main": "main.js", "private": true }' > package.json
npm install --save-dev electron@45.8.2 @electron/packager@20.3.1
# main.js, preload.js 작성(아래)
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

### 8.2 Tauri 앱

```bash
mkdir -p /tmp/krill-spike/tauri/{dist,src-tauri/src,src-tauri/icons,src-tauri/capabilities}
cd /tmp/krill-spike/tauri
cp /tmp/krill-design/out/ce2d926c-9cab-4ee0-aa6d-adc7885c5fb0.html dist/index.html
echo '{ "name": "krill-spike-tauri", "version": "0.0.1", "private": true }' > package.json
npm install --save-dev @tauri-apps/cli@2.13.1
# src-tauri/ 아래 파일 작성(아래), icons/icon.png는 아무 512×512 PNG
npx tauri build --bundles app
```

`src-tauri/rust-toolchain.toml`은 `channel = "1.100.1"`, `src-tauri/build.rs`는 `fn main() { tauri_build::build() }`, `src-tauri/capabilities/default.json`은 `{ "identifier": "default", "windows": ["*"], "permissions": ["core:default"] }`이다.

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

### 8.3 측정

`/tmp/krill-spike/tools/winlist`는 `CGWindowListCopyWindowInfo`로 PID의 창 ID·크기·layer·화면 표시 여부를 출력하는 Swift 도구다(`swiftc -O winlist.swift -o winlist`). `measure.py`는 3장의 절차를 그대로 구현한다. 핵심 부분은 다음과 같다.

```python
_resp = ctypes.CDLL(None).responsibility_get_pid_responsible_for_pid  # restype/argtypes = c_int
before = procs()                                   # ps -axo pid=,ppid=,rss=,comm=
subprocess.run(["open", "-n", "-a", app, "--stdout", log, "--stderr", log + ".err",
                "--env", f"KRILL_SPIKE_WINDOWS={nwin}"], check=True)
# 메인 PID = comm이 실행 파일 실제 경로와 같은 프로세스, log의 READY 줄이 nwin개가 될 때까지 대기
time.sleep(30)
now = procs()
owned = {p for p in now if p not in before and _resp(p) == main_pid}
members = sorted({main_pid} | descendants(main_pid, now) | owned)
subprocess.run(["footprint", "-j", fp_json] + [str(p) for p in members])
# 필요하면 screencapture -x -o -l <windowid> <png>
os.kill(main_pid, signal.SIGTERM)                  # 메인 PID만 종료, members 소멸을 최대 10초 확인
```

실행 순서:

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

표본마다 `/tmp/krill-spike/results/<kind>-<label>.json`(프로세스별 PID·ppid·responsible PID·RSS·footprint, 시간, 종료 후 남은 PID)과 `footprint` 원본 json이 남는다.

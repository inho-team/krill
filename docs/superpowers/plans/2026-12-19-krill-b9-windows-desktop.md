# krill B9 Windows 데스크톱 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Windows PC에서 krill 앱을 설치해 맥북의 krill에 붙어, 맥 창과 같은 데스크톱 화면으로 쓴다.

**Architecture:** `apps/desktop`에 원격 모드를 더한다. Windows(또는 `KRILL_REMOTE=1`)에서는 서버를 띄우지 않고, 처음에 맥북 krill의 외부 주소(`https://<맥>.ts.net:47843`)를 묻는 연결 화면을 보인 뒤 그 주소를 창에 연다. 등록은 폰과 같은 일회용 코드 페어링(기기 쿠키)이다. 알림은 서버가 WebSocket으로 `alert`를 보내고, 원격 창이 Electron `Notification`(Windows 토스트)으로 띄운다.

**Tech Stack:** Electron 45, electron-builder 26(win zip·nsis x64), Playwright `_electron`, GitHub Actions `windows-latest`.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` 3절("krill 서버는 맥북에서 돈다", 사용자 결정), 5절 구성, 6.2절 인증(외부 접속은 기기 등록), 7절 이후 묶음 "Windows용 krill 데스크톱".

## 판단(사용자에게 묻지 않고 정함)

1. Windows 앱은 서버를 품지 않는 원격 창이다 — 설계 3절 "서버는 맥북" 결정과 6.2절 외부 인증을 그대로 따른다 — Windows에 서버를 두기로 하면 원격 모드 분기만 버리면 된다.
2. 같은 `apps/desktop` 코드에서 플랫폼으로 모드를 고른다(win32 → 원격, 그 밖에는 내장 서버). `KRILL_REMOTE=1`로 맥에서도 원격 모드를 시험한다.
3. 연결 주소는 `https://`만 받는다. 시험용으로 `http://127.0.0.1`·`http://localhost`만 예외. 사용자가 `host:47843`처럼 적으면 `https://`를 붙인다.
4. 창을 닫으면 숨기고 트레이에 남는다(알림을 받으려면 화면이 살아 있어야 한다). 끝내기는 트레이·메뉴에서.
5. 페어링 화면 제목은 원격 데스크톱에서 "Add this computer"로 바꾼다.
6. 알림 문구는 화면 언어로 만든다(서버는 구조만 보낸다). 창이 앞에 있으면 띄우지 않는다.
7. 패키징은 서명하지 않는 zip과 nsis(x64). 아이콘은 `build/icon.png`(256). CI에 Windows 작업을 더해 빌드·시험한다.
8. caffeinate(맥 잠자기 막기)와 트레이 기기 목록은 원격 모드에서 뺀다.

## Global Constraints

- 코드 주석·문서·커밋은 한국어. 개인 경로·기기 이름·토큰을 커밋·로그에 남기지 않는다.
- `pnpm check` 통과 뒤 커밋.

## Review Focus

- 저장된 주소가 꺼져 있거나 틀림 → 웹 앱의 연결 안 됨 화면(서비스 워커 없음)이나 Electron 오류 페이지 대신 연결 화면으로 돌아갈 수 있어야 한다(메뉴 "Change krill server…").
- 원격 창이 krill 출처 밖으로 이동 → 막고 바깥 링크는 기본 브라우저.
- preload가 원격 출처에 넘기는 기능 → 명령 수신, 알림 띄우기, 버전만. 세션 토큰은 없다.
- 연결 화면의 주소 입력 → 잘못된 값은 저장하지 않고 이유를 보인다.
- 창을 닫은 뒤 알림 → 숨긴 창이 계속 받아 띄운다.

---

### Task 1: 알림 중계(서버 → 화면)

- protocol `messages.ts`: `{ v: 1; type: 'alert'; alert: Alert }`.
- server `alerts.ts`: `Alerter`가 보낸 알림마다 `'alert'` 이벤트. `ws.ts`가 모든 연결에 보낸다.
- web `store.ts`: `onAlert(cb): () => void`. `main.tsx`: `window.krill?.notify`가 있으면 `alertText(lang, a)`로 부른다.
- 시험: ws에 alert가 오는지(server), store가 콜백을 부르는지(web).

### Task 2: 원격 모드 main·preload·연결 화면

- `src/remote.ts`: `normalizeServerUrl(input): {url} | {error}`, `loadRemote(file)`, `saveRemote(file, url)`, `isRemoteMode(platform, env)`.
- `assets/connect.html` + `src/connect-preload.ts`: 주소 입력, 저장 IPC `krill:connect`.
- `main.ts`: 원격 모드면 서버 없이 연결 화면 또는 저장 주소. 메뉴·트레이에 "Change krill server…". 닫으면 숨김. `notify` IPC → `desktopAlerts`.
- preload: `remote: true`, `notify(title, body, tag)`, sessionToken 없음.
- 시험: `remote.ts` 단위 시험, Electron 시험(원격 모드로 띄워 연결 화면 → 주소 저장 → 시험 서버 페어링 화면 → 코드 입력 → 헤더).

### Task 3: 패키징과 CI

- `electron-builder.yml` win: zip·nsis x64, `build/icon.png`. `dist:win` 스크립트.
- `.github/workflows/ci.yml`: `windows` 작업 — 설치, 웹·데스크톱 빌드, 원격 모드 시험, `electron-builder --win zip --x64 --publish never`, 산출물 업로드.

### Task 4: 점검

- `docs/analysis/20-b9-windows-desktop.md`, README 줄. CI Windows 작업 결과.

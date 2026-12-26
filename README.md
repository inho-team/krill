<p align="center">
  <img src="apps/desktop/build/mark.svg" width="88" alt="Pitter 마크">
</p>

<h1 align="center">Pitter</h1>

<p align="center">
  <strong>여러 컴퓨터의 에이전트를 한 화면에서 보고, 폰으로 답합니다.</strong>
</p>

<p align="center">
  맥북, 맥미니, Windows PC에서 일하는 Claude Code와 Codex를 한 창에 모으는 개발 환경(ADE).<br>
  티켓으로 일을 맡기고, 에이전트가 물어보면 어디에 있든 폰에서 답하세요.
</p>

<p align="center">
  <a href="https://pitter.iknow.run">홈페이지</a> ·
  <a href="https://github.com/inho-team/pitter/releases/latest">최신 릴리스</a> ·
  <a href="docs/superpowers/specs/2026-12-18-krill-design.md">설계 문서</a> ·
  <a href="https://github.com/inho-team/pitter/issues">이슈</a>
</p>

<p align="center">
  <a href="https://github.com/inho-team/pitter/actions/workflows/ci.yml"><img src="https://github.com/inho-team/pitter/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI 상태"></a>
  <a href="https://github.com/inho-team/pitter/releases/latest"><img src="https://img.shields.io/github/v/release/inho-team/pitter?label=release" alt="최신 릴리스"></a>
</p>

<p align="center">
  <img src="https://pitter.iknow.run/shots/desk-dark.webp" alt="맥북, 맥미니, Windows PC의 에이전트가 왼쪽 목록에 모여 있고 가운데에서 에이전트가 어느 방식으로 고칠지 묻는 Pitter 데스크톱 창" width="680">
  <img src="https://pitter.iknow.run/shots/m-answer-dark.webp" alt="같은 질문이 뜬 폰의 Pitter 앱에서 고르거나 허용해 답하는 화면" width="162">
</p>

<p align="center"><sub>실제 Pitter 화면입니다. 기기, 저장소, 대화는 예시입니다.</sub></p>

---

## Pitter란

Pitter(피터)는 여러 컴퓨터에서 돌아가는 AI 코딩 에이전트를 한 화면에 모으고, 에이전트가 멈춰 물어볼 때 어디서든 폰으로 답하게 해 주는 개인용 **ADE(Agent Development Environment)** 입니다.

- 터미널·에이전트·워크트리를 실제로 실행하는 일은 각 컴퓨터에서 켜 둔 [Orca](https://github.com/stablyai/orca) 앱이 맡고, Pitter는 페어링으로 그 Orca들을 한 목록에 모읍니다. Windows 터미널은 Pitter 데몬이 직접 쥡니다.
- Pitter 앱과 서버는 Apple Silicon Mac 한 대에서 돌고, 다른 Mac·Windows PC·폰·태블릿은 그 Mac에 접속합니다.
- 회사 서버가 없습니다. 대화·파일·설정은 내 Mac에만 남습니다.

## 홈페이지 바로가기

[pitter.iknow.run](https://pitter.iknow.run)의 각 섹션으로 바로 갑니다.

| 섹션 | 내용 |
| --- | --- |
| [폰에서 답하기](https://pitter.iknow.run/#answer) | 에이전트가 멈춰 물으면 폰에서 보고 답하는 흐름 |
| [일 맡기기](https://pitter.iknow.run/#work) | Bot과 티켓으로 할 일을 맡기는 방법 |
| [워크플로](https://pitter.iknow.run/#flow) | 티켓 상태나 정한 시각으로 시작하는 되풀이 순서 |
| [연결 방식](https://pitter.iknow.run/#connect) | Mac 한 대, 다른 컴퓨터, 폰·태블릿의 연결 |
| [스킨](https://pitter.iknow.run/#skins) | 스킨 5종과 밝은·어두운 테마 |
| [명령](https://pitter.iknow.run/#agents) | 에이전트가 쓰는 `pitter` 명령 |
| [받기](https://pitter.iknow.run/#get) | 다운로드와 설치 전 준비물 |

## 핵심 기능

### 에이전트가 멈추면 폰에서 이어 줍니다

에이전트는 방법을 고르거나 명령을 허용받아야 할 때 멈춥니다. Pitter는 답이 필요한 대화를 첫 화면 맨 위에 모아 보여 주고, 어느 컴퓨터의 어느 브랜치에서 묻는지 함께 보여 줍니다. 여러 건이면 한 건씩 차례로 답하면 컴퓨터에서 일이 이어집니다.

- 첫 화면에서 답이 필요한 대화 수와 에이전트별 상태(진행 중·끝남·답을 기다림)를 봅니다.
- 질문에 고르거나 허용해 답하고, 대화를 이어 가며 사진과 파일을 붙입니다.
- 폰에서도 터미널을 열고, 파일을 고쳐 커밋하고, 컴퓨터 화면을 조작합니다. 에이전트가 브라우저에서 막히면 이어받아 직접 처리하고 돌려줍니다.
- 앱은 Face ID나 지문으로 잠글 수 있습니다.

### 할 일은 티켓으로, 순서는 워크플로로

- **Bot과 티켓** — 에이전트마다 이름·역할·지시문을 정해 Bot으로 만듭니다. 티켓에서 맡을 Bot을 고르면 채팅이 시작되고, 답이 필요한 티켓에는 `확인 필요`가 붙습니다. 티켓 번호는 `PIT-12` 형식입니다.
- **워크플로** — 티켓 상태가 바뀌거나 정한 시각이 되면 시작합니다. 여러 Bot에게 나눠 맡기고, 결과가 모이면 사람에게 묻습니다. 반려하면 앞 단계로 돌아가고, 승인하면 다음 단계로 넘어갑니다.
- **작업 현장** — 지금 일하는 에이전트를 카드로 모아 보고, 답을 기다리는 카드를 눌러 바로 답할 곳으로 갑니다.

### 여러 컴퓨터를 한 화면으로

- **Mac 한 대가 나머지를 잇습니다.** Pitter 앱과 서버는 Mac 한 대에서 돌고, 다른 Mac과 Windows PC는 각자 켜 둔 Orca와 페어링해 저장소와 워크트리를 한 목록에 모읍니다.
- **병렬 워크트리** — 워크트리를 화면에서 바로 만들고, 워크트리마다 터미널·에이전트·변경·파일을 오갑니다. 지우기 전에 커밋하지 않은 파일, 푸시하지 않은 커밋, 함께 닫힐 세션을 보여 주고, 잃을 것이 있으면 이름을 입력해야 지웁니다. 병합된 워크트리의 정리 후보는 카드로 알려 주고 고른 것만 지웁니다.
- **영속 터미널** — Windows 터미널은 Pitter 데몬이 쥐어, Pitter를 끄거나 데몬을 업데이트해도 안의 프로그램이 계속 돕니다. 다시 붙으면 화면과 스크롤백이 이어지고, 데스크톱과 폰이 같은 터미널을 함께 봅니다. 데몬 터미널에서 도는 에이전트도 상태(작업 중·확인 필요·끝남)를 표시합니다.
- **폰과 태블릿** — Mac에 뜬 QR 코드로 한 번 등록하고, 등록은 Mac에서 언제든 해제합니다. 폰 앱과 Windows 앱은 Tailscale 주소로 Mac에 접속합니다.
- **검토와 PR** — 바뀐 코드를 보고 줄에 메모를 달아 다시 고치게 하거나, 직접 편집하고, 커밋·충돌 해결·PR 만들기까지 Pitter 안에서 합니다.
- **연결** — Orca가 없는 서버는 SSH 터미널로 붙고, SFTP로 파일을 옮기고 고칩니다.

### 에이전트끼리도 일을 맡깁니다 (`pitter` 명령)

`pitter` 명령과 에이전트용 스킬은 연결한 컴퓨터에 설치해 씁니다. 예를 들어 Claude Code가 Codex에게 새 워크트리에서 할 일을 맡기고, 끝나면 같은 채팅으로 결과를 받습니다.

```sh
pitter task start --agent codex \
  --title "주문 API 테스트 고치기" \
  --body-file task.md --new fix-order-test
```

| 명령 | 하는 일 |
| --- | --- |
| `pitter task` | 다른 에이전트에게 일을 맡기고, 결과를 받고, 멈추거나 다시 맡깁니다. |
| `pitter session` | 에이전트 채팅을 시작하고, 메시지를 보내고, 대화를 읽습니다. |
| `pitter terminal` | 개발 서버처럼 오래 도는 명령을 터미널에 띄우고 읽습니다. |
| `pitter browser` | Pitter 브라우저의 분리된 공간에서 페이지를 열고 조작합니다. |
| `pitter computer` | 허락받은 앱의 화면을 읽고 누르고 입력합니다. |
| `pitter ticket` | 티켓을 만들고 상태와 링크를 고칩니다. |

### 그 밖에

- **브라우저와 컴퓨터** — Pitter 브라우저의 분리된 공간에서 페이지를 열고 조작하며, 데몬의 화면 모듈로 허락받은 앱의 화면을 읽고 누르고 입력합니다.
- **3D 장면** — 에이전트가 만든 Three.js 장면을 탭에서 돌아다니며 보고, 이어지는 말로 고칩니다. 장면 코드는 격리된 틀(`sandbox="allow-scripts"`)에서 돕니다.
- **영상** — [`packages/video-engine`](packages/video-engine/README.md)(Rust, `vengine`)이 장면 JSON과 문장별 내레이션 WAV로 MP4와 자막(SRT)을 렌더링합니다. GLB 3D 모델 장면과 지도 장면을 지원합니다.
- **지식** — 자료를 넣고 물으면 근거가 된 원문과 함께 답합니다.
- **Google 캘린더** — Mac에서 Google 계정을 연결하면 기본 캘린더 일정을 Pitter에서 보고 수정합니다. → [docs/google-calendar.md](docs/google-calendar.md)
- **스킨 5종** — Pitter, 그래파이트, 자두, 바다, 숲. 스킨마다 밝은 테마와 어두운 테마가 있고, 컴퓨터와 폰에서 따로 고릅니다.

## 다운로드와 설치

최신 릴리스는 [**Pitter v0.5.0**](https://github.com/inho-team/pitter/releases/tag/v0.5.0)(2026-12-25)입니다. 홈페이지의 [받기](https://pitter.iknow.run/#get) 섹션에서도 같은 파일을 받을 수 있습니다.

| 플랫폼 | 요구 사항 | 받기 | 상태 |
| --- | --- | --- | --- |
| **macOS** | Apple Silicon, macOS 13 이상 | [pitter-mac-arm64.dmg](https://github.com/inho-team/pitter/releases/download/v0.5.0/pitter-mac-arm64.dmg) | 공개 — Pitter 앱과 서버가 여기서 돕니다 |
| **Windows** | x64 | [pitter-win-x64.exe](https://github.com/inho-team/pitter/releases/download/v0.5.0/pitter-win-x64.exe) | 공개 — Mac에 접속하는 원격 앱. 설치 파일에 서명이 없어 실행 전에 경고가 나올 수 있습니다 |
| **Android** | 64비트 ARM(arm64) | — | 준비 중 — Google Play를 거치지 않는 APK |
| **iPhone · iPad** | iOS·iPadOS 16.4 이상 | — | 준비 중 — TestFlight 초대 링크 |

- **macOS**: DMG를 열고 Pitter를 응용 프로그램 폴더로 옮깁니다.
- **Windows**: 설치 파일을 실행한 뒤 서버로 쓰는 Mac에 연결합니다.
- 파일별 SHA-256은 릴리스에 첨부된 [SHA256SUMS](https://github.com/inho-team/pitter/releases/download/v0.5.0/SHA256SUMS)에 있습니다.

### 설치하기 전에 준비할 것

- **Apple Silicon Mac 한 대 (macOS 13 이상)** — Pitter 앱과 서버가 여기서 돕니다. Windows나 폰만으로는 쓸 수 없습니다.
- **컴퓨터마다 [Orca](https://github.com/stablyai/orca) 앱** — 에이전트가 일할 컴퓨터에 Orca를 설치하고 켜 둡니다.
- **[Tailscale](https://tailscale.com)** — 폰 앱과 Windows 앱은 Tailscale 주소로 Mac에 접속합니다. Mac과 접속할 기기에 모두 설치하고 로그인합니다.
- **폰 알림 키(선택)** — 알림은 Mac의 Pitter가 Apple(APNs)·Google(FCM)에 직접 보냅니다. 쓰는 폰의 키를 Mac에 직접 넣어야 합니다 → [docs/phone-notifications.md](docs/phone-notifications.md)
- **FFmpeg(영상 렌더)** — Mac에 Homebrew FFmpeg가 있어야 합니다 → `brew install ffmpeg`

## 저장소 구조

pnpm 워크스페이스 모노레포입니다.

| 경로 | 역할 |
| --- | --- |
| [`apps/desktop`](apps/desktop) | Electron 데스크톱 앱. main 프로세스에서 Pitter 서버를 띄우고 창·트레이·업데이트를 맡습니다. |
| [`apps/web`](apps/web) | React + Vite 웹 UI. 데스크톱 창과 폰 브라우저(PWA)에서 같은 화면을 씁니다. |
| [`apps/mobile`](apps/mobile) | Expo(React Native) 폰 앱(iOS·Android). |
| [`packages/server`](packages/server) | Pitter 서버. HTTP·WebSocket API, SQLite 저장소, 에이전트·티켓·워크플로·지식·영상·화면·브라우저·컴퓨터 기능. |
| [`packages/protocol`](packages/protocol) | 서버와 화면이 함께 쓰는 API 타입(zod). |
| [`packages/orca-client`](packages/orca-client) | 켜 둔 Orca 앱에 페어링하는 클라이언트. 고정 커밋의 Orca 코드를 번들합니다(MIT, [NOTICE.md](packages/orca-client/NOTICE.md)). |
| [`packages/cli`](packages/cli) | `pitter` 명령과 에이전트용 스킬. |
| [`packages/daemon`](packages/daemon) | Windows 터미널 데몬과 macOS 화면 모듈, 에이전트 상태 신호(OSC 7501) 해석. |
| [`packages/screen-mac`](packages/screen-mac) | macOS 화면 캡처·입력 앱(Swift). 데몬이 띄웁니다. |
| [`packages/browser`](packages/browser) | Pitter 브라우저 페이지 제어(CDP). |
| [`packages/connections`](packages/connections) | SSH·SFTP 연결. |
| [`packages/video-engine`](packages/video-engine) | 영상 엔진 `vengine`(Rust). 장면 JSON과 문장별 내레이션 WAV로 MP4·SRT·WAV를 만듭니다. |
| [`packages/scene`](packages/scene) | 3D 장면 키트(Three.js). |
| [`packages/design`](packages/design) | UI 검사 규칙(잘림·넘침·한글 줄바꿈·대비). |
| [`engine/`](engine) | 매매 엔진 `pitter-trade`(Rust 워크스페이스). 구조는 [engine/ARCHITECTURE.md](engine/ARCHITECTURE.md)에 있습니다. |
| [`docs/`](docs) | 설계([specs](docs/superpowers/specs))·계획([plans](docs/superpowers/plans))·분석([analysis](docs/analysis)) 문서. |
| [`spikes/`](spikes) | 버리는 시험 기록(검사 대상 아님). |

## 빠른 시작

### 준비물

- **Node.js 24 이상** (CI는 26)과 **pnpm 10.32.1** (`packageManager`)
- **macOS** — 데스크톱 시험이 Electron 창을 띄우므로 CI는 macOS에서 돕니다
- **Rust 1.88.0** — `engine/`과 `packages/video-engine` 빌드·시험 (`rust-toolchain.toml`)
- **FFmpeg** — 영상 엔진 시험 (`brew install ffmpeg`)

### 설치와 검사

```sh
git clone https://github.com/inho-team/pitter.git
cd pitter
pnpm install

# @pitter/orca-client 번들은 고정 커밋의 Orca 클론이 필요합니다 (docs/references/orca, 커밋하지 않음)
git clone https://github.com/stablyai/orca docs/references/orca
git -C docs/references/orca checkout 2bff2a6317e7cfbd7edc011fe96d4649975b696e

pnpm check   # 타입 검사 · lint · prettier · 시험 · 매매 엔진 검사(check:engine)
```

### 자주 쓰는 명령

| 명령 | 하는 일 |
| --- | --- |
| `pnpm --filter @pitter/web dev` | 웹 UI 개발 서버(Vite) |
| `pnpm --filter @pitter/desktop build` | Electron 데스크톱 앱 빌드 |
| `pnpm --filter @pitter/desktop dist` | macOS 앱 빌드(`dist/mac-arm64/Pitter.app`). 배포용 서명·공증은 `dist:mac TEAM_ID NOTARY_PROFILE` |
| `pnpm --filter @pitter/desktop dist:win` | Windows 설치본 빌드 |
| `pnpm --filter @pitter/mobile start` | Expo 개발 서버(폰 앱) |
| `node packages/video-engine/scripts/build.mjs` | 영상 엔진 `vengine` 빌드 → `packages/video-engine/out/bin/vengine` |
| `cd packages/video-engine && CARGO_TARGET_DIR=out/target cargo test --release --locked` | 영상 엔진 시험 |
| `pnpm check:engine` | 매매 엔진(`engine/`) 형식·lint·시험·층 규칙 |
| `swift test --package-path packages/screen-mac` | macOS 화면 앱 시험 |

개별 패키지 시험은 `pnpm --filter <패키지> test`, 전체 시험은 `pnpm test`입니다. `pnpm check`의 데스크톱 시험은 폰 화면용 Chromium을 쓰므로 먼저 `pnpm --filter @pitter/desktop exec playwright install chromium-headless-shell`이 필요합니다. 개발 규칙은 [CLAUDE.md](CLAUDE.md), 디자인 시스템은 [DESIGN.md](DESIGN.md)에 있습니다.

## 프라이버시와 로컬 우선

Pitter에는 회사 서버가 없습니다. 모든 것이 사용자의 기기에서 돌고, 기기끼리 직접 연결합니다.

- **내 Mac이 서버입니다.** 서버는 기본으로 `127.0.0.1:47800`에만 열고, 원격 접속은 사용자가 켠 Tailscale·Cloudflare Tunnel 경로로만 허용합니다. 대화·티켓·설정·등록한 기기는 Mac의 로컬 SQLite(`pitter.db`)와 데이터 폴더(macOS는 `~/Library/Application Support/Pitter`)에 저장됩니다.
- **진단 정보를 외부로 보내지 않습니다.** 설정의 개인정보와 진단 화면은 “이 화면에서는 진단 정보를 외부에 전송하지 않습니다”라고 밝히고, 진단 파일은 사용자가 직접 만들어 저장합니다. 연결한 Orca의 사용 통계 공유 여부는 각 기기의 Orca에서 관리합니다.
- **접속은 내 사설망으로.** 폰 앱과 Windows 앱은 Tailscale 주소로 내 Mac에 붙습니다(원하면 Cloudflare Tunnel). 등록은 Mac에 뜬 일회용 코드로 한 번만 하고, 기기 토큰은 SHA-256 해시만 저장하며, 등록은 Mac에서 언제든 해제합니다. 원격에서 기기·접속을 관리하거나 잃을 것이 있는 작업을 할 때는 PIN·패스키(Face ID·지문) 잠금을 요구합니다.
- **푸시는 Apple·Google로 직접.** 알림은 Mac의 Pitter가 사용자가 넣은 키로 APNs·FCM에 직접 보냅니다. 알림에는 종류와 Bot 이름, 화면을 가리키는 내부 ID만 싣고 대화 제목·질문·명령·파일 이름·사이트 주소는 보내지 않습니다 → [docs/phone-notifications.md](docs/phone-notifications.md)
- **Google 캘린더도 내 OAuth 클라이언트로.** 사용자가 만든 데스크톱 OAuth 클라이언트로 연결하고, 연결 정보는 Electron의 `safeStorage`로 암호화합니다 → [docs/google-calendar.md](docs/google-calendar.md)
- **장면 코드는 격리.** 에이전트가 만든 3D 장면은 Pitter의 화면·로그인·파일·네트워크에 닿지 못하는 틀에서 돕니다.

## 기여와 이슈

- 버그와 제안은 [이슈](https://github.com/inho-team/pitter/issues)로 남겨 주세요. 풀 리퀘스트는 `main`에서 딴 브랜치로 올리고, 커밋 전에 `pnpm check`를 통과시켜 주세요.
- 문서와 커밋 메시지는 한국어로 씁니다. 커밋 형식은 `영역(범위): 한국어 요약`입니다.
- 설계는 [docs/superpowers/specs](docs/superpowers/specs), 구현 계획은 [docs/superpowers/plans](docs/superpowers/plans), 조사 결과는 [docs/analysis](docs/analysis)에 있습니다.

## 라이선스

이 저장소에는 별도의 라이선스 파일(`LICENSE`)이 없습니다. 매매 엔진([engine/Cargo.toml](engine/Cargo.toml))은 `UNLICENSED`로 표시되어 있습니다. 외부에서 가져온 코드와 자산은 각 폴더의 `NOTICE.md`에 출처와 라이선스를 밝힙니다.

- [packages/orca-client/NOTICE.md](packages/orca-client/NOTICE.md) — Orca(MIT) 클라이언트 코드
- [packages/daemon/NOTICE.md](packages/daemon/NOTICE.md) — Orca 터미널 호스트, ConPTY, t3code 참고
- [packages/video-engine/NOTICE.md](packages/video-engine/NOTICE.md) — 비공개 저장소 `inho-team/videos`에서 가져온 영상 엔진
- [packages/cli/NOTICE.md](packages/cli/NOTICE.md) — pstack, oh-my-teams(MIT) 참고
- [packages/design/NOTICE.md](packages/design/NOTICE.md) — oh-my-design(MIT) 참고
- [apps/web/NOTICE.md](apps/web/NOTICE.md) — 엔진 로고(lobe-icons, MIT)

---

## English

Pitter is a personal, local-first Agent Development Environment (ADE) that brings the AI coding agents running on your Macs and Windows PCs into one window and lets you answer them from your phone. It pairs with the Orca app on each machine instead of replacing it, runs its server on one Apple Silicon Mac (macOS 13+), and has no vendor cloud. Tickets, Bots, workflows, a `pitter` CLI for agent-to-agent delegation, browser and computer control, 3D scenes, and a Rust video engine (`vengine`) are built in.

- Website: [pitter.iknow.run](https://pitter.iknow.run)
- Downloads: [latest release](https://github.com/inho-team/pitter/releases/latest) (macOS Apple Silicon, Windows x64; iOS and Android coming soon)
- Third-party notices: see `NOTICE.md` in each package — there is no top-level `LICENSE` file yet

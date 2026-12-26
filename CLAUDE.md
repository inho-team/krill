# Pitter 프로젝트 규칙

Pitter(옛 이름 krill)는 각 기기에서 켜 둔 orca 앱을 한 화면으로 묶고 폰 브라우저까지 열어 주는 ADE다. 설계는 `docs/superpowers/specs/2026-12-18-krill-design.md`, 분석은 `docs/analysis/`, 계획은 `docs/superpowers/plans/`에 있다.

## 이름

- 화면 문구, 앱 이름, 아이콘에는 `Pitter`를 쓴다.
- 코드 안의 이름(`@pitter/*` 패키지, 타입, 함수)도 `pitter`다. 이 변경 전에 갈라진 브랜치는 `node scripts/rename-internal.mjs`를 실행해 커밋한 뒤 main을 합친다.
- 명령은 `pitter`, 스킬은 `pitter-*`, 환경 변수는 `PITTER_*`, 메시지 표지는 `[pitter]`다. 이미 설치된 것이 동작하도록 `krill` 명령, `KRILL_*`, `krill: 끝냄`, 옛 쿠키도 계속 받는다. 다른 기기에 보내는 묶음 안의 파일 이름 `krill.mjs`는 바꾸지 않는다.
- 앱 식별자는 `dev.pitter.desktop`, 데이터 폴더와 키체인 이름은 `Pitter`, DB는 `pitter.db`다. 첫 실행 때 `krill` 폴더를 복사하고, 옛 키로 잠긴 파일은 옛 이름으로 띄운 프로세스가 연다. 옛 폴더는 지우지 않는다.
- 데몬(`dev.krill.daemon`), `krill Screen`, 두 데몬의 폴더와 다른 기기의 명령 폴더(`krill-cli`, `krill\cli`)는 아직 `krill`이다. 설치본과 권한이 이 이름에 묶여 있으므로 [이름 이전 설계](docs/superpowers/specs/2026-12-24-pitter-internal-rename-design.md)의 단계를 따라서만 바꾼다.

## 저장소 구성

| 경로 | 역할 |
| --- | --- |
| `packages/protocol` | krill API 타입(서버·화면 공용, zod) |
| `packages/orca-client` | orca 연결기(orca MIT 코드 + 적합성 시험, 출처 고지 `NOTICE.md`) |
| `packages/cli` | `pitter` 명령과 에이전트 스킬 본문·설치용 안내문 |
| `packages/daemon` | Windows 터미널 데몬과 macOS 화면 모듈(orca Rust 호스트 + 세션·기록, 출처 고지 `NOTICE.md`) |
| `packages/screen-mac` | `krill Screen` 맥 앱(Swift, 화면 캡처·입력. 데몬이 띄운다) |
| `packages/video-engine` | 영상 엔진 `vengine`(Rust, 장면 JSON과 문장 WAV로 MP4를 만든다. 출처 고지 `NOTICE.md`) |
| `packages/scene` | 3D 장면 키트(Three.js, 격리된 틀의 문서와 메시지, 내장 장소) |
| `packages/server` | krill 서버(웹 서버, 번역, SQLite) |
| `apps/desktop` | Electron 앱(main에서 서버 실행, 트레이) |
| `apps/web` | React 웹 UI(Vite) |
| `engine/` | 매매 엔진 `pitter-trade`(Rust 워크스페이스, 구조는 `engine/ARCHITECTURE.md`) |
| `spikes/` | 버리는 시험 기록(검사 대상 아님) |
| `docs/references/` | 참고 소스 클론(커밋하지 않음) |

## 코드 규칙

- TypeScript `strict`. lint는 oxlint, 형식은 prettier, 시험은 vitest.
- 커밋 전에 `pnpm check`(타입 검사·lint·형식·시험)가 통과해야 한다.
- 코드 주석은 한국어로 쓴다.
- 웹 UI는 orca 형식을 모른다. orca 응답을 다루는 코드는 `packages/orca-client`에만 둔다.
- 화면 기능을 더하면 명령과 스킬도 함께 넣고 `scripts/cli-parity.json`에 적는다. 명령이 없는 까닭은 `user`(사용자만 하는 일)나 `screen`(화면 안에서만 뜻이 있는 일)에, 아직 만들지 않은 것은 `todo`에 적는다.
- 모르는 orca 응답은 조용히 넘기지 않는다. 메서드 이름과 받은 값을 담은 오류로 올린다.

## 문서·커밋

- 문서와 커밋 메시지는 한국어. 커밋 형식은 `영역(범위): 한국어 요약`.
- 문서에 `/Users/` 같은 개인 절대 경로를 쓰지 않는다.
- 토큰, 페어링 코드, 기기 이름, 사용자 이름을 커밋·로그·화면 캡처에 남기지 않는다. 화면 캡처 원본은 커밋하지 않는다.

## orca

- orca 코드는 MIT다. 가져온 코드의 고정 커밋과 라이선스 고지를 `packages/orca-client/NOTICE.md`에 유지한다.
- krill 전용 `orca serve`를 띄우지 않는다. 켜 둔 orca 앱에 페어링으로 붙는다.
- 실사용 orca 세션을 시험이 건드리지 않는다. 적합성 시험은 시험용 저장소·워크트리·터미널만 만들고 끝나면 지운다.
- 정리 스크립트는 지우기 전에 대상을 출력한다. id가 시험 경로로 끝나고 본 워크트리가 아닐 때만 지운다.

## 프로세스

- 로컬 서버나 프로세스를 끌 때는 리스닝 포트·PID·명령을 확인하고 그 PID에만 SIGTERM을 보낸다. `pkill -f`, `killall`, `lsof -ti:<포트> | xargs kill`은 쓰지 않는다.
- 이 맥에 설치하는 앱은 `pnpm --filter @pitter/desktop dist`로 만든다. Developer ID로 서명해야 다시 설치해도 키체인 확인 창이 뜨지 않는다. adhoc으로 다시 서명하지 않는다.

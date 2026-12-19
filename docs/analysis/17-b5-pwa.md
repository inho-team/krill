# B5 PWA 점검 결과

- 날짜: 2026-12-19
- 설계: [B5 PWA 설계](../superpowers/specs/2026-12-19-krill-b5-pwa-design.md), 계획: [B5 계획](../superpowers/plans/2026-12-19-krill-b5-pwa.md)

## 만든 것

- **설치 정보:** `apps/web/public/manifest.webmanifest`(이름 `krill`, 단독 창, `start_url`·`scope` `/`, 색 `#0E0F12`)와 아이콘 192·512·maskable 512, iOS용 `apple-touch-icon`(180). 아이콘은 `apps/web/scripts/make-icons.ts`로 `krill-mark.svg`에서 만든다.
- **서비스 워커:** 빌드 때 Vite 플러그인(`apps/web/src/pwa/vite-plugin.ts`)이 `dist/sw.js`를 만든다. 설치 때 `/`, `/index.html`, 글꼴을 뺀 `/assets/*`를 미리 받는다. 글꼴은 쓸 때 캐시한다. 화면 이동은 네트워크를 먼저 쓰고, 실패하면 캐시한 껍데기를 쓴다. `/api`와 다른 출처는 거치지 않는다. 캐시 이름은 `krill-<미리 받는 파일 해시 12자>`이고, 새 빌드가 활성화되면 옛 캐시를 지운다.
- **등록 조건:** 외부(기기 쿠키) 빌드에서만 등록한다. 맥 창(세션 토큰), `?mock=1`, 개발 서버에서는 등록하지 않는다.
- **연결 안 됨 화면:** whoami가 401·403이면 등록 화면을 띄운다. 그 밖의 실패(Tailscale 너머 krill 꺼짐의 502 등), 네트워크 오류, JSON이 아닌 응답이면 "맥의 krill에 연결할 수 없어요"와 다시 시도를 보인다. 전에는 이런 경우에도 등록 화면이 떴다.
- **iPhone 설치 안내:** iOS Safari(단독 창이 아님)의 등록 화면에 "먼저 홈 화면에 추가하고, 추가한 앱에서 코드를 넣어 주세요"를 보인다. 홈 화면 앱은 Safari와 쿠키를 나누지 않기 때문이다. Android에서는 보이지 않는다.
- **안전 영역:** `viewport-fit=cover`, `black-translucent` 상태 표시줄. 모바일 화면 뿌리에 위·아래 `env(safe-area-inset-*)` 여백을 두고, 하단 탭·시트·설정은 안쪽 칸을 기준으로 놓인다.
- **서버:** 외부 리스너가 `/sw.js`, `/manifest.webmanifest`에 `Cache-Control: no-cache`를 붙인다.
- **테마:** 설정 테마가 라이트면 `theme-color`를 `#FAFAF8`로 바꾼다.

## 설치 방법

1. 맥 krill에서 `Allow phones over Tailscale`을 켜고 폰의 Tailscale도 켠다(B1c와 같다).
2. **iPhone:** QR로 연 Safari 등록 화면에서 **코드를 넣기 전에** 공유 → 홈 화면에 추가를 누른다. 추가한 krill 앱을 열고 같은 코드(5분 안)를 넣는다.
3. **Android:** Chrome에서 등록한 뒤 메뉴 → 앱 설치(또는 홈 화면에 추가)를 누른다. 쿠키가 이어지므로 다시 등록하지 않는다.

## 시험

| 시험 | 결과 |
| --- | --- |
| 단위(`pnpm --filter @krill/web test`) | 164 통과. route 4·서비스 워커 9·매니페스트 2·부팅·화면 9 추가 |
| 서버(`external.test.ts`) | `sw.js`·매니페스트·HTML `no-cache`, 인증 없이 받기 |
| PWA e2e(`pnpm --filter @krill/web e2e:pwa`, 빌드본 미리보기) | 4 통과: 설치 가능한 껍데기, 연결 안 됨 → 다시 시도 → 등록 화면, 오프라인 다시 읽기 때 껍데기만 캐시에서 나옴, `krill-` 캐시 하나 |
| 기존 가짜 API e2e | 15 통과(시안 좌표 변화 없음) |

PWA e2e에서 실제 결함을 하나 찾아 고쳤다. 서버가 `Vary: Origin`을 보내면, 미리 받아 둔 `/assets` 파일이 Origin을 붙인 모듈 요청과 맞지 않았다. 그래서 오프라인 때 흰 화면이 떴다. 캐시 조회에 `ignoreVary`를 쓴다(해시 붙은 파일이라 위험 없음).

## 실제 Tailscale 확인(에뮬레이션)

e2e 서버를 `KRILL_E2E_HOST=macbook KRILL_E2E_TAILSCALE=real`로 띄워 실제 `https://<맥>.ts.net:47843`에서 확인했다. 끝난 뒤 시험 워크트리와 serve 47843 항목이 지워진 것까지 확인했다.

- **Android Chrome(Playwright Chromium, Pixel 7):** CDP `Page.getInstallabilityErrors` 빈 목록(설치 가능), 매니페스트 오류 없음, 서비스 워커가 화면 제어, 설치 안내 없음 → 앱 안 등록 → Teams 화면 → 오프라인에서 다시 읽기 → 연결 안 됨 화면 → 온라인으로 다시 시도 → 앱 복귀.
- **iPhone Safari(Playwright WebKit, iPhone 15):** 등록 화면에 설치 안내가 보였다.

## 최종 리뷰 뒤 고친 것

- krill이 꺼져 Tailscale이 502를 주면 서비스 워커가 그 오류 페이지를 그대로 보여 줬다. 이제 화면 이동 응답이 5xx이면 캐시한 껍데기를 띄우고, 앱이 연결 안 됨 화면을 보인다.
- 새 빌드 뒤 옛 화면이 남거나, 없는 옛 자산에 서버가 돌려준 `index.html`이 JS 자리에 캐시되는 문제를 고쳤다. 외부 리스너는 HTML 응답(SPA 대체 포함)에 `no-cache`를 붙인다. 서비스 워커는 설치 때 미리 받기와 화면 이동에 `cache: 'no-cache'`를 쓰고, `text/html` 응답은 자산 캐시에 넣지 않는다.

## 남은 위험

- **실제 "홈 화면에 추가"는 확인하지 못했다.** 이 맥의 Xcode에는 Simulator 앱(GUI)이 없어 시뮬레이터 안을 누를 수 없다(B1c와 같다). Android SDK에는 지금 시스템 이미지와 AVD(`krill-api36`)가 없다. 그래서 단독 창 실행, iOS 단독 창 쿠키 분리, 노치·홈 표시줄 여백은 에뮬레이션과 코드로만 확인했다. 실기나 Android AVD를 다시 만든 뒤 확인해야 한다.
- 맥 krill이 꺼지고 Tailscale serve만 남은 502 경우는 단위 시험으로만 확인했다(실제 serve는 서버를 끌 때 함께 지워진다).
- 미룬 사소한 것: 알림(`position: fixed`)이 iPhone 단독 창에서 하단 탭과 약 20px 겹칠 수 있다. 오프라인 화면의 로고는 캐시하지 않아 깨진다. 맥이 잠들어 응답이 없으면 화면 이동이 TCP 시간 초과까지 기다린다. 자산 캐시 저장을 `waitUntil`로 묶었다.
- iOS에서 Safari로 먼저 등록하고 나중에 홈 화면에 추가하면, 앱 안에서 새 코드로 한 번 더 등록해야 한다. 등록된 폰 목록에 같은 폰이 두 줄 생길 수 있다.

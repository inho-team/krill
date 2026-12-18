# ego-lite 분석

기준 커밋: `citrolabs/ego-lite@aa6659cf86bb3e0e16625baa1d5785bbad0e38f5`

경로는 `docs/references/ego-lite/` 기준 상대 경로다.

## 5줄 요약

1. 이 저장소에는 브라우저가 없다. 비공개 Chromium 기반 앱 "ego lite"가 주입하는 `globalThis.ego` 바인딩 위에서 도는 **Node.js(TypeScript) CDP 자동화 SDK `ego-browser`와 에이전트 Skill 패키지**만 공개돼 있다(`AGENTS.md:5-7`). 브라우저는 별도의 무료 바이너리로 배포된다(`README.md:157`).
2. 에이전트는 "Round" 단위로 일한다. `ego-browser nodejs <<'EOF' … EOF` 형태로 JS 스크립트 하나를 보내 여러 동작을 한 번에 실행한다. 페이지는 접근성 role 기반 텍스트 Snapshot과 `[ref=N, loc=…]` 참조로 파악한다(`package/ego-browser/skill-body/SKILL.md:57-64,197-219`).
3. 핵심 개념은 **Task Space**다. 같은 브라우저 안에 에이전트 전용 작업 공간을 두고 소유권(agent/user), 인계(`handOff`)와 회수(`takeOver`), 종료(`finish`)를 둔다. 다만 **쿠키 저장소는 프로필 단위로 사용자와 공유**하므로, 자격 증명 격리가 아니라 "탭과 제어권 격리"다(`skills/ego-browser/references/clearing-state.md:3`).
4. 성능 주장은 벤더가 만든 벤치마크 이미지 한 장뿐이고 원자료가 없다(`README.md:122-130`). **메모리 수치 주장은 아예 없다.** 반대로 문서에는 `ego-browser nodejs` 호출을 "하나의 장기 상주 Node 프로세스"에서 돌린다는 서술(`docs/local-runtime-development.md:74-80`)이 있어, krill의 "상주 보조 프로세스 금지"와 충돌한다.
5. 저장소 내용은 MIT라 재사용할 수 있지만 TS/Node 코드라 krill(Rust)에 그대로 쓸 수는 없다. **설계 개념은 가져올 만하다.** 공간 소유권·인계 모델, ref 수명 규칙, 안정적인 오류 코드, Round 끝의 상태 줄, 프로필 전체 삭제 경고가 그 대상이다.

---

## 1. 정체, 기술 스택, 구성 요소

### 저장소 성격: 실제 소스는 SDK뿐이다

- 추적 파일은 234개다. 실제 소스는 `package/ego-browser/src/` 아래 TS 약 2.6만 줄(테스트 포함)이다. 나머지는 Skill 문서, 9개 언어 README, 설치 스크립트, 플러그인 매니페스트, 실브라우저 E2E 케이스(`package/ego-browser/scripts/real-browser-e2e/cases/*.mjs`)다.
- 바이너리는 저장소에 없고 CDN 링크만 있다(`README.md:10-12`, `skills/ego-browser/scripts/install.sh:7-8`).
- 비공개 범위는 `AGENTS.md:5-7`에 명시돼 있다: "drives the ego lite browser through `globalThis.ego` bindings (provided by the closed-source ego lite app)… This repo contains the open-source harness and the agent skill package — **not** the browser itself."

### 구성 요소

| 구성 요소 | 위치 | 성격 |
|---|---|---|
| ego lite 브라우저 | 비공개 | Chromium 포크(추정). 근거는 비표준 CDP 도메인 `egoAutomated.enable`(`package/ego-browser/src/browser-runtime.ts:1204`, `package/ego-browser/skill-body/SKILL.md:603-607`), `--enable-features=SnapshotSubtree` 플래그(`docs/native-bindings-api.md:386-387`), 엔진 내부 스냅샷 생성(`README.md:98`) |
| `ego-browser` 네이티브 런처 | 앱 번들 안의 `…/ego Framework.framework/Versions/Current/Helpers/ego-browser`(`package/ego-browser/scripts/real-browser-e2e/ego-browser-cli.mjs:4`) | `ego-browser nodejs`, `skill`, `upgrade` 같은 하위 명령 제공. 브라우저 쪽 Node 환경에 `globalThis.ego`를 주입 |
| SDK(이 저장소) | `package/ego-browser/` | ESM, Node 22+(`AGENTS.md:66`). 런타임 의존성은 `acorn` 하나(`package/ego-browser/package.json`). 앱이 빌드 결과 `dist/out/index.js`를 번들함(`docs/ego-browser-skill-command.md:19-41`) |
| Entry Skill | `skills/ego-browser/SKILL.md` | "먼저 `ego-browser skill`을 실행하라"만 담은 얇은 Skill(`:12-20`) |
| 사용 가이드 | `package/ego-browser/skill-body/SKILL.md` | SDK와 함께 버전이 매겨지는 실제 사용법. 런처가 출력함 |
| 플러그인 | `plugins/ego/` | OpenCode용(`plugins/ego/index.js:9-45`), Cordis/dsh용(`plugins/ego/dsh/src/index.js:84-89`) Skill 등록기. Claude/Cursor/Codex 마켓플레이스 매니페스트도 있음 |

- **MCP 서버는 없다.** 연동은 전부 Skill과 CLI heredoc 방식이다.
- **플랫폼:** macOS(arm64, x64), Windows x64이고 Linux는 로드맵에만 있다(`README.md:43`). Windows용 가이드는 PowerShell/cmd 우회 방법을 따로 둔다(`package/ego-browser/skill-body/SKILL.md:80-113`).
- **배포:** DMG/EXE 직접 설치, `npx skills add citrolabs/ego-lite`, 에이전트에게 설치를 맡기는 방식이 있다(`README.md:45-77`).
- 앱은 실행할 때마다 `~/.agents/skills/ego-browser`가 없으면 Entry Skill을 복사해 넣는다(`docs/ego-browser-skill-command.md:85-97`).
- 첫 실행 때 Chrome 데이터(로그인, 쿠키, 확장, 북마크)를 이전할지 묻는다(`README.md:77`).

### 프로세스 모델: 문서끼리 모순이 있다

- **장기 상주라는 서술:** "ego lite runs every `ego-browser nodejs` call in one long-lived Node process"(`docs/local-runtime-development.md:74-80`, `package/ego-browser/scripts/real-browser-e2e/ego-source.mjs:4-8`). `process.env` 오염이 다른 에이전트 호출에 번지고, 그래서 E2E와 다른 에이전트를 동시에 돌리지 말라고 경고한다.
- **단명 프로세스라는 서술:** "the host runs each heredoc in a fresh short-lived process"(`package/ego-browser/src/index.ts:112`, `package/ego-browser/src/output-sink.ts:19-20`).
- **양쪽 모두라는 서술:** `package/ego-browser/scripts/real-browser-e2e/cases/page-default-screenshot-path.mjs:2-3`은 "one long-lived Node process and reloads the SDK per run"이라고 쓴다.
- **해석(추정):** 최근 앱 빌드는 상주 Node 컨텍스트 하나에서 실행마다 SDK를 다시 로드하는 방식이고, 단명 프로세스 서술은 예전 구조의 흔적으로 보인다. `docs/native-sdk-lifecycle-requirement.md:3-20`이 "embedded Node context를 unload/replace할 때 `disposeEgoSdk()`를 호출하라"고 요구하는 것도 상주 컨텍스트를 뒷받침한다.

## 2. 에이전트가 브라우저를 모는 방식

이 절의 `SKILL.md`는 `package/ego-browser/skill-body/SKILL.md`, 소스 파일은 `package/ego-browser/src/` 기준이다.

### 2.1 "코드 기반" Round 모델

- 에이전트는 명령을 하나씩 부르지 않고, 여러 단계를 JS 스크립트 하나로 작성해 보낸다(`README.md:95,99`).
- SDK는 stdin 코드를 `AsyncFunction`으로 감싸 helper를 인자로 주입해 실행한다(`run.ts:89-119`). 문법 오류는 acorn으로 줄과 열을 복원해 보여 준다(`run.ts:121-151`).
- 출력은 버퍼에 모았다가 스크립트가 끝나면 한꺼번에 내보낸다. 강제 중단(hard stop) 때는 버퍼를 버린다(`run.ts:107-118`, `output-sink.ts:15-20`).
- 가이드는 Round 운용 규칙을 명시한다: "동작, 결과 대기, snapshot을 한 Round에 묶고 snapshot을 마지막에 출력하라", "snapshot으로 알 수 있는 것은 스크린샷으로 확인하지 마라"(`SKILL.md:136-147`).
- 변수는 Round 사이에 사라지고, 공간과 탭과 Page 라벨(`p1`, `p2`)만 남는다(`SKILL.md:117-134`).
- **Round 상태 줄:** 매 Round 출력의 마지막 줄에 사용한 공간의 상태와 Page 목록이 붙는다(`SKILL.md:149-167`, `round-status.ts`). 예: `[7 "trip" ready: p1 "Flights", p3 "Seat map" (new from p1); 9 "notes" finished: p2 "Sign in" (user)]`. 상태 값은 `ready`, `user_control`, `finished`, `closed`다.

### 2.2 API 표면

- **TaskSpace:** `page(label)`, `userPage()`, `pages()`, `tabs()`, `newPage()`, `waitForControl()`, `handOff()`, `finish({keep})`, `cdp()`(`SKILL.md:473-480`).
- **Page:** Playwright 비슷한 부분 집합이다(`SKILL.md:482-492`). 가이드는 "This is not Playwright"라고 경고하며 `locator()`, `getByRole()` 등이 없다고 못 박는다(`SKILL.md:21-26`).
  - 탐색: `goto`, `waitForURL`, `waitForSelector`, `waitForFunction`
  - 동작: `click`, `fill`, `selectOption`, `hover`, `dragAndDrop`, `setInputFiles`, `waitForFileChooser`
  - 마우스·키보드: `mouse.*`, `keyboard.*`
  - 페이지 코드: `evaluate`, `fetch`, `cdp`
- **하위 네이티브 바인딩**(`docs/native-bindings-api.md`):
  - 공간·프로필: `listProfiles`, `createTaskSpace(name, profileId?)`, `claimTaskSpace`, `listTaskSpaces`
  - 탭: `createTab`, `listTabs`
  - 관찰·제어: `snapshot(options)`, `handOffTaskSpace`, `takeOverTaskSpace`, `setAgentTaskState`, `animationHighlightMouseToPosition`
  - CDP: `sendCDPMessage`, `onCDPMessage`
- `help()`는 빌드된 번들의 JSDoc을 acorn으로 파싱해 출력한다(`AGENTS.md:24`). 공개 API의 단일 기준은 `public-api-schema.ts`다.

### 2.3 Snapshot 형식

- 브라우저 엔진이 직접 만든다(`README.md:98`). 옵션은 `scope`(`full_page`, `only_within_viewport`, `subtree`), `interactiveOnly`, `includeActionMarks`, `includeStableLocator`, `maxResultLength`다(`docs/native-bindings-api.md:334-384`).
- 결과는 `{content, refs:[{backendNodeId, role, name, loc?}]}`다(`docs/native-bindings-api.md:392-406`).
- `content`는 들여쓰기 두 칸으로 트리를 표현한 텍스트다(`snapshot-result.ts:44-50`). 예: `button "Second" [ref=2]`, `button [ref=3, loc=css:#confirm]`, `anchor [ref=6, url=https://…]`(`snapshot-result.test.mjs:36-105`).
- 노드 이름은 접근성 role이라 `loc=role:` 로케이터에 그대로 쓴다(`SKILL.md:208`).
- SDK 기본값은 뷰포트만 찍는 것이다(`SKILL.md:214-217`). 토큰 절약을 노린 것으로 보인다(추정).
- 압축 규칙(`docs/native-snapshot-ref-requirement.md:3-25`): 빈 텍스트를 빼고, 이름 없는 단일 자식 컨테이너를 접고, 의미 노드(iframe, canvas, svg, 표 셀)는 남긴다. 같은 페이지를 두 번 찍으면 결과가 같아야 한다(멱등).
- iframe과 OOPIF 안의 동작 가능한 노드는 `refId`(snapshot 안에서 유일)와 `frameId`로 구분하도록 요구한다(`docs/native-snapshot-ref-requirement.md:39-72`). renderer마다 `backendNodeId`가 겹치기 때문이다.

### 2.4 요소 지정

- 지원 형식: `@21`, `ref=21`, `text=…`, `loc=css:`, 원시 CSS, `loc=role:<role>[name=…]`, `loc=href:`, `xpath=`(`SKILL.md:197-212`).
- 일부 Playwright 문법도 받는다: `:has-text`, `>> nth=N`(`SKILL.md:576-589`).
- **ref 수명 모델**(`AGENTS.md:21`): v2 ref는 SDK가 매기는 id이고 (frame, document, backend node) 하나에 묶인다. 부분 snapshot은 노드 정체성으로 병합하고 전체 snapshot은 기존 집합을 교체한다. 없는 ref는 새 snapshot을 요구한다(`page-ref-registry.ts`, `page-ledger.ts`).
- ref는 단기용이고, 다시 찾을 때는 `loc=`를 쓰라고 안내한다(`AGENTS.md:73`).
- 해석 실패는 `transient`(재시도 가능)와 `permanent`로 나뉘고, 대기 루프가 이 구분에 의존한다(`AGENTS.md:20,74`).
- 안정 로케이터는 **브라우저가 유일성을 보장**해야 한다. SDK에서 다시 검증하면 snapshot 시간의 75–89%를 잡아먹었다고 적혀 있다(`AGENTS.md:88`, `docs/native-snapshot-ref-requirement.md:74-91`).

### 2.5 입력, 폼, 스크린샷

- **클릭과 키 입력:** CDP `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`를 쓴다(`driver/page-actions.ts:2034`, `driver/page-keyboard.ts:346`).
- **동작 전 처리:** 대상을 자동으로 화면에 스크롤한다(`SKILL.md:239-240`). 스크롤은 trusted 입력인 휠 이벤트를 짧게 감속시키며 보내는 방식이 기본이고, 실패하면 다른 경로로 바꾼다(`driver/page-actions.ts:1577-1592`, `driver/scroll-motion.ts:22-29`). 클릭 지점에 실제 대상이 맞는지도 검사한다(`driver/pointer.ts:374,474` 근처의 `event.isTrusted` 판정).
- **에이전트 커서 표시:** 포인터 동작에 3–6단어 `label`을 달면 화면의 Agent 커서 옆에 표시된다(`SKILL.md:283-284`, `driver/pointer.ts:764-766` → `animationHighlightMouseToPosition`, `setAgentTaskState`).
- **동작 결과(receipt):** 동작 직후 열린 popup과 JS dialog를 `receipt`로 돌려준다(`SKILL.md:360-371`).
- **붙여넣기:** `keyboard.paste()`는 OS 네이티브 붙여넣기를 한 뒤 **사용자 클립보드를 복원**한다. macOS는 단명 JXA(`osascript`), Windows는 PowerShell을 띄운다(`clipboard.ts:134-216`). 복원에 실패하면 "재시도하지 마라" 오류를 낸다(`clipboard.ts:31-40`).
- **스크린샷:** canvas, 지도, 리치 에디터 같은 경우에만 쓰라고 하고 좌표는 CSS 픽셀이다(`SKILL.md:249-273`).
- **다운로드와 업로드:** Round가 끝나면 임시 다운로드 파일을 지운다(`SKILL.md:391-408`).

### 2.6 CDP 사용

- 모든 CDP 전송은 `ego.sendCDPMessage`(JSON 문자열)를 거친다. **선택된 공간의 소유권이 agent일 때만** 통과한다(`docs/native-bindings-api.md:703-738`).
- 공개 9222 디버깅 포트는 쓰지 않는다. 앱 내부 채널이다(추정, 포트 언급이 저장소 어디에도 없음).
- 세션 캐시 TTL 2초, 세션 설정 대기 2초, 응답 타임아웃 15초, 이벤트 버퍼 상한 1만 개다(`browser-runtime.ts:8,25-29,414-419,670`).
- OOPIF는 `Target.setAutoAttach`(flatten, 모든 타입)로 붙이고 iframe이 아닌 대상은 재개한 뒤 떼어 낸다(`browser-runtime.ts:38-46`).
- JS dialog가 떠 있으면 renderer가 응답하지 않는다. 그래서 브라우저 프로세스가 직접 답하는 명령만 허용하고 나머지는 즉시 실패시킨다(`browser-runtime.ts:47-55`).
- `egoAutomated.enable`은 페이지 console 이벤트를 CDP에서 숨겨 **자동화 탐지를 피하는 장치**다(`SKILL.md:603-607`). README의 "Fewer CAPTCHAs"(`README.md:110`) 주장과 연결되는 것으로 보인다(추정).

### 2.7 Task Space, 격리, 동시성

- **공간과 소유권:** 공간마다 소유권이 있다(`agent`, `user`, `agentDelegatedToUser`; `SKILL.md:177-187`). 사용자가 만든 Space를 에이전트가 쓰려면 `claimTaskSpace`가 필요하고, 문서는 "사용자 승인 필요"라고 적는다(`docs/native-bindings-api.md:562-564`).
- **인계(hand-off):** 로그인, CAPTCHA, 2FA가 나오면 에이전트가 `handOff()`로 넘기고 Round를 끝낸다. 사용자가 끝내면 `takeOverTaskSpace`로 회수한다(`SKILL.md:300-319`).
- **브라우저가 강제하는 제어권:** 권한 프롬프트(위치, 카메라, 클립보드 등)가 뜨면 브라우저가 공간을 자동으로 사용자 제어로 바꾼다. 이후 에이전트 호출은 `EGO_TASK_SPACE_USER_IN_CONTROL`과 이유 키(`location`, `manual_takeover` 등)로 거부된다(`docs/native-bindings-api.md:276-327`). 원시 CDP도 막힌다(`docs/native-bindings-api.md:55-62`).
- **종료:** `finish({keep:[]})`는 에이전트가 연 Page만 닫는다. 사용자 Page(`openedBy: unknown`)가 남아 있으면 공간을 사용자에게 넘긴다(`SKILL.md:321-344`, `AGENTS.md:36-39`).
- **동시성:** "10 leads in 10 parallel Spaces" 같은 병렬 실행을 주장한다(`README.md:97`). 공간 안에서는 Page 최대 5개를 권장하고 `Promise.all`로 병렬 처리한다(`SKILL.md:290-295`).
- **이벤트 격리:** 한 탭의 네트워크 트래픽이 다른 탭의 network idle 판정을 방해하지 않는지 E2E로 검증한다(`package/ego-browser/scripts/real-browser-e2e/cases/event-isolation.mjs`).
- **동시 실행의 약점:** 장기 상주 Node 프로세스를 공유하므로 `process.env` 같은 전역 상태가 에이전트끼리 섞일 수 있다(`docs/local-runtime-development.md:74-80`).

## 3. 보안과 개인정보 모델

- **로그인 상태 공유가 설계 목표다.** "the agent can always reach your real logins"(`README.md:35`). 프로필은 공간을 만들 때 고르며, **같은 프로필의 쿠키 저장소와 HTTP 캐시를 사용자 탭과 모든 공간이 공유**한다(`skills/ego-browser/references/clearing-state.md:3`). 측정 예시로 "프로필 전체에 쿠키 3478개, 1161개 도메인"이 적혀 있다.
- **CDP는 범위가 제한되지 않는다.** `page.cdp()`로 `Network.getAllCookies`나 `Network.clearBrowserCookies`를 그대로 부를 수 있고, 진입점이 범위를 줄이지 않는다고 명시한다(`skills/ego-browser/references/clearing-state.md:21-25`). 프로필 전체 삭제를 막는 장치는 **Skill 문서의 권고**("user approval")뿐이고 기술적 차단은 없다(`skills/ego-browser/references/clearing-state.md:58-64`). 즉 에이전트가 프로필의 모든 쿠키를 읽을 수 있다.
- **SDK와 브라우저가 실제로 강제하는 경계:**
  - 공간 소유권과 사용자 제어 상태
  - 권한 프롬프트가 뜨면 자동으로 사용자에게 넘기는 동작
  - 권한은 CDP `Browser.setPermission`으로 Round 동안만 설정하고, 작업과 무관한 요청은 `denied`로 둠(`package/ego-browser/skill-body/SKILL.md:535-550`)
- **자격 증명:** "do not guess credentials", 로그인은 사용자에게 인계하라고 안내한다(`package/ego-browser/skill-body/SKILL.md:31-33,306-308`). 비밀번호 관리 기능이나 격리 프로필을 기본으로 쓰는 방식은 없다.
- **샌드박스:** 에이전트 스크립트는 Node에서 `new AsyncFunction`으로 실행된다(`package/ego-browser/src/run.ts:97-102`). `node:fs`, `node:child_process`를 동적 import로 쓸 수 있다(`package/ego-browser/skill-body/SKILL.md:508-511`). 즉 **브라우저 앱 프로세스 권한으로 임의 Node 코드를 실행**하는 구조다. 에이전트 쪽 셸 샌드박스를 우회할 여지가 있다(추정).
- **설치 스크립트:**
  - macOS: CDN에서 DMG를 받은 뒤 **체크섬이나 서명 검증 없이** `xattr -dr com.apple.quarantine`으로 Gatekeeper 격리 속성을 지운다(`skills/ego-browser/scripts/install.sh:70-74,161,186-188`).
  - Windows: Authenticode 서명과 해시 불일치를 검사한다(`skills/ego-browser/scripts/install.ps1:333-357`).
- **데이터 수집:** "simple product signals" 수준이라고 자기 신고한다(`README.md:89`). 근거 코드는 비공개 앱 쪽이라 확인할 수 없다.
- **업데이트 알림:** 업데이트 확인은 앱이 하고, SDK는 500ms 제한으로 알림만 출력한다(`package/ego-browser/src/update-notice.ts:3-38`).

## 4. 성능·메모리 주장과 근거, 라이선스

- **속도와 비용:** "47% to 63% faster"(`README.md:122`)의 근거는 벤치마크 이미지 `docs/assets/real-world-bench.jpg` 한 장뿐이다. 과제 31개, 단일 에이전트(pi)와 단일 모델로 돌렸고 채점자도 벤더 쪽이다(`README.md:130`). **원자료, 과제 목록, 재현 스크립트가 저장소에 없어 검증할 수 없다.**
- **"가장 강력한 Snapshot":** 비교 데이터가 없다. 저장소 안의 실제 근거는 OOPIF, shadow DOM, 중첩 iframe을 다루는 E2E 케이스뿐이다(`package/ego-browser/scripts/real-browser-e2e/cases/page-oopif.mjs`, `page-shadow-dom.mjs`, `page-snapshot-subtree.mjs`).
- **메모리:** 수치 주장이 없다. 상한 몇 가지(이벤트 1만 개, 오래된 ref 기록 상한(`package/ego-browser/src/page-ref-registry.test.mjs:173`), "Page 5개 이하, 남는 탭은 메모리를 먹으니 닫아라"(`package/ego-browser/skill-body/SKILL.md:290-295`))는 있지만 **Chromium 본체 메모리와 상주 Node 프로세스 비용은 언급하지 않는다.**
- **"Experience accumulation(5x faster)"**은 coming soon이라 구현이 없다(`README.md:100`).
- **라이선스:** 저장소 내용은 MIT다(`LICENSE:1-3`, Copyright 2026 CitroLabs). 브라우저 바이너리는 별도 배포이고 라이선스가 명시돼 있지 않다(`README.md:157`). krill은 이 저장소의 **문서, 설계, 코드 일부를 MIT 고지와 함께 참고하거나 옮겨 쓸 수 있다.** 다만 TS 코드이므로 Rust로 다시 구현해야 하고, 브라우저 엔진 쪽 기능(엔진 내 snapshot, `egoAutomated`)은 가져올 수 없다.

## 5. krill 브라우저·browser-use 설계에 주는 시사점

### 가져올 것

1. **공간 소유권과 인계 상태 기계**
   - agent / user / agentDelegatedToUser 세 상태와 claim, handOff, takeOver, finish(keep)를 둔다.
   - **사용자 제어 중에는 데몬이 에이전트 명령을 거부**하고, 이유 키를 붙여 돌려준다(`docs/native-bindings-api.md:276-327`).
   - 이 판정은 krill 데몬 API가 소유할 공유 런타임 사실이다. CLAUDE.md의 "공유 런타임 사실은 데몬 API에" 원칙과 맞는다.
2. **ref 수명 규칙**
   - ref를 (frame, document, backendNodeId)에 묶고, 부분 snapshot은 병합, 전체 snapshot은 교체, 없는 ref는 명확한 오류로 처리한다.
   - snapshot 안에서 유일한 `refId`와 `frameId`로 OOPIF에서 backendNodeId가 겹치는 문제를 해결한다(`docs/native-snapshot-ref-requirement.md:39-72`).
3. **압축 snapshot 텍스트 규칙과 멱등성 조건**(`docs/native-snapshot-ref-requirement.md:3-25`). 뷰포트 기본, `interactiveOnly`, `maxResultLength`로 토큰과 메모리 상한을 둔다.
4. **해석 실패의 `transient`/`permanent` 구분**, 안정적인 `error_code` 목록(`docs/native-bindings-api.md:89-106`). krill의 "사용자가 원인을 알 수 있는 오류" 규칙과 맞는다.
5. **Round 끝의 한 줄 상태 요약**(공간, 상태, Page 라벨, 출처). 에이전트가 재관찰하는 호출을 줄여 준다.
6. **동작 receipt에 popup과 dialog 포함, dialog 중 renderer 명령 즉시 실패**(`package/ego-browser/src/browser-runtime.ts:47-55`). 타임아웃 대기를 없애 준다.
7. **"SDK 우회 대신 엔진/데몬에서 해결" 원칙**(`AGENTS.md:77-92`). 매 호출 CDP 왕복이나 재검증을 클라이언트에 두지 않는다는 원칙이고, krill의 계층 구조에서도 유효하다.
8. **프로필 전체에 미치는 CDP 명령 목록과 경고**(`skills/ego-browser/references/clearing-state.md`). krill에서는 문서 권고로 그치지 말고 **데몬이 기본 차단**하는 편이 맞다. 아래 "고쳐서 쓸 것" 참고.
9. **클립보드 복원**, 에이전트 커서 라벨 표시 같은 UX 디테일.

### 고쳐서 쓸 것

- **코드 실행 방식 vs 명령 방식:** ego는 여러 단계를 묶는 것을 "Node 스크립트 실행"으로 푼다. krill에서 Node나 JS 엔진을 상주시키면 메모리 원칙과 충돌한다. 대안 두 가지가 있다(추정, 결정 필요).
  - (a) 데몬이 **선언적 배치 명령**(동작 목록 + 대기 조건 + 마지막 snapshot)을 받아 한 번에 처리
  - (b) 요청이 올 때 띄우는 단명 스크립트 러너
- **격리 수준:** ego의 공간은 쿠키를 공유한다. krill은 공간마다 고를 수 있게 하는 편이 낫다(추정).
  - 기본: CDP `Target.createBrowserContext`로 만드는 격리 컨텍스트
  - 명시적 승인 시: 사용자 프로필 공유
- **CDP 패스스루:** 원시 CDP를 열더라도 데몬 쪽에 거부 목록(`Network.clearBrowserCookies`, `Storage.clearCookies` 범위 없음, `Network.getAllCookies` 등)과 감사 로그를 둔다.

### 피할 것

- **장기 상주 Node 컨텍스트 공유:** 메모리를 쓰고 `process.env`가 에이전트끼리 섞인다(`docs/local-runtime-development.md:74-80`).
- **macOS에서 검증 없이 격리 속성 제거:** `skills/ego-browser/scripts/install.sh:186-188`. krill도 서명을 보류한 상태라, 설치 경로에서 해시 검증을 대신 둘 필요가 있다.
- **비공개 엔진 기능에 기대는 설계:** 엔진 내 snapshot, `egoAutomated`. krill은 표준 CDP(`Accessibility.getFullAXTree`, `DOMSnapshot`)로 만들 수 있는 범위에서 설계해야 한다.
- **자동화 탐지 회피 기능:** console 숨김 등은 사이트 약관 문제가 있어 제품 기조로 삼기 애매하다(참고 수준).
- **앱이 실행 때마다 `~/.agents/skills`에 쓰는 동작:** 사용자 환경을 무단으로 바꾸는 패턴이다.
- **문서 내부 모순:** 단명이라는 서술과 상주라는 서술이 공존한다. krill 문서는 프로세스 수명을 하나로 정해 적어야 한다.

### 사용자에게 물어야 할 미결정 사항

1. 에이전트용 Chromium을 **서버의 데몬 쪽**(headless, 화면은 원격 스트리밍)에서 띄울지, **데스크톱 쪽**에서 띄울지. gpui에는 Chromium 임베드 경로가 없으므로 외부 Chrome/Chromium을 CDP로 붙이는 방식이 유력하다(추정).
2. 에이전트 공간이 사용자의 실제 로그인 프로필을 **기본으로 공유할지**, **격리 컨텍스트를 기본**으로 할지.
3. 에이전트 인터페이스를 **명령형 CLI/RPC 배치**로 할지, ego처럼 **에이전트가 스크립트를 작성**하게 할지. 후자라면 JS 엔진(예: 단명 Node, deno, boa) 의존과 메모리 비용을 받아들일지.
4. Chromium 유휴 종료 기준. 공간이 0개가 된 뒤 몇 분 후 종료할지, 사용자 탭이 있으면 유지할지.
5. 이 저장소의 MIT 문서나 코드 일부를 krill 문서·구현에 인용하거나 이식할지. 인용한다면 고지를 어디에 둘지.

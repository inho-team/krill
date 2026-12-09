# OMD-PLAN — krill 데스크톱·모바일 앱 화면 디자인

- run: `run-2026-12-08T23-10-19-131Z-krill-데스크톱모바일-앱-화면-디자인-flutter-herdr-app`
- 상태: PROPOSE_PLAN → 계획 검토 대기
- delivery_intent: design-only (구현은 설계 승인 뒤 별도 계획)
- 위치 메모: 저장소 공유 제약 때문에 이 계획은 프로젝트 루트가 아니라 run 폴더에 둔다.

## 1. 확정된 입력 (사용자 확인, 다시 묻지 않음)

| 슬롯 | 값 |
| --- | --- |
| audience | AI 코딩 에이전트 여럿을 동시에 돌리는 개발자(현재는 사용자 본인, 상용 배포 방향) |
| exit_scope | 화면 4개: 데스크톱 메인 창, 모바일 세션 목록, 모바일 Chat UI, 모바일 터미널 |
| cta_primary | 어느 에이전트가 나를 기다리는지(blocked/done) 보고 바로 응답 |
| visual_grounding | herdr-app 로컬 소스(v0.1.20, `4db83ff`) + `docs/analysis/01-herdr.md` 시각 디자인 절. OmD 카탈로그는 보조 |
| design_system_strategy | establish (새 Core v2 시스템을 세움) |

프로젝트 확정 사항: Flutter + flutter_rust_bridge(데스크톱·모바일), 상주 메모리 최소화 최우선, 모바일은 Chat UI 기본 + 세션별 원시 터미널 전환, 모바일 터미널은 데스크톱 터미널을 폰 크기로 resize, 앱을 떠날 때 "폰 크기 유지 / N분 뒤 복원" 선택, 데스크톱에 Restore.

## 2. wow_moment (master 판단)

**"기다리는 에이전트로 한 번에 착지."** blocked 에이전트는 데스크톱 사이드바 agents 목록과 모바일 세션 목록 맨 위의 "Needs you" 묶음에 같은 알약 배지로 뜬다. 행을 한 번 누르면 그 에이전트의 응답 지점으로 바로 간다(데스크톱: 해당 페인 포커스, 모바일: Chat UI 답장 칸 포커스). 다음 에이전트 단축키도 같은 우선순위를 따른다.

근거와 이유:
- cta_primary와 그대로 맞물린다.
- herdr-app이 이미 이 순서와 표현을 쓴다: blocked 4 > done 3 > working 2 > idle 1, 묶음 제목 "Needs you / Done / Working / Idle", blocked는 상태색 15% 바탕 알약 배지(`defaults/mods/sheet-side/agents.js` L5-7, L60-68; `src/model.rs` L98-105).
- 추가 시각 효과가 없어 메모리 기준과 충돌하지 않는다. 움직이는 요소는 working 스피너 하나뿐이다.
- herdr 원본에서 다음·이전 에이전트 이동이 이 우선순위를 따르는지는 확인되지 않았다(01-herdr.md에 추정 표시). krill에서는 따르도록 설계 결정으로 둔다.

## 3. 시각 기준 (근거 확인함)

herdr-app 소스에서 직접 확인한 값만 쓴다.

- **배치(데스크톱):** 사이드바 268px, 레일로 접힘(레일 폭 macOS 76px / Windows 44px — macOS는 신호등 버튼 자리, `defaults/mods/sheet-side/sidebar.js#L6`). 위에서부터 창 끌기 46px → spaces·agents 같은 비율 → 푸터 32px. 오른쪽은 탭 바 + 페인 영역 (+ 파일·변경 패널, 아래 미결정 참고). 제목 표시줄은 앱이 그린다. 페인 간격 4/8/12와 반지름 11px 카드(`defaults/layouts/main.json`).
- **색 파생:** 터미널 팔레트 하나에서 창 틀 색을 계산한다. 다크: `chrome` = 배경을 검정 쪽으로 32%, `canvas` = 16%, `hover`/`selected`/`border` = 흰색 알파 `0e`/`17`/`18`, `muted` 60% 혼합, `dim` 38% 혼합, `accent` = ANSI 파랑(`src/settings.rs` `resolve()` L300-364).
- **기본 테마:** graphite, 배경 `#17191d`, 글자 `#d2d4d9`, 선택 `#394454`(`src/settings.rs` L32-42).
- **상태색(다크):** working `#e5c07b`, blocked `#f0705f`, done `#76a8ff`, idle = 배경·글자 38% 혼합(`src/settings.rs` L30, L348-352). 상태는 색 + 모양을 함께 쓴다(blocked 배지 / done 7px 점 / working 12px 스피너 900ms / idle 7px 빈 원).
- **에이전트 행:** 30px, 반지름 7, 좌우 여백 8, 간격 7, 경과 시간 11.5px.
- **글꼴:** UI Geist 13px, 터미널 JetBrains Mono 14px·500(굵게 700). 둘 다 SIL OFL 1.1(`assets/fonts/OFL.txt`, `OFL-JetBrainsMono.txt`).
- **모바일 참고:** herdr 모바일 Inbox(Pinned·Needs you·Done·Working·Idle 묶음, 밀어서 고정/Esc), 터미널 보조 키 바(esc·ctrl·alt·tab·화살표). orca 모바일의 "When you leave the app"(Phone size / After 1·5·30 minutes)과 데스크톱 "Still sized for your phone" 배너 + Restore·Restore all, Chat UI 세션별 전환(02-orca.md).

## 4. master 설계 결정 (검토 대상)

1. **브랜드 산호색은 로고에만 쓴다.** `assets/brand/logo.png`의 산호색을 샘플링하면 약 `#f07455`로, herdr의 blocked `#f0705f`와 거의 같다. 산호색을 accent나 버튼에 쓰면 "나를 기다린다" 신호가 흐려진다. 그래서 accent는 herdr처럼 ANSI 파랑 계열로 두고, 산호색은 로고 마크·앱 아이콘에만 둔다.
2. **기본 테마는 다크 graphite 하나를 기준으로 그린다.** 라이트(paper)는 같은 파생 규칙으로 토큰만 정의하고 와이어프레임은 다크로 한다.
3. **메모리 기준을 시각 규칙으로 옮긴다.** 블러·반투명 겹침 효과·그림자 레이어·장식 애니메이션을 쓰지 않는다. 움직임은 working 스피너와 필요한 화면 전환만. 반투명 색은 herdr처럼 단색 위 알파 채우기로만 쓴다.
4. **데스크톱 단축키 체계는 herdr-app 방식(prefix 없음)을 따른다.** (iteration 1 정정: Windows 기본 키는 Ctrl+Shift와 Alt 조합이 섞여 있다 — docs/analysis/01-herdr.md 키 표) 평범한 Ctrl+글자는 항상 터미널로 넘긴다.
5. **모바일 터미널 크기 표시:** 폰이 터미널을 잡고 있는 동안 데스크톱 해당 페인에 "폰 크기로 맞춰짐" 띠와 Restore를 둔다. 앱을 떠날 때 선택지는 orca와 같은 구성(폰 크기 유지 / 1·5·30분 뒤 복원)으로 시작한다.

## 5. 화면과 필요한 상태

| # | 화면 | 꼭 그릴 상태 |
| --- | --- | --- |
| D1 | 데스크톱 메인 창 | 사이드바 펼침(268) / 레일(44), agents 묶음 4종, 탭 여러 개, 페인 분할, 페인 간격 0·8, 포커스 페인, 폰 크기 띠 + Restore, 데몬 연결 끊김, 빈 space |
| M1 | 모바일 세션 목록 | Needs you·Done·Working·Idle 묶음, 고정, 밀기 동작, 빈 목록, 연결 끊김/재연결 중 |
| M2 | 모바일 Chat UI | 대화 중, 에이전트가 입력 기다림(blocked), 작업 중, 끝남, 터미널로 전환 진입점, 전송 실패 |
| M3 | 모바일 터미널 | 폰 크기 resize 중, 보조 키 바, 작성 상자, 앱 떠날 때 선택 시트, Chat UI로 돌아가기 |

공통: 다크 기준, 키보드 포커스 표시, 색 없이도 상태 구분.

## 6. 진행 순서와 체크포인트

1. **UX 리서치** — herdr-app 소스·01/02 분석 문서·herdr/orca 모바일 화면 근거를 2~3묶음으로 정리 → `references-cited.md`
2. **IA·흐름** — `journey.mmd`, `screens.md` → **체크포인트 #1 (화면 목록·흐름 승인)**
3. **와이어프레임** — 승인된 화면만 `wireframes/`
4. **디자인 시스템(Core v2)** — `system/{graph,provenance,coverage}.draft.json` 초안 → 컴파일러 리뷰 미리보기 → **체크포인트 #2 (DESIGN.md 미리보기 승인)**. 승인 전에는 루트 `DESIGN.md`·`.omd/system/`을 건드리지 않는다. 승인 뒤에만 정식 compiler/adopter 체인으로 반영.
5. **컴포넌트** — 사이드바 행, 상태 표시, 탭, 페인 띠, 모바일 행, 채팅 말풍선, 키 바, 떠날 때 시트 등 + 상태
6. **에셋** — 기존 `assets/brand/` 로고·마크 사용, 아이콘은 라이선스 확인된 SVG
7. **문구** — 아래 UI 언어 결정을 따른다
8. **검증** — 결정적 접근성 검사, 교차 심사, 적대적 페르소나 4명 → **체크포인트 #3 (출시/반복/중단)**
9. **보관** — `handoff/delivery.json` (design-only, 구현 담당은 별도 계획)

산출물은 모두 이 run 폴더 안에 둔다.

## 7. 미결정 (사용자 결정 필요)

- **앱 UI 언어** — 이번 체크포인트에서 함께 묻는다. 한글이 들어가면 Geist에 한글 글리프가 없으므로 한글 대체 글꼴이 필요하다.
- **한글 UI 글꼴** — 정해진 것 없음. UI 언어가 정해진 뒤 Phase 4에서 후보와 라이선스를 근거와 함께 올린다.
- **파일·변경 패널(git)** — herdr 레이아웃에 있고 orca 기능 목록에도 git이 있지만, 이번 4개 화면 범위에는 넣지 않았다. 데스크톱 메인 창에 접힌 자리만 둘지는 체크포인트 #1에서 확인한다.
- **모바일 연결·페어링 화면, 설정 화면** — 이번 범위 밖.

## 8. 범위 밖

Flutter 코드, 실제 터미널 렌더러 선택, 전송 방식, 메모리 목표값, 그 밖의 orca 기능 화면(browser, bot, orchestration, usage 등).

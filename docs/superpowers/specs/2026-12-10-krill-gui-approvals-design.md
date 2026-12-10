# krill 앱 Inbox 승인·위키·소스 컨트롤 화면 설계

- 날짜: 2026-12-10
- 상태: 초안. 메인 세션(melody-25)이 접근 B안과 인터페이스 질문 다섯 개에 답했다. 사용자 확인 대기
- 범위: 데스크톱(macOS·Windows)과 모바일(iOS·Android) 앱 화면, 화면에 필요한 작은 데몬·게이트웨이 변경
- 선행 문서: [GUI 설계](2026-12-09-krill-gui-design.md), [위키 설계](2026-12-09-krill-wiki-design.md) 4·9절, [git 소스 컨트롤 설계](2026-12-10-krill-git-source-control-design.md), [봇 기반 설계](2026-12-09-krill-bots-foundation-design.md)(Inbox), 봇 장기 메모리 설계(`feat/bot-memory`의 `2026-12-10-krill-bot-memory-design.md`), orchestration 등급 설계(`feat/orch-tiers`의 `2026-12-10-krill-orch-tiers-design.md`), [DESIGN.md](../../../DESIGN.md)
- 구현 기준: `feat/bot-memory`와 `feat/orch-tiers`가 main에 병합된 뒤의 main(메인 세션 지시). 두 브랜치가 `WireInboxItem`과 Inbox CHECK를 함께 고치기 때문이다. 구현은 두 병합을 기다렸다가 시작한다

## 의도와 이유

데몬과 CLI에는 이미 있지만 앱 화면이 없어 사용자가 쓸 수 없는 기능이 셋 있다.

1. **위키 묶음 승인.** 사용자 결정(2026-12-10)에 따라 CLI로는 승인할 수 없고 앱에서만 승인한다. 화면이 없으면 승인 자체가 불가능하고, 승인 대기 묶음이 있는 동안 다음 `wiki-curate`가 계속 건너뛰어 위키가 멈춘다.
2. **Inbox.** 봇 기반 Inbox와, 곧 들어올 봇 장기 메모리 승인(`bot_memory`)·orchestration 결정(`decision`)이 모두 "사람만 답할 수 있는" 항목이다. 세 종류를 같은 화면 체계에서 다룬다.
3. **git 소스 컨트롤.** `git.status`부터 PR까지 RPC는 main에 있지만 앱은 읽기 전용 Changes 패널(`git.status`·`git.diff`)만 쓴다.

사용자는 데스크톱과 폰 모두에서 이 일을 끝내길 원한다. 폰에서 쓰는 경우는 주로 "푸시를 받고 승인한다"이다.

## 정해진 것

| 항목 | 결정 | 누가 |
| --- | --- | --- |
| 화면 배치 | 아래 "접근"의 B안. 머신 전역 Inbox 뷰([Inbox \| 위키])와 space별 소스 컨트롤 | 메인 세션 |
| Inbox 배지 | 연결마다 정수 하나만 상주. 화면은 열 때만 만든다 | 메인 세션 |
| 위키 묶음 id | `WireInboxItem`에 선택 필드 `wiki_batch: Option<i64>`(serde default)를 더한다. 계획의 첫 작업 | 메인 세션 |
| 봇 메모리 읽기 | `feat/bot-memory`는 바꾸지 않는다. 앱이 봇마다 `bots.memory_show`를 부른다. 느려지면 그때 별도 작업 | 메인 세션 |
| 결정 읽기 | `orch.decision_show {id}`로 결정 하나를 통째로 읽는다(items·options·추천·답·상태·run_id·inbox_id). orch-tiers 세션이 작업 11에 더한다(메인 세션이 그 세션과 확인. 2026-12-10 현재 그 브랜치의 계획·코드에는 아직 없다). 와이어 모양은 그 브랜치를 따른다. `orch.decision_list`는 호출자가 코디네이터인 run만 돌려주므로 쓰지 않는다 | 메인 세션 |
| 푸시 | 봇 기반 설계(“터미널이 없는 알림은 새 `kind: "inbox"`와 Inbox 항목 id만 보낸다”)를 이번에 구현한다. 게이트웨이에 `inbox` 종류(term `i<inbox id>`)를 더한다. 앱은 `d<id>`(결정)와 `i<id>`를 모두 Inbox 상세로 보낸다. 게이트웨이 재배포는 그 시점에 사용자 확인. 배포가 거절돼도 항목은 Inbox에 보인다 | 메인 세션 |
| DESIGN.md | 컴포넌트 절에 새 컴포넌트를 더한다. 기존 토큰만 쓴다. 새 토큰이 꼭 필요하면 추가하지 않고 메인 세션에 묻는다 | 메인 세션 |
| 승인 연결 | 위키 `batch_apply`·`batch_reject`, `bots.memory_decide`는 데스크톱 앱 로컬 연결(hello `client_kind = "desktop"`)과 페어링한 기기만 받는다. 앱은 두 경우에 해당한다 | 기존 결정 |

## 접근

| 안 | 내용 | 판단 |
| --- | --- | --- |
| A | 기능마다 화면 하나(Inbox, 위키, git)와 진입점 셋 | 승인 세 종류가 흩어지고 진입점이 늘어난다 |
| **B (선택)** | **머신 전역 "Inbox" 뷰 안에 [Inbox \| 위키] 두 갈래. 승인 세 종류는 같은 '검토' 상세 틀. git은 space마다 기존 Changes 패널을 넓힌 "소스 컨트롤"** | Inbox와 위키는 머신 전체의 것이고 git은 폴더(space)의 것이라는 데이터 경계와 맞는다. 기존 D3 패널과 편집기 탭을 재사용한다 |
| C | 전부 Inbox 하나에(git도 할 일로) | git 조작은 승인 흐름이 아니라 어색하다 |

## 목표

1. 데스크톱과 폰에서 Inbox 목록을 보고, `wiki_batch`·`bot_memory`·`decision` 항목을 열어 그 자리에서 승인·일부 빼기·거절·답하기를 끝낸다. 나머지 종류는 읽고 완료 처리한다.
2. 위키 페이지 목록·검색·페이지 보기, 메모·링크 넣기를 데스크톱과 폰에서 한다. Android는 다른 앱의 공유 버튼으로 텍스트·링크·파일을 위키에 넣는다.
3. 데스크톱 space와 폰에서 소스 컨트롤을 쓴다: 파일 stage·unstage, 커밋, 푸시, PR 조회·생성, 브랜치 전환·새 브랜치, 커밋 기록과 커밋 상세, cherry-pick·revert와 진행 중 작업의 계속·건너뛰기·중단.
4. Inbox 항목과 결정이 생기면 Android에 푸시가 가고, 누르면 그 항목의 상세가 열린다.
5. 이 화면들을 열지 않을 때 앱 상주 메모리가 늘지 않는다(아래 "메모리").

## 비목표

- 티켓·예약 작업·봇 관리·일정 화면. Inbox 항목이 티켓·작업을 가리켜도 본문만 보여 준다.
- 위키 페이지 직접 편집(편집기 별도 문서), 위키 마크다운 렌더링. 페이지는 원문 그대로 보인다(렌더러 의존성을 더하지 않으려는 것, 내 판단).
- 데스크톱의 위키 파일 넣기(파일 선택기 의존성이 든다. `krill wiki add <파일>`이 있다), iOS 공유 확장(App Group·확장 타깃·서명이 따로 필요하다). 둘 다 나중(내 판단).
- git의 hunk 단위 stage(편집기 거터에 이미 있다), pull·merge·rebase, 변경 버리기(git 설계의 비목표를 따른다).
- 봇 메모리 전체 보기·편집 화면(봇 메모리 설계의 "나중에").
- iOS 푸시(GUI 설계대로 APNs 계정 뒤).

## 실패 조건

- 앱이 승인 RPC를 같은 사용자 동작에 두 번 보내 위키가 두 번 적용되거나 결정 답이 두 번 들어간다(`RequestKey`·`request_id` 재사용 규칙 위반).
- 일부 빼기에서 사용자가 뺀 변경이 적용된다. 화면에 보인 변경 목록과 보낸 `exclude`가 어긋난다.
- 화면을 닫은 뒤에도 이벤트 구독·타이머·목록 캐시가 남는다.
- 푸시 배포가 없거나 거절돼 항목이 Inbox에 보이지 않는다.
- 폰에서 한 번 눌러 되돌릴 수 없는 git 조작이 실행된다(확인 없이 push·cherry-pick·revert·checkout).

## 제약

- 크레이트 계층과 코드 규칙(CLAUDE.md), `scripts/check-rust.sh`, `flutter analyze`·`flutter test`를 통과한다.
- 앱은 `MachineState.call`(일반 JSON RPC)과 `machine.rawEvents`로 데몬과 이야기한다. 새 브리지 API는 만들지 않는다.
- 새 Dart·Rust 의존성을 더하지 않는다. Android 공유 받기는 `AndroidManifest.xml` intent-filter와 Kotlin `MethodChannel` 몇 줄로 만든다(내 판단).
- DESIGN.md 규칙: 모바일 하단 탭 바 없음, 데스크톱 포인터 대상 24px·터치 48px 이상, 상태는 색과 모양을 함께, 한국어 ~해요체, 블러·장식 애니메이션 없음.

## 정한 방식

### 1. 공통 바탕

- **이벤트:** `machine.rawEvents`에서 `inbox {id}`, `wiki {kind, batch}`, `git_changed {root}`, `git_job {job, root}`를 걸러 쓴다. 지금 `EventKind`는 이들을 `other`로 버리지만 `rawEvents`에는 그대로 있다(`SearchView`와 같은 방식). 각 화면은 열려 있는 동안만 구독하고 닫으면 끊는다.
- **Inbox 배지 수:** 머신 연결(`MachineState`)마다 열린 Inbox 항목 수 `int` 하나를 둔다. 연결이 live가 될 때와 `inbox` 이벤트 때 `bots.inbox_list {include_done: false}`를 불러 개수만 남기고 목록은 버린다. 이벤트가 몰리면 마지막 이벤트 뒤 500 ms에 한 번만 센다(내 판단). 폰은 머신별 수를 합해 보인다.
- **요청 키:** 변경 RPC(`RequestKey {caller: {terminal: 0}, request_id}` 또는 git의 `request_id`)는 사용자 동작 하나에 UUID 하나를 만든다. 연결이 끊겨 다시 보낼 때는 같은 id를 쓴다. 사용자가 결과를 보고 다시 누르면 새 id다. 데몬의 멱등 처리(위키 Receipt, git 최근 32개, orch receipts)에 맞춘다.
- **패치 보기(`PatchView`, 새 위젯):** unified diff 문자열을 먼저 `diff --git` 머리 단위로 파일별로 나누고(파일 이름 줄을 머리로 그림), 파일마다 `parseUnifiedDiff`(`app/lib/editor/unified_diff.dart`)로 hunk를 나눠. `parseUnifiedDiff`는 파일 머리를 버리므로 여러 파일이 든 `git.show_commit` 패치에는 이 분할이 필요하다. 그 뒤 hunk 머리와 줄을 `color.editor.diff.added`·`removed` 배경, 줄 앞 `+`·`−` 기호로 그린다. `ListView.builder`로 보이는 줄만 만든다. 데스크톱·폰 공용이다. 응답이 잘렸으면(`truncated`) 끝에 안내 줄을 둔다. 위키 변경, 커밋 상세, 폰의 파일 diff가 쓴다.
- **작업 트리 파일 diff(데스크톱):** 기존처럼 편집기 `DiffTab`(`DiffView` 나란히·한 줄)을 연다. 소스 컨트롤 목록의 파일을 누르면 지금의 Changes 패널과 같은 경로다.
- **오류 표시:** RPC 오류 코드를 문구로 바꾼다. 승인 연결 거절(`wiki_forbidden`·`bot_memory_forbidden`)은 "이 연결에서는 승인할 수 없어요. Krill 앱이나 페어링한 기기에서 열어 주세요". `decision_forbidden`은 에이전트 터미널에서 부를 때만 나므로 앱에서는 일반 오류 문구로 둔다. git 코드(`git_busy`, `nothing_to_commit`, `branch_not_pushed`, `operation_in_progress`, `gh_unavailable`, `gh_auth`, `unsupported_forge`)는 각자 다음 행동을 말하는 문구를 둔다. 그 밖의 `git_failed`는 git의 오류 줄을 그대로 보인다.

### 2. 데스크톱 Inbox 뷰

**진입:** 사이드바 머리(검색 필드 오른쪽)와 레일 위쪽에 Inbox 아이콘 버튼을 두고, 열린 항목 수 배지를 단다. 명령 팔레트에 "Inbox 열기"·"위키 열기"를 더한다. 단축키는 더하지 않는다(DESIGN.md의 전역 단축키 규칙).

**자리:** 누르면 작업 열의 탭 행 아래(터미널 Sheet 자리)를 Inbox 뷰로 바꾼다. 터미널 Sheet 위젯은 버리지 않고 `Offstage`로 남겨 터미널 연결을 유지한다. 닫기(×, Esc)는 원래 Sheet로 돌아간다. space를 바꾸면 Inbox 뷰를 닫는다(내 판단: Inbox는 space와 무관한 뷰라 space 전환은 "작업으로 돌아가기"로 본다).

```
┌ 사이드바 ─────┐┌ Inbox ─────────────────────────────────────── × ┐
│ [검색  ] [✉3]││ [ Inbox · 3 ] [ 위키 ]                   □ 완료 보기 │
│ Spaces        ││┌ 목록 (320px) ───────┐┌ 상세 ─────────────────────┐│
│  …            │││● 위키 변경 4건       ││ 위키 변경 4건 · 비서 · 21:03 ││
│ Agents        │││  비서 · 21:03        ││ [✓] update pages/profile.md ││
│  …            │││● 결정: 슬롯 정책      ││     이유: …                 ││
│               │││  run 12 · 20:40      ││     ┌ PatchView ──────────┐ ││
│               │││○ 티켓 #12 응답 필요   ││     └─────────────────────┘ ││
│               │││  web · 19:02         ││ [ ] create pages/topics/…   ││
│               ││└─────────────────────┘│ [거절]        [3건 적용하기] ││
└───────────────┘└──────────────────────────────────────────────────┘
```

- 목록은 최신순. 검토가 필요한 세 종류(`wiki_batch`·`bot_memory`·`decision`)는 앞에 응답 필요 표시(`status-mark` blocked 모양)를 단다. 나머지는 흐린 점이다.
- "완료 보기"를 켤 때만 `include_done: true`로 다시 부른다.
- 창이 좁아 두 열이 안 들어가면(목록 320px + 상세 최소 360px 미만) 목록과 상세를 한 열에서 번갈아 보인다.
- 일반 항목 상세: 제목, 본문(SelectableText), 관련 봇·티켓·작업 번호, "완료" 버튼(`bots.inbox_done`). 대기 중인 `wiki_batch` 항목은 데몬이 완료 처리를 거부하므로 "완료" 대신 검토 상세를 보인다.

### 3. 검토 상세 세 가지

모두 같은 틀이다: 머리(제목·출처·시각) → 항목 목록(항목마다 포함 여부나 선택) → 아래 고정 행동 줄(거절·부분 결정 / 주 버튼). 주 버튼은 오른쪽, 되돌릴 수 없는 거절은 왼쪽에 떨어뜨린다(prompt-card의 "항상 허용" 배치 원칙과 같은 이유).

**위키 묶음(`wiki_batch`)**

- 읽기: 항목의 `wiki_batch`로 `wiki.batch_show {id}`. 변경마다 `op`(만들기·고치기·지우기 글자 표시), `path`, `reason`, `diff`(PatchView, 기본 접힘, 변경 3개 이하면 펼침)를 보인다. 버릴 노트·원본(`dismiss`)은 "버릴 노트 N건" 접힌 절에 첫 줄을 보인다.
- 일부 빼기: 변경마다 포함 체크(기본 모두 포함). 주 버튼 문구가 "N건 적용하기"로 바뀐다. 모두 빼면 주 버튼을 끄고 "모두 뺐어요. 거절할까요?"를 보인다.
- 적용: `wiki.batch_apply {key, id, exclude: [뺀 path]}`. 결과의 `applied`·`excluded`·`conflict`를 상세 위에 띠로 보이고, `wiki.batch_show`를 다시 불러 변경마다 결정(적용됨·뺌·충돌)을 표시한다. 충돌이 있으면 "그사이 파일이 바뀌어 적용하지 않았어요. 다음 정리 때 다시 제안돼요"를 붙인다.
- 거절: 확인 대화상자("묶음 전체를 버려요. 근거 노트도 다시 제안되지 않아요") 뒤 `wiki.batch_reject {key, id}`.
- 이미 처리된 묶음(`status != pending`)은 읽기 전용으로 결과만 보인다.

**봇 메모리 제안(`bot_memory`)**

- 읽기: `bots.bot_list`로 봇 목록을 얻고, 보관되지 않은 봇마다 `bots.memory_show {bot}`를 불러 `pending`이 있는 봇만 모은다. 봇별 묶음으로 보인다.
- 제안마다: 절(업무 선호도·업무 프로세스), 동작(추가·바꾸기·지우기), 바꾸기·지우기면 원래 줄(흐린 취소선)과 새 줄, 그리고 [승인] [거절] 두 갈래 선택(기본 선택 없음).
- 주 버튼 "결정 보내기(N건)"는 고른 제안만 `bots.memory_decide {key, decisions}`로 보낸다. 고르지 않은 제안은 대기로 남는다(설계상 부분 결정 허용). "모두 승인"은 보이는 제안 전부를 승인으로 고르기만 하고 보내지 않는다(내 판단: 한 번 더 보게 한다).
- 결과에서 `conflict`는 제안 옆에 `reason`을 보인다.
- `memory_show`의 `broken`이 있는 봇은 "MEMORY.md 형식이 깨져 승인할 수 없어요: <문제 제목>"을 보이고 그 봇의 제안 선택을 끈다. `bot_memory_broken` 종류 항목 상세도 같은 문구와 파일 경로를 보인다.

**orchestration 결정(`decision`)**

- 읽기: 항목의 `decision_id`로 `orch.decision_show {id}`.
- 항목마다: 질문, 맥락(접힘), 선택지 목록(라벨 + `tradeoff` 흐린 둘째 줄, 추천에는 "추천" 표시), 마지막에 "직접 입력"(선택지가 0개면 입력 칸만). 이미 답한 항목은 답을 표시하고 잠근다.
- 주 버튼: 고른 항목만 `orch.decision_answer {request_id, id, picks}`. 모든 항목이 차야 코디네이터가 깨어나므로, 덜 고르면 "N개 남았어요. 지금 보낸 답은 저장돼요"를 보인다.
- "추천대로 답하기": 추천이 있는 남은 항목 전부를 `recommended: true`로 보낸다. 추천 없는 항목이 남으면 버튼 옆에 그 항목 번호를 보이고 끈다(데몬 규칙과 같음).
- `answered`·`cancelled`는 읽기 전용.

### 4. 위키 갈래

```
[ Inbox ] [ 위키 · 대기 묶음 1 ]
[검색 ____________]                       [+ 넣기]
┌ 대기 묶음 1개가 승인을 기다려요  [검토하기] ┐
profile           사용자 요약 …
people/kim        …
```

- 목록: `wiki.list`(`pages`: path·title·summary). `pending_batch`가 있으면 맨 위 띠에서 그 묶음 검토 상세로 간다.
- 검색: 입력 250 ms 멈춤 뒤 `wiki.search {query, limit: 30}`. 결과는 제목·경로·`snippet`.
- 페이지 보기: `wiki.show {path}`의 `content`를 고정폭 SelectableText로. 앞머리는 접힌 줄 하나로 보인다. 렌더링하지 않는다.
- 넣기: 메모(`kind: text`)와 링크(`kind: url`) 두 갈래 시트. `wiki.add {key, kind, name, text|url}`. 넣은 뒤 "넣었어요. 오늘 정리 때 반영돼요"(다음 `wiki-curate`가 묶음을 만든다).
- `wiki` 이벤트(`batch_ready`·`applied`·`rejected`)에 목록과 띠를 다시 읽는다.

### 5. 소스 컨트롤(데스크톱)

기존 D3 Changes 패널(`DesktopPanelKind.changes`)을 "소스 컨트롤"로 넓힌다. 패널 종류를 새로 만들지 않는다. 열려 있을 때만 `git.status`를 부르고 `git_changed`·`git_job` 이벤트 중 그 space의 root와 같은 것만 받는다.

```
소스 컨트롤 · feat/x  ↑2 ↓0                 [브랜치 ▾] [⋯]
┌ cherry-pick 진행 중 · 충돌 2개  [계속] [건너뛰기] [중단] ┐
스테이지됨 (2)                                  [모두 빼기]
 [✓] M src/a.rs                                     +3 −1
변경 (3)                                         [모두 담기]
 [ ] M src/b.rs
 [ ] ? notes.md
충돌 (2)
 ⚠ src/c.rs
[커밋 메시지 ______________________________________]
[커밋]  [푸시 ↑2]  [PR #41 열림 ↗ | PR 만들기]
최근 커밋
 a1b2c3d 로그인 고침 · kim · 2시간 전
 …                                           [기록 열기]
```

- **목록:** `git.status`의 `entries`를 스테이지됨·변경·충돌로 나눈다. 체크박스가 `git.stage`·`git.unstage {files}`다. 파일 이름을 누르면 지금처럼 `DiffTab`을 연다.
- **커밋:** 메시지 칸 + [커밋]. `git.commit {message, request_id}` → `{job}`. 실행 중에는 버튼이 "커밋 중…"이고 `git_job` 이벤트(또는 다시 붙었을 때 `git.job {path, job}`)로 결과를 받아 토스트를 띄운다. 스테이지가 비면 버튼을 끈다.
- **푸시:** ahead가 있을 때 켜진다. upstream이 없으면 문구가 "origin에 올리기"다. 원격 거절은 작업 결과 `Failed {code: "git_failed", message: "rejected: …"}`로 온다(`crates/krill-core/src/git/push.rs`). 메시지가 `rejected:`로 시작하면 "원격이 앞서 있어요. 터미널에서 pull 후 다시 올려 주세요"와 원문을, 아니면 일반 `git_failed` 규칙대로 원문을 보인다(pull은 비목표).
- **PR:** 패널을 열 때 한 번 `git.pr`. 있으면 "PR #N 상태" 링크(브라우저로 URL 열기), 없으면 [PR 만들기] → 제목·본문·base·초안 시트 → `git.pr_create`(작업). `branch_not_pushed`면 "먼저 올려 주세요"와 [푸시] 버튼.
- **브랜치:** [브랜치 ▾]가 `git.branches`를 열 때 불러 로컬·origin 브랜치를 검색 가능한 목록으로 보인다(다른 worktree에서 쓰는 브랜치는 경로를 흐리게 보이고 끈다). 고르면 `git.checkout {branch}`, "새 브랜치…"는 이름·시작점 입력 뒤 `create: true`.
- **진행 중 작업 띠:** `operation`이 cherry-pick·revert면 [계속]·[건너뛰기]·[중단](`git.sequence`)을, merge·rebase면 "터미널에서 끝내 주세요"만 보인다. 이때 git 설계의 거부 표대로 커밋·푸시·checkout 버튼을 끈다.
- **최근 커밋:** 패널 아래 `git.log {limit: 10}`. [기록 열기]는 편집기 탭 새 종류 `GitLogTab(root)`를 연다.
- **기록 탭(`GitLogTab`):** 왼쪽 커밋 목록(`git.log`, 50개씩 `skip` 페이지, ref 고르기), 오른쪽 커밋 상세(`git.show_commit`의 메타데이터 + PatchView). 목록에서 여러 개를 고르면(⌘·Shift 클릭) [cherry-pick]·[revert]가 켜진다. 둘 다 확인 대화상자("커밋 N개를 현재 브랜치 <이름>에 cherry-pick해요") 뒤 실행한다. 결과가 `conflict`면 소스 컨트롤 패널을 열어 진행 중 작업 띠로 안내한다.
- 탭 행의 Changes 토글 아이콘·이름은 "소스 컨트롤"로 바꾸고 기존 "파일" 토글은 그대로 둔다.

### 6. 폰

- **M1 머리:** AppBar에 Inbox 아이콘 버튼(48px, 모든 머신 합산 배지)을 더한다. 하단 탭 바는 만들지 않는다. 누르면 Inbox 화면을 push한다.
- **Inbox 화면:** 머신마다 `bots.inbox_list`를 불러 합친 목록. 행에 머신 이름을 흐리게 붙인다(머신이 하나면 생략). 오프라인 머신은 "연결 안 됨" 행 하나(M1과 같은 방식). AppBar 아래에 [Inbox | 위키] 두 갈래. 위키 갈래는 머신이 둘 이상이면 머신 선택 칩을 둔다(위키는 머신마다 따로다).
- **검토 상세:** 데스크톱과 같은 내용을 한 열로. 행동 줄은 화면 아래 안전 영역 안에 고정한다. PatchView는 가로 스크롤 없이 줄을 접는다(200% 확대 규칙).
- **소스 컨트롤 화면(2026-12-10 수정, 메인 세션 동의):** 편집기 계획 7이 main에 넣은 폰 "변경 사항" 진입점(Chat·터미널 메뉴의 `changesMenuItem`·`openChanges`)과 `ChangesScreen`을 넓힌다. 새 메뉴·화면을 만들지 않는다. `ChangesScreen` 본문을 데스크톱 패널과 같은 소스 컨트롤 내용(`ScmPanel(phone: true)`)으로 바꾸고, 파일을 누르면 계획 7의 `DiffScreen`(한 줄 diff·줄 댓글)을 그대로 연다. `DiffScreen`의 줄 댓글은 보낼 세션(`origin`)이 있어야 하므로 space 묶음 머리 메뉴 진입은 두지 않는다. 커밋 기록·상세는 push 화면으로. push·cherry-pick·revert·checkout·중단은 모두 확인 대화상자를 거친다(실패 조건). PatchView는 폰에서 커밋 상세와 위키 묶음 diff에만 쓴다(작업 트리 밖 내용이라 `DiffScreen`으로 보일 수 없다).
- **푸시 탭:** `PushTap`의 `term`이 숫자면 지금처럼 세션, `d<id>`면 그 머신에서 `bots.inbox_list`로 `decision_id`가 같은 항목을 찾아, `i<id>`면 그 Inbox 항목의 상세를 연다. 머신이 아직 연결되지 않았으면 지금의 `_pendingTap`처럼 연결을 기다린다. 항목이 이미 처리됐으면 Inbox 목록을 연다.
- **Android 공유 받기:** `AndroidManifest.xml`에 `ACTION_SEND`(text/plain, `*/*`) intent-filter를 더하고, Kotlin `MethodChannel`이 공유된 텍스트·URL·파일(content URI를 읽어 12 MB(`MAX_RAW_BYTES`) 이하일 때 base64)을 넘긴다. 앱은 "위키에 넣기" 시트를 연다: 머신 선택(둘 이상이면), 이름, 미리보기 → `wiki.add`(텍스트는 `text`, http(s)로 시작하는 한 줄은 `url`, 파일은 `file`). 크기를 넘으면 "12 MB까지 넣을 수 있어요".

### 7. 푸시(데몬·게이트웨이)

- 게이트웨이 `pushKind`와 `PushKind`에 `inbox`를 더한다(`gateway/push/src/index.ts`, `fcm.ts`). `decision`은 orch-tiers가 더한다. term 정규식은 그대로 둔다.
- 데몬 `push.rs`에 `Kind::Inbox`를 더하고, Inbox 항목이 **새로 생길 때만** 보낸다. 봇 기반 설계가 이미 정한 범위다: 티켓 blocked·사용자에게 넘어옴, 리마인더, 예약 작업 결과(`notify` 설정에 따라 항목이 생길 때), `krill notify`, 그리고 위키 묶음, 봇 메모리(`bot_memory`·`bot_memory_broken`) 등 모든 종류. 지금 데몬은 `DomainEvent::Inbox`를 생성과 갱신 모두에 쓰므로, 생성 경로를 구분하는 방법(생성 전용 이벤트 또는 `inbox::push` 직후 호출)은 빌더가 정한다. 갱신(봇 메모리 제안이 같은 항목에 쌓임, 결정 덧붙이기)과 완료 처리는 보내지 않는다.
- `decision` 항목은 orch-tiers가 `decision` 종류로 이미 보내므로 `inbox` 푸시에서 뺀다(두 번 가지 않게).
- term은 `i<inbox id>`. 디바운스 키는 항목 id별이다.
- 앱 `notificationText`에 `inbox`(“검토할 항목이 있어요” / “Something to review”)와 `decision`(“결정이 필요해요” / “Decision needed”)을 더한다. orch-tiers가 `decision` 문구를 넣었으면 그것을 쓴다.
- 게이트웨이가 모르는 종류를 400으로 거절하므로, 재배포 전의 데몬은 `inbox` 푸시가 실패하고 진단만 남긴다. Inbox 항목과 배지는 그대로다. 계획에서 게이트웨이 배포는 별도 작업으로 두고, 배포 전에 메인 세션을 거쳐 사용자 확인을 받는다.

### 8. 데몬 변경

1. `WireInboxItem.wiki_batch: Option<i64>`(`#[serde(default, skip_serializing_if = "Option::is_none")]`)와 변환(`bots/convert.rs`에서 `ledger::batch_by_inbox`). Inbox 목록이 길어도 항목당 조회 한 번이 되지 않게, 목록에서는 묶음 표와 한 번 조인해 채운다(내 판단).
2. 위 7절 푸시.

그 밖의 RPC는 바꾸지 않는다.

### 9. DESIGN.md 추가 컴포넌트

기존 토큰만 쓴다. 각 컴포넌트에 States와 State applicability 표를 기존 형식대로 적는다.

| 컴포넌트 | 쓰는 곳 | 주요 토큰 |
| --- | --- | --- |
| inbox-button | 사이드바 머리·레일·M1 AppBar의 배지 버튼 | icon-button 토큰, `color.status.blocked` 배지 |
| inbox-row | Inbox 목록 행 | `size.row.list`, `color.text.muted`, status-mark |
| review-header / review-actions | 검토 상세 머리와 아래 고정 행동 줄 | primary-button, `color.border.default` |
| change-row | 위키 변경·봇 메모리 제안·결정 항목 행(포함 체크·선택) | `color.surface.chrome`, `color.editor.diff.*` |
| patch-view | unified 패치 줄 보기 | `color.editor.diff.added`·`removed`, 터미널 글꼴 |
| source-control-panel | 넓힌 side-panel(띠·묶음·메시지 칸·행동 줄) | `size.panel.side`, side-panel 토큰 |
| operation-banner | 진행 중 cherry-pick·revert 띠 | 응답 필요 색·모양 |

쓸 토큰 이름은 계획 단계에서 `DESIGN.md`와 `app/lib/theme/tokens.dart`의 실제 이름으로 맞춘다. 맞는 토큰이 없으면 추가하지 않고 메인 세션에 묻는다.

### 10. 문구

- l10n 키 접두사: `inbox_`, `review_`, `wiki_`, `scm_`, `share_`. 영어·한국어 둘 다.
- 용어: 승인 Approve, 거절 Reject, 빼기 Exclude, 적용 Apply, 스테이지 Stage, 커밋 Commit, 푸시 "올리기 / Push", 소스 컨트롤 Source control. 한국어 git 용어는 화면에서 "스테이지·커밋·푸시·브랜치"를 그대로 쓴다(내 판단: 개발 도구 사용자에게 번역어가 더 낯설다).

## 메모리

- 상주하는 것: 머신 연결마다 Inbox 배지 `int` 하나. 그 밖의 목록·상세·패치·브랜치 목록은 화면이 열려 있을 때만 있고, 닫으면 버린다.
- 데스크톱 Inbox 뷰와 `GitLogTab`은 처음 열 때 만든다. 시작 시 GC 뒤 새 클래스(`InboxView`, `ReviewDetail`, `PatchView`, `SourceControlPanel`, `GitLogTab` 등)의 인스턴스는 0개여야 한다(편집기 계획 4의 시작 메모리 기준과 같은 방식으로 확인).
- 이벤트 구독: 배지용 `inbox` 이벤트 필터 하나만 상주하고, 나머지는 화면 생명주기에 묶는다.
- PatchView는 보이는 줄만 만든다. 패치 문자열은 데몬 응답 예산(diff와 같음)을 넘지 않는다.

## 시험

- Dart 위젯·모델 시험(가짜 `JsonRpc`):
  - 일부 빼기의 `exclude`가 체크 해제한 경로와 같다. 모두 빼면 주 버튼이 꺼진다.
  - 같은 동작을 연결 실패 뒤 다시 보내면 같은 `request_id`, 사용자가 다시 누르면 새 id.
  - 결정: 추천 없는 항목이 남으면 "추천대로"가 꺼지고 번호를 보인다. 부분 답은 남은 수를 보인다.
  - 봇 메모리: 고른 제안만 `decisions`에 들어가고, `broken` 봇은 선택이 꺼진다.
  - 소스 컨트롤: `operation`에 따라 버튼이 git 설계의 허용 표대로 켜지고 꺼진다. `git_job` 이벤트로 커밋 결과 토스트.
  - 푸시 탭: 숫자·`d<id>`·`i<id>` term이 각자 세션·결정 항목·Inbox 항목 상세로 간다.
  - 화면을 닫으면 `rawEvents` 구독이 끊긴다.
- Rust: `wiki_batch` 필드 직렬화 왕복(없으면 생략), 목록·상세에서 묶음 id가 채워짐, `Kind::Inbox` 푸시가 항목 생성 때만 1번.
- 게이트웨이: vitest에 `inbox` 종류 허용 시험.
- 실기: 에뮬레이터·시뮬레이터로 폰 화면과 Android 공유, 푸시 탭(메모리 결정: 실기 시험은 에뮬레이터로).

## 빌더에게 맡기는 것

- 위젯 파일 배치(`app/lib/inbox/`, `app/lib/wiki/`, `app/lib/scm/` 같은 기능별 폴더를 권함), 상태 관리 방식(기존 `ChangeNotifier` 관례).
- 좁은 창에서 Inbox 목록·상세를 한 열로 바꾸는 정확한 폭.
- 커밋 메시지 칸의 여러 줄 처리와 단축키(⌘Enter 커밋은 패널 포커스 안에서만).
- git 오류 코드별 문구의 세부 표현(DESIGN.md Voice 규칙).
- 계획의 작업 순서. 다만 데몬 `wiki_batch` 필드를 첫 작업으로, 게이트웨이 배포를 마지막 별도 작업으로 둔다.

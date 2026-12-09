# krill 컴포넌트 매니페스트 (Phase 6)

> 권위: `system/graph.draft.json` v6 후보 (비권위 후보, 소유자 재승인 대기, projection 바인딩 없음; (iteration 2) v4 → v5 반영, (iteration 3) v5 → v6 반영: 컴포넌트 27개, 토큰 51개). 이 문서는 그래프에 있는 토큰 id와 값만 인용한다. 새 토큰·크기·색·단축키를 만들지 않는다. (iteration 2) 앱 단축키는 터미널 탈출용 하나뿐이다: ⌘⇧P(macOS) / Ctrl+Shift+P(Windows)로 명령 팔레트를 연다(`layout_platforms.rules`). 다른 전역 단축키는 후속 과제라 어느 컴포넌트에도 다른 키 조합을 적지 않는다. 포커스는 `components_states.rules`의 ‘포커스 이동 규칙’(데스크톱·모바일) 두 줄이 정한다. (iteration 3) 데스크톱 구역 순서는 사이드바 → 탭 행 → 오른쪽 패널 → 페인(마지막)이고 구역 진입 위치는 검색 필드 / 활성 탭 / 첫 목록 행(닫혀 있으면 토글) / 포커스 페인의 터미널이다. 모바일 착지는 응답 필요 행 → M2 질문 카드의 명령 블록, 다음이 첫 선택지다.
> 기계 판독본: `components/manifest.json`. 와이어프레임: `wireframes/D1–D3, M1–M5`.

## 읽는 법

- 토큰은 `foundations.tokens`의 id다. "그래프 ref" 밖 토큰은 그래프 규칙/토큰 설명이 근거인 경우만 쓰고 표에 근거를 적었다.
- 포커스 링은 모든 `focus-visible`에서 `color.focus.ring` 2px(components_states.rules). 오류·경고는 `color.feedback.*` + 아이콘 + 문구(foundations.rules). `color.status.blocked`는 응답 필요 전용.
- (iteration 2) 기호는 한 뜻만(components_states.rules): ‘!’는 응답 필요에만, 7px 채운 점 ‘●’는 끝남에만. 오류 = ✕가 든 원, 경고 = 삼각형 아이콘 + 문구.
- `unresolved`는 그래프가 값을 선언하지 않은 항목이다. 임의로 채우지 않았다.
- 터치 대상 최소 48px(`size.touch.min`), 데스크톱 포인터 대상 최소 24px(layout_platforms.rules), 최소 폭 320px·200% 확대 리플로(layout_platforms).

## status-mark

- 목적: 에이전트 상태를 색과 모양으로 함께 표시한다. blocked=‘응답 필요’ 알약 배지(compact에서는 상태 기호 ‘!’ — (iteration 1) 문구의 느낌표 금지 규칙에서 제외되는 유일한 예외), working=12px 스피너, done=7px 채운 점, idle=7px 빈 원(테두리 1.5px). 동작 줄이기 설정이면 스피너는 멈춘 3/4 링으로 바뀐다.
- 해부: 상태 슬롯 14px / 모양 / 색
- 변형: full, compact
- 상호작용: non-interactive: 상태를 보여 주기만 하고 조작은 감싼 행이 맡는다
- 사용 화면: D1, D2, M1, M2, M3
- 키보드·터치: 조작 없음. 감싼 행이 포커스를 받는다.
- 접근성: role=image(상태 글리프), 이름은 상태 단어("응답 필요/작업 중/끝남/대기") — 색만으로 전달하지 않고 모양+문구 병기. 라이브 영역 없음(상태 변화 알림은 toast가 맡음).

| 상태 | 토큰 | 비고 |
|---|---|---|
| blocked | text=color.status.blocked; fill=color.status.blocked-chip; shape=radius.chip | - |
| working | text=color.status.working; motion=motion.spinner.period | - |
| done | text=color.status.done | - |
| idle | text=color.status.idle | (iteration 3) hover·선택 바탕 위에서는 text=color.text.muted(components_states.rules, 4.78:1 이상). 배치 규칙이며 token_refs는 그대로. 그래프 ref 밖(규칙 근거): color.text.muted |
| reduced-motion | text=color.status.working; motion=motion.spinner.period | 스피너 정지, 3/4 링 고정 |
| default (iteration 1) | - | graph v4가 default 상태를 선언. 별도 토큰 없음 |

(iteration 1) D1 레일 space 글리프에도 같은 모양 규칙: blocked='!', done='●', 그 외 글리프 없음. 모양으로 구분하고 읽기 이름은 `{space 이름}, {상태}`.

(iteration 2) 기호 한 뜻 규칙: ‘!’는 응답 필요 전용, ‘●’는 끝남 전용이다. 응답 필요 탭·토스트는 ‘!’(점 아님), 끝남만 ‘●’. 오류(✕가 든 원)·경고(삼각형)·정보(i)는 status-mark가 아니라 피드백 아이콘이다.

## icon-button

- 목적: 사이드바 접기, 새 space, 새 탭, 설정, 페인 분할·확대·닫기 같은 아이콘 버튼. 모든 버튼에 이름(툴팁·접근성 레이블)이 있다.
- 해부: 아이콘 14~15px / 툴팁
- 변형: 없음
- 상호작용: interactive
- 사용 화면: D1, D3, M2, M3, M4
- 키보드·터치: Enter/Space 실행, Tab 이동. 데스크톱 포인터 대상 최소 24px(layout_platforms), 모바일 48px(size.touch.min).
- 접근성: role=button, 모든 버튼에 접근성 이름+툴팁. disabled는 aria-disabled.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | size=size.control; shape=radius.row | unresolved: 아이콘 색 |
| hover | fill=color.overlay.hover | - |
| focus-visible | ring=color.focus.ring | - |
| disabled | text=color.text.dim | 비활성 아이콘은 color.text.dim(장식 전용 설명 근거); 그래프 ref 밖(규칙/토큰 설명 근거): color.text.dim |

not-applicable(그래프 사유):
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다
- error: 실패할 수 있는 원격 동작이 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## space-row

- 목적: space 하나. 활성 행은 선택 바탕과 기본 글자, 나머지는 보조 글자. 펼친 목록에는 상태를 모으지 않고 레일에서만 blocked/done 글리프를 단다.
- 해부: 색칩 9px 또는 글자 마크 18px / 이름 / git 꼬리(repo · branch ↑N ↓N)
- 변형: expanded, rail, worktree
- 상호작용: interactive
- 사용 화면: D1, D2, D3
- 키보드·터치: ↑/↓ 이동, Enter 열기(전역 키 조합은 후속 과제). 포인터 24px 이상.
- (iteration 1) 레일 글리프: blocked='!', done='●', 그 외 없음(롤업 blocked > done). 읽기 이름 `{space 이름}, {상태}`. graph `space-row`는 "레일에서만 blocked/done 글리프"까지만 선언하고 모양 매핑은 `status-mark` 예외에서 파생했다.
- 접근성: role=button 목록 항목, 이름=space 이름+git 꼬리(펼친 사이드바). (iteration 3) 레일 셀의 이름은 `{space 이름}, {상태}` 하나(위 레일 글리프 문장)이며 펼친 행과 레일을 구분해 적는다(예전에는 같은 항목 안에서 두 정의가 갈렸다). 활성 행은 현재 항목 표시(aria-current).

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | text=color.text.muted; fill_active=color.overlay.selected; text_active=color.text.primary; size=size.row.list; shape=radius.row; space=space.row.x | 그래프 ref 밖(규칙/토큰 설명 근거): color.text.primary |
| hover | fill=color.overlay.hover | 그래프 ref 밖(규칙/토큰 설명 근거): color.overlay.hover |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |

not-applicable(그래프 사유):
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다
- error: 실패할 수 있는 원격 동작이 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## agent-row

- 목적: 에이전트 하나. 누르면 그 에이전트의 탭·페인으로 가서 포커스를 준다. idle이면 제목을 보조 글자로 낮춘다.
- 해부: 앱 아이콘 15px / 제목 / 보조(· detail, 원격이면 머신명) / 경과 시간(<1m/Nm/Nh/Nd, hover 시 고정 아이콘) / status-mark
- 변형: expanded, rail, helper-child
- 상호작용: interactive
- 사용 화면: D1
- 키보드·터치: Enter로 그 에이전트의 탭·페인에 포커스(착지 포커스는 그 페인 터미널). 포인터 24px 이상. (iteration 3) 사이드바 구역 안 이동은 ↑/↓다. 대기(idle) 행이 hover·선택 바탕 위에 있으면 status-mark idle을 color.text.muted로 그린다.
- 접근성: role=button, 이름=제목+상태 단어+경과 시간. 상태는 status-mark 이름과 중복되지 않게 한 번만 읽는다.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | text=color.text.muted; fill_active=color.overlay.selected; size=size.row.list; shape=radius.row; space=space.row.x+space.row.gap | - |
| hover | fill=color.overlay.hover | 그래프 ref 밖(규칙/토큰 설명 근거): color.overlay.hover |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |

not-applicable(그래프 사유):
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다
- error: 실패할 수 있는 원격 동작이 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## agent-section-header

- 목적: 고정 → 응답 필요 → 끝남 → 작업 중 → 대기 순 묶음 제목. 상태색 글자(대기는 보조 글자), 대기 묶음은 기본으로 접힌다.
- 해부: 상태 이름 / 개수 / 접기 화살표 / (iteration 1) 다음 응답 필요로 이동 버튼(응답 필요 묶음에만)
- 변형: 없음
- 상호작용: interactive
- 사용 화면: D1, M1
- 키보드·터치: Enter/Space로 접기·펼치기. (iteration 1) 이동 버튼은 접기 화살표와 별도 대상이며 (iteration 3) 사이드바 구역 안 목록 항목이라 ↑/↓로 닿는다(구역 사이만 Tab; 예전 ‘Tab 순서에서 묶음 제목 다음’은 규칙과 달라 삭제). 맨 위 응답 필요 에이전트의 페인으로 포커스를 옮긴다(단축키 대신 보이는 경로). 버튼은 `icon-button` 계약(size.control, color.overlay.hover, color.focus.ring)을 따른다. (iteration 2) 포커스는 사이드바 구역 안에서 ↑/↓로 닿는다(포커스 이동 규칙, 구역 사이만 Tab).
- 접근성: role=button, aria-expanded, 이름=상태 이름+개수. (iteration 1) 이동 버튼 role=button, 이름 (iteration 2) "응답 필요 에이전트로 이동"(`d1.agents.goto_blocked`).

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | text=color.status.blocked+color.status.done+color.status.working+color.text.muted | 응답 필요=blocked, 끝남=done, 작업 중=working, 대기=text.muted |
| hover | fill=color.overlay.hover | 그래프 ref 밖(규칙/토큰 설명 근거): color.overlay.hover |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |

not-applicable(그래프 사유):
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다
- error: 실패할 수 있는 원격 동작이 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## machine-switcher

- 목적: 사이드바 푸터 왼쪽. 머신 목록·머신 추가·관리 메뉴를 연다. 연결이 끊긴 머신은 오류 상태로 표시한다.
- 해부: 머신 아이콘 / 이름(‘이 컴퓨터’) / 펼침 화살표
- 변형: 없음
- 상호작용: interactive
- 사용 화면: D1
- 키보드·터치: Enter/Space로 메뉴 열기.
- 접근성: role=button(메뉴 열기), 이름=머신 이름, 오류 시 "연결 끊김" 문구 포함.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | text=color.text.muted; size=size.control | - |
| hover | fill=color.overlay.hover | - |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| error | text=color.feedback.error | ✕가 든 원(iteration 2)+문구 동반. (iteration 3) chrome 위 `color.feedback.error` 대비 쌍은 contrast_pairs에 선언돼 있다(7.40:1); 그래프 ref 밖(규칙/토큰 설명 근거): color.feedback.error |

not-applicable(그래프 사유):
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## tab

- 목적: 탭 행의 탭. 활성 탭은 시트와 같은 색으로 이어진다. 더블클릭은 이름 바꾸기, 드래그는 순서 변경.
- 해부: 아이콘 14px / 이름(최대 170px) / status-mark(6px 점·스피너) / 닫기(활성 탭만)
- 변형: 없음
- 상호작용: interactive
- 사용 화면: D1
- 키보드·터치: Enter 선택, 더블클릭 이름 바꾸기, 드래그 순서 변경(키보드 대체는 열린 질문). (iteration 3) 탭 행 구역의 진입 위치는 활성 탭이고 구역 안 이동 키는 규칙에 없다(D1 Q18).
- 접근성: role=tab(탭 행은 tablist), 선택 상태 aria-selected, 이름=탭 이름. 닫기 버튼은 별도 이름.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | fill_active=color.surface.sheet; text=color.text.muted; size=size.tab; shape=radius.tab | - |
| hover | fill=color.overlay.hover | - |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |

not-applicable(그래프 사유):
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다
- error: 실패할 수 있는 원격 동작이 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## panel-toggle

- 목적: 탭 행 오른쪽 ‘파일’/‘변경 사항’ 토글. 켜지면(success) 선택 바탕. 폭이 좁으면 아이콘만.
- 해부: 아이콘 14px / 라벨
- 변형: 없음
- 상호작용: interactive
- 사용 화면: D1, D3
- 키보드·터치: Enter/Space로 켜고 끔. (iteration 3) 패널이 닫혀 있으면 ‘패널로’의 진입 위치다. 조작 전후 포커스는 v6 규칙에 문구가 없다(D1 Q21).
- 접근성: role=button, aria-pressed. 폭이 좁아 아이콘만 남아도 이름 유지.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | text=color.text.muted; size=size.control; shape=radius.row | 그래프 ref 밖(규칙/토큰 설명 근거): color.text.muted |
| hover | fill=color.overlay.hover | 그래프 ref 밖(규칙/토큰 설명 근거): color.overlay.hover |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| success | fill=color.overlay.selected; text=color.text.primary | 켜짐; 그래프 ref 밖(규칙/토큰 설명 근거): color.text.primary |

not-applicable(그래프 사유):
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다
- error: 실패할 수 있는 원격 동작이 없다

## pane

- 목적: 터미널 하나. 포커스 페인은 accent 1px 테두리, 나머지는 15% 흐림. 간격을 켜면 반지름 11px 카드가 된다.
- 해부: 페인 헤더 32px(아이콘 · 이름 · ~/cwd · branch · status-mark) / 터미널 본문 / hover 시 분할·확대·닫기
- 변형: 없음
- 상호작용: non-interactive: 조작은 터미널 입력과 안의 icon-button이 맡는다
- 사용 화면: D1
- 키보드·터치: 조작은 터미널 입력과 안의 icon-button이 맡는다. (iteration 3) 페인 구역은 순서의 마지막이며 진입 위치는 포커스 페인의 터미널이다. 터미널 안에서는 Tab이 프로그램으로 가므로 다른 구역으로는 ⌘⇧P / Ctrl+Shift+P 팔레트의 ‘사이드바로’·‘탭 행으로’·‘패널로’로 나간다.
- 접근성: role=group, 이름=에이전트 이름+cwd. 포커스 여부는 테두리 외 접근성 이름/속성으로도 전달.

| 상태 | 토큰 | 비고 |
|---|---|---|
| focused | border=color.accent.base; fill=color.surface.sheet; shape=radius.sheet | - |
| unfocused | fill=color.surface.sheet | unresolved: 15% 흐림 값 토큰 |
| zoomed | fill=color.surface.sheet | unresolved: 확대 상태 고유 표시 |
| card-gaps | fill=color.surface.sheet; shape=radius.sheet; space=space.pane.gap | - |

## phone-size-strip

- 목적: 페인 위쪽 띠. phone-driving: ‘폰이 조작 중이에요 · 데스크톱 입력은 멈췄어요’ + 되찾기. phone-sized: ‘폰 크기로 맞춰져 있어요’ + 데스크톱 크기로 / 이 컴퓨터 전부 데스크톱 크기로(이 컴퓨터에서 폰 크기로 남은 페인 전부), 접을 수 없다. 복원하면 띠가 사라진다(success). (iteration 3) graph v6 문구.
- 해부: 휴대폰 아이콘 / 제목 / 설명 / 버튼(되찾기/복원) / 모두 버튼 ((iteration 3) 둘째 버튼 라벨 = ‘이 컴퓨터 전부 데스크톱 크기로’; 범위 문장 ‘이 컴퓨터에서 폰 크기로 남은 페인 전부’는 설명 자리이며 툴팁·읽기 설명으로 그렸다)
- 변형: phone-driving, phone-sized
- 상호작용: interactive
- 사용 화면: D1
- 키보드·터치: Enter/Space 실행. 접을 수 없다. (iteration 3) 버튼 문구: 되찾기(`d1.strip.take_back`) / 데스크톱 크기로(`d1.strip.restore`) / 이 컴퓨터 전부 데스크톱 크기로(`d1.strip.restore_all`). `d1.strip.restore_all`의 현재 ko 값은 아직 ‘모두 데스크톱 크기로’라 Phase 7이 갱신해야 한다(범위 문장 키도 없음). ‘모두’의 범위는 이 컴퓨터의 폰 크기 페인 전부로 정해졌다. 띠가 사라지면 포커스는 같은 페인 터미널로 간다(포커스 이동 규칙). 띠 버튼에 키로 닿는 길은 규칙에 없다(페인 구역 진입 위치가 터미널이라 Tab 순서로는 닿지 않음, D1 Q18) — 예전 ‘Tab으로 버튼 이동’은 확정이 아니었다.
- 접근성: role=region(또는 status), 이름=띠 제목. 상태 전환(폰 조작 중 → 폰 크기)은 polite 라이브 영역 후보 — 그래프에 선언은 없어 열린 질문.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | fill=color.surface.raised; border=color.border.default; size=size.row.menu; accent=color.accent.base | unresolved: accent.base를 쓰는 요소(그래프는 ref만 선언), 글자 색 |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| loading | - | unresolved: 진행 표시 방식과 토큰 |
| success | - | 띠가 사라진다 |

not-applicable(그래프 사유):
- hover: 띠 자체는 hover 반응이 없고 안의 버튼이 icon-button 규칙을 따른다
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- error: 실패할 수 있는 원격 동작이 없다

## reconnect-badge

- 목적: 데몬 연결이 끊긴 동안 각 터미널 오른쪽 아래에 뜬다. 레이아웃은 그대로 둔다.
- 해부: 글자 ‘재연결 중…’
- 변형: 없음
- 상호작용: non-interactive: 자동 재연결 상태를 알리기만 한다
- 사용 화면: D1, D3, M3
- 키보드·터치: 조작 없음.
- 접근성: role=status, polite 라이브. 레이아웃 변화 없음.

| 상태 | 토큰 | 비고 |
|---|---|---|
| visible | fill=color.surface.raised; text=color.text.muted | - |

## toast

- 목적: 오른쪽 아래 16px 안쪽에 8px 간격으로 쌓인다. blocked 알림은 status-mark 응답 필요 모양(‘!’, 점이 아님)을 쓰고 누르면 그 에이전트로 간다(이동 뒤 포커스는 그 페인 터미널). 오류·경고 8초, 나머지 5초. (iteration 3) hover = 바탕 그대로 + 테두리 `color.border.control`.
- 해부: (iteration 2, graph) status-mark(응답 필요) 또는 피드백 아이콘(오류 ✕원 · 경고 삼각형 · 정보 i) / 제목 / 본문 / 닫기
- 변형: (iteration 2) info, blocked, warning, error, success
- 상호작용: interactive
- 사용 화면: D1
- 키보드·터치: 포인터로 누르면 이동, 닫기 버튼. 오류·경고 8초, 나머지 5초(motion.toast.duration 설명). (iteration 3) 토스트로 키보드가 닿는 길은 포커스 이동 규칙에 없다(예전 ‘Tab으로 포커스’는 후보였다, D1 Q14).
- 접근성: 일반 role=status(polite), 오류·경고는 role=alert 후보(그래프에 선언은 없음). 자동 사라짐 전에 포커스/hover 시 정지 여부는 열린 질문.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | fill=color.surface.popover; border=color.border.default; size=size.toast; motion=motion.toast.duration; text=color.text.primary+color.text.muted | 그래프 ref 밖(규칙/토큰 설명 근거): color.text.primary, color.text.muted. (iteration 3) 현재 카피: 제목 `d1.toast.blocked_title` ‘응답 필요 · {agent}’. (iteration 2) blocked 변형은 popover 위라 color.status.blocked-chip 바탕 없이 상태색 ‘!’+글자 |
| hover | border=color.border.control | (iteration 3) 바탕은 그대로(color.surface.popover), 테두리만 color.border.control. color.border.control은 이제 toast token_refs에 있다(graph v6). 예전 hover fill=color.overlay.hover는 popover 위 합성 시 보조 글자 4.44:1이라 삭제(a11y iter2 C4). border.control vs popover 3.44:1 선언, muted vs popover 5.25:1 유지 |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| error | text=color.feedback.error+color.feedback.warning; motion=motion.toast.duration | (iteration 2) 오류 = ✕가 든 원 + color.feedback.error, 경고 변형 = 삼각형 + color.feedback.warning, 정보 = i. 문구 동반, 오류·경고 8초 |
| success | - | unresolved: 성공 아이콘·색(성공 색 토큰 없음). ‘●’는 끝남 전용이라 대신 쓰지 않는다 |

not-applicable(그래프 사유):
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다

## command-palette

- 목적: 모든 동작을 퍼지 검색한다. 터미널 포커스에서는 유일한 앱 단축키 ⌘⇧P(macOS) / Ctrl+Shift+P(Windows)로 열린다. ↑/↓ 이동, Enter 실행, Esc 닫기(연 곳으로 포커스 복귀). 결과가 없으면 오류가 아닌 빈 결과 문구((iteration 3) 예전 ‘error 상태 문구’는 graph v5 not-applicable과 달라 정정). (iteration 3) 열 때 선택은 첫 고정 명령 ‘이동…’에서 시작한다.
- 해부: (iteration 3, graph v6) 입력 36px(아이콘 · 입력 · 닫기) / 그룹 제목 / 행 32px(이름 · 그룹) / 맨 위 고정 명령(‘이동…’ · ‘사이드바로’ · ‘탭 행으로’ · ‘패널로’)
- (iteration 2) 입력 줄 오른쪽은 Esc 키 이름 칩이 아니라 닫기 컨트롤(×, 이름 `common.close`)이다. 행에는 단축키 열이 없다. (iteration 3) 맨 위 고정 명령 넷 ‘이동…’(`d2.cmd.goto`) · ‘사이드바로’(`d2.cmd.goto_sidebar`) · ‘탭 행으로’(`d2.cmd.goto_tabbar`) · ‘패널로’(키 없음)는 입력 아래·‘최근’ 위에 고정되며, 열 때 선택은 ‘이동…’에서 시작한다(Enter → Go to 피커). 뒤 셋을 실행하면 포커스가 그 구역의 진입 위치로 간다: 검색 필드 / 활성 탭 / 첫 목록 행(닫혀 있으면 토글). 예전 제안 키 `d2.cmd.to_sidebar` / `to_tabs`는 폐기(실제 키가 있음). ‘패널로’ 키는 Phase 7. 검색 중에도 남는지·검색 중 첫 선택 행은 unresolved.
- 변형: 없음
- 상호작용: interactive
- 사용 화면: D2
- 키보드·터치: ↑/↓ 이동, Enter 실행, Esc 닫기(팝오버 안 키). (iteration 2) 여는 길: 터미널에서 ⌘⇧P / Ctrl+Shift+P, 그 밖에는 보이는 UI(사이드바 검색 필드 "검색 또는 실행", 레일에서는 아이콘 버튼). 다른 전역 키 없음.
- 접근성: role=dialog 안의 combobox+listbox, 이름="명령 팔레트". 결과 없음은 role=status 문구.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | fill=color.surface.popover; size=size.palette+size.row.menu; shape=radius.tab; border=color.accent.base | - |
| focus-visible | ring=color.focus.ring; border=color.accent.base | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |

not-applicable(그래프 사유):
- hover: 목록 행 hover는 선택 이동과 같아 별도 상태로 두지 않는다
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## goto-picker

- 목적: 탭·space·에이전트로 이동한다. 응답 필요 항목이 맨 위.
- 해부: 제목 ‘이동…’ / 입력 / space 머리글(글자 마크) / 행(status-mark · 이름 · 응답 필요/끝남 · 에이전트 이름)
- 변형: 없음
- 상호작용: interactive
- 사용 화면: D2
- 키보드·터치: ↑/↓ 이동, Enter 이동, Esc 닫기. (iteration 1) 여는 길: 팔레트 명령 "이동…" 또는 사이드바 상단 `icon-button` "이동…". 전용 전역 키 없음. (iteration 2) 제목 줄 오른쪽은 Esc 칩이 아니라 닫기 `×`. 행의 응답 필요는 ‘!’, 끝남만 ‘●’.
- 접근성: role=dialog 안의 combobox+listbox, 이름="이동". 응답 필요 항목은 색 외에 문구로 구분.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | fill=color.surface.popover; size=size.palette+size.row.menu; text=color.status.blocked | status.blocked는 응답 필요 라벨에만 |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| error | text=color.feedback.error | 결과 없음 문구, 아이콘 동반; 그래프 ref 밖(규칙/토큰 설명 근거): color.feedback.error |

not-applicable(그래프 사유):
- hover: 목록 행 hover는 선택 이동과 같아 별도 상태로 두지 않는다
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## side-panel

- 목적: D1 오른쪽 Files·Changes 패널. 기본 닫힘, space마다 열림 기억. 빈 상태: 변경 없음 / 폴더 없음(error).
- 해부: 패널 머리(파일/변경 사항) / 목록(트리 또는 변경 파일: 상태 글자 · 경로 · +/−) / 크기 조절 손잡이
- 변형: 없음
- 상호작용: interactive
- 사용 화면: D3
- 키보드·터치: (iteration 3) 오른쪽 패널 구역(순서 3, 페인 앞)의 진입 위치는 첫 목록 행(닫혀 있으면 토글)이고 안 목록은 ↑/↓다. 터미널에서는 팔레트 ‘패널로’로 온다. 패널에서 Tab 한 번이면 다음 구역인 페인(포커스 페인 터미널)이다. 크기 조절·닫기 버튼에 닿는 키와 토글 조작 전후 포커스는 규칙에 문구가 없다(D3 Q13). 예전 ‘Tab으로 목록 진입’은 정정.
- 접근성: role=complementary, 이름=패널 머리(파일/변경 사항). 로딩·오류는 role=status.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | fill=color.surface.chrome; border=color.border.default; text=color.text.muted; size=size.panel.side | - |
| hover | fill=color.overlay.hover | 그래프 ref 밖(규칙/토큰 설명 근거): color.overlay.hover |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| loading | - | unresolved: 로딩 표시·skeleton |
| error | text=color.feedback.error | 폴더 없음, ✕가 든 원(iteration 2)+문구. (iteration 3) chrome 위 `color.feedback.error` 쌍은 선언돼 있다(7.40:1); 그래프 ref 밖(규칙/토큰 설명 근거): color.feedback.error |

not-applicable(그래프 사유):
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## mobile-session-row

- 목적: M1 세션 행. 누르면 Chat UI로 간다((iteration 3) 착지 포커스는 모바일 포커스 이동 규칙을 따른다: 화면 제목, 응답 필요 행에서는 질문 카드의 명령 블록 다음 첫 선택지. 답장 칸에는 포커스가 가지 않는다 — 예전 ‘답장 칸에 포커스’ 문장은 규칙과 충돌해 삭제). 오른쪽 밀기 고정·읽음, 왼쪽 밀기 Esc 보내기(blocked·working만). 오프라인 머신 행은 disabled. (iteration 1) 데스크톱 터미널이 폰 크기로 남아 있으면 ‘데스크톱이 폰 크기’ 표시와 ‘데스크톱 크기로’ 동작을 보여 주고, 복원 중은 loading, 실패는 error.
- 해부: status-mark / 제목(안 봤으면 굵게) / 경과 시간 / 보조 한 줄(space · 머신 · 미리보기) / (iteration 1) 데스크톱 폰 크기 표시(아이콘+문구) / (iteration 1) 데스크톱 크기로 동작(길게 누르기 메뉴·스크린 리더 동작) / 밀기 동작
- 변형: 없음
- 상호작용: interactive
- 사용 화면: M1
- 키보드·터치: 탭하면 M2. 밀기(고정·읽음/Esc 보내기)는 접근성 대체 동작 필요 — 액션 시트는 그래프에 없음. 터치 48px 이상(size.touch.min), 행 높이 64px(size.mobile.row).
- 접근성: role=button, 이름=제목+상태+경과 시간+보조 줄. 안 봤으면 굵게에 더해 "안 읽음" 문구 필요 여부는 열린 질문. 오프라인 행은 disabled.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | text=color.text.muted; size=size.mobile.row+size.touch.min; space=space.mobile.edge | (iteration 3) 눌림(overlay.selected) 바탕 위의 대기(idle) 마크는 color.text.muted(규칙; 이미 token_refs에 있음) |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| disabled | - | unresolved: 오프라인 행 글자·채움 토큰 |
| loading (iteration 1) | text=color.text.muted | 데스크톱 크기로 복원 요청 중. 표시 줄이 ‘되돌리는 중…’, 중복 실행 막힘, 행 탭은 유지. 진행 표시 모양 unresolved |
| error (iteration 1) | text=color.feedback.error | 복원 실패. 아이콘+문구. 그래프 ref 밖(semantics 근거): color.feedback.error. blocked 색 재사용 금지 |

(iteration 2) 복원 실패(error) 아이콘은 ✕가 든 원(!·삼각형 아님), 오프라인 행은 삼각형. (iteration 1) 데몬 API 요구: 세션별 size-owner 상태 + 복원 RPC. 오프라인 행(disabled)에는 표시·동작을 그리지 않는다(unresolved). 접근성: 읽기 이름 끝에 ‘데스크톱이 폰 크기’, 커스텀 동작 목록에 ‘데스크톱 크기로’(표시 있는 행만).

not-applicable(그래프 사유):
- hover: 터치 전용 화면이라 마우스 올림이 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## connection-line

- 목적: 모바일 상단·컴포저 위 한 줄. Connected는 숨기고, 짧게 회복되는 끊김은 표시하지 않는다.
- 해부: 아이콘 / 상태 문구 / 재연결 버튼(있을 때)
- 변형: 없음
- 상호작용: non-interactive: 상태 알림이며 재연결 버튼은 icon-button 규칙을 따른다
- 사용 화면: M1, M2, M3
- 키보드·터치: 재연결 버튼은 icon-button 규칙(48px).
- 접근성: role=status, polite. 연결됨·짧은 끊김은 숨김.

| 상태 | 토큰 | 비고 |
|---|---|---|
| connecting | fill=color.surface.raised; text=color.text.muted | - |
| disconnected | fill=color.surface.raised; text=color.feedback.warning | 삼각형 아이콘(iteration 2)+문구 |
| reconnecting | fill=color.surface.raised; text=color.feedback.warning | 삼각형 아이콘(iteration 2)+문구 |

## chat-message

- 목적: 사용자 메시지만 말풍선, 에이전트 답은 말풍선 없는 본문.
- 해부: 사용자 말풍선(최대 88%) / 에이전트 본문 / 도구·이벤트 한 줄(접힘) / 턴 상태 줄
- 변형: 없음
- 상호작용: non-interactive: 읽기 전용 대화 기록
- 사용 화면: M2
- 키보드·터치: 조작 없음, 접힌 이벤트 줄 펼침은 그래프에 선언 없음.
- 접근성: 메시지 목록 role=log, 화자(나/에이전트) 이름 병기.

| 상태 | 토큰 | 비고 |
|---|---|---|
| user | fill=color.surface.raised; text=color.text.primary; shape=radius.mobile.surface | - |
| agent | text=color.text.primary | 말풍선 없음 |
| event | text=color.text.muted | - |
| turn-status | text=color.text.muted | - |

## prompt-card

- 목적: blocked 에이전트의 질문·권한 요청을 하단에 띄운다. (iteration 2) 승인 대상 명령을 카드 안 명령 블록에 그대로 보여 주고, ‘항상 허용’은 ‘예’와 떨어뜨려 마지막 선택지로 둔다. wow 착지점: 목록에서 들어오면 이 카드가 열리고 (iteration 3) 명령 블록에 포커스(화면 리더가 명령을 먼저 읽음), 다음이 첫 선택지, 키보드는 답장 칸을 누를 때만 올라온다.
- 해부: (iteration 2, graph) ‘{에이전트}가 물어요’ 제목 / 질문·요청 / 요청 명령 블록(터미널 글꼴, 카드 안에 그대로, 길면 줄바꿈) / 선택지 행 / 나중에 · 멈추기 · 터미널에서 답하기
- 변형: 없음
- 상호작용: interactive
- 사용 화면: M1, M2
- 키보드·터치: 선택지 행·하단 버튼 각 48px 이상. (iteration 3) 착지 포커스는 요청 명령 블록, 다음이 첫 선택지(모바일 포커스 이동 규칙·`prompt-card` semantics; iteration 2의 ‘첫 선택지에 포커스’를 대체). 키보드는 자동으로 올리지 않고 답장 칸에는 포커스가 가지 않는다. 선택지 순서: 예 → 아니요 → 구분 → 이 명령은 항상 허용(`m2.card.opt_always`).
- 접근성: role=group/dialog 비모달, 이름="{에이전트}가 물어요". 오류는 role=alert 후보.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | fill=color.surface.popover; shape=radius.mobile.surface; size=size.touch.min; accent=color.status.blocked; inset_fill=color.surface.sheet; inset_text=color.text.terminal | (iteration 2) 명령 블록: sheet 바탕 + 터미널 글자(sheet 위 11.87:1 선언). 말줄임 없음, 최대 높이 unresolved |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| loading | - | unresolved: 진행 표시 방식과 토큰 |
| error | text=color.feedback.error | ✕가 든 원(iteration 2) + 문구 + 다시 시도; 그래프 ref 밖(규칙/토큰 설명 근거): color.feedback.error |
| success | - | unresolved: 성공 표시(와이어프레임: 카드 닫힘, 별도 표시 없음) |

not-applicable(그래프 사유):
- hover: 터치 전용 화면이라 마우스 올림이 없다
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다

## composer

- 목적: M2 답장 칸. 연결이 끊기면 입력은 받고 보내기는 대기열에 넣는다. 전송 실패는 error.
- 해부: 입력칸 / 보내기 버튼
- 변형: 없음
- 상호작용: interactive
- 사용 화면: M1, M2
- 키보드·터치: 보내기 버튼 48px 이상, 입력칸 높이 최소 48px.
- 접근성: 입력칸 role=textbox(multiline), 이름="답장"((iteration 3) 이 이름은 `copy/strings.json`에 키가 없다 — `m2.composer.placeholder` "답장 입력…"만 있음, Phase 7). 오류는 입력칸 옆 아이콘+문구로 aria-describedby 연결.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | border=color.border.control; shape=radius.mobile.surface; size=size.touch.min | - |
| focus-visible | ring=color.focus.ring; border=color.border.control | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| disabled | border=color.border.control | unresolved: 비활성 글자·채움 |
| loading | - | unresolved: 보내는 중 표시 |
| error | text=color.feedback.error; border=color.border.control | ✕가 든 원(iteration 2)+문구, 입력 내용 보존 |

not-applicable(그래프 사유):
- hover: 터치 전용 화면이라 마우스 올림이 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## terminal-key-bar

- 목적: M3 하단 키 바. ctrl/alt는 한 번 누르면 다음 키에만, 두 번이면 고정(success 표시).
- 해부: esc / ctrl(sticky) / alt(sticky) / tab / 방향키 / 붙여넣기 / 고정: 작성 · 키보드 · Enter
- 변형: 없음
- 상호작용: interactive
- 사용 화면: M3
- 키보드·터치: 각 키 48px 이상. ctrl/alt는 한 번=다음 키만, 두 번=고정.
- 접근성: 각 키 role=button, 고정 키 aria-pressed. 키 이름은 글자 라벨.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | fill=color.surface.chrome; size=size.touch.min | - |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| success | fill=color.overlay.selected | ctrl/alt 고정 표시 |

not-applicable(그래프 사유):
- hover: 터치 전용 화면이라 마우스 올림이 없다
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다
- error: 실패할 수 있는 원격 동작이 없다

## size-chip

- 목적: M3 헤더 칩. 누르면 이 세션의 떠날 때 정책 시트를 연다.
- 해부: 휴대폰 아이콘 / ‘폰 크기 · 떠나면 5분 뒤 복원’
- 변형: 없음
- 상호작용: interactive
- 사용 화면: M3
- 키보드·터치: 탭하면 정책 시트. 48px 이상.
- 접근성: role=button, 이름="폰 크기, 떠나면 N분 뒤 복원" 형태.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | fill=color.surface.raised; shape=radius.row; size=size.touch.min | - |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| loading | - | unresolved: 적용 중 표시 |

not-applicable(그래프 사유):
- hover: 터치 전용 화면이라 마우스 올림이 없다
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- error: 실패할 수 있는 원격 동작이 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## choice-sheet

- 목적: 떠날 때 정책 선택. M3에서는 이 세션만, M4에서는 컴퓨터별 기본값((iteration 1) 처음 값은 5분 뒤 복원). 각 선택지 아래에 데스크톱에서 일어나는 결과를 한 줄로 적는다: 폰 크기 유지 = 데스크톱은 좁은 채로 남고 복원할 때까지 복원 띠가 뜬다 / N분 뒤 복원 = 떠난 N분 뒤 데스크톱이 원래 크기로 돌아간다(문구는 Phase 7).
- 해부: 제목 / 라디오 행(폰 크기 유지 / 1·5·30분 뒤 복원) / (iteration 1) 선택지마다 데스크톱 결과 한 줄 / 설명
- (iteration 2) 문구 키: 설명 `policy.explain`, 결과 한 줄 `policy.keep_desc` / `policy.after_desc`, 5분 뒤 복원 행의 ‘기본’ 태그 `policy.default_tag`. `policy.hint`(CLI 재그림)는 그리지 않았다((iteration 3) strings.json에도 키가 없다). 시트를 닫으면 연 컨트롤로 포커스가 돌아간다(모바일 포커스 이동 규칙).
- 변형: session, default-setting
- 상호작용: interactive
- 사용 화면: M2, M3, M4
- 키보드·터치: 라디오 행 48px 이상, 시스템 뒤로 가기로 닫힘.
- 접근성: role=dialog, 라디오 그룹 role=radiogroup, 선택 aria-checked. 경계 색만이 아니라 선택 표시(accent)도 병기.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | fill=color.surface.popover; shape=radius.mobile.surface; size=size.touch.min; border=color.border.control | 라디오 경계=border.control |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| success | accent=color.accent.base | 선택된 라디오. (iteration 1) 새 컴퓨터는 5분 뒤 복원이 미리 선택됨 |

not-applicable(그래프 사유):
- hover: 터치 전용 화면이라 마우스 올림이 없다
- disabled: 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다
- error: 실패할 수 있는 원격 동작이 없다

## compose-sheet

- 목적: M3 작성 상자. 쓴 내용을 한 번에 붙여넣고 Enter를 보낸다. 비어 있으면 보내기 disabled.
- 해부: 여러 줄 입력 / 붙여넣고 Enter 버튼
- 변형: 없음
- 상호작용: interactive
- 사용 화면: M3
- 키보드·터치: 여러 줄 입력, 붙여넣고 Enter 버튼 48px 이상. 비면 disabled.
- 접근성: 입력 role=textbox(multiline), 버튼 role=button, 비활성은 aria-disabled.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | fill=color.surface.popover; border=color.border.control; size=size.touch.min | - |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| disabled | - | unresolved: 보내기 비활성 글자·채움 |

not-applicable(그래프 사유):
- hover: 터치 전용 화면이라 마우스 올림이 없다
- loading: 즉시 반응하는 로컬 동작이라 로딩 상태가 없다
- error: 실패할 수 있는 원격 동작이 없다
- success: 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다

## primary-button

- 목적: 한 화면의 주 동작(예: 컴퓨터 연결, 복원). 로딩 중에는 라벨 폭을 유지하고 중복 실행을 막는다.
- 해부: 라벨 / 진행 표시
- 변형: 없음
- 상호작용: interactive
- 사용 화면: M3, M5
- 키보드·터치: Enter/Space, 터치 48px 이상. 로딩 중 중복 실행 막음.
- 접근성: role=button, 로딩 중 aria-busy, 오류는 아이콘+문구가 버튼 주변에 role=alert 후보.

| 상태 | 토큰 | 비고 |
|---|---|---|
| default | fill=color.accent.base; text=color.accent.foreground; size=size.touch.min; shape=radius.row | - |
| hover | - | unresolved: hover 채움 토큰 |
| focus-visible | ring=color.focus.ring | 그래프 ref 밖(규칙/토큰 설명 근거): color.focus.ring |
| disabled | - | unresolved: 비활성 채움·글자 |
| loading | fill=color.accent.base; text=color.accent.foreground | 라벨 폭 유지, 중복 실행 막음; unresolved: 진행 표시 토큰 |
| error | text=color.feedback.error | ✕가 든 원(iteration 2)+문구 |
| success | - | unresolved: 성공 표시 |

## first-connection

- 목적: M5 첫 연결 화면의 틀. 연결 방법은 전송 방식이 정해진 뒤 채운다.
- 해부: 로고 마크 / ‘krill’ 글자 / 한 줄 설명 / 연결 방법 자리 / primary-button
- 변형: 없음
- 상호작용: non-interactive: 구성 틀이며 조작은 primary-button이 맡는다
- 사용 화면: M5
- 키보드·터치: 조작은 primary-button이 맡는다.
- 접근성: 화면 제목 role=heading, 연결 중·실패는 role=status/alert 후보.

| 상태 | 토큰 | 비고 |
|---|---|---|
| first-run | accent=color.brand.coral; space=space.mobile.edge | coral은 로고 마크 전용 |
| connecting | space=space.mobile.edge | 하위 primary-button loading |
| failed | text=color.feedback.error; space=space.mobile.edge | ✕가 든 원(iteration 2)+문구, 하위 primary-button error; 그래프 ref 밖(규칙/토큰 설명 근거): color.feedback.error |

## 와이어프레임 열린 질문 중 그래프가 답한 것

| 질문 | 답 | 근거 |
|---|---|---|
| M2 Q7 오류·경고 색 없음, 입력칸 테두리 1.53:1 | 오류=`color.feedback.error`, 경고·연결 끊김=`color.feedback.warning`, 항상 아이콘+문구 동반. composer·compose-sheet·choice-sheet 경계=`color.border.control`(sheet/popover/raised 위 3:1 이상). `color.border.input`은 장식 구분선만. | foundations.rules, contrast_pairs |
| M2 Q7 / M1 ④ 연결 끊김 표시 | connection-line disconnected·reconnecting=`color.feedback.warning`+`color.surface.raised` 바탕(대비 쌍 있음) | components_states |
| M2 prompt-card error, composer error(전송 실패 배너) | `color.feedback.error`+아이콘+문구. blocked 색 재사용 금지 확인 | foundations.rules |
| M3 Q10, M5 Q8 오류 색 | `color.feedback.error` (primary-button error, first-connection failed) | token 설명 |
| D2 Q9 popover 위 text 대비 쌍 | `text.primary`/`text.muted` vs `surface.popover` 쌍이 contrast_pairs에 추가됨 | contrast_pairs |
| 선택지 라디오 경계 대비 | `color.border.control` vs popover 3:1 쌍 있음 | contrast_pairs |
| 비활성 아이콘 색 | `color.text.dim`(장식·비활성 아이콘 전용, 정보 글자 금지) | token 설명 |
| 토스트 오류·경고 시간 | 8000ms(`motion.toast.duration` 설명) | token 설명 |
| M2 Q3 일부 | ⋯ 메뉴/액션 시트 컴포넌트는 그래프에 여전히 없음(해결 아님, 아래 참조) | - |

## 열린 질문 (그래프가 답하지 않음)

값·토큰·컴포넌트를 만들지 않았다. 마스터가 그래프 단계에서 결정해야 한다.

### 그래프 확장이 필요한 것 (신규 토큰·컴포넌트)
1. 액션 시트/⋯ 메뉴/길게 누르기 메뉴 컴포넌트, 밀기 액션(색·아이콘), Esc 보내기 확인·실행 취소 스낵바 (M1 Q5·Q6, M2 Q3, M3 Q3).
2. 비활성 텍스트·채움 토큰(mobile-session-row 오프라인 행, composer, compose-sheet, primary-button disabled). `color.text.dim`은 정보 글자에 금지라 재사용하지 않았다.
3. primary-button hover 채움, success 표시, loading 진행 표시 토큰. phone-size-strip·side-panel·size-chip·composer·prompt-card loading 표시와 skeleton.
4. 성공 색(`color.feedback.success` 없음): toast success, prompt-card success, primary-button success.
5. 비포커스 페인 흐림 15%, 포커스 테두리 1px, 레일 셀·접기 버튼·Windows 캡션 hover, 토스트 반지름 8·그림자 lg (D1 Q2·Q3·Q7·Q12).
6. 글자 역할: 12px·12.8px·11px·15px 등 `typography_assets.roles`에 없는 크기(D1 Q8, D2 Q3, D3 Q2), 모바일 제목 역할(M1 Q2). 한글 글꼴 `hangul-ui`, 아이콘 세트 `ui-icons` unresolved.
7. space 6색 글자 마크 색(D2 Q5), 변경 상태 글자 M/A/D·+/− 색(D3 Q6), 팝오버 안쪽 여백·행 좌우·그룹 제목 높이(D2 Q2), 트리 들여쓰기 12(D3 Q2).
8. 고정 묶음 제목색(M1 Q6), 모바일 헤더 높이·배경(sheet vs chrome)(M1 Q2, M2 Q2, M4 Q3), 팝오버 뒤 스크림(D2 Q10).
9. 대비 쌍 누락: (iteration 3 정정) `feedback.error` vs chrome은 선언됐다(7.40:1). 남은 것: `feedback.error` vs raised(계산 5.34:1, 미선언), 선택 행(`overlay.selected`) 위 글자(D3 Q11), 선택 행 위 `status.blocked` 3.89:1·그룹명 muted 3.98:1(D2 Q13, 4.5 미달).

### 동작·정책 결정이 필요한 것
10. (iteration 2 갱신) 앱 단축키는 ⌘⇧P / Ctrl+Shift+P 하나로 정해졌고 이것이 터미널 포커스 탈출구다(WCAG 2.1.2 해소, `D1-desktop-main.md` 3절). 후속에서 정할 것: 이동·다음/이전 에이전트·새 space 키, 응답 필요가 비었을 때 순환(D1 Q1, D2 Q1). graph `command-palette` anatomy에서 "단축키"는 이미 빠졌다(해소). 남은 확인: 이 키가 터미널 프로그램 키와 겹칠 때(D1 Q20).
11. (iteration 3 갱신) 포커스 규칙은 graph `components_states.rules`의 ‘포커스 이동 규칙’(데스크톱·모바일)이 정한다. 구역 순서(사이드바 → 탭 행 → 오른쪽 패널 → 페인), 구역 진입 위치, 팔레트 고정 명령 ‘패널로’, 팔레트·이동 창·메뉴 닫힘, 착지, 페인 띠 사라짐, 모바일 화면 제목·카드 명령 블록 다음 첫 선택지, M5 첫 포커스가 거기 있다. 규칙에 문구가 없는 것(unresolved): 탭 행·페인 구역 안 이동 키(페인의 헤더·띠 버튼에 키로 닿는 방법 포함), 사이드바 하위 묶음 사이 이동, 패널 토글을 켠 직후·닫은 직후 포커스(v5 문장이 v6에서 빠짐), 닫힌 패널의 ‘패널로’가 가는 토글, 토스트 키보드 경로, 카드 접힘·닫힘 뒤 포커스, 연결 실패 뒤 M5 포커스.
12. 라이브 영역 선언: toast alert/status 구분, phone-size-strip 상태 전환 알림, 토스트 포커스·hover 중 자동 닫힘 정지. (이 문서의 role 제안은 후보일 뿐 그래프 선언이 아니다.)
13. 밀기 동작의 접근성 대체 수단, 탭 드래그의 키보드 대체, 크기 조절 손잡이 키보드 조작·시각(D3 Q4).
14. 머신 필터·선택 UI, 오프라인 컴퓨터 값 변경 허용(M1 Q1, M4 Q6). (iteration 1 해소: M4 진입점 = M1 ⋯ 메뉴 + M3 시트 링크, 컴퓨터 기본값 초기값 = 5분 뒤 복원.)
15. 키보드 자동 올림 여부(M2 Q1), 연결 끊김 중 prompt-card 선택지·키 바 동작(M2 Q6, M3 Q7), 키 바 배치(M3 Q1), 데스크톱 재resize 규칙(M3 Q2), 칩 문구·말줄임(M3 Q3), 시트 즉시 적용 vs 확인(M3 Q6).
16. M5: (iteration 2) journey에 M5 노드가 생겨 해소. 남은 것: 컴퓨터 추가의 M5 재사용, 연결 방법 슬롯·취소·시간 초과, 로고 크기(M5 Q1~Q5, Q7).
17. D3 Q1(변경 행 열기=diff 뷰), 목록 정렬·긴 경로 줄임, 좁은 창에서 패널 자동 닫힘, 폴더 펼침 기억(Q3), 빈·오류 문구 정렬·복구 행동.
18. phone-size-strip의 `color.accent.base` ref가 가리키는 요소(그래프는 ref만 선언, 규칙은 accent를 포커스·선택·일치 글자에만 허용). 확인 필요.
19. (iteration 2 해소) toast variants에 warning이 추가됐다(info / blocked / warning / error / success). 남은 것: success 변형의 아이콘·색.
20. Android 뒤로 가기 목적지, 푸시 도착 화면, 가로 모드·태블릿, 당겨서 새로고침(M1 Q7, M2 Q8, M3 Q8·Q9).
21. (iteration 2 해소) 사이드바 검색 필드 "검색 또는 실행"은 graph `search-field` 컴포넌트가 가리키고 `color.border.control` vs `color.surface.chrome` 대비 쌍도 선언됐다(4.34:1).
22. (iteration 1) 길게 누르기 메뉴·⋯ 메뉴("데스크톱 크기로" 위치) 컴포넌트가 여전히 graph에 없다(항목 1). 복원 중 진행 표시 모양, 복원 실패의 M2·M3 표시 위치, 오프라인 행의 표시 여부는 unresolved.
23. (iteration 1) 데몬 API(세션별 size-owner 상태 + 복원 RPC)는 디자인 시스템 밖 요구다. M1 표시·M2/M3 복원·D1 페인 띠가 같은 상태를 읽는다.


## search-field (iteration 1, master 추가)

- 목적: 사이드바 위 '검색 또는 실행'. 누르거나 포커스 후 Enter로 command-palette를 연다(보이는 진입점; 터미널에서는 ⌘⇧P / Ctrl+Shift+P가 같은 팔레트를 연다). (iteration 2) 포커스 이동 규칙의 사이드바 구역 첫 항목.
- 상태: default(`color.surface.chrome` 바탕, `color.border.control` 경계 4.34:1, 자리표시 `color.text.muted`), hover(`color.overlay.hover`), focus-visible(`color.focus.ring`). disabled·loading·error·success는 해당 없음(그래프 사유).
- 화면: D1. 접근성: role=button 또는 search, 이름 '검색 또는 실행'.


## command-palette (iteration 2, master 정정)

- 그래프 v5와 맞춰 error 상태를 해당 없음으로 바꿨다. 결과 없음은 빈 결과 문구(오류 아님)로 보여 준다. `color.feedback.error` 참조 제거.

## (iteration 3) graph v6 반영 요약과 토큰 닫힘

- graph v6 `components_states`: 컴포넌트 27개, 토큰 51개(`foundations.tokens`). 이 매니페스트의 컴포넌트 id 27개가 graph와 같고, 매니페스트가 인용하는 모든 토큰 id가 graph 토큰에 있다(닫힘 검사 결과는 완료 보고에 기록). 새 토큰·컴포넌트를 만들지 않았다.
- `toast` token_refs에 `color.border.control`이 들어왔다. 역할은 hover 테두리이고 hover 바탕(`color.overlay.hover`)은 쓰지 않는다.
- `command-palette` anatomy: 맨 위 고정 명령 넷(‘이동…’ · ‘사이드바로’ · ‘탭 행으로’ · ‘패널로’), 열 때 선택 = ‘이동…’.
- `phone-size-strip`: 둘째 버튼 = ‘이 컴퓨터 전부 데스크톱 크기로’(이 컴퓨터에서 폰 크기로 남은 페인 전부).
- `prompt-card`: 착지 포커스 = 명령 블록, 다음 = 첫 선택지. `mobile-session-row`: 답장 칸 포커스 주장 없음.
- 대기(idle) 표시가 hover·선택 바탕 위에서는 `color.text.muted`(규칙, 토큰 추가 없음).
- 모든 컴포넌트의 `components/manifest.json` `anatomy`가 graph와 글자 그대로 같다(이전에는 일부만 있었다).
- 낡은 문장 정리(a11y iter2 C20 d): chrome 위 `feedback.error` 쌍 ‘미검증’, `policy.hint` 키 잔존, `d2.cmd.*` 키 없음, command-palette error 선언 문장.
- unresolved로 남긴 것: 카피 `d1.strip.restore_all` ko 값과 범위 문장 키, ‘패널로’ 키, 컴포저 이름 ‘답장’ 키; 선택 행 위 `status.blocked`·그룹명 muted 대비(D2 Q13); 패널 토글 포커스(D1 Q21); 탭 행·페인 구역 안 이동 키(D1 Q18).

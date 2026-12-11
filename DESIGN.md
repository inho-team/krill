# krill Design System

<!-- design-md:section experience -->
## 1. Experience

<!-- design-md:claim scope kind=product-surface lang=en -->
### Scope

여러 AI 코딩 에이전트 중 나를 기다리는 것을 바로 찾아 응답하게 하는, 조용하고 밀도 높은 개발 도구 화면.
<!-- design-md:claim-end -->

<!-- design-md:claim primary-tasks kind=user-outcomes count=4 lang=en -->
### Primary tasks

- 나를 기다리는 에이전트(응답 필요·끝남)를 찾아 한 번에 그 응답 지점으로 간다

- 터미널과 에이전트를 space·탭·페인으로 나눠 다룬다

- 폰에서 에이전트에 Chat UI로 답하고, 필요하면 원시 터미널로 바꾼다

- 폰이 바꾼 터미널 크기를 데스크톱에서 되돌린다
<!-- design-md:claim-end -->

### Design direction

- herdr-app처럼 조용하고 촘촘하게

- 상태는 색과 모양을 함께

- 장식 대신 흐린 색 위계

### Principles

- 응답 필요가 언제나 맨 위: 정렬 blocked > done > working > idle

- 상주 메모리를 늘리는 시각 효과를 쓰지 않는다

- 터미널 내용을 가리지 않는다: 알림은 띠·배지·토스트로

- 데스크톱과 모바일이 같은 상태 낱말과 표시를 쓴다

### Avoid

- 블러·배경 흐림·겹친 반투명 레이어

- 장식 애니메이션

- 산호색 브랜드색을 UI 강조에 쓰기

- 색만으로 상태 구분

<!-- design-md:section foundations -->
## 2. Foundations

<!-- design-md:claim foundations kind=rules-or-constraints lang=en -->
### Semantic tokens

- **color.accent.base**: `#96b2d7` — 포커스 페인 테두리, 일치 글자, 선택 표시(ANSI 파랑)
- **color.accent.foreground**: `#17191d` — accent 위 글자
- **color.border.control**: `#78797c` — 입력칸·라디오 같은 컨트롤 경계(시트·chrome·popover·raised 위 3:1 이상). 시트 배경과 글자를 45% 섞음
- **color.border.default**: `{"alpha":0.094,"base":"#ffffff"}` — 구분선·카드 테두리 1px
- **color.border.input**: `{"alpha":0.141,"base":"#ffffff"}` — 입력칸 테두리, 하위 행 트리 선
- **color.brand.coral**: `#f07455` — 로고 마크·앱 아이콘 전용. UI 강조에 쓰지 않는다
- **color.editor.diff.added**: `{"alpha":0.14,"base":"#a8c49a"}` — 추가한 줄 배경
- **color.editor.diff.removed**: `{"alpha":0.14,"base":"#dc8c95"}` — 삭제한 줄 배경
- **color.editor.diff.modified**: `{"alpha":0.14,"base":"#96b2d7"}` — 수정한 줄 배경
- **color.editor.diff.gap**: `{"alpha":0.035,"base":"#ffffff"}` — 높이만 맞추는 가상 줄 배경
- **color.editor.git.added**: `#a8c49a` — 추가한 줄 표시, 3px 막대
- **color.editor.git.modified**: `#96b2d7` — 수정한 줄 표시, 3px 막대
- **color.editor.git.deleted**: `#dc8c95` — 삭제 위치 표시, 6px 삼각형
- **color.editor.composing**: `#d2d4d9` — 입력기 조합 범위, 2px 밑줄
- **color.editor.line-number**: `#98999b` — 줄 번호
- **color.editor.line-number-active**: `#eeeeef` — 현재 줄 번호
- **color.editor.syntax.keyword**: `#b5a2ce` — 문법 강조 keyword
- **color.editor.syntax.string**: `#a6bd91` — 문법 강조 string
- **color.editor.syntax.comment**: `#818793` — 문법 강조 comment
- **color.editor.syntax.type**: `#d8be87` — 문법 강조 type
- **color.editor.syntax.function**: `#96b2d7` — 문법 강조 function
- **color.editor.syntax.variable**: `#f0f0f2` — 문법 강조 variable
- **color.editor.syntax.number**: `#f0a5ad` — 문법 강조 number
- **color.editor.syntax.operator**: `#8cbdc3` — 문법 강조 operator
- **color.editor.syntax.punctuation**: `#d2d4d9` — 문법 강조 punctuation
- **color.editor.syntax.constant**: `#ead2a1` — 문법 강조 constant
- **color.editor.syntax.property**: `#b0cbef` — 문법 강조 property
- **color.editor.syntax.attribute**: `#cbb7e6` — 문법 강조 attribute
- **color.feedback.error**: `#dc8c95` — 실패·오류 아이콘과 글자(graphite ANSI 빨강). 응답 필요 배지와 섞지 않고 항상 아이콘+문구와 함께
- **color.feedback.warning**: `#d8be87` — 경고·연결 끊김 아이콘과 글자(graphite ANSI 노랑). 항상 아이콘+문구와 함께
- **color.focus.ring**: `#aeaeb0` — 키보드 포커스 링
- **color.overlay.hover**: `{"alpha":0.055,"base":"#ffffff"}` — 마우스를 올린 행·버튼(반투명 단색 채우기)
- **color.overlay.selected**: `{"alpha":0.09,"base":"#ffffff"}` — 포커스·선택된 행, 켜진 토글
- **color.selection.terminal**: `#394454` — 터미널 선택 영역
- **color.status.blocked**: `#f0705f` — blocked 배지 글자·점, 응답 필요 묶음 제목
- **color.status.blocked-chip**: `{"alpha":0.149,"base":"#f0705f"}` — blocked 배지 바탕(상태색 알파 0x26)
- **color.status.done**: `#76a8ff` — done(끝났지만 아직 안 봄) 점
- **color.status.idle**: `#696a6d` — idle 빈 원(배경·글자 38% 혼합)
- **color.status.working**: `#e5c07b` — working 스피너
- **color.surface.canvas**: `#131518` — 페인 간격을 켰을 때 카드 바깥. 시트 배경을 검정 쪽으로 16%
- **color.surface.chrome**: `#101114` — 사이드바·탭 행·푸터. 시트 배경을 검정 쪽으로 32%
- **color.surface.popover**: `#25272b` — 팔레트·메뉴·토스트·시트 바탕
- **color.surface.raised**: `#2c2e31` — 배지·칩처럼 한 단 올라온 면
- **color.surface.sheet**: `#17191d` — 시트·터미널 배경(graphite)
- **color.text.dim**: `#696a6d` — 장식 전용(구분 점, 비활성 아이콘). 정보 글자에 쓰지 않는다
- **color.text.muted**: `#98999b` — 정보를 담은 보조 글자(경과 시간, 경로, 개수)
- **color.text.primary**: `#eeeeef` — UI 기본 글자
- **color.text.terminal**: `#d2d4d9` — 터미널 기본 글자(graphite)
- **motion.spinner.period**: `900ms` — working 스피너 한 바퀴
- **motion.toast.duration**: `5000ms` — 일반 토스트 표시 시간(오류·경고 8000ms)
- **radius.chip**: `5px` — 상태 배지
- **radius.mobile.surface**: `12px` — 모바일 카드·말풍선·시트 위쪽
- **radius.row**: `7px` — 행·버튼
- **radius.sheet**: `11px` — 시트·카드 페인
- **radius.tab**: `9px` — 탭 위쪽 모서리·입력칸
- **size.bar.top**: `46px` — 사이드바 끌기 영역과 탭 행 높이
- **size.control**: `28px` — 작은 버튼·토글·입력 보조 컨트롤
- **size.editor.blame**: `180px` — 편집기 blame 열
- **size.mobile.row**: `64px` — 모바일 세션 행(2줄)
- **size.palette**: `620px` — 명령 팔레트 폭
- **size.panel.side**: `368px` — Files·Changes 패널 기본 폭(280~900)
- **size.rail.macos**: `76px` — macOS 레일 폭(신호등 버튼 자리)
- **size.rail.windows**: `44px` — Windows 레일 폭
- **size.row.list**: `30px` — space·에이전트 행
- **size.row.menu**: `32px` — 팔레트·피커 행, 페인 헤더, 사이드바 푸터
- **size.sidebar**: `268px` — 사이드바 기본 폭(44~480 조절)
- **size.tab**: `35px` — 탭 높이(탭 행 아래쪽에 붙음)
- **size.toast**: `340px` — 토스트 폭
- **size.touch.min**: `48px` — 모바일 최소 터치 영역(iOS 44pt·Android 48dp 중 큰 값)
- **space.mobile.edge**: `16px` — 모바일 화면 좌우 여백
- **space.pane.gap**: `8px` — 페인 간격을 켰을 때 기본값(4·8·12 중)
- **space.row.gap**: `7px` — 행 안 요소 간격
- **space.row.x**: `8px` — 행 좌우 여백
- **space.sheet.inset**: `8px` — 시트 오른쪽·아래 여백

### Contrast pairs

- color.text.primary on color.surface.chrome: minimum 4.5:1
- color.text.primary on color.surface.sheet: minimum 4.5:1
- color.text.terminal on color.surface.sheet: minimum 4.5:1
- color.text.muted on color.surface.chrome: minimum 4.5:1
- color.text.muted on color.surface.sheet: minimum 4.5:1
- color.status.blocked on color.surface.chrome: minimum 4.5:1
- color.status.working on color.surface.chrome: minimum 3:1
- color.status.done on color.surface.chrome: minimum 3:1
- color.status.idle on color.surface.chrome: minimum 3:1
- color.accent.foreground on color.accent.base: minimum 4.5:1
- color.focus.ring on color.surface.chrome: minimum 3:1
- color.text.primary on color.surface.popover: minimum 4.5:1
- color.text.muted on color.surface.popover: minimum 4.5:1
- color.text.primary on color.surface.raised: minimum 4.5:1
- color.text.muted on color.surface.raised: minimum 4.5:1
- color.accent.base on color.surface.popover: minimum 4.5:1
- color.status.blocked on color.surface.popover: minimum 4.5:1
- color.status.blocked on color.surface.raised: minimum 4.5:1
- color.border.control on color.surface.sheet: minimum 3:1
- color.border.control on color.surface.chrome: minimum 3:1
- color.border.control on color.surface.popover: minimum 3:1
- color.border.control on color.surface.raised: minimum 3:1
- color.feedback.error on color.surface.popover: minimum 4.5:1
- color.feedback.error on color.surface.sheet: minimum 4.5:1
- color.feedback.error on color.surface.chrome: minimum 4.5:1
- color.feedback.warning on color.surface.raised: minimum 4.5:1

- 모든 color.editor.syntax.*는 color.surface.sheet 위에서 4.5:1 이상이다.

### Reduced motion

Required.

### Foundation rules

- 모든 창 틀 색은 터미널 배경(graphite #17191d)에서 파생한다.

- 반투명은 hover·selected·border처럼 단색 면 위 알파 채우기로만 쓴다.

- accent(ANSI 파랑)는 포커스·선택·일치 글자와 한 화면의 주 버튼(primary-button)에만 쓴다.

- color.brand.coral은 로고 마크와 앱 아이콘에만 쓴다. blocked 색과 거의 같아 UI에 쓰면 응답 필요 신호가 흐려진다.

- 정보를 담은 보조 글자는 color.text.muted를 쓴다. color.text.dim은 대비가 3.49:1이라 장식에만 쓴다.

- 입력칸·라디오처럼 경계로 알아보는 컨트롤은 color.border.control을 쓴다. color.border.input은 장식 구분선에만 쓴다.

- 오류·경고는 color.feedback.*에 아이콘과 문구를 함께 쓴다. color.status.blocked는 응답 필요에만 쓴다.

- 응답 필요 배지 바탕(color.status.blocked-chip)은 chrome·sheet 위에서만 쓴다. popover·raised 위에서는 바탕 없이 상태색 글자와 아이콘으로 표시한다(대비 5.12·4.66).

- 반투명 토큰(color-overlay)은 base 색을 alpha만큼 아래 면에 섞어 그린다.

- 이번 시스템은 다크 테마만 정의한다. herdr paper 라이트 값은 상태색 대비가 기준에 못 미쳐 그대로 가져오지 않는다.

- 움직임은 working 스피너와 필요한 화면 전환뿐이다. 동작 줄이기 설정이면 스피너를 멈춘다.
<!-- design-md:claim-end -->

<!-- design-md:section typography-assets -->
## 3. Typography & Assets

### Type roles

| Role | Usage | Family | Size | Weight | Line height |
|---|---|---|---|---|---|
| ui-body | 데스크톱 UI 기본(목록, 토스트 제목) | Geist | 13px | 400 | 1.4 |
| ui-label | 데스크톱 탭·페인 헤더·푸터·토글 | Geist | 12.5px | 400 | 1.3 |
| ui-meta | 묶음 제목·경과 시간·git 꼬리 | Geist | 11.5px | 500 | 1.3 |
| ui-chip | 응답 필요 배지 | Geist | 10.5px | 600 | 1.2 |
| ui-title | 빈 상태 제목 | Geist | 16px | 600 | 1.3 |
| terminal | 데스크톱 터미널 | JetBrains Mono | 14px | 500 | 1 |
| editor | 코드 편집기(한글 대체 Pretendard) | JetBrains Mono | 13px | 500 | 1.4 |
| mobile-body | 모바일 본문·채팅·행 제목 | Geist | 15px | 400 | 1.45 |
| mobile-meta | 모바일 보조 줄·시간 | Geist | 13px | 400 | 1.35 |
| mobile-terminal | 모바일 터미널 기본(핀치로 기기별 조절, 최소 8pt) | JetBrains Mono | 13px | 500 | 1 |
| hangul-ui | 한국어 UI 문구(Geist에 한글 글리프가 없어 따로 필요). 크기·굵기는 같은 자리의 Geist 역할을 따른다 | Pretendard |  |  |  |

### Assets

| Asset | Kind | Source status | License status | Source | Notes |
|---|---|---|---|---|---|
| geist | font | official | verified | vercel/geist-font (herdr-app에 번들된 사본) | SIL OFL 1.1 (사본: .omd/runs 아래 research/licenses/geist-OFL.txt) |
| jetbrains-mono | font | official | verified | JetBrains/JetBrainsMono (herdr-app에 번들된 사본) | SIL OFL 1.1 (사본: .omd/runs 아래 research/licenses/jetbrains-mono-OFL.txt) |
| pretendard | font | official | verified | orioncactus/pretendard v1.3.9 (GitHub release, 2023-11-05) | SIL OFL 1.1 (저장소 LICENSE 14행). Reserved Font Name 'Pretendard': 글리프를 고치면 이름을 바꿔야 한다. 앱에 번들 |
| krill-logo | logo | project-owned | not-required | assets/brand/logo.png, assets/brand/mark.png |  |
| krill-app-icon | icon | project-owned | not-required | assets/brand/icon.png, assets/brand/icon-256.png |  |

### Rules

- 확인되지 않은 대체 글꼴을 프로젝트 글꼴로 그리지 않는다.

- UI 글꼴 순서는 Geist → Pretendard: 라틴은 Geist, 한글은 Pretendard로 그린다.

- 숫자·경과 시간은 고정폭 숫자로 정렬한다.

- 로고는 assets/brand의 원본만 쓴다.

<!-- design-md:section components-states -->
## 4. Components & States

### Component: status-mark

**Semantics:** 에이전트 상태를 색과 모양으로 함께 표시한다. blocked=‘응답 필요’ 알약 배지(compact에서는 상태 기호 ‘!’ — 문구의 느낌표 금지 규칙에서 제외되는 유일한 예외), working=12px 스피너, done=7px 채운 점, idle=7px 빈 원(테두리 1.5px). 동작 줄이기 설정이면 스피너는 멈춘 3/4 링으로 바뀐다.

- Anatomy: 상태 슬롯 14px, 모양, 색
- Variants: full, compact
- States: default, blocked, working, done, idle, reduced-motion
- Token references: color.status.blocked, color.status.blocked-chip, color.status.working, color.status.done, color.status.idle, radius.chip, motion.spinner.period

- Interaction kind: non-interactive
- Interaction reason: 상태를 보여 주기만 하고 조작은 감싼 행이 맡는다

### Component: icon-button

**Semantics:** 사이드바 접기, 새 space, 새 탭, 설정, 페인 분할·확대·닫기 같은 아이콘 버튼. 모든 버튼에 이름(툴팁·접근성 레이블)이 있다.

- Anatomy: 아이콘 14~15px, 툴팁
- States: default, hover, focus-visible, disabled
- Token references: size.control, radius.row, color.overlay.hover, color.focus.ring

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | not-applicable | 실패할 수 있는 원격 동작이 없다 |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: space-row

**Semantics:** space 하나. 활성 행은 선택 바탕과 기본 글자, 나머지는 보조 글자. 펼친 목록에는 상태를 모으지 않고 레일에서만 blocked/done 글리프를 단다.

- Anatomy: 색칩 9px 또는 글자 마크 18px, 이름, git 꼬리(repo · branch ↑N ↓N)
- Variants: expanded, rail, worktree
- States: default, hover, focus-visible
- Token references: size.row.list, radius.row, space.row.x, color.overlay.selected, color.text.muted

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | not-applicable | 실패할 수 있는 원격 동작이 없다 |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: agent-row

**Semantics:** 에이전트 하나. 누르면 그 에이전트의 탭·페인으로 가서 포커스를 준다. idle이면 제목을 보조 글자로 낮춘다.

- Anatomy: 앱 아이콘 15px, 제목, 보조(· detail, 원격이면 머신명), 경과 시간(<1m/Nm/Nh/Nd, hover 시 고정 아이콘), status-mark
- Variants: expanded, rail, helper-child
- States: default, hover, focus-visible
- Token references: size.row.list, radius.row, space.row.x, space.row.gap, color.overlay.selected, color.text.muted

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | not-applicable | 실패할 수 있는 원격 동작이 없다 |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: agent-section-header

**Semantics:** 고정 → 응답 필요 → 끝남 → 작업 중 → 대기 순 묶음 제목. 상태색 글자(대기는 보조 글자), 대기 묶음은 기본으로 접힌다. 응답 필요 묶음 제목의 이동 버튼은 맨 위 응답 필요 에이전트의 페인으로 포커스를 옮긴다(단축키 대신 보이는 경로).

- Anatomy: 상태 이름, 개수, 접기 화살표, 다음 응답 필요로 이동 버튼(응답 필요 묶음에만)
- States: default, hover, focus-visible
- Token references: color.status.blocked, color.status.done, color.status.working, color.text.muted

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | not-applicable | 실패할 수 있는 원격 동작이 없다 |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: machine-switcher

**Semantics:** 사이드바 푸터 왼쪽. 머신 목록·머신 추가·관리 메뉴를 연다. 연결이 끊긴 머신은 오류 상태로 표시한다.

- Anatomy: 머신 아이콘, 이름(‘이 컴퓨터’), 펼침 화살표
- States: default, hover, focus-visible, error
- Token references: size.control, color.text.muted, color.overlay.hover

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | applicable |  |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: tab

**Semantics:** 탭 행의 탭. 활성 탭은 시트와 같은 색으로 이어진다. 더블클릭은 이름 바꾸기, 드래그는 순서 변경.

- Anatomy: 아이콘 14px, 이름(최대 170px), status-mark(6px 점·스피너), 닫기(활성 탭만)
- States: default, hover, focus-visible
- Token references: size.tab, radius.tab, color.surface.sheet, color.text.muted, color.overlay.hover

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | not-applicable | 실패할 수 있는 원격 동작이 없다 |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: panel-toggle

**Semantics:** 탭 행 오른쪽 ‘파일’/‘변경 사항’ 토글. 켜지면(success) 선택 바탕. 폭이 좁으면 아이콘만.

- Anatomy: 아이콘 14px, 라벨
- States: default, hover, focus-visible, success
- Token references: size.control, radius.row, color.overlay.selected

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | not-applicable | 실패할 수 있는 원격 동작이 없다 |
| success | applicable |  |

### Component: pane

**Semantics:** 터미널 하나. 포커스 페인은 accent 1px 테두리, 나머지는 15% 흐림. 간격을 켜면 반지름 11px 카드가 된다.

- Anatomy: 페인 헤더 32px(아이콘 · 이름 · ~/cwd · branch · status-mark), 터미널 본문, hover 시 분할·확대·닫기
- States: default, focused, unfocused, zoomed, card-gaps
- Token references: radius.sheet, color.accent.base, color.surface.sheet, space.pane.gap, size.row.menu

- Interaction kind: non-interactive
- Interaction reason: 조작은 터미널 입력과 안의 icon-button이 맡는다

### Component: phone-size-strip

**Semantics:** 페인 위쪽 띠. phone-driving: ‘폰이 조작 중이에요 · 데스크톱 입력은 멈췄어요’ + 되찾기. phone-sized: ‘폰 크기로 맞춰져 있어요’ + 데스크톱 크기로 / 이 컴퓨터 전부 데스크톱 크기로(이 컴퓨터에서 폰 크기로 남은 페인 전부), 접을 수 없다. 복원하면 띠가 사라진다(success).

- Anatomy: 휴대폰 아이콘, 제목, 설명, 버튼(되찾기/복원), 모두 버튼
- Variants: phone-driving, phone-sized
- States: default, focus-visible, loading, success
- Token references: color.surface.raised, color.border.default, color.accent.base, size.row.menu

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 띠 자체는 hover 반응이 없고 안의 버튼이 icon-button 규칙을 따른다 |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | applicable |  |
| error | not-applicable | 실패할 수 있는 원격 동작이 없다 |
| success | applicable |  |

### Component: reconnect-badge

**Semantics:** 데몬 연결이 끊긴 동안 각 터미널 오른쪽 아래에 뜬다. 레이아웃은 그대로 둔다.

- Anatomy: 글자 ‘재연결 중…’
- States: default, visible
- Token references: color.surface.raised, color.text.muted

- Interaction kind: non-interactive
- Interaction reason: 자동 재연결 상태를 알리기만 한다

### Component: toast

**Semantics:** 오른쪽 아래 16px 안쪽에 8px 간격으로 쌓인다. 응답 필요 알림은 status-mark 응답 필요 모양(점이 아님)을 쓰고, 누르면 그 에이전트로 간다. 오류·경고 8초, 나머지 5초. 마우스를 올리면 바탕은 그대로 두고 테두리만 color.border.control로 바꾼다(보조 글자 대비 유지).

- Anatomy: status-mark(응답 필요) 또는 피드백 아이콘(오류 ✕원 · 경고 삼각형 · 정보 i), 제목, 본문, 닫기
- Variants: info, blocked, warning, error, success
- States: default, hover, focus-visible, error, success
- Token references: color.border.control, size.toast, color.surface.popover, color.border.default, motion.toast.duration, color.feedback.error, color.feedback.warning

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | applicable |  |
| success | applicable |  |

### Component: search-field

**Semantics:** 사이드바 위 검색 필드. 누르거나 Enter를 누르면 command-palette를 연다(단축키 대신 보이는 진입점).

- Anatomy: 검색 아이콘, 자리표시 ‘검색 또는 실행’
- States: default, hover, focus-visible
- Token references: size.control, radius.row, color.border.control, color.surface.chrome, color.text.muted, color.focus.ring

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | not-applicable | 실패할 수 있는 원격 동작이 없다 |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: command-palette

**Semantics:** 모든 동작을 퍼지 검색한다. 터미널 포커스에서는 유일한 앱 단축키 ⌘⇧P(macOS) / Ctrl+Shift+P(Windows)로 열린다. 맨 위 고정 명령은 ‘이동…’ · ‘사이드바로’ · ‘탭 행으로’ · ‘패널로’이고, 열 때 선택은 첫 고정 명령 ‘이동…’에서 시작한다. ↑/↓ 이동, Enter 실행, Esc 닫기(연 곳으로 포커스 복귀). 결과가 없으면 오류가 아닌 빈 결과 문구를 보여 준다.

- Anatomy: 입력 36px(아이콘 · 입력 · 닫기), 그룹 제목, 행 32px(이름 · 그룹), 맨 위 고정 명령(‘이동…’ · ‘사이드바로’ · ‘탭 행으로’ · ‘패널로’)
- States: default, focus-visible
- Token references: size.palette, size.row.menu, radius.tab, color.surface.popover, color.accent.base

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 목록 행 hover는 선택 이동과 같아 별도 상태로 두지 않는다 |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | not-applicable | 결과 없음은 빈 결과 문구로 보여 주며 오류 상태가 아니다 |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: goto-picker

**Semantics:** 탭·space·에이전트로 이동한다. 응답 필요 항목이 맨 위.

- Anatomy: 제목 ‘이동…’, 입력, space 머리글(글자 마크), 행(status-mark · 이름 · 응답 필요/끝남 · 에이전트 이름)
- States: default, focus-visible, error
- Token references: size.palette, size.row.menu, color.surface.popover, color.status.blocked

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 목록 행 hover는 선택 이동과 같아 별도 상태로 두지 않는다 |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | applicable |  |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: side-panel

**Semantics:** D1 오른쪽 Files·Changes 패널. 기본 닫힘, space마다 열림 기억. 빈 상태: 변경 없음 / 폴더 없음(error).

- Anatomy: 패널 머리(파일/변경 사항), 목록(트리 또는 변경 파일: 상태 글자 · 경로 · +/−), 크기 조절 손잡이
- States: default, hover, focus-visible, loading, error
- Token references: size.panel.side, color.surface.chrome, color.border.default, color.text.muted

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: mobile-session-row

**Semantics:** M1 세션 행. 누르면 Chat UI로 간다(착지 포커스는 모바일 포커스 규칙을 따른다). 오른쪽 밀기 고정·읽음, 왼쪽 밀기 Esc 보내기(blocked·working만). 오프라인 머신 행은 disabled. 데스크톱 터미널이 폰 크기로 남아 있으면 ‘데스크톱이 폰 크기’ 표시와 ‘데스크톱 크기로’ 동작을 보여 주고, 복원 중은 loading, 실패는 error(color.feedback.error + 문구).

- Anatomy: status-mark, 제목(안 봤으면 굵게), 경과 시간, 보조 한 줄(space · 머신 · 미리보기), 데스크톱 폰 크기 표시, 데스크톱 크기로 동작, 밀기 동작
- States: default, focus-visible, disabled, loading, error
- Token references: size.mobile.row, size.touch.min, space.mobile.edge, color.text.muted

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 터치 전용 화면이라 마우스 올림이 없다 |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: connection-line

**Semantics:** 모바일 상단·컴포저 위 한 줄. Connected는 숨기고, 짧게 회복되는 끊김은 표시하지 않는다.

- Anatomy: 아이콘, 상태 문구, 재연결 버튼(있을 때)
- States: default, connecting, disconnected, reconnecting
- Token references: color.text.muted, color.surface.raised, color.feedback.warning

- Interaction kind: non-interactive
- Interaction reason: 상태 알림이며 재연결 버튼은 icon-button 규칙을 따른다

### Component: chat-message

**Semantics:** 사용자 메시지만 말풍선, 에이전트 답은 말풍선 없는 본문.

- Anatomy: 사용자 말풍선(최대 88%), 에이전트 본문, 도구·이벤트 한 줄(접힘), 턴 상태 줄
- States: default, user, agent, event, turn-status
- Token references: radius.mobile.surface, color.surface.raised, color.text.primary, color.text.muted

- Interaction kind: non-interactive
- Interaction reason: 읽기 전용 대화 기록

### Component: prompt-card

**Semantics:** blocked 에이전트의 질문·권한 요청을 하단에 띄운다. 승인 대상 명령을 카드 안 명령 블록에 그대로 보여 준다. ‘항상 허용’은 ‘예’와 떨어뜨려 마지막 선택지로 둔다. wow 착지점: 목록에서 들어오면 이 카드가 열리고 명령 블록에 포커스(화면 리더가 명령을 먼저 읽음), 다음이 첫 선택지, 키보드는 답장 칸을 누를 때만 올라온다.

- Anatomy: ‘{에이전트}가 물어요’ 제목, 질문·요청, 요청 명령 블록(터미널 글꼴, 카드 안에 그대로, 길면 줄바꿈), 선택지 행, 나중에 / 멈추기 / 터미널에서 답하기
- States: default, focus-visible, loading, error, success
- Token references: color.surface.popover, radius.mobile.surface, size.touch.min, color.status.blocked, color.surface.sheet, color.text.terminal

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 터치 전용 화면이라 마우스 올림이 없다 |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: composer

**Semantics:** M2 답장 칸. 연결이 끊기면 입력은 받고 보내기는 대기열에 넣는다. 전송 실패는 error.

- Anatomy: 입력칸, 보내기 버튼
- States: default, focus-visible, disabled, loading, error
- Token references: size.touch.min, radius.mobile.surface, color.border.control, color.feedback.error

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 터치 전용 화면이라 마우스 올림이 없다 |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: terminal-key-bar

**Semantics:** M3 하단 키 바. ctrl/alt는 한 번 누르면 다음 키에만, 두 번이면 고정(success 표시).

- Anatomy: esc, ctrl(sticky), alt(sticky), tab, 방향키, 붙여넣기, 고정: 작성 · 키보드 · Enter
- States: default, focus-visible, success
- Token references: size.touch.min, color.surface.chrome, color.overlay.selected

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 터치 전용 화면이라 마우스 올림이 없다 |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | not-applicable | 실패할 수 있는 원격 동작이 없다 |
| success | applicable |  |

### Component: size-chip

**Semantics:** M3 헤더 칩. 누르면 이 세션의 떠날 때 정책 시트를 연다.

- Anatomy: 휴대폰 아이콘, ‘폰 크기 · 떠나면 5분 뒤 복원’
- States: default, focus-visible, loading
- Token references: size.touch.min, radius.row, color.surface.raised

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 터치 전용 화면이라 마우스 올림이 없다 |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | applicable |  |
| error | not-applicable | 실패할 수 있는 원격 동작이 없다 |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: choice-sheet

**Semantics:** 떠날 때 정책 선택. M3에서는 이 세션만, M4에서는 컴퓨터별 기본값(처음 값은 5분 뒤 복원). 각 선택지 아래에 데스크톱에서 일어나는 결과를 한 줄로 적는다.

- Anatomy: 제목, 라디오 행(폰 크기 유지 / 1·5·30분 뒤 복원), 설명
- Variants: session, default-setting
- States: default, focus-visible, success
- Token references: size.touch.min, color.surface.popover, radius.mobile.surface, color.accent.base, color.border.control

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 터치 전용 화면이라 마우스 올림이 없다 |
| focus-visible | applicable |  |
| disabled | not-applicable | 항상 쓸 수 있는 컨트롤이라 비활성 상태가 없다 |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | not-applicable | 실패할 수 있는 원격 동작이 없다 |
| success | applicable |  |

### Component: compose-sheet

**Semantics:** M3 작성 상자. 쓴 내용을 한 번에 붙여넣고 Enter를 보낸다. 비어 있으면 보내기 disabled.

- Anatomy: 여러 줄 입력, 붙여넣고 Enter 버튼
- States: default, focus-visible, disabled
- Token references: size.touch.min, color.surface.popover, color.border.control

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 터치 전용 화면이라 마우스 올림이 없다 |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | not-applicable | 즉시 반응하는 로컬 동작이라 로딩 상태가 없다 |
| error | not-applicable | 실패할 수 있는 원격 동작이 없다 |
| success | not-applicable | 결과가 화면 이동이나 상태 변화로 바로 보이므로 별도 성공 상태가 없다 |

### Component: primary-button

**Semantics:** 한 화면의 주 동작(예: 컴퓨터 연결, 복원). 로딩 중에는 라벨 폭을 유지하고 중복 실행을 막는다.

- Anatomy: 라벨, 진행 표시
- States: default, hover, focus-visible, disabled, loading, error, success
- Token references: color.accent.base, color.accent.foreground, size.touch.min, radius.row, color.feedback.error

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: first-connection

**Semantics:** M5 첫 연결 화면의 틀. 연결 방법은 전송 방식이 정해진 뒤 채운다.

- Anatomy: 로고 마크, ‘krill’ 글자, 한 줄 설명, 연결 방법 자리, primary-button
- States: default, first-run, connecting, failed
- Token references: color.brand.coral, space.mobile.edge

- Interaction kind: non-interactive
- Interaction reason: 구성 틀이며 조작은 primary-button이 맡는다

### Component: inbox-button

**Semantics:** 사이드바 머리, 접힌 레일, 폰 앱 바에서 Inbox를 연다. 열린 항목이 있으면 숫자 배지와 접근성 이름에 개수를 표시한다.

- Anatomy: Inbox 아이콘, 열린 항목 수 배지, 접근성 이름
- States: default, hover, focus-visible
- Token references: size.control, size.touch.min, radius.row, color.status.blocked, color.overlay.hover, color.focus.ring

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 화면을 열면 연결 상태를 확인할 수 있다 |
| loading | not-applicable | 배지 갱신과 화면 열기는 별개다 |
| error | not-applicable | 연결 오류는 Inbox 목록에 표시한다 |
| success | not-applicable | 열었던 화면으로 바로 이동한다 |

### Component: inbox-row

**Semantics:** 한 항목의 검토 필요 여부와 출처를 보여 주고 상세를 연다. 여러 머신을 합친 목록에는 머신 이름을 표시한다.

- Anatomy: status-mark, 제목, 봇·머신 이름, 시각
- States: default, hover, focus-visible, selected, needs-review
- Token references: size.row.list, size.touch.min, color.text.muted, color.status.blocked, color.overlay.selected

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 완료된 항목도 상세를 열 수 있다 |
| loading | not-applicable | 조회 진행 상태는 상세에서 표시한다 |
| error | not-applicable | 연결 오류는 머신별 목록 행으로 표시한다 |
| success | not-applicable | 선택하거나 상세로 바로 이동한다 |

### Component: review-header

**Semantics:** 검토할 항목의 제목과 출처, 시각을 표시한다. 아래의 목록과 함께 스크롤한다.

- Anatomy: 제목, 출처와 시각을 담은 보조 줄
- States: default
- Token references: color.text.primary, color.text.muted, space.mobile.edge

- Interaction kind: non-interactive
- Interaction reason: 제목과 출처를 읽는 영역이다

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 머리에는 조작 요소가 없다 |
| focus-visible | not-applicable | 제목은 일반 읽기 순서에 들어간다 |
| disabled | not-applicable | 처리한 항목에서도 출처를 표시한다 |
| loading | not-applicable | 조회 진행 상태는 본문에 표시한다 |
| error | not-applicable | 오류는 본문에 표시한다 |
| success | not-applicable | 처리 결과는 본문에 표시한다 |

### Component: review-actions

**Semantics:** 화면 아래에서 승인, 거절 또는 답변 전송을 수행한다. 주 버튼은 오른쪽에 두고 폰에서는 시스템 안전 영역 안에 둔다. 부분 답변과 남은 항목을 문구로 알린다.

- Anatomy: 구분선, 보조 동작, 주 버튼, 필요한 경우 남은 항목 안내
- States: default, hover, focus-visible, disabled, loading, error, success
- Token references: color.border.default, color.text.muted, color.accent.base, color.accent.foreground, size.touch.min, space.row.x

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable | 보낼 선택이 없거나 필요한 추천이 비어 있으면 해당 버튼을 끈다 |
| loading | applicable | 전송 중에는 중복 요청을 막는다 |
| error | applicable | 같은 화면에서 오류와 재시도 경로를 보여 준다 |
| success | applicable | 결과와 남은 항목을 표시하고 저장한 선택을 잠근다 |

### Component: change-row

**Semantics:** 위키 변경, 봇 메모리 제안 또는 결정 질문 하나를 검토한다. 저장한 선택과 처리 결과는 문구로 표시한다.

- Anatomy: 변경 요약 또는 질문, 필요한 경우 맥락·패치, 체크 상자 또는 선택지, 결과 문구
- States: default, hover, focus-visible, selected, disabled, success
- Token references: color.surface.chrome, color.text.muted, color.border.default, color.editor.diff.added, color.editor.diff.removed, size.touch.min

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable | 저장한 선택 및 종료된 항목은 읽기 전용이다 |
| loading | not-applicable | 조회와 전송 상태는 검토 화면에서 관리한다 |
| error | not-applicable | 전송 오류는 검토 화면에서 확인한다 |
| success | applicable | 적용, 거절 또는 저장한 답변을 표시한다 |

### Component: patch-view

**Semantics:** unified 패치를 파일 단위로 표시한다. 추가·삭제 줄은 배경색과 기호로 구분한다. 폰에서 긴 줄은 감싼다.

- Anatomy: 파일 경로, 변경 구간, 줄 기호, 고정폭 편집기 글꼴
- States: default, wrapped
- Token references: color.editor.diff.added, color.editor.diff.removed, color.text.muted, color.border.default

- Interaction kind: non-interactive
- Interaction reason: 읽기 전용 패치이며 파일이나 내용을 수정하는 동작이 없다

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 줄마다 별도 동작이 없다 |
| focus-visible | not-applicable | 줄은 읽기 순서에 들어간다 |
| disabled | not-applicable | 패치는 항상 읽기 전용이다 |
| loading | not-applicable | 패치를 여는 화면에서 로딩을 표시한다 |
| error | not-applicable | 패치를 불러온 화면에서 오류를 표시한다 |
| success | not-applicable | 패치 렌더링은 저장 동작을 수행하지 않는다 |

### Component: source-control-panel

**Semantics:** 현재 space의 브랜치, 변경 파일, 커밋, 푸시와 이력을 다룬다. 데스크톱은 Changes 패널을 사용하고 폰은 별도 화면에서 연다.

- Anatomy: 브랜치 고르기, 상태 띠, 파일 묶음, 메시지 입력칸, 동작 버튼, 최근 커밋
- Variants: desktop, phone
- States: default, hover, focus-visible, disabled, loading, empty, error, success
- Token references: size.panel.side, size.touch.min, color.surface.chrome, color.border.default, color.text.muted

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable | 저장소 상태가 허용하는 동작만 누를 수 있다 |
| loading | applicable | 저장소 조회 및 실행 중인 동작의 진행 상태를 보여 준다 |
| error | applicable | 실패 원인과 가능한 다음 동작을 표시한다 |
| success | applicable | 커밋과 푸시 결과를 표시하고 목록을 갱신한다 |

### Component: operation-banner

**Semantics:** cherry-pick이나 revert가 진행 중이면 작업 이름과 충돌 파일 수를 알린다. 작업을 이어갈 수 있는 상태에서 계속, 건너뛰기, 중단을 제공한다.

- Anatomy: 경고 아이콘과 문구, 충돌 파일 수, 가능한 동작
- States: default, hover, focus-visible, disabled, loading
- Token references: color.feedback.warning, color.surface.chrome, radius.row, space.row.x, size.touch.min

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable | 작업 중에는 추가 요청을 막는다 |
| loading | applicable | 이전 요청이 끝날 때까지 현재 작업을 표시한다 |
| error | not-applicable | RPC 오류는 소스 컨트롤 패널에 표시한다 |
| success | not-applicable | 작업이 끝나면 띠를 닫는다 |

### Rules

- 상태 표시는 status-mark 하나로 통일하고 데스크톱·모바일이 같은 모양을 쓴다.

- 키보드 포커스는 color.focus.ring 2px 링으로 색과 별개로 보인다.

- 로딩 중 버튼은 라벨 폭을 유지하고 중복 실행을 막는다.

- 기호는 한 뜻만: ‘!’는 응답 필요에만, 7px 채운 점 ‘●’는 끝남에만 쓴다. 오류는 ✕가 든 원, 경고는 삼각형 아이콘에 문구를 붙인다.

- 포커스 이동 규칙(데스크톱): 구역 순서는 사이드바 → 탭 행 → 오른쪽 패널 → 페인이고 구역 사이는 Tab·Shift+Tab, 구역 안 목록은 ↑/↓다. 터미널이 든 페인 구역은 순서의 마지막이며, 터미널 안에서는 Tab이 프로그램으로 가므로 ⌘⇧P / Ctrl+Shift+P로 팔레트를 열어 ‘사이드바로’·‘탭 행으로’·‘패널로’로 나간다. 구역에 들어가면 사이드바는 검색 필드, 탭 행은 활성 탭, 패널은 첫 목록 행(닫혀 있으면 토글), 페인은 포커스 페인의 터미널에 선다. 팔레트·이동 창·메뉴를 닫으면 연 곳으로 돌아간다. 에이전트로 착지하면 그 페인 터미널에 포커스가 간다. 페인 띠가 사라지면 같은 페인 터미널로 간다.

- 포커스 이동 규칙(모바일): 화면을 옮기면 첫 포커스는 화면 제목이다. 단, 응답 필요 행에서 M2로 오면 질문 카드의 명령 블록(실행할 명령)에 포커스가 가고 다음이 첫 선택지다. 시트를 닫으면 연 컨트롤로 돌아간다.

- 대기(idle) 표시가 hover·선택 바탕 위에 놓이면 color.status.idle 대신 color.text.muted로 그린다(선택 바탕 위 2.5~2.8:1 → 4.78:1 이상).

- 팝오버(팔레트·이동 창) 안의 선택 행에서는 모든 글자를 color.text.primary로 그리고, 응답 필요는 ‘!’ 표시(그래픽 3:1 이상)와 글자로 나타낸다(선택 바탕 위 muted 3.98:1·blocked 글자 3.89:1 회피).

- 패널 토글을 누르면 포커스는 토글에 남는다. 닫힌 패널에서 ‘패널로’를 실행하면 마지막으로 연 패널(처음이면 파일)을 열고 첫 목록 행에 선다.

<!-- design-md:section layout-platforms -->
## 5. Layout & Platforms

### Responsive constraints

- Minimum supported width: 320px
- Reflow target: 200% zoom

### Layout rules

- 데스크톱은 사이드바 | 작업 열(탭 행 + 시트 + 선택적 오른쪽 패널) 2단.

- 창이 좁아지면 사이드바를 레일로 접고, Files·Changes 토글은 아이콘만 남긴다.

- 모바일은 단일 열, 하단 탭 바 없음. 글자 200% 확대에서 행은 줄바꿈하고 순서를 유지한다.

- 데스크톱 포인터 대상은 최소 24px, 모바일 터치 대상은 최소 48px.

- 앱 단축키는 터미널 탈출용 하나만 둔다: ⌘⇧P(macOS) / Ctrl+Shift+P(Windows)로 명령 팔레트를 연다(herdr-app app.palette 기본 키와 같음). 나머지 전역 단축키는 후속 과제다.

- 모든 동작은 보이는 UI로도 닿는다: 팔레트는 사이드바 검색 필드, 이동 창은 팔레트의 ‘이동…’과 사이드바 상단 버튼, 다음 응답 필요는 응답 필요 묶음 제목의 이동 버튼.

### 편집기 단축키

편집기에 포커스가 있을 때 쓴다. Windows에서는 ⌘ 대신 Ctrl, ⌥ 대신 Alt를 쓴다.

| 키(macOS) | 동작 |
| --- | --- |
| ⌘S | 저장 |
| ⌘F | 찾기 |
| ⌘⌥F | 바꾸기 |
| ⌘Z | 실행 취소 |
| ⌘⇧Z | 다시 실행 |
| ⌘/ | 줄 주석 토글 |
| ⌥↑ | 줄 위로 이동 |
| ⌥↓ | 줄 아래로 이동 |
| ⌥⇧↑ | 줄 위로 복제 |
| ⌥⇧↓ | 줄 아래로 복제 |
| ⌘⇧K | 줄 삭제 |
| ⌘⌥[ | 접기 |
| ⌘⌥] | 펴기 |
| ⌘W | 편집기 탭 닫기 |

### Platform: macos

- 앱이 제목 표시줄을 그리고 신호등 버튼은 [12,16]에 둔다.
- 평범한 Ctrl+글자는 터미널로 넘긴다.
- 레일 폭 76px.

### Platform: windows

- 캡션 버튼(최소화·최대화·닫기)을 탭 행 오른쪽 끝에 28px 사각으로 그린다.
- 레일 폭 44px.

### Platform: ios

- 홈 인디케이터·노치 안전 영역 안에 키 바와 컴포저를 둔다.
- 백그라운드로 갈 때 묻지 않고 떠날 때 정책 기본값을 쓴다.

### Platform: android

- 시스템 뒤로 가기는 한 단계 위 화면으로.
- 백그라운드로 갈 때 묻지 않고 떠날 때 정책 기본값을 쓴다.

<!-- design-md:section content-locales -->
## 6. Content & Locales

### Voice

- 짧고 직접적

- 상태와 다음 행동을 말한다

- 탓하지 않는다

- 한국어는 ~해요체

### Terminology

| Term | Preferred form |
|---|---|
| blocked | 응답 필요 / Needs you |
| done | 끝남 / Done |
| idle | 대기 / Idle |
| phone size | 폰 크기 / Phone size |
| restore | 복원 / Restore |
| space | space |
| take back | 되찾기 / Take back |
| working | 작업 중 / Working |

### Locale: ko (supported)

- OS 언어가 한국어면 한국어로 보여 준다.
- 상태 낱말은 terminology를 따른다.

### Locale: en (supported)

- 한국어가 아닌 OS 언어에서는 영어로 보여 준다.
- 상태 낱말은 herdr와 같은 Needs you / Done / Working / Idle.

<!-- design-md:section governance -->
## 7. Governance

<!-- design-md:claim authority kind=project-system lang=en -->
### Authority

This document is the project design contract for the declared scope.
<!-- design-md:claim-end -->

<!-- design-md:claim application-priority order=prompt-fact,repository-fact,system-contract,reference-inspiration lang=en -->
### Application priority

1. Direct user instructions for the requested scope.
2. Repository facts.
3. This system contract.
4. Reference inspiration.
<!-- design-md:claim-end -->

<!-- design-md:claim unknowns policy=absent-at-smallest-unresolved-boundary lang=en -->
### Unknowns

Omit only the smallest unresolved value or group. Do not replace it with a plausible default.
<!-- design-md:claim-end -->

<!-- design-md:claim changes policy=review-record-validate-before-adoption lang=en -->
### Changes

Record, review, and validate changes before adoption.
<!-- design-md:claim-end -->

### Project priority details

1. 사용자의 직접 지시

2. 저장소 사실(CLAUDE.md, docs/analysis)

3. 이 시스템

4. herdr-app·orca 참고

### Additional change rules

- graph와 DESIGN.md는 컴파일러로 함께 바꾼다.

- 새 토큰은 체크포인트를 거쳐 추가한다.

### Decision provenance

- typography_assets.assets.5 — unresolved; evidence: .omd/runs/run-2026-12-08T23-10-19-131Z-krill-데스크톱모바일-앱-화면-디자인-flutter-herdr-app/OMD-PLAN.md

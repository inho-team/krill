# references-cited — krill 화면 디자인 근거

상세 근거와 줄 번호 인용은 두 묶음 파일에 있다. 여기서는 화면 결정에 쓰는 핵심만 모은다. 출처에 없는 것은 쓰지 않는다.

| 묶음 | 파일 | 기준 |
| --- | --- | --- |
| A. 데스크톱(herdr-app 소스) | `research/cluster-a-desktop.md` | `~/orca/external/herdr-app` v0.1.20 `4db83ff` |
| B. 모바일(orca 소스 + herdr 공개 페이지) | `research/cluster-b-mobile.md` | `~/orca/external/orca` `4eaacae`, https://herdr.dev/mobile/ |
| 기존 분석 | `docs/analysis/01-herdr.md`, `02-orca.md` | 문서 안 고정 커밋 |
| 로컬 확인(master) | `src/settings.rs` L17-60·L300-364·L564-577·L1010-1027, `assets/fonts/OFL*.txt`, `assets/brand/logo.png` 픽셀 샘플 | herdr-app `4db83ff`, krill 저장소 |

## 데스크톱 (A)

- 사이드바 268px, 레일은 **macOS 76px / 그 외 44px**(신호등 자리). 사용자 조절 범위 44~480, 160px 미만이면 레일 표현. 접기 동작은 `rail`(기본)·`hide`. (A §0)
- 탭 행 46px(창 끌기 영역), 탭 35px. 탭 = 아이콘 14 → 이름(최대 170) → 상태(스피너 / 6px 점) → 닫기(활성 탭만). 새 탭 버튼 28px → 메뉴(Terminal / 에이전트 시작 / 새 space…). 오른쪽 끝 Files·Changes 토글, Windows 캡션 버튼도 탭 행에 그림. (A §1)
- 시트: 반지름 11, 오른쪽·아래 8px 여백. 페인 헤더 32px(아이콘 → 이름 → `~/cwd · branch` → 상태), 포커스 테두리 1px accent, 비포커스 페인 흐림 0.15. (A §2)
- Files/Changes 패널 기본 닫힘, 폭 368(280~900), space마다 열림 상태 저장. (A §2)
- 사이드바 푸터: 머신 선택(“This computer”) + 설정 버튼. 레일에서는 아이콘 둘. (A §3)
- Spaces: 행 30px, 색칩 9px(6색, 덜 쓴 색 자동 배정), git 꼬리 `repo · branch ↑N ↓N`. **펼친 목록에는 상태 롤업이 없다**(“Agent state lives in the agents list”), 레일에서만 글리프. (A §4)
- Agents: 행 30px, 아이콘 15 → 제목 → 보조 → 경과 시간(`<1m`/`Nm`/`Nh`/`Nd`, hover 시 고정 아이콘) → 상태 마크. 정렬 Priority(기본) / space별. Pinned 묶음 맨 위, Idle 묶음 기본 접힘. 빈 상태 문구 있음. (A §5)
- 빈 space 화면 “No space open”, 데몬 끊김은 터미널마다 `[reconnecting to core…]` 배지만(전역 배너 없음), 토스트 폭 340 오른쪽 아래. (A §6)
- 명령 팔레트 폭 620 / Go to 피커(탭·space·에이전트, needs you 표시). (A §7)
- 글자 크기 10~16 사이 10단계, 반지름 4·5·6·7·9·11. (A §8)

## 모바일 (B)

- 목록: herdr Inbox = needs you → done → working → idle, 파란 점 = 안 읽음, 오른쪽 밀기 고정·읽음 / 왼쪽 밀기 Esc. orca = 상태별 묶음, idle은 끝에 한 줄로 접힘, 행 2~3줄(제목·시간 / 상태·미리보기 / 위치). (B M1)
- Chat UI(orca): 사용자 메시지만 말풍선(최대 88%), 에이전트 답은 본문. 입력 대기·권한 요청은 하단 카드(선택지 / `Not now` / `Stop` / `Answer in terminal`). 연결 끊김은 컴포저 위 한 줄 + Reconnect, 오프라인 입력은 큐. 채팅↔터미널 전환은 세션 액션 시트. (B M2)
- 터미널: orca = 보이는 입력칸 없이 키 툴바 하나(ctrl·esc·tab·D-pad·Shortcuts·붙여넣기·기록, Ctrl/Alt sticky, 상태별 smart key). herdr = 키 바 + 작성 상자(한 번에 붙여넣고 Enter). 글꼴 핀치(기준 13pt, 최소 8pt, 기기별). (B M3)
- 떠날 때(orca): 설정의 host별 고정값 `Phone size` / 1·5·30분 뒤. **떠날 때마다 묻는 화면은 orca에서 찾지 못함.** (B 떠날 때)
- 데스크톱 오버레이(orca): 폰 조작 중 `Your phone is in control` + Take back, 끝난 뒤 남은 폰 크기 `Still sized for your phone` + Restore / Restore all(접을 수 없음). (B 떠날 때)
- 연결 상태 낱말: Connecting / Connected / Disconnected / Reconnecting, 짧게 회복되는 끊김은 표시하지 않음. (B 공통)

## 이 run이 근거 없이 정한 것 (설계 결정, 근거 아님)

- 다음·이전 에이전트 이동을 Needs you 우선순위로 (herdr에서 확인 안 됨).
- 산호색 로고 전용 (로고 샘플 약 `#f07455` vs blocked `#f0705f`).
- krill의 done = “끝났지만 아직 안 봄”을 모바일에서도 Done 묶음 + 안 읽음 점으로 표현 (herdr 방식).

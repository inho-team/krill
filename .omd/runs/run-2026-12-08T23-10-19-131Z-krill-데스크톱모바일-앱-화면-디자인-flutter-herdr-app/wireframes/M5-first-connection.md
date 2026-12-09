# 모바일 첫 연결 (M5-first-connection)

- 목적: 첫 실행에서 컴퓨터를 연결하고 M1로 간다. 여정: 첫 실행(MF) → M5 → 성공 → M1(`journey.mmd`). (iteration 2) `journey.mmd`에 M5 노드와 "M5 → 성공 → M1" 간선이 들어갔다(예전 "journey에 M5 노드가 없다"는 메모는 낡아 삭제). 이후 앱을 열 때(M0)는 M1로 바로 간다(journey의 M0 → M1).
- 권위: `screens.md` M5 행과 체크포인트 #1 결정 4, `system/graph.draft.json`(v6 후보, 비권위, `first-connection` 컴포넌트; (iteration 3) v5 → v6 반영, 이 문서의 화면 내용은 변하지 않았다), `copy/strings.json`(`m5.*`, `common.retry`). 표기·범례·기준 프레임은 `M1-session-list.md` 머리와 같다(390pt, `px` = 논리 픽셀). 영어 병기는 terminology 외 임시.
- (iteration 2) 포커스는 `M1-session-list.md`의 "포커스 이동 규칙 (모바일)" 한 절이 정한다. 기호: 오류는 ✕가 든 원(✕원)이고 `!`는 응답 필요 전용이다(`components_states.rules`).
- 연결 방법(QR·SSH·Tailscale 등)은 전송 방식이 미결정이라 **의도적으로 비운 자리**로만 그린다. 방법을 추정해 그리지 않는다. 연결 방법 문구·실패 원인 한 줄·연결 중 취소는 `copy/strings.json`에서도 열린 슬롯(`m5.method.slot`, `m5.failure.reason`, `m5.connecting.cancel`)이다.

## 레이아웃 (ASCII) — ① 첫 화면

```text
+----------------------------------------------------+
| 9:41                 (상단 안전 영역: OS 제공)     |
+----------------------------------------------------+
| (세로 가운데 단일 열 · 가운데 정렬)                |
|                                                    |
|               [로고 마크]                   (1)    |
|                 krill                       (2)    |
|  폰에서 내 컴퓨터의 에이전트를 확인하고            |
|  답해요                                     (3)    |   `m5.tagline`
|  에이전트는 컴퓨터에서 코드를 짜 주는 AI           |
|  도구예요. 연결하려면 그 컴퓨터에서 krill이 먼저   |
|  실행 중이어야 해요.                        (3a)   |   `m5.prereq`
|                                                    |
| +- 연결 방법 자리 (Connection method) ----+        |
| |  비어 있음 — 전송 방식 미정             |  (4)   |   `m5.method.slot`(열린 슬롯)
| |  (제목·항목·안내 문구 전부 미정)        |        |
| +-----------------------------------------+        |
|                                                    |
| [            컴퓨터 연결                   ]  (5)  |   `m5.connect`
+----------------------------------------------------+
| (하단 안전 영역: 홈 인디케이터 / 시스템 내비)      |
+----------------------------------------------------+
```

### 영역 주석

| # | 영역 | 토큰·컴포넌트 | 치수·동작 |
| --- | --- | --- | --- |
| 1 | 로고 마크 | 에셋 `krill-logo`(`assets/brand/mark.png`), 산호색 `color.brand.coral`은 로고 전용 | 원본 파일만 쓴다(`typography_assets.rules`). 크기 값은 graph에 없음(열린 질문 2) |
| 2 | "krill" 글자 | `ui-title`(16px 600) 사용 여부 미정 → 글자 로고 에셋인지 텍스트인지 열린 질문 2 | `color.text.primary`, 가운데 정렬 |
| 3 | 한 줄 설명 | `mobile-body`(15px) `color.text.muted` | 문구는 Phase 7. 줄바꿈 허용 |
| 3a | 전제 문구 (최종 정합) | `m5.prereq` "에이전트는 컴퓨터에서 코드를 짜 주는 AI 도구예요. 연결하려면 그 컴퓨터에서 krill이 먼저 실행 중이어야 해요." (Agents are AI coding tools running on your computer. krill must already be running on that computer to connect.) | `m5.tagline` 바로 아래 보조 줄. 에이전트가 무엇인지와 연결 전에 할 일을 말한다. 글자 역할·색은 graph에 선언이 없어 정하지 않았다(열린 질문 2). 연결 방법은 말하지 않는다 |
| 4 | 연결 방법 자리 | `first-connection` 안의 슬롯, 테두리 `color.border.default`(1px, 점선 여부 unresolved), 안쪽 글자 `mobile-meta` `color.text.muted`, 모서리 `radius.mobile.surface`(12px) | 내용·높이 미정. 실제 UI가 정해지면 이 자리를 채운다. 슬롯이 비어 있다는 표시는 개발 문서용 — 제품 화면에서는 슬롯 자체를 숨길지도 열린 질문 3 |
| 5 | 주 버튼 | `primary-button`, 바탕 `color.accent.base`, 글자 `color.accent.foreground`(8.08:1), `radius.row`(7px), 높이 `size.touch.min`(48px) 이상, 폭은 좌우 `space.mobile.edge`(16px) 안 전체 | 한 화면의 주 동작. 라벨 `m5.connect` "컴퓨터 연결". 하단 안전 영역 위 |

- 레이아웃 문법: 가운데 정렬 단일 열(screens.md). 세로 위치는 로고~버튼 묶음을 가운데 두되 200%에서 넘치면 스크롤(아래).

## 상태 델타 (screens.md M5 ①~④)

### ② 연결 중 — `first-connection` connecting, `primary-button` loading

```text
+----------------------------------------------------+
|               [로고 마크]                          |
|                 krill                              |
| +- 연결 방법 자리 (비어 있음) -------------+       |
| +-----------------------------------------+        |
| [        연결 중…  (진행)                  ]        |   `m5.connecting`
+----------------------------------------------------+
```

- 라벨 폭을 유지하고 진행 표시를 붙이며 중복 실행을 막는다(`primary-button` loading). 진행 표시 모양은 graph에 없음(`unresolved`). 연결 중 취소 가능한지는 열린 질문 4(`m5.connecting.cancel`은 열린 슬롯). 화면 리더에 `m5.live.connecting` "컴퓨터에 연결하는 중이에요" 알림(polite).

### ③ 연결 실패 — `first-connection` failed, `primary-button` error

```text
+----------------------------------------------------+
|               [로고 마크]                          |
|                 krill                              |
| [✕원] 연결하지 못했어요                            |   `m5.failed.title`
|       {원인 한 줄 — 원인 목록 unresolved}          |   `m5.failure.reason`(열린 슬롯)
| +- 연결 방법 자리 (비어 있음) -------------+       |
| +-----------------------------------------+        |
| [            다시 시도                     ]        |   `common.retry`
+----------------------------------------------------+
```

- 원인 + 다시 시도(screens.md). 원인 분류는 전송 방식이 정해져야 알 수 있어 문구·목록 모두 `unresolved`(Phase 7 임시 자리). (iteration 2) 오류는 **✕가 든 원** + `color.feedback.error` + 문구를 함께 쓴다(`!`·삼각형 아님). 색에만 기대지 않는다. 에러는 live region(assertive)으로 알림. 입력했던 연결 방법 값은 유지(방법 UI가 생기면).

### ④ 성공 → M1

```text
+----------------------------------------------------+
| [        연결됐어요                        ]           |   `m5.connected`
|         |                                          |
|         v                                          |
| M1 에이전트 목록 (로딩 → 정상)                     |
+----------------------------------------------------+
```

- `primary-button` success 상태를 잠깐 보인 뒤 M1로 이동. 이동 후 M1은 처음엔 ③ 로딩(`M1-session-list.md`). (iteration 1) 첫 연결 뒤 그 컴퓨터의 떠날 때 기본값은 **5분 뒤 복원**(사용자 결정)으로 시작하고 M4에서 바꾼다. 알림 권한 요청 시점은 열린 질문 5.

## 상태 5종 매핑

| 상태 | 처리 |
| --- | --- |
| Empty | 첫 화면 ① 자체가 빈 시작 화면. 연결 방법 자리는 의도적 빈 슬롯 |
| Loading | ② 연결 중(`primary-button` loading). 진행 표시 모양 `unresolved` |
| Error | ③ 실패 + 다시 시도. 원인 `unresolved`, 색 `color.feedback.error` |
| Success | ④ `primary-button` success → M1 |
| Skeleton | `not-applicable`: 정적 단일 열이라 불러올 콘텐츠 영역이 없다(junior 의견) |

## 접근성 · 안전 영역 · 200% 글자

- 포커스: 모바일 포커스 이동 규칙(`M1-session-list.md`) 한 절만 따른다. M5를 열면(첫 실행) 첫 포커스는 화면 제목 "krill"이다(예전 열린 질문 6 해소). 읽기·탭 순서: (로고는 장식, 읽지 않음) → "krill" 제목 → 설명 → 전제 문구(`m5.prereq`) → (연결 방법 슬롯 내용 — 미정) → 주 버튼. 성공해 M1로 가면 M1 화면 제목이 첫 포커스다. 연결 실패로 화면 안의 문구가 바뀐 뒤의 포커스는 규칙에 문구가 없다(열린 질문 6 잔여).
- 터치 대상: 주 버튼 높이 ≥ 48px(`size.touch.min`), 폭 전체.
- 안전 영역: 주 버튼과 아래 여백은 홈 인디케이터/시스템 내비 영역 안. 소프트 키보드가 열리는 입력은 이 화면에 아직 없음(연결 방법이 정해지면 재검토).
- 200% 글자: 단일 열이라 줄바꿈하고 순서(로고 → 이름 → 설명 → 전제 문구 → 슬롯 → 버튼)를 유지한다. 내용이 화면보다 길어지면 전체가 세로 스크롤되고 주 버튼은 맨 아래 안전 영역 위에 남는다(고정할지 스크롤에 둘지는 열린 질문 7). 최소 폭 320에서도 가로 스크롤 없음.
- 대비(sheet 기준): `color.text.primary` 15.18:1, `color.text.muted` 6.17:1, 버튼 `color.accent.foreground` on `color.accent.base` 8.08:1. 로고 산호색은 UI 강조에 쓰지 않는다(`experience.avoid`).
- 동작 줄이기: 진행 표시가 모션이면 정지 표현이 필요(모양 unresolved).

## 열린 질문 (M5)

1. (iteration 2 일부 해소) `journey.mmd`에 M5 노드가 생겼고 첫 실행 → M5 → M1이 그려졌다. 남은 것: 컴퓨터 추가(두 번째 컴퓨터)가 M5를 재사용하는지, 연결이 이미 있는 앱 재실행이 M5를 건너뛴다는 명시 규칙(journey는 M0 → M1로만 그림).
2. 로고 마크 표시 크기, "krill" 글자가 별도 에셋인지 텍스트인지, 전제 문구 `m5.prereq`의 글자 역할·색. (최종 정합) 한 줄 설명 문구는 `m5.tagline`로 정해졌다.
3. 연결 방법 슬롯: 전송 방식(03 "다음 단계에서 정할 것")이 정해지기 전 제품 빌드에서 슬롯을 숨길지, "컴퓨터 연결" 버튼이 방법 없이 무엇을 하는지. 이 문서는 틀만 그렸다.
4. 연결 중 취소 동작과 시간 초과 기준.
5. (iteration 1) 컴퓨터 기본값(M4) 초기값은 5분 뒤 복원으로 확정. 남은 것: 알림 권한 요청 시점(푸시가 journey M0에 있음).
6. (iteration 2 해소) 화면 리더 첫 포커스 = 화면 제목(모바일 포커스 이동 규칙).
7. 200%에서 주 버튼 고정 여부.
8. 진행 표시·점선 테두리 등 graph에 없는 시각 처리, `ui-icons` unresolved.
9. (최종 정합) `m5.prereq`의 "krill이 먼저 실행 중이어야 해요"는 전송 방식이 정해지면(`m5.method.slot`) 맞는지 다시 확인해야 하는 전제다(`copy/microcopy.md` 열린 항목 23).

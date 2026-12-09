# krill 구독 한도 표시 설계

2026-12-09 사용자 승인(방식 1: 세션이 알려 주는 값을 받기).

## 목적

orca agent usage([02-orca 기능: agent usage](../../analysis/02-orca.md#기능-agent-usage)) 가운데 사용자가 먼저 원한 "지금 한도가 얼마나 남았나"를 옮긴다. Claude와 Codex 구독의 창(5시간·주간 등)별 사용률과 초기화 시각을 데몬이 모아 CLI·GUI·폰에 낸다.

## 범위

- 대상: Claude, Codex.
- 비목표: 토큰·비용 통계(다음 작업), 다른 공급자, 계정 전환, GUI 칩.

## 방식

| 후보 | 장단점 | 선택 |
| --- | --- | --- |
| 세션이 알려 주는 값 | 인증 토큰과 비공개 API를 쓰지 않는다. 최근에 쓴 에이전트만 값이 있어 "언제 기준"을 함께 보인다 | 선택 |
| 한도 API 직접 조회 | 쓰지 않을 때도 값이 있지만 키체인 접근 창, 비공개 형식, 429가 따른다. orca도 Claude는 statusLine으로 옮겼다 | 버림 |

## 동작

- **Claude:** krill이 Claude를 띄울 때 넣는 `--settings`에 `statusLine`(`krill hook statusline`)을 더한다. Claude 2.1.80 이상은 statusLine 입력 JSON에 `rate_limits.five_hour`·`seven_day`(`used_percentage`, `resets_at`)를 싣는다. 명령은 아무것도 출력하지 않아 화면의 상태 줄을 비워 둔다(지금 전역 statusLine도 출력이 없다). Claude가 초당 여러 번 부르므로 세션 디렉터리의 표시 파일로 15초에 한 번만 데몬에 `usage.report`를 보낸다(orca와 같은 간격).
- **Codex:** 요청 때 `$CODEX_HOME/sessions`(기본 `~/.codex/sessions`)에서 가장 최근 rollout JSONL을 찾아 끝부분(최대 256 KiB)에서 마지막 `token_count` 이벤트의 `rate_limits`(`primary`·`secondary`의 `used_percent`, `window_minutes`, `resets_at`, `plan_type`)를 읽는다. 기준 시각은 그 줄의 `timestamp`다. 상주 감시는 두지 않는다.
- Claude 보고는 데몬 메모리에만 둔다. 데몬을 재시작하면 다음 statusLine 보고까지 비어 있다(내 판단).
- Claude 보고가 바뀌면 `usage` 이벤트를 보낸다.

## 와이어

- `usage.limits` → `{providers: [{provider, windows: [{window_minutes, used_percent, resets_at?}], plan?, observed_ms?}]}`. `resets_at`은 Unix 초.
- `usage.report {provider, windows, plan?}`: 세션 훅이 보낸다.
- 이벤트 `{"type":"usage","provider":…}`.

## CLI

- `krill usage`: 공급자별로 창마다 "5시간 42% 사용 · 2시간 10분 뒤 초기화", 기준 시각("3분 전")을 보인다. 값이 없으면 "최근 기록 없음".

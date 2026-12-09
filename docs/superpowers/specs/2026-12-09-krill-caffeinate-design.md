# krill caffeinate 설계

2026-12-09 사용자 승인.

## 목적

krill 데몬은 에이전트가 도는 머신에서 상시 실행된다. 에이전트가 작업하는 동안 머신이 유휴 절전에 들어가면 작업이 멈춘다. orca의 caffeinate([02-orca 기능: caffeinate](../../analysis/02-orca.md#기능-caffeinate))를 데몬으로 옮겨 데몬 단독으로, 그리고 원격 클라이언트에서도 모드를 바꿀 수 있게 한다.

## 목표와 비목표

- 목표: 모드 `on`(항상), `agent`(작업 중인 에이전트가 있을 때만), `off`. 처음 값은 `agent`. 모드는 데몬 상태 파일에 저장해 재시작 뒤에도 유지한다.
- 목표: 상태 조회와 모드 변경 RPC, 상태 변화 이벤트, CLI `krill caffeinate [on|agent|off]`.
- 비목표: 화면 절전과 덮개 닫힘 절전은 막지 않는다. 시스템 유휴 절전만 막는다.
- 비목표: Linux 지원(보류 결정). Linux에서는 `supported: false`로 알린다.
- 비목표: GUI 상태 표시줄(GUI 계획에서 RPC를 쓴다).

## 방식

| 후보 | 장단점 | 선택 |
| --- | --- | --- |
| OS 명령·호출 | macOS는 절전 방지가 필요할 때만 `/usr/bin/caffeinate -i -s -w <데몬 pid>`를 띄우고 해제 때 종료한다. 데몬이 죽으면 `-w`로 함께 끝나 이전 세대가 남지 않는다. Windows는 전용 스레드에서 `SetThreadExecutionState(ES_CONTINUOUS \| ES_SYSTEM_REQUIRED)`를 잡고 해제 때 풀고 끝난다 | 선택 |
| macOS IOKit 직접 호출 | 자식 프로세스는 없지만 unsafe와 CoreFoundation 문자열 처리가 늘어난다 | 버림 |

## 동작

- 데몬은 터미널마다 마지막으로 `Working`을 본 시각을 기억한다(저장하지 않음). `Working`이 아닌 상태가 오거나 터미널이 끝나면 지운다. 2시간 동안 새 `Working` 보고가 없으면 그 터미널은 작업 중이 아닌 것으로 본다(orca lease와 같은 값).
- 재시작 직후에는 상태 책(book)에 `Working`으로 남아 있는 터미널을 지금 시각으로 다시 센다.
- 판정: `on`이거나, `agent`이면서 유효한 작업 중 터미널이 하나 이상이면 절전 방지를 잡는다. 그 밖에는 놓는다.
- 만료 기한은 기존 제어 스레드의 대기 시간에 합쳐 별도 타이머 스레드를 두지 않는다.
- 잡기에 실패하면 진단을 남기고 오류 문구를 상태에 싣는다. 같은 실패를 반복하지 않도록 모드를 다시 설정할 때까지 재시도하지 않는다. macOS 자식이 밖에서 종료됐으면 다음 판정 때 다시 띄운다.
- 상태가 바뀌면(모드 또는 실제 잡힘 여부) `power` 이벤트를 보낸다.

## 와이어

- `power.status` → `{mode, active, supported, working, error?}`. `working`은 유효한 작업 중 터미널 수.
- `power.set_mode {mode}` → 같은 상태.
- 이벤트 `{"type":"power","mode":…,"active":…}`.
- 프로토콜 버전은 2를 유지한다. 2는 아직 릴리스되지 않았고(v0.2.0은 1), GUI 계획 3도 같은 버전에 이벤트를 더했다(내 판단).

## 빌더에게 남긴 것

- Windows 호출은 `windows-sys`(이미 잠금 파일에 있는 0.61.2)의 `Win32_System_Power`로 하고, unsafe는 그 모듈 하나에만 `#[expect(unsafe_code)]`로 연다.
- CLI 출력 문구.

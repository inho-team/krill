# 다시 붙기 재생 정리와 터미널 크기 소유 설계

2026-12-09 사용자 승인. GUI·모바일 착수 전에 데몬과 프로토콜에 넣는 선행 작업이다. 근거는 [Flutter spike 결과](../../krill/flutter-spike-results.md)의 "다시 붙기와 데몬" 절, DESIGN.md의 phone-size-strip·size-chip·choice-sheet, 확정된 모바일 결정(폰 크기로 줄이기, 떠날 때 유지 또는 N분 뒤 복원, 데스크톱 Restore)이다.

## 1. 재생 정리

### 문제

attach는 꼬리(최대 1 MiB)를 재생한 뒤 실시간 출력으로 넘어간다. 꼬리에 남은 터미널 질의(커서 위치, 장치 속성 등)를 렌더러가 다시 처리해 답신이 현재 셸에 입력된다.

### 설계

- `krill_core::replay::strip_queries`가 재생 바이트에서 답신을 부르는 시퀀스를 지운다. 대상: ENQ, CSI `n`(DSR·CPR), CSI `c`(DA1·2·3), CSI `$p`(DECRQM), CSI `>q`(XTVERSION), CSI `?u`(키보드 프로토콜 질의), 보고형 CSI `t`(11·13·14·15·16·18·19·20·21), 매개변수 중 `?`가 있는 OSC(색·클립보드 질의), DCS `+q`·`$q`. 나머지 바이트는 그대로 둔다. 실시간 출력은 건드리지 않는다.
- `AttachParams.resume`(선택): 클라이언트가 이미 표시한 절대 위치. 데몬은 그 뒤부터만 재생한다.
- `AttachResult`에 `replay_bytes`(스트림으로 보낼 정리된 재생 길이)와 `live_start`(실시간 출력의 절대 시작 위치)를 더한다. 재생 프레임과 실시간 프레임은 섞이지 않는다.
- CLI attach는 lag 뒤 다시 붙을 때 `resume`을 보내고, 재생이 끝나면 표시 위치를 `live_start`로 맞춘다.
- 비목표: 꼬리보다 오래된 화면의 정확한 복원(데몬 VT 화면 상태는 메모리를 늘린다).

## 2. 터미널 크기 소유

### 상태

| 모드 | 뜻 | 크기 변경 반영 |
| --- | --- | --- |
| `desktop` | 기본 | 데스크톱 viewer의 resize |
| `phone_driving` | 폰이 붙어 조작 중 | 소유한 폰 viewer의 resize만. 데스크톱 resize는 `desktop_size`로 기억만 한다 |
| `phone_sized` | 폰이 떠났고 폰 크기가 남음 | 없음. 데스크톱 resize는 기억만 한다 |

- attach에 `role`(`desktop` 기본, `phone`)을 둔다. CLI는 `desktop`이다.
- 폰이 attach하면 그 viewer가 소유자가 되고 `phone_driving`이 된다. 처음 들어올 때 현재 크기를 `desktop_size`로 남긴다. 다른 폰이 나중에 붙으면 소유가 옮겨 간다.
- 소유한 폰 viewer가 떠나면 `phone_sized`가 되고, 정책이 N분이면 `restore_at`(Unix ms)을 기록한다.
- 되찾기·복원은 소유자를 비우고 `desktop_size`를 적용한 뒤 `desktop`으로 돌린다. 소유자가 비었으므로 폰의 늦은 resize는 반영되지 않는다.
- 데스크톱 입력을 막는 일은 GUI가 맡는다. 데몬은 상태만 알린다.

### 정책

- `SizePolicy { restore_after_minutes: Option<u32> }`. `None`은 폰 크기 유지. 허용 값은 1~1440분.
- 컴퓨터 기본값(처음 5분)과 터미널별 덮어쓰기를 저장 상태에 둔다.

### RPC와 이벤트

| 메서드 | 매개변수 | 동작 |
| --- | --- | --- |
| `term.size.reclaim` | `id` | 그 터미널을 데스크톱 크기로 되돌린다 |
| `term.size.restore_all` | 없음 | `phone_sized`인 터미널 전부를 되돌리고 id 목록을 돌려준다 |
| `term.size.policy` | `id`(선택) | 터미널 정책(없으면 기본값 적용 결과)과 컴퓨터 기본값을 돌려준다 |
| `term.size.set_policy` | `id`(선택), `policy` | `id`가 없으면 컴퓨터 기본값을 바꾼다. 터미널 정책을 `null`로 주면 기본값을 따른다 |

- `TermInfo.size`에 모드와 `restore_at_ms`를 싣는다.
- 이벤트 스트림에 `size` 이벤트(`id`, 모드, cols, rows)를 더한다.

### 타이머와 재시작

- 복원 기한은 기존 제어 스레드가 `wait_timeout`으로 기다린다. 새 상주 스레드는 없다.
- 모드, `desktop_size`, 정책, `restore_at`은 저장 상태에 남는다. 데몬이 다시 뜨면 `phone_driving`은 폰 연결이 없으므로 `phone_sized`로 바꾸고 정책대로 기한을 잡는다.

## 프로토콜

`PROTOCOL`을 2로 올린다. 새 필드는 모두 `serde(default)`다.

## 접근

| 방식 | 판단 |
| --- | --- |
| 데몬이 재생에서 질의를 지움 + 재생 길이 제공 | 선택. 모든 클라이언트에 바로 적용 |
| 재생 끝 프레임 종류 추가 | 버림. 모든 클라이언트를 고쳐야 하고 얻는 정보는 길이와 같다 |
| 마지막 resize가 이기는 현행 유지 | 버림. 폰의 늦은 resize가 되찾기를 덮는다 |

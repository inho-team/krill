# 봇, 티켓, 일정, 예약 작업

krill 봇은 홈 폴더(`~/krill/bots/<이름>/`)에서 도는 에이전트(Claude 또는 Codex) 세션입니다. 데몬은 봇 목록, 티켓, 일정, 예약 작업을 장부로 들고 있고, 판단은 봇이 `krill` 명령으로 합니다. 봇은 스스로 깨어나지 않습니다. 사용자가 말을 걸거나, 비서가 깨우거나, 자기 예약 작업이 돌 때만 움직입니다.

명령의 전체 옵션은 `krill <명령> --help`로 봅니다. 결과를 스크립트에서 읽으려면 `krill --json <명령>`을 씁니다.

## 시각 입력

시각은 사용자 시간대로 읽고 보여 줍니다. 시간대는 `~/.krill/config.toml`의 `[user] timezone`이고, 없으면 시스템 시간대입니다.

```toml
[user]
timezone = "Asia/Seoul"
quiet_hours = "23:00-07:00"

[jobs]
max_parallel = 2
```

- 쓸 수 있는 형식: `2026-12-10T15:00`, `today 15:00`, `tomorrow 9am`, `tomorrow 12:30pm`, `2026-12-10`(자정)
- 일정 알림(`--remind`)은 시작 기준 `-15m`, `-2h`, `-1d`도 받습니다.
- `+2m`처럼 지금 기준 상대 시각은 받지 않습니다. 몇 분 뒤 일정은 `today 15:02`처럼 시각을 적습니다.

## 비서 만들기

비서는 봇 하나에게 맡기는 역할입니다. 사용자의 일정과 봇들 사이 조율을 맡고, 다른 봇을 깨울 수 있는 유일한 봇입니다. krill은 비서를 자동으로 만들지 않습니다.

```sh
krill bot create secretary --role secretary
krill job list --bot secretary
```

비서를 만들면 예약 작업 세 개가 함께 생깁니다.

| 작업 | 일정 | 하는 일 |
| --- | --- | --- |
| `look-around` | `every 60m` | 담당자 없는 티켓, 멈춘 티켓, `blocked` 티켓, 오늘·내일 일정, 봇 상태, 최근 작업 결과를 살펴봅니다. 조용한 시간(`quiet_hours`, 기본 23:00–07:00)이나 지난번과 바뀐 것이 없고 2시간 안에 일정이 없으면 건너뜁니다 |
| `briefing` | `30 8 * * *`(매일 08:30) | 하루 브리핑을 써서 Inbox로 보냅니다. 건너뛰지 않습니다 |
| `wiki-curate` | `0 21 * * *`(매일 21:00) | 봇 노트와 사용자가 넣은 원본을 위키 변경 묶음으로 정리해 Inbox에 올립니다. 승인을 기다리는 묶음이 있거나 미처리 재료가 없으면 건너뜁니다. 자세한 내용은 [위키 안내](wiki.md)를 봅니다 |

위키보다 먼저 만든 비서에게는 데몬이 시작할 때 `wiki-curate`를 한 번만 더합니다. 사용자가 지운 `wiki-curate`는 다시 만들지 않습니다.

비서의 성격과 말투는 `~/krill/bots/secretary/SOUL.md`에서 고칩니다. 같은 폴더의 `CLAUDE.md`와 `AGENTS.md`는 krill이 다시 만드는 파일이니 고치지 않습니다.

## 일반 봇 만들기와 대화

```sh
krill bot create web --soul-file ./web-soul.md
krill bot open web
krill bot send web "로그인 화면 오류 로그를 봐 줘"
krill bot list
krill bot show web
```

- `--agent codex`로 Codex 봇을 만들 수 있습니다. 기본은 Claude입니다.
- `krill bot open`은 Home Chat 터미널을 띄우고 터미널 ID를 출력합니다. `krill attach <ID>`로 붙습니다.
- `krill bot send`로 보낸 말은 Home Chat 입력에 `[from me]` 머리말과 함께 들어갑니다. Home Chat이 꺼져 있으면 이전 대화를 이어서 다시 띄웁니다.
- `krill bot set web --model <모델>`, `--display-name`, `--soul-file`로 설정을 바꿉니다. `krill bot archive web`은 봇을 보관하고 홈 폴더는 남깁니다. 보관하면 Home Chat 터미널과 그 봇의 실행 중이거나 대기 중인 예약 작업도 끝냅니다.

일반 봇은 비서에게만 메시지를 보낼 수 있습니다. 사용자에게는 Home Chat 답이나 티켓(담당자 `me`, 또는 사용자가 참조하는 티켓의 `blocked`)으로 알립니다. 사용자 Inbox에 직접 알림을 보내는 것은 비서와 예약 작업뿐입니다.

봇에게 보내는 메시지는 `krill bot send`로만 보냅니다. `krill orchestration send`·`ask`·`reply`는 홉 수를 세지 않고 보낸 터미널을 발신자로 남기므로, 받는 쪽이 `bot:<이름>`이거나 봇 Home Chat 터미널(`term:<ID>`)이면 `krill bot send`를 쓰라는 오류로 거절합니다.

## 티켓

티켓은 봇마다가 아닌 전역 일감입니다. 담당자는 한 명(봇 이름 또는 `me`)이고 참조자는 여럿 둘 수 있습니다.

```sh
krill ticket create --title "로그인 오류 고치기" --assignee web --watch secretary --due "tomorrow 18:00"
krill ticket list
krill ticket list --mine
krill ticket show 1
krill ticket comment 1 "@secretary 진행 상황을 알려 줘"
krill ticket update 1 --status blocked --blocked-reason "API 키가 필요함"
krill ticket assign 1 me
krill ticket confirm 1
```

- 상태: `open` → `in-progress` → `blocked` → `done` 또는 `cancelled`. 닫은 티켓은 `open`으로 다시 열 수 있습니다. `blocked`에는 이유가 필요합니다.
- 담당자가 상태를 바꿉니다. 참조자는 댓글만 답니다. 사용자는 무엇이든 바꿀 수 있습니다.
- 담당 봇이 정해지거나 누가 댓글을 달면 담당 봇이 깨어납니다. 입력에 `[from me · ticket #1]` 같은 머리말이 붙습니다.
- 참조 봇은 티켓이 `blocked`·`done`이 되거나 댓글에서 `@이름`으로 불릴 때만 깨어납니다. 그 밖의 변경은 다음에 깨어날 때 요약으로 받습니다.
- 사용자가 만든 티켓은 사용자(`me`)가 자동으로 참조합니다. 사용자가 담당자면 참조하지 않습니다. 받고 싶지 않으면 `krill ticket unwatch <ID> me`로 끕니다. 봇이 만든 티켓은 자동으로 참조하지 않습니다.
- 사용자가 담당자·참조자인 티켓이 `blocked`가 되거나 사용자에게 넘어오면 Inbox에 올라옵니다.
- 완료(`done`)된 티켓에는 확인 방법(`evidence`)이 붙습니다. `ticket list`의 `근거` 열과 `ticket show`의 `evidence=` 줄로 봅니다.
  - `user`(사용자 확인): 사용자가 완료로 바꿨거나 `krill ticket confirm`으로 확인했습니다.
  - `verified`(검증됨): 봇이 완료로 바꿨고, 연결된 run(`krill ticket link-run`)에서 취소되지 않은 작업이 모두 울타리 검사를 통과했습니다.
  - `reported`(보고만 됨): 봇이 완료로 바꿨지만 아무도 확인하지 않았습니다. 직접 확인했다면 `krill ticket confirm <ID>`를 실행합니다.
  - `-`(확인 정보 없음): 이 기능이 생기기 전에 완료된 티켓입니다.
  - 일반 터미널에서 실행한 에이전트도 사용자(`me`)로 기록됩니다. 그래서 그런 에이전트가 완료로 바꾼 티켓도 `user`로 남습니다.

봇끼리 서로 깨우며 끝없이 주고받지 않도록 메시지마다 홉을 셉니다. 홉 4를 넘는 메시지는 보내지 않고 Inbox에 `hop_refused`로 남깁니다. 내용을 확인한 뒤 `krill inbox resend <번호>`로 홉 0부터 다시 보낼 수 있습니다.

## 일정

```sh
krill agenda add --title "치과" --at "tomorrow 15:00" --remind -1h
krill agenda add --title "보고서 마감" --at "2026-12-12T18:00" --kind deadline --ticket 1
krill agenda list
krill agenda list --today
krill agenda update 2 --at "tomorrow 16:00"
krill agenda rm 2
```

- 목록은 기본으로 오늘부터 7일을 보여 주고, 티켓 마감도 `deadline`으로 함께 보입니다.
- 알림 시각이 되면 Inbox에 `reminder` 항목이 생깁니다. 이때 에이전트는 띄우지 않으므로 모델 비용이 들지 않습니다.

## 예약 작업

```sh
krill job create --bot web --name nightly-check --schedule "0 2 * * *" --prompt "어제 오류 로그를 요약해 줘."
krill job create --bot web --name hello --schedule "in 1m" --prompt "Say hello."
krill job list
krill job runs 3
krill job pause 3
krill job resume 3
krill job run 3
krill job rm 3
krill job pause-all
```

- 일정 문법: `every 30m`, `every 2h`, 5필드 cron, ISO 시각(1회), `in 30m`(1회). cron은 사용자 시간대로 읽습니다. 1회 일정은 실행되면 꺼집니다.
- 정한 시각에 봇 홈(또는 `--cwd`)에서 새 에이전트 터미널(`job:<봇>:<작업>`)이 뜨고, 에이전트가 끝나거나 유휴가 되고 약 30초 뒤에 내려갑니다. 출력 없이 30분이 지나면 실패로 끝냅니다.
- 마지막 답이 실행 기록의 요약이 됩니다. 알릴 것이 없으면 봇이 `[SILENT]`만 답하고, 그때는 Home Chat 메모나 알림을 남기지 않습니다.
- `--notify`는 `always`, `on-failure`(기본), `never`입니다.
- 같은 작업이 아직 돌고 있으면 그 회차는 `skipped`, 맥이 잠든 동안 놓친 회차는 하나로 합쳐 실행합니다(`--no-catch-up`이면 실행하지 않습니다). 세 번 연속 실패하면 작업을 끄고 Inbox에 알립니다.
- 멈춘 작업을 다시 켜면 멈춘 동안의 회차는 건너뜁니다. 바로 한 번 돌리려면 `krill job run`을 씁니다.
- 동시에 도는 작업은 기본 2개입니다(`[jobs] max_parallel`).

## Inbox

```sh
krill inbox list
krill inbox list --all
krill inbox show 4
krill inbox done 4
krill inbox resend 5
```

Inbox에는 비서의 알림(`notify`), 일정 알림(`reminder`), 티켓 알림(`ticket_blocked`, `ticket_to_me`), 예약 작업 문제(`job_failed`, `job_disabled`, `job_blocked`, `env_missing`), 홉 제한(`hop_refused`), 위키 변경 묶음(`wiki_batch`)과 묶음 충돌(`wiki_conflict`)이 올라옵니다. 푸시 게이트웨이가 있으면 폰에도 알림이 갑니다.

`krill inbox done`은 항목을 완료로 바꿉니다. 다만 승인을 기다리는 위키 묶음의 `wiki_batch` 항목은 닫을 수 없고, 묶음을 앱이나 기기에서 적용하거나 거절하면 저절로 닫힙니다([위키 안내](wiki.md)). `wiki_conflict` 항목은 확인한 뒤 `done`으로 닫습니다.

## 환경 스냅샷 새로 고치기

데몬이 혼자 에이전트를 띄울 때(예약 작업, 꺼진 Home Chat 재시작)는 launchd의 좁은 PATH 대신 봇에 저장한 셸 환경을 씁니다. 이 환경은 사용자가 셸에서 `krill bot create`, `krill bot open`을 실행할 때 저장됩니다. 봇 세션 안에서 실행한 명령은 환경을 바꾸지 않습니다.

PATH를 바꿨거나, 새 도구를 설치했거나, Inbox에 `env_missing`이 올라오면 셸에서 다음을 실행합니다.

```sh
krill bot set web --refresh-env
```

`krill bot show web`의 `env_names`로 저장된 변수 이름을 확인할 수 있습니다. 값은 데몬 밖으로 내보내지 않습니다.

## 에이전트에게 알려 주기

`krill skills install`은 봇이 쓰는 명령과 규칙을 담은 `krill-bots` 스킬을 Claude와 Codex에 설치합니다.

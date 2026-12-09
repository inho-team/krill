# krill 봇 기반 — 봇·비서·티켓·일정·예약 작업 설계

- 날짜: 2026-12-09
- 상태: 승인됨 (2026-12-09)
- 범위: Hermes 장점 이식 네 덩어리 중 1번(봇 기반). 2번 장기 메모리, 3번 스킬 자기 업데이트, 4번 봇끼리 메시지·루프 방지·Google Calendar 연동은 이 문서가 끝난 뒤 따로 설계한다
- 선행 문서: [에이전트 도구 설계](2026-12-09-krill-agent-tools-design.md)(orchestration·worktree·agent launch), [GUI 설계](2026-12-09-krill-gui-design.md)(Chat UI·푸시), [02-orca 기능: bot](../../analysis/02-orca.md#기능-bot), [03-requirements](../../analysis/03-requirements.md)
- 참고 소스: orca `4eaacae04356849f4e104fa013bbd31551631ed6`, oh-my-hermes `ae20766b63f45548065f5fa397f1def8aaf69d10`(`~/orca/external/oh-my-hermes`), Hermes Agent `2e0157dd930767521e3f9ed1a7f61a7b59a0576d`(로컬 설치본)

## 의도와 이유

사용자는 Hermes Agent가 쓸수록 스스로 나아진다는 점(스킬 자기 업데이트, 장기 메모리, 예약 작업, 여러 봇 협업)에 끌렸다. 하지만 Hermes는 Python gateway가 모든 실행을 맡는 구조라, 데몬에 넣으면 gateway 하나가 약 270 MB를 상주시킨다(Hermes `gateway/run_idle_exit.py:5` 주석). krill 데몬 + holder 목표 150 MB와 맞지 않는다. 그래서 Hermes를 탑재하지 않고 장점을 krill에 직접 구현한다(사용자 결정, 2026-12-09).

네 장점은 모두 "봇"을 전제로 한다. 이 문서는 그 바탕인 봇, 사용자의 비서, 전역 일감(티켓), 일정, 예약 작업을 정한다. 봇의 모양은 orca bot을 따른다(사용자 결정).

## 사용자가 정한 것 (2026-12-09)

| 항목 | 결정 |
| --- | --- |
| Hermes | 탑재하지 않는다. 스킬 자기 업데이트, 장기 메모리, 예약 작업, 여러 봇 협업을 krill에 직접 구현한다 |
| 봇 | orca bot과 같다. Hermes처럼 봇마다 이름·성격(SOUL)·메모리·스킬을 따로 가진다 |
| 원본 | 스킬·메모리의 원본은 krill이 갖고 각 CLI에 배포한다 |
| 자기 업데이트 | 스킬·메모리 변경 제안은 Inbox에서 사용자가 승인해야 반영한다(3번 문서에서 설계) |
| 순서 | 봇 기반 → 장기 메모리 → 스킬 자기 업데이트 → 봇끼리 메시지·Calendar |
| 티켓 | orca Items 대신 **Tickets**라고 부른다. 봇마다가 아닌 **전역 일감**이고, **담당자**와 **참조자**가 있다 |
| 비서 | 봇 하나를 **비서**로 둔다. 사용자의 일정과 봇들 사이 조율을 맡는다. **Look around는 비서만** 하고, 다른 봇은 비서가 깨운다 |
| 일정 | krill 자체 일정을 두고, 외부 캘린더(Google Calendar)는 **선택**으로 읽기만 한다 |
| 방식 | 아래 "접근"의 A(데몬이 장부를 들고, 판단은 봇이 한다) |
| 사용자 알림 | 사용자에게 직접 알림(Inbox·푸시)을 보내는 것은 비서와 예약 작업뿐이다. 일반 봇은 Home Chat과 티켓(`blocked`, 담당자 `me`)으로만 사용자를 부른다 |

## 접근

| 방안 | 내용 | 트레이드오프 |
| --- | --- | --- |
| **A. 데몬이 장부, 봇이 판단 (선택)** | 봇 목록·티켓·일정·예약 작업을 `krill.db`와 데몬 RPC에 둔다. 데몬은 시각이 되면 세션을 띄우고, 메시지를 넣고, 알림만 보낸다. 판단은 봇(PTY 에이전트 세션)이 `krill` CLI로 데몬을 불러 한다 | 모바일·데스크톱이 같은 구조화 데이터를 바로 그린다. 홉 제한·승인 같은 안전장치가 모델 밖에 있어 우회되지 않는다. 기존 orchestration·DB를 넓히는 방식이다 |
| B. 데몬은 타이머만, 비서가 파일로 관리 | 티켓·일정을 마크다운 파일로 두고 비서가 직접 읽고 쓴다 | 코드는 가장 적다. 모바일 목록을 그리려면 파일을 파싱해야 하고, 상태 변경이 모델 성실성에 달리며, 볼 때마다 토큰이 든다 |
| C. 봇 전용 보조 프로세스를 요청 때 띄움 | 봇 로직을 데몬 밖으로 뺀다 | 상주는 피할 수 있지만 상태가 둘로 나뉘어 얻는 것이 적다 |

사용자가 A를 골랐다.

## 정한 방식

### 1. 봇

- **저장:** `bots` 테이블. `id`, `name`(고유, 소문자·숫자·`-`), `display_name`, `role`(`secretary`|`member`), `agent`(`claude`|`codex`), `model`(선택), `home`(경로), `home_terminal`(Home Chat 터미널 id, 없으면 NULL), `home_session`(Home Chat의 에이전트 대화 id, 없으면 NULL), `env`(실행 환경 스냅샷, 아래 "데몬이 에이전트를 띄우는 방법"), `created_at`, `archived_at`. `role = 'secretary'`는 부분 고유 인덱스로 한 행만 허용한다.
- **에이전트(내 판단):** 이 단계는 Claude·Codex만 받는다. krill에 Antigravity 통합(상태 감지, trust, transcript)이 아직 없어서다. Antigravity는 에이전트 통합이 생기면 더한다.
- **홈 폴더:** `~/krill/bots/<name>/`. worktree 경로(`~/krill/worktrees/…`)와 같은 뿌리를 쓴다.
  - `SOUL.md`: 역할과 성격. 사용자가 쓰고 고친다.
  - `MEMORY.md`: 빈 파일로 만든다. 채우는 규칙은 나중에 정한다.
  - `USER.md`는 만들지 않는다. 사용자 정보는 [위키 설계](2026-12-09-krill-wiki-design.md)의 `pages/profile.md`를 모든 봇이 함께 본다(2026-12-09 사용자 결정).
  - `skills/`: 빈 폴더로 만든다. 3번 문서에서 정한다.
  - `CLAUDE.md`, `AGENTS.md`: 데몬이 만드는 파일이다. 맨 위에 "krill이 만든 파일, 고치지 말 것" 주석을 둔다. 내용은 orca preamble 순서(신원 → 규칙 → 쓸 수 있는 명령 → 작업 방식)를 따른다([O/src/main/bots/bot-session-instructions.ts#L31-L63](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/bot-session-instructions.ts#L31-L63)). SOUL.md 본문을 포함하고, 비서에게는 비서용 규칙 절을 더한다. 봇 설정이나 SOUL.md가 바뀌면 Home Chat이 다음에 시작될 때 다시 만든다.
- **명령:** `krill bot create <name> [--agent claude] [--role member|secretary] [--soul-file <path>]`, `list`, `show`, `set`(display_name·agent·model), `archive`(홈 폴더는 지우지 않는다), `open`(Home Chat 터미널을 띄우거나 그 id를 돌려준다).
- **비서 기본값(내 판단):** 비서가 없을 때 `krill bot create secretary --role secretary`를 안내한다. 자동으로 만들지 않는다. 비서 SOUL.md 기본 문안은 저장소 `assets/bots/secretary-SOUL.md`에 두고 생성 때 복사한다.

### 2. Home Chat

- 봇마다 사용자와 이어지는 대화 세션 하나다(orca Home Chat, [O/src/main/bots/bot-chat-session.ts#L1-L2](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/bot-chat-session.ts#L1-L2)).
- krill에서는 봇 홈 폴더를 cwd로 한 PTY 에이전트 터미널이다. 기존 `agent launch` 경로와 trust 사전 설정을 그대로 쓰고, 터미널 label은 `bot:<name>`이다. 모바일 Chat UI는 GUI 설계의 방식(transcript를 읽어 대화로 보여 주고 답은 PTY 입력으로 보냄)을 그대로 쓴다.
- 터미널이 없거나 끝났으면 메시지가 올 때 다시 띄운다. 이때 `bots.home_session`에 저장한 대화 id를 **지정해** 이어간다(Claude `--resume <id>`, Codex는 같은 역할의 resume 옵션). 대화 id는 Home Chat 훅 payload에서 받아 저장한다. "폴더의 마지막 대화 이어가기"(`--continue`)는 쓰지 않는다. 예약 작업도 봇 홈에서 돌기 때문에 Home Chat이 방금 끝난 예약 작업 대화를 이어받을 수 있어서다(내 판단). 저장한 id로 이어갈 수 없으면 새로 시작하고 id를 바꾼다.
- **데몬이 에이전트를 띄우는 방법(내 판단):** 에이전트 실행 준비(훅 주입, 전용 에이전트 홈, trust, 셸 환경 캡처)는 CLI(frontend 계층)가 한다는 기존 결정을 지킨다. 데몬이 혼자 띄워야 할 때(예약 작업, 꺼진 Home Chat 재시작)는 같은 디렉터리의 `krill` 바이너리를 하위 프로세스로 실행해 `krill agent launch …`를 부른다. 이때 환경은 `bots.env` 스냅샷을 쓴다. 스냅샷은 사용자가 셸에서 `krill bot create`·`krill bot open`·`krill bot set --refresh-env`를 실행할 때 CLI가 지금의 `environment()` 캡처로 만들어 저장한다. launchd의 좁은 PATH 때문에 에이전트를 못 찾는 일을 막으려는 것이다. 스냅샷이 없으면 그 봇의 예약 작업은 실패로 기록하고 Inbox에 "셸에서 `krill bot set <name> --refresh-env`를 실행하라"고 남긴다.
- 유휴 Home Chat을 자동으로 끄지 않는다(orca와 같음). 에이전트 메모리는 ADE 예산 밖이라는 03 원칙을 따르고, 봇별 메모리를 화면에 보이게 하는 일은 GUI가 맡는다.

### 3. 봇에게 말 걸기와 깨우기

- 사용자, 비서, 예약 작업이 봇에게 보내는 말은 모두 기존 orchestration `messages`에 저장한다. 새 주소 형식 `bot:<name>`을 더하고, 받는 터미널은 그 봇의 Home Chat이다.
- 전달은 기존 깨우기 엔진(보류 조건, pointer, 500 ms 뒤 Enter)을 그대로 쓴다. 다만 봇 Home Chat에는 pointer 대신 **메시지 본문을 직접 입력**한다. 사람이 채팅하듯 보이게 하려는 것이다. 본문 앞에 `[from <보낸이> · ticket #<id>]` 한 줄을 붙인다(내 판단).
- 이 단계에서 봇이 보낼 수 있는 상대는 **비서와 사용자뿐**이다. 비서는 모든 봇에게 보낼 수 있다. 일반 봇끼리의 직접 메시지는 4번 문서에서 정한다.
- **홉 제한(최소):** 데몬이 메시지마다 `hop`을 기록한다. 사람이 보낸 메시지는 0이고, 봇이 받은 메시지를 처리하는 동안 보낸 메시지는 받은 메시지의 `hop + 1`이다. 어느 메시지를 처리 중인지는 보낸 터미널의 마지막 전달 메시지로 정한다. `hop`이 4를 넘으면 보내기를 거절하고 사용자 Inbox에 남긴다(`hop_refused`). 사용자는 `krill inbox resend <id>`로 hop 0부터 다시 보낼 수 있다. Hermes 기본값과 같다(`gateway/bot_loop_guard.py:39-46`). 나머지 루프 방지(중복 거부, 쿨다운)는 4번 문서에서 정한다.
- **티켓 이벤트도 홉을 잇는다(내 판단):** 봇의 댓글·담당자 변경·`@멘션`이 다른 봇을 깨우는 것은 사실상 봇끼리 대화하는 길이다. 그래서 티켓 이벤트로 깨울 때 만드는 메시지도 같은 규칙으로 `hop`을 이어받는다. 사람의 티켓 변경은 0에서 시작한다. 한도를 넘으면 깨우지 않고 티켓 이벤트만 남긴 뒤 Inbox에 올린다.
- **깨우지 않는 메모(내 판단):** 예약 작업 결과 메모와 참조 티켓 변경 요약은 `messages.wake = 0`으로 저장하고 전달 엔진이 건너뛴다. 그 봇에게 다음 메시지를 전달할 때 본문 앞에 "지난번 이후 소식" 묶음으로 붙이고 읽음 처리한다. GUI는 Home Chat 화면에 이 메모를 따로 보여 준다.
- 다른 봇은 스스로 깨어나지 않는다. 봇이 움직이는 경우는 사용자가 말을 걸 때, 비서가 깨울 때, 자기 예약 작업이 돌 때뿐이다.

### 4. 티켓

- **저장:**
  - `tickets`: `id`(정수, 사람이 부르는 번호), `title`, `body`, `status`, `assignee`(봇 이름 또는 `me`), `created_by`(`me` 또는 봇 이름), `due_at`(선택), `priority`(`low`|`normal`|`high`, 기본 normal), `blocked_reason`, `created_at`, `updated_at`, `closed_at`.
  - `ticket_watchers`: `(ticket_id, watcher)` 참조자 목록. 봇 이름 또는 `me`.
  - `ticket_events`: `ticket_id`, `at`, `actor`, `kind`(`comment`|`status`|`assign`|`watch`|`edit`), `body`, `from`/`to` 값. 댓글과 변경 이력이 모두 여기 쌓인다.
  - `ticket_runs`: `(ticket_id, run_id)`. 담당 봇이 orchestration run을 만들면 연결한다.
- **상태:** `open` → `in_progress` → `blocked` → `done` / `cancelled`. `blocked`는 `blocked_reason`이 있어야 한다. `done`·`cancelled`는 다시 `open`으로 열 수 있다.
- **담당자와 참조자(내 판단):**
  - 담당자는 한 명이고 봇이나 사용자(`me`)일 수 있다. 사용자에게 할 일을 넘기는 티켓도 비서가 일정과 함께 관리할 수 있게 하려는 것이다.
  - 담당자는 상태를 바꾼다. 참조자는 댓글만 달고 상태는 바꾸지 않는다. 사용자는 언제나 모든 것을 바꿀 수 있다.
  - 담당 봇이 정해지거나 바뀌면 그 봇을 깨운다. 다른 사람이 댓글을 달아도 담당 봇을 깨운다.
  - 참조 봇은 `blocked`·`done`이 되거나 댓글에서 `@<이름>`으로 불릴 때만 깨운다. 그 밖의 변경은 참조 봇을 깨우지 않고, 다음에 깨어날 때 "참조 중인 티켓의 새 변경" 요약으로 받는다. 변경마다 깨우면 토큰을 낭비하기 때문이다.
  - 사용자가 담당자·참조자인 티켓이 `blocked`가 되거나 사용자에게 넘어오면 Inbox에 올리고 푸시를 보낸다.
- **명령:** `krill ticket create --title … [--body|--body-file] [--assignee] [--watch <a,b>] [--due] [--priority]`, `list [--status] [--assignee] [--watching] [--mine]`, `show <id>`, `update <id> [--status] [--blocked-reason] [--title] [--due] [--priority]`, `assign <id> <who>`, `watch <id> <who>`, `unwatch`, `comment <id> <text>`, `link-run <id> <run>`.
- **권한 확인:** 호출한 봇은 `KRILL_TERMINAL_ID`로 정한다(기존 orchestration 방식). 그 터미널이 어떤 봇의 Home Chat이나 예약 작업 세션인지로 actor를 정한다. 봇이 아닌 터미널이나 CLI 직접 호출은 `me`다.

### 5. 일정(krill 자체)

- **저장:** `agenda` 테이블. `id`, `title`, `kind`(`event`|`deadline`|`reminder`), `starts_at`, `ends_at`(선택), `all_day`, `remind_at`(선택, 여러 개면 `agenda_reminders` 테이블), `ticket_id`(선택), `note`, `created_by`, `source`(`krill`, 4번에서 `google` 추가).
- 시각은 UTC로 저장하고, 데몬 설정의 사용자 시간대(`<KRILL_HOME>/config.toml [user] timezone`, 없으면 시스템 시간대)로 보여 준다.
- 티켓의 `due_at`은 일정 목록에 `deadline`으로 함께 보인다. 따로 행을 만들지 않고 조회할 때 합친다.
- **알림:** `remind_at`이 되면 데몬이 사용자에게 푸시와 Inbox 항목을 보낸다. 비서 세션을 띄우지 않으므로 모델 비용이 없다.
- **명령:** `krill agenda add --title … --at … [--end] [--kind] [--remind <시각|-15m>] [--ticket]`, `list [--from] [--to] [--today]`, `show`, `update`, `rm`.

### 6. 예약 작업

- **저장:** `jobs` 테이블. `id`, `bot`, `name`, `schedule`, `prompt`, `cwd`(봇 홈 또는 worktree 선택자), `enabled`, `next_run_at`, `last_run_at`, `last_status`(`ok`|`failed`|`skipped`|`missed`), `failure_streak`, `catch_up`(기본 true), `notify`(`always`|`on_failure`|`never`, 기본 `on_failure`), `created_by`. 실행 기록은 `job_runs`(`job_id`, `started_at`, `ended_at`, `status`, `terminal`, `summary`)에 둔다.
- **스케줄 문법:** Hermes와 같은 범위로 받는다. `every 30m`, `every 2h`, 5필드 cron, ISO 시각(1회성), `in 30m`(1회성)이다(Hermes `cron/jobs.py:788`). 파싱은 `cron` 크레이트 또는 같은 역할의 크레이트를 쓴다. 라이선스는 `deny.toml` 허용 목록 안에서 고른다.
- **타이머(메모리 원칙):** 60초 폴링을 하지 않는다. 데몬이 가장 가까운 `next_run_at`까지 잠들고, 작업이 바뀌면 다시 계산한다. 예약 작업과 일정 알림이 같은 타이머를 쓴다. 다만 macOS의 단조 시계는 잠든 동안 흐르지 않으므로, 잠드는 시간은 최대 15분으로 자르고 깨면 벽시계로 다시 비교한다(내 판단). 예약 작업·일정 알림이 하나도 없으면 타이머를 아예 두지 않는다.
- **한 번만 실행:** 세션을 띄우기 **전에** `next_run_at`을 다음 회차로 저장한다(Hermes `cron/scheduler_tick.py:171`의 at-most-once).
- **놓친 회차:** 깨어나서 보니 지난 회차가 있으면, 주기의 절반(최소 2분, 최대 2시간) 안이면 바로 실행한다. 그보다 늦었고 `catch_up`이면 여러 회차를 **한 번으로 합쳐** 실행하고 나머지는 `missed`로 기록한다(Hermes `cron/missed_runs.py:78-115`, `cron/jobs.py:945-966`).
- **실행:** 봇의 새 PTY 에이전트 터미널을 `cwd`에서 띄우고 프롬프트를 넘긴다. label은 `job:<bot>:<name>`, 환경변수 `KRILL_JOB_ID`를 넣는다. 프롬프트 앞에 "예약 작업이다, 결과를 한 문단으로 요약하고 끝내라, 알릴 것이 없으면 `[SILENT]`만 써라"를 붙인다(Hermes `[SILENT]` 관례).
- **종료:** 에이전트 상태가 done이나 idle이 된 뒤 30초가 지나면 데몬이 SIGTERM을 보낸다(orca `stopUntilIdle`, [O/src/main/bots/bot-background-run.ts#L316](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/bot-background-run.ts#L316)). blocked가 되면 끄지 않고 사용자 Inbox에 올린다. 출력 없이 30분이 지나면 실패로 끝낸다.
- **결과:** transcript의 마지막 assistant 메시지를 `job_runs.summary`에 저장한다. `[SILENT]`가 아니면 그 봇의 Home Chat에 기록용 메모로 남기되 깨우지는 않는다. `notify`에 따라 사용자 Inbox와 푸시에도 올린다.
- **실패:** 재시도하지 않고 다음 회차를 기다린다. `failure_streak`이 3이 되면 작업을 끄고 사용자 Inbox에 올린다(내 판단).
- **동시성:** 이전 실행이 아직 돌고 있으면 그 회차는 `skipped`다. 동시에 도는 예약 작업 세션은 기본 2개(`config.toml [jobs] max_parallel`)이고, 넘으면 다음 빈자리에 실행한다.
- **재귀 방지:** `KRILL_JOB_ID`가 있는 세션에서는 `krill job create`를 거절한다(Hermes가 cron 세션에서 cronjob 도구를 끄는 것과 같은 목적).
- **만드는 사람:** 사용자, 그리고 봇 자신(자기 이름의 작업만). 비서는 모든 봇의 작업을 만들고 고칠 수 있다.
- **명령:** `krill job create --bot … --schedule … --prompt … [--cwd] [--notify] [--no-catch-up]`, `list`, `show`, `pause`, `resume`, `run`(지금 한 번), `rm`, `runs <id>`. 전역 긴급 정지 `krill job pause-all`.

### 7. 비서의 Look around

- 비서의 예약 작업 두 개로 구현한다. 비서 봇을 만들 때 함께 만든다(내 판단).
  - `look-around`: 기본 `every 60m`. 사용자 설정의 조용한 시간(기본 23:00–07:00)에는 건너뛴다.
  - `briefing`: 기본 매일 08:30(사용자 시간대).
- **재료:** 실행 전에 데몬이 비서 홈에 `look-around.md`를 쓴다. 프롬프트는 이 파일을 읽으라고 지시한다.
  - 담당자가 없는 티켓
  - 24시간 넘게 변화가 없는 `in_progress` 티켓
  - `blocked` 티켓
  - 오늘과 내일의 일정·마감
  - 봇별 상태(Home Chat 상태, 돌고 있는 예약 작업)
  - 지난 Look around 이후 끝난 예약 작업 결과
  - 지난 Look around 이후 바뀐 티켓
- **변화 없으면 건너뛰기:** 재료의 요약 digest가 지난번과 같고 앞으로 2시간 안에 일정이 없으면 `look-around`를 띄우지 않고 `skipped`로 기록한다. 토큰을 아끼려는 것이다(내 판단). `briefing`은 건너뛰지 않는다.
- **비서가 하는 일**(SOUL·규칙 절에 적는다):
  - 담당자 없는 티켓에 담당 봇을 정하고 깨운다.
  - 멈춘 티켓의 담당 봇에게 상태를 묻는다.
  - 사용자 판단이 필요한 것은 사용자에게 올린다.
  - 일정 충돌과 다가오는 마감을 알린다.
  - 브리핑을 써서 사용자에게 보낸다.
- 사용자에게 보내는 말은 `krill notify --title … --body …`로 한다. Inbox 항목을 만들고 푸시를 보낸다. 비서와 예약 작업 세션만 쓸 수 있다.

### 8. 데몬·계층·RPC

- 새 저장 연산은 `krill-core`의 `store`에 둔다. 마이그레이션은 기존 `MIGRATIONS` 목록에 다음 버전으로 더한다.
- 타이머, 세션 띄우기, 홈 파일 생성은 `krill-daemon`에 둔다. 새 RPC 메서드와 이벤트(`bots.*`, `tickets.*`, `agenda.*`, `jobs.*`, `notify`)는 `krill-protocol`에 더한다. 계층 표는 바꾸지 않는다.
- GUI·모바일이 구독할 이벤트: 티켓 변경, 일정 알림, 예약 작업 시작·종료, notify.
- **사용자 Inbox(내 판단):** 지금 Inbox는 터미널 메일함뿐이라 사용자용 저장소를 새로 둔다.
  - `inbox` 테이블: `id`, `kind`(`notify`|`ticket_blocked`|`ticket_to_me`|`reminder`|`job_failed`|`job_disabled`|`job_blocked`|`hop_refused`|`env_missing`), `title`, `body`, 관련 id(`ticket_id`, `job_id`, `agenda_id`, `message_id`, `bot`), `created_at`, `done_at`.
  - 명령: `krill inbox list [--all]`, `show <id>`, `done <id>`, `resend <id>`(`hop_refused`만).
  - GUI의 "응답 필요" 묶음은 기존 터미널 상태와 이 Inbox를 함께 보여 준다.
- **푸시(내 판단):** GUI 설계의 게이트웨이 경로와 "게이트웨이에 내용을 보내지 않는다" 원칙을 지킨다. 터미널이 없는 알림은 새 `kind: "inbox"`와 Inbox 항목 id만 보내고, 앱이 데몬에서 내용을 가져와 알림 문구를 만든다. 게이트웨이·폰 앱의 `kind` 목록과 페이로드 검증을 함께 넓힌다. 게이트웨이가 없으면 Inbox 항목만 남긴다.

### 9. 화면

이 단계의 필수 범위는 데몬, RPC, CLI다. GUI 화면(봇 목록과 Home Chat 진입, 티켓 목록·상세, 오늘 일정, Inbox의 notify 항목)은 같은 계획의 뒷부분 작업으로 둔다. 시각 기준은 DESIGN.md를 따르고, 화면 구성은 그때 OmD 와이어프레임으로 정한다(내 판단).

## 목표

이 단계가 끝나면 다음이 된다.

1. `krill bot create`로 비서와 일반 봇을 만들면 홈 폴더와 생성 파일이 생기고, `krill bot open`으로 Home Chat이 뜬다.
2. 사용자가 CLI(나중에 앱)로 봇에게 말을 걸면 Home Chat에 본문이 들어가고, 꺼져 있었으면 이전 대화를 이어 다시 뜬다.
3. 티켓을 만들고 담당자·참조자를 정하면, 규칙대로 담당 봇이 깨어나 일하고 상태를 바꾼다. 참조 봇은 정한 경우에만 깨어난다.
4. 일정과 리마인더를 넣으면 시각에 맞춰 Inbox 항목과 푸시가 나온다(게이트웨이가 있을 때).
5. 예약 작업이 정한 시각에 한 번만 돌고, 결과가 기록되며, 끝나면 세션이 내려간다. 맥이 잠든 동안 놓친 회차는 하나로 합쳐 실행된다.
6. 비서의 Look around와 브리핑이 돌고, 변화가 없으면 Look around를 건너뛴다.
7. 봇·티켓·일정·예약 작업이 없을 때 데몬 상주 메모리가 이 단계 전과 비교해 1 MB 넘게 늘지 않는다. 예약 작업이 있을 때도 실행 중이 아니면 데몬 외 프로세스는 0개다.

## 비목표

- 장기 메모리의 쓰기 규칙, 스냅샷 주입, 과거 대화 검색(2번)
- 스킬 자기 업데이트와 Inbox 승인(3번)
- 일반 봇끼리의 직접 메시지, 중복 거부·쿨다운 루프 방지, 그룹 대화방, Google Calendar 연동(4번)
- orca 커넥터(Slack·Linear·GitHub), 팀원 공유, 링크 공유
- 봇별 MCP 도구 릴레이, OAuth 로그인
- Home Chat 유휴 자동 종료

## 실패 조건

동작하더라도 다음이면 실패로 본다.

- 예약 작업이 같은 회차에 두 번 돈다.
- 잠에서 깬 뒤 놓친 회차를 여러 번 몰아서 실행한다.
- 예약 작업·일정 알림이 하나도 없는데 데몬이 주기적으로 깨어난다. 있을 때도 15분보다 자주 깨어나 확인한다.
- 봇끼리 서로를 깨우며 끝없이 메시지를 주고받는다(홉 제한 우회).
- 사용자 입력 중인 터미널에 봇 메시지가 끼어든다(기존 보류 조건 위반).
- 비서가 아닌 봇이 스스로 주기적으로 깨어난다.
- 예약 작업 세션이 끝난 뒤에도 남는다.

## 제약

- 코드 규칙(`CLAUDE.md`)과 `scripts/check-rust.sh`를 통과한다.
- 새 외부 크레이트는 `deny.toml` 허용 라이선스 안에서 고른다. 허용 목록에 없으면 사용자에게 먼저 묻는다.
- 사용자 전역 파일은 기존 trust 사전 설정 예외 말고는 건드리지 않는다. 봇 파일은 모두 `~/krill/bots/` 아래에 둔다.
- macOS 먼저. Windows는 빌드와 CI만 유지한다.

## 빌더에게 맡기는 것

- 테이블·인덱스의 세부 열 타입과 이름
- 스케줄 파싱 크레이트 선택(라이선스 조건 안에서)
- Codex·Antigravity의 "마지막 대화 이어가기" 정확한 옵션
- `look-around.md`의 정확한 형식과 digest 계산 방법
- 비서 SOUL.md 기본 문안과 생성 `CLAUDE.md`·`AGENTS.md`의 문구
- RPC 메서드 이름과 페이로드 모양(기존 규칙을 따름)

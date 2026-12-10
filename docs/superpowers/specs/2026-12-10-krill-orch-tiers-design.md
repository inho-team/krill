# krill orchestration 등급 슬롯·계약 울타리·넘겨받기·위임 사슬 설계

- 날짜: 2026-12-10
- 상태: 초안. 메인 세션(melody-25)이 결정을 대신 확인했다. 사용자 승인 대기
- 선행 문서: [에이전트 도구 설계](2026-12-09-krill-agent-tools-design.md) §3 orchestration, [봇 기반 설계](2026-12-09-krill-bots-foundation-design.md)(사용자 Inbox·푸시)
- 현재 코드: `crates/krill-core/src/orch/`(runs, tasks, dispatches, messages, preamble), `crates/krill-protocol/src/orch.rs`, `crates/krill/src/commands/orchestration/worker.rs`, `crates/krill/src/agents/config.rs`, `skills/krill-orchestration/SKILL.md`

## 의도와 이유

사용자는 코디네이터(Claude)가 여러 워커(주로 Codex)에게 일을 많이, 안전하게 맡기기를 바란다. 원칙은 "계약은 코디네이터가 먼저 못 박고, 워커는 정해진 울타리 안에서만 움직인다"이다(사용자, 2026-12-10).

- **코디네이터가 직접 하는 일:** 아키텍처, DB 스키마, 공통 타입·API 인터페이스(계약), 인증·결제 같은 핵심 로직, 최종 리뷰.
- **워커에게 맡기는 일:** 계약이 확정된 뒤의 개별 화면·엔드포인트·테스트 구현. 큰 기능을 통째로 맡기지 않고 작은 단위로 쪼개 뿌린 뒤 깐깐하게 리뷰한다.
- **워커가 같은 곳에서 두 번 이상 막히면** 코디네이터가 넘겨받는다.
- **모델 등급:** 가벼운 일(보일러플레이트·DTO·단위 테스트 초안·단순 CRUD), 화면 일(명세·레퍼런스를 보고 UI·스타일), 핵심 일(백엔드 로직·상태 관리·버그 수정)마다 다른 모델과 추론 강도를 쓴다.

사용자는 이 방식을 krill이 직접 지원하되 추상화해서 "누구든 등급을 1개, 2개, 3개 쓸 수 있게" 하자고 했다.

질문 처리에도 원칙이 하나 더 있다(사용자 지시, 메인 세션 경유). 질문은 바로 위 단계에서 먼저 해결한다. 워커의 질문은 코디네이터에게만 간다. 코디네이터가 코드·문서·기존 결정으로 답할 수 없는 것만 모아서, 선택지와 추천을 붙여 사용자에게 올린다. 이 위임 사슬(워커 → 코디네이터 → 사용자)을 orchestration의 기본 동작으로 둔다.

## 목표·비목표·실패 조건

**목표**

1. **등급 슬롯:** 사용자가 슬롯마다 에이전트·모델·추가 인자를 정의한다. task에는 작업 종류만 적으면 krill이 종류를 슬롯에 연결한다. 슬롯이 1–3개 어느 경우에도 동작한다.
2. **계약 울타리:** task에 허용 경로, 금지 경로, 완료 기준 명령을 둔다. 데몬은 `worker_done` 때 diff를 검사하고 완료 기준 명령을 직접 실행한 뒤에만 완료로 처리한다.
3. **반복 막힘 넘겨받기:** 같은 task가 정한 횟수만큼 실패하면 재시도를 막는다. 코디네이터에게 넘겨받기를 권한다. 슬롯 승격 재시도도 한 번 허용한다.
4. **위임 사슬:** 워커의 질문과 escalation은 코디네이터에게만 간다. 코디네이터는 사용자에게 결정 묶음을 올리고, 답은 코디네이터에게 자동으로 돌아온다.

**비목표**

- 데몬이 스스로 워커를 띄우거나 재시도하는 것. 승격도 코디네이터가 실행한다.
- 파일 안에서 시험 함수만 지우거나 약하게 고치는 것을 잡는 일. 리뷰에 맡긴다.
- 워커 결과를 코디네이터 브랜치에 병합하는 일. 지금처럼 코디네이터가 한다.
- 데스크톱·모바일 앱의 결정 화면. 이번 범위는 데몬·프로토콜·CLI·스킬과 Inbox 데이터까지다. Inbox 항목은 앱이 버튼으로 그릴 수 있는 구조로 남기고, 화면은 GUI 작업이 이 RPC 위에 붙인다(내 판단. 앱 코드를 다른 세션이 고치고 있어서).

**실패로 보는 것**

- 상주 프로세스·루프·설정 캐시가 생긴다. 설정은 `worker-start` 때만 읽고, 검사 스레드는 검사가 끝나면 끝난다.
- 사용자나 코디네이터 모르게 비싼 모델이 돈다.
- 워커가 완료 기준 명령을 정하거나 바꿀 수 있다. 명령은 사용자 권한으로 실행되므로 이것은 권한 상승이다.
- 울타리 검사가 워커 worktree의 파일을 지우거나 되돌린다. 검사는 읽기와 지정된 명령 실행만 한다.
- 울타리를 쓰지 않는 기존 사용(`worker-start --agent --model`)의 동작이 바뀐다.
- 사용자에게 푸시가 연달아 간다.

## 사용자·메인 세션이 정한 것

| 항목 | 결정 | 누가 |
| --- | --- | --- |
| 울타리 강도 | A안: 데몬이 diff 검사와 완료 기준 명령 실행을 강제하고, 통과해야 완료로 처리한다 | 사용자 |
| 작업 종류 | krill이 고정한다. 등급 1 `boilerplate`·`test`, 등급 2 `ui`, 등급 3 `logic`·`bugfix` | 메인 세션 |
| 슬롯 구조 | `~/.krill/config.toml` 전역, `[[orch.slots]]` 낮은 등급부터 순서 있는 목록, `name`·`agent`·`model`·`args`. 추론 강도는 `args`에 둔다 | 메인 세션 |
| 슬롯 보강 | task·`worker-start` 단위로 덮어쓰기를 허용하고 명시값이 우선한다. 슬롯은 선택 기능이다. 설정은 `worker-start` 때만 읽는다 | 메인 세션 |
| `current` 거부 | 울타리가 있는 task는 `--worktree current`를 거부한다 | 메인 세션 |
| 위임 사슬 | A안: 새 `decision` 유형, 사용자 Inbox 항목, `waiting_user` 상태. 항목별 선택·자유 입력·"추천대로"를 받는다. 묶인 task만 멈춘다. run당 열린 묶음 하나. receipts 멱등 | 메인 세션 |
| 워커 수신자 고정 | 워커의 question·escalation은 자기 run 코디네이터로만 간다. escalation 사유는 구조화한다 | 메인 세션 |
| 넘겨받기 | 울타리 실패도 횟수에 넣고 `check_key`를 기록한다. `handover_after` 기본 2, 같은 `check_key`가 연속 2회 실패해도 넘겨받는다. `FAILURE_LIMIT` 3은 절대 상한이다. handover 뒤에는 승격 재시도 1회만 허용한다. `task-takeover`를 둔다. 슬롯마다 `on_repeat`를 둔다 | 메인 세션 |
| 승격 실행 | 코디네이터가 한다. 데몬은 권장 명령만 적는다 | 메인 세션 |
| takeover 검사 | 경로 울타리는 건너뛴다. 시험 파일 삭제와 패키지·lock 변경은 경고로 기록해 보고에 넣는다 | 메인 세션 |
| 검사 실패 처리 | 같은 워커에게 한 번 돌려보낸다. 워커 터미널이 이미 끝났거나 응답하지 않으면 바로 코디네이터에게 보낸다 | 메인 세션 |
| 나머지 기본값 | 아래 "정한 방식"의 계약 파일, 기준 커밋, diff 검사 목록, 명령 실행·시간 제한·출력 상한, 동시 검사, 인자 조립, CLI·RPC | 내 제안, 메인 세션 승인 |

## 방식 (검토한 안)

**울타리 강도**

| 안 | 내용 | 판단 |
| --- | --- | --- |
| **A. 데몬이 강제 (선택)** | `worker_done` 뒤 검사 중 상태로 두고, 데몬이 diff 검사와 완료 기준 명령을 돌린다. 통과해야 완료 | 사용자 선택. "울타리 안에서만"을 실제로 보장하는 유일한 안이다. 검사 프로세스는 끝나면 사라진다 |
| B. 경로만 데몬, 빌드는 워커 | 데몬은 git diff만 보고, 빌드·테스트 결과는 워커 보고에 의존 | 데몬은 가볍지만 워커가 거짓으로 "통과"라고 보고할 수 있다 |
| C. 기록·경고만 | 위반이 있어도 완료로 처리하고 보고에 붙인다 | 막지 못한다 |

**위임 사슬**

| 안 | 내용 | 판단 |
| --- | --- | --- |
| **A. `decision` 유형 + Inbox + `waiting_user` (선택)** | 구조화된 질문 묶음을 Inbox에 올리고, 답이 코디네이터에게 자동으로 돌아온다 | 폰에서 버튼으로 고르고 답이 자동으로 돌아가는 흐름에 맞다 |
| B. 기존 티켓 재사용 | 담당자 `me`, `blocked` 티켓 | 봇 티켓과 섞이고 선택지·추천 구조가 없다 |
| C. 스킬 안내만 | Home Chat이나 notify로 글을 올린다 | 대기 상태와 답의 복귀가 없다 |

**승격 실행 주체**

| 안 | 판단 |
| --- | --- |
| **코디네이터 (선택)** | 지금 에이전트 argv는 CLI가 준비한다(`worker.rs`). 데몬이 띄우려면 실행 준비를 데몬으로 옮겨야 해서 변경이 커진다. 비용을 모르는 사이에 쓰지 않는다 |
| 데몬 자동 | 빠르지만 데몬이 config 읽기와 에이전트 실행을 맡게 되고, 비싼 모델이 몰래 돌 수 있다 |

## 정한 방식

### 1. 등급 슬롯

**설정** (`~/.krill/config.toml`, `KRILL_HOME`을 따른다)

```toml
[orch]
handover_after = 2        # 기본 2
max_parallel_checks = 2   # 기본 2 (bots DEFAULT_MAX_PARALLEL 관례)

[[orch.slots]]            # 위에서 아래로 갈수록 상위 등급
name = "light"
agent = "codex"
model = "gpt-6.2-luna"
args = ["-c", "model_reasoning_effort=low"]
on_repeat = "handover"    # handover(기본) | promote

[[orch.slots]]
name = "core"
agent = "codex"
model = "gpt-6.2-sol"
args = ["-c", "model_reasoning_effort=medium"]
on_repeat = "handover"

[orch.kinds]              # 선택. 종류를 슬롯에 직접 연결해 기본 접기를 덮어쓴다
ui = "light"
```

- `agents/config.rs`의 `Config`는 `deny_unknown_fields`라 `[orch]` 테이블을 받도록 넓힌다. 데몬 쪽 config 읽기(봇)도 이 테이블을 허용해야 한다.
- 슬롯 `name`은 저장소 안에서 겹치면 안 된다. `agent`는 `claude`나 `codex`다. 잘못된 설정은 `worker-start`를 거부하고, 파일 경로와 키를 오류 메시지에 담는다(기존 config 오류 관례).
- krill은 모델 이름과 에이전트별 추론 강도 옵션을 해석하지 않는다. `args`를 그대로 붙인다.

**작업 종류 (고정)**

| 종류 | 등급 | 뜻 |
| --- | --- | --- |
| `boilerplate` | 1 | 보일러플레이트, DTO·타입, 단순 CRUD |
| `test` | 1 | 단위 테스트 초안 |
| `ui` | 2 | 명세·레퍼런스를 보고 화면·컴포넌트·스타일 |
| `logic` | 3 | 백엔드 로직, 상태 관리 |
| `bugfix` | 3 | 버그 수정 |

목록 밖의 종류는 거부한다. 새 종류는 krill 업데이트로 넣는다.

**종류를 슬롯으로 접기**

1. `[orch.kinds]`에 연결이 있으면 그 슬롯을 쓴다.
2. 연결이 없으면 슬롯 수 n으로 등급 g(1–3)를 순번에 대응시킨다. 순번 = `round((g-1) × (n-1) / 2)`(0부터)이고, 반올림은 위쪽이다.
   - n=1이면 모두 0번 슬롯으로 간다.
   - n=2이면 등급 1은 0번, 등급 2·3은 1번으로 간다.
   - n=3이면 등급대로 간다.
   - n이 4 이상이면 이 식대로 퍼진다.

**인자 조립 순서** (CLI `worker-start`)

```
에이전트 = --agent  >  슬롯.agent
적용 슬롯 = 에이전트가 슬롯의 agent와 같으면 선택한 슬롯, 다르면 없음
argv     = 기본 인자  +  슬롯 인자  +  ["--model", 모델]  +  ["--", preamble]
  기본 인자 = 기존 규칙 그대로: --no-agent-args → 없음, --agent-arg 반복 → 그것, 아니면 config [agents.<agent>].args 또는 권한 우회 기본값
  슬롯 인자 = 적용 슬롯이 있을 때 --slot-arg 반복 → 그것, 아니면 적용 슬롯의 args
  모델      = --model  >  적용 슬롯의 model  >  없음
```

- `--slot`으로 슬롯을 직접 고를 수 있다. 그러면 `--kind`보다 우선한다.
- 슬롯을 설정하지 않았거나 `--kind`·`--slot`이 모두 없으면 지금과 똑같이 `--agent`(필수)와 `--model`로 동작한다.
- `--kind`나 `--slot`을 줬는데 슬롯 설정이 없으면, `--agent`가 있을 때 슬롯 없이 진행하고 종류만 기록한다. `--agent`도 없으면 거부한다.
- 명시한 `--agent`가 슬롯의 agent와 다르면 슬롯의 인자·모델을 제외하고, 명시한 `--model`은 사용한다. 이때 dispatch의 `slot`과 `slot_index`는 비운다.
- 해석된 에이전트·모델·인자는 기존대로 `WorkerPrepare` receipt에 들어간다. dispatch에는 `kind`를 기록하고, 적용 슬롯이 있으면 `slot`(이름)과 `slot_index`도 기록한다. 슬롯 설정은 CLI가 해석한다.
- `krill orchestration slots`는 해석된 슬롯 표와 종류→슬롯 표를 보여 준다. 코디네이터가 고르기 전에 쓴다.

### 2. 계약 울타리

**울타리를 켜는 조건:** task에 허용 경로(`allow`)나 완료 기준 명령(`done_cmds`)이 하나라도 있을 때다. 둘 다 없으면 울타리는 꺼지고 지금과 똑같다. 울타리가 켜지면 금지 규칙(시험 파일 삭제 금지, 패키지·lock 변경 금지)이 항상 함께 켜진다.

**task 울타리 필드**

| 필드 | 뜻 |
| --- | --- |
| `allow` | 수정해도 되는 경로 glob 목록. 비면 "경로 제한 없음"이다(금지 경로와 금지 규칙은 그대로 적용) |
| `deny` | task별 금지 경로 glob |
| `done_cmds` | 완료 기준 명령 목록(순서대로) |
| `verify_timeout` | 검사 전체 시간 제한(초). 기본 1800, 최대 3600 |

**계약 파일 지정**

- run 단위로 `run-contract --add <glob>`을 쓴다. 그 run의 울타리 task 전부에서 금지 경로가 된다. 코디네이터는 계약 파일을 먼저 커밋하고 여기에 올린다.
- 저장소 `krill.toml`의 `[orch] protected = [...]`는 그 저장소의 모든 울타리 task에서 금지다.
- 최종 금지 = run contract ∪ krill.toml protected ∪ task deny ∪ `krill.toml` 자체. 금지가 허용보다 우선한다.
- **`krill.toml` 읽는 시점:** 데몬이 task 생성 트랜잭션에서 코디네이터 쪽 저장소 루트의 `krill.toml` `[orch]`(`protected`, `done_cmds`, `test_patterns`, `package_patterns`)를 읽어 task의 `fence` JSON에 스냅샷을 저장한다. 검사에는 저장된 스냅샷을 사용한다. 울타리 task에서 `krill.toml` 자체는 항상 금지 경로다.
- glob은 gitignore 문법이고, worktree 루트 기준이다. krill-core가 이미 쓰는 `ignore` 0.4.35의 override 매처로 판정한다. 새 의존성은 없다.

**완료 기준 명령의 출처**

- 명령은 사용자 권한으로 실행된다. 그래서 코디네이터가 task를 만들 때 준 명령이나 저장소 `krill.toml`의 `[orch] done_cmds` 기본값만 받는다.
- 워커(dispatch에 묶인 터미널)가 보내는 `task-create`·`task-update`·`run-contract`는 울타리 필드를 바꿀 수 없다. 데몬이 호출자가 활성 dispatch의 워커 터미널이면 거부한다.
- preamble에 명령을 보여 주지만, 워커가 보고에 다른 명령을 적어도 데몬은 무시한다.
- `krill.toml` 기본값은 task에 명령이 없을 때만 쓴다. 이때 task가 울타리를 켜는 조건은 `allow`가 있을 때로 한정한다.

**기준 커밋**

- 울타리 task를 `--worktree new`로 띄우면 base는 코디네이터 worktree의 HEAD 커밋이다. 지금은 `origin/<기본 브랜치>`라서(`projects/create.rs` `resolve_base`) 먼저 커밋한 계약이 워커에게 없다.
  - 코디네이터 worktree의 계약 경로(run contract)에 커밋하지 않은 변경이 있으면 거부한다. 오류에 해당 파일 목록을 담는다.
  - 계약 경로 밖의 미커밋 변경은 거부하지 않고 건너뛴다. 건너뛴 파일 수와 처음 몇 개 경로를 `worker-start` 결과와 코디네이터 보고에 넣는다. 코디네이터가 워커에게 무엇이 빠졌는지 알게 하려는 것이다.
- 경로 지정(`--worktree <path>`)이면 bind 시점의 그 디렉터리 HEAD를 기준으로 한다. 그 경로가 코디네이터 cwd와 같으면 `current`와 같게 보고 거부한다.
- 기준 커밋은 dispatch의 `base_commit`에 기록하고, 검사 대상 경로는 `workdir`에 기록한다(worktree id가 없는 경로 지정도 다루기 위해).

**diff 검사** (`krill-core`, git 명령 래퍼 사용)

- 대상: `base_commit` 대비 워커 workdir의 모든 변화다. 커밋된 변경(`git diff --name-status <base> HEAD`), 미커밋 변경, 추적되지 않은 파일(`git status --porcelain`)을 모두 본다. 이름 바꾸기는 옛 경로 삭제와 새 경로 추가로 본다.
- 판정:
  - `path`: 바뀐 경로가 `allow`에 없거나(allow가 비지 않았을 때) 금지 경로에 걸리면 실패한다.
  - `tests`: 시험 파일 패턴에 맞는 파일이 삭제되면 실패한다.
  - `packages`: 패키지 파일 패턴에 맞는 파일이 추가·수정·삭제되면 실패한다.
- 시험 파일 패턴(고정): `tests/`, `__tests__/`, `*_test.*`, `*.test.*`, `*_spec.*`, `test_*.py`. `krill.toml [orch] test_patterns`로 더할 수 있다.
- 패키지 파일 패턴(고정): `Cargo.toml`, `*.lock`(`Cargo.lock`, `yarn.lock`, `uv.lock`, `pubspec.lock`, `bun.lock` 등), `*-lock.json`, `*-lock.yaml`, `*.lockb`, `package.json`, `pubspec.yaml`, `go.mod`, `go.sum`, `pyproject.toml`, `requirements*.txt`, `Gemfile*`, `Podfile*`, `build.gradle*`. `krill.toml [orch] package_patterns`로 더할 수 있다. `*lock*`처럼 넓게 잡지 않는다. `lock.rs`, `clock.rs` 같은 소스 파일까지 걸리기 때문이다(내 판단).
- `check_key`: `path:<첫 위반 경로>`, `tests`, `packages`, `cmd:<명령 순번>`, `worker_failed`, `start_failed`.

**완료 기준 명령 실행** (`krill-daemon`)

- workdir에서 데몬의 자식 프로세스로 돌린다. Unix는 `/bin/sh -c <cmd>`이고 새 프로세스 그룹을 쓴다. Windows는 기존 `agent_cli`의 셸 실행 방식을 따른다.
- 순서대로 돌리고, 첫 실패에서 멈춘다. diff 검사가 실패하면 명령은 돌리지 않는다.
- 시간 제한은 명령당 600초이고, 검사 전체는 `verify_timeout`이다. 넘으면 프로세스 그룹에 SIGTERM을 보내고, 5초 뒤 SIGKILL을 보낸다. 시간 초과는 실패이며 `check_key`는 `cmd:<n>`이다.
- 출력(stdout과 stderr를 합친 것)은 명령당 끝 64 KiB만 메모리에 둔다(`agent_cli/process.rs` `OUTPUT_LIMIT` 관례). 메시지에는 끝 16 KiB를 넣는다(`transcript::MAX_TEXT` 관례).
- 환경 변수는 워커 터미널을 띄울 때 쓴 환경(`WorkerSpawn`의 `RunParams.env`, CLI가 코디네이터 셸에서 준비한 값)을 쓴다. 데몬이 launchd 서비스로 떠 있으면 사용자 셸의 PATH(cargo, pnpm 등)가 없을 수 있기 때문이다. 여기서 `KRILL_TERMINAL_ID`만 뺀다. takeover는 코디네이터가 `task-takeover`를 부를 때 CLI가 넘긴 환경을 쓴다(내 판단).

**동시 검사**

- 전체 동시 검사는 `[orch] max_parallel_checks`개다(기본 2). 데몬은 이 값을 검사를 시작할 때 config에서 읽는다. 데몬 쪽 config 읽기는 이 키 하나뿐이고, 캐시하지 않는다.
- 나머지는 대기한다. 대기 순서는 `verifying`으로 바뀐 시각 순이다. 대기열은 DB의 `verifying` 상태 자체다. 검사 스레드는 대기가 비면 끝나고, 새 `worker_done`이 오면 다시 띄운다.
- 코디네이터 보고와 `worker-show`에 "검사 대기 N개"를 넣는다. 워커 빌드와 겹쳐 무거워지는 상황을 코디네이터가 보게 하려는 것이다.
- 데몬이 재시작하면 `verifying`인 dispatch를 처음부터 다시 검사한다. 검사는 멱등이다.

**검사 결과 처리**

```
worker_done(succeeded), 울타리 켜짐
  └─ dispatch: dispatched → verifying  (워커 자동 닫기 보류, 보고 메시지는 아직 코디네이터에게 보내지 않음)
       ├─ 통과 → completed, task completed, 의존 task 승격, 코디네이터에게 worker_done(+검사 요약)
       └─ 실패 → dispatch_checks에 기록, 실패 횟수 +1
            ├─ 넘겨받기 조건 충족 → §3
            ├─ 이 dispatch에서 아직 돌려보낸 적 없음 + 워커 터미널 살아 있음 + holder pid 일치
            │     → dispatched로 되돌림, bounce_count=1, 워커에게 note(위반 내용·출력 끝) + 깨우기
            │       워커는 고친 뒤 worker_done을 다시 보낸다
            └─ 그 밖 → failed, task failed, 코디네이터에게 escalation(reason=fence_violation)
worker_done(failed) → 지금과 같음(check_key=worker_failed), 넘겨받기 조건만 추가 판정
```

- 돌려보내기는 dispatch당 한 번이다.
- "응답하지 않음"은 기존 전달 보류 판정을 따른다. 터미널이 Exited·Unreachable이거나 에이전트 상태가 없으면 응답하지 않는 것으로 본다. Blocked는 살아 있는 것으로 보고 돌려보낸다. 전달은 기존 pointer 보류·재시도 규칙을 따른다.
- 같은 worker_done을 다시 보내면(receipt 같음) 기존 결과를 돌려준다. `verifying` 중에 같은 dispatch가 새 worker_done을 보내면 거부한다.

**preamble**

울타리가 켜진 task는 `=== TASK ===` 앞에 다음 절을 넣는다. 스냅샷 테스트를 갱신하고 울타리 있는 스냅샷을 하나 더한다.

```
=== CONTRACT ===
Edit only these paths: <allow 또는 "any path not forbidden below">
Never edit: <최종 금지 목록>
Do not delete or disable existing tests. Do not add, remove or upgrade packages or lock files.
Krill checks your diff and runs these commands in your worktree after worker_done:
  <done_cmds, 한 줄씩>
Run them yourself before reporting. If a check fails, Krill sends you the failure once so you can fix it.
If the contract blocks the task, send an escalation instead of working around it.
```

### 3. 반복 막힘 넘겨받기

- 실패 이벤트는 다음과 같다.
  - 워커의 `worker_done failed`
  - 시작 실패
  - `stopped`
  - 울타리 검사 실패(돌려보낸 경우 포함)
- 횟수는 두 가지다(내 판단).
  - **넘겨받기 횟수**는 task의 `retry_of` 사슬 전체에서 실패 이벤트를 센다. 돌려보낸 검사 실패도 하나로 센다. 그래서 dispatch 하나가 "검사 실패 → 돌려보냄 → 다시 실패"만으로 넘겨받기에 닿는다. 사용자가 말한 "같은 곳에서 두 번 막히면"이 이것이다. 돌려보낸 뒤 통과한 dispatch의 이벤트는 기록에만 남고 task는 완료다.
  - **절대 상한 횟수**는 지금처럼 실패로 끝난 dispatch 행 수다. 기존 `failure_count`를 그대로 쓴다. 이벤트로 세면 승격 dispatch가 첫 검사 실패에서 바로 `circuit_broken`이 되어 돌려보내기 기회를 잃기 때문이다.
- **적용 범위:** 막는 넘겨받기(재시도 거부)는 울타리나 슬롯이 켜진 task에만 건다. 둘 다 없는 기존 task는 escalation(reason=`repeated_failure`)을 권고로만 보내고, 재시도는 지금처럼 상한 3까지 허용한다. 기존 사용의 동작을 바꾸지 않으려는 것이다(내 판단).
- **넘겨받기 조건:** 실패 이벤트 수가 `handover_after`(기본 2)에 닿거나, 같은 `check_key`가 연속 2번 실패하면 충족이다.
- **충족하면** dispatch는 `handover` 상태(종료)가 되고 task는 `failed`가 된다. 코디네이터에게 escalation(reason=`repeated_failure`)을 보내며, payload에 다음을 담는다.
  - 마지막 두 실패의 보고 본문, `check_key`, 검사 출력 끝부분
  - `base_commit`, `workdir`
  - 권장 행동: `task-takeover`. 현재 슬롯 `on_repeat = "promote"`이고 상위 슬롯이 있으면 `worker-start --task N --retry-of D --promote`도 넣는다.
- **handover 뒤 재시도:** `--promote` 재시도 한 번만 허용한다. 같은 슬롯이나 낮은 슬롯으로 재시도하면 거부한다.
  - 승격 dispatch도 일반 dispatch처럼 돌려보내기를 한 번 받는다.
  - 승격 dispatch가 실패로 끝나면 더 재시도할 수 없다. 코디네이터에게 escalation(reason=`repeated_failure`, 권장 행동은 takeover)을 보낸다. 코디네이터는 takeover, 취소, 사용자 결정 중에서 고른다.
- **재시도의 작업 위치:** 승격 재시도와 일반 재시도는 이전 워커의 workdir를 이어받지 않는다. 지정한 `--worktree`(울타리 task면 `new`나 다른 경로)에서 새로 시작하고, `base_commit`도 그때 다시 잡는다. escalation에 이전 `workdir`와 `base_commit`을 넣으므로, 코디네이터가 필요하면 브리프에서 참고하게 한다(내 판단).
- **절대 상한:** `FAILURE_LIMIT` 3은 그대로 둔다. 사슬 실패가 3이면 어떤 재시도도 거부한다(`circuit_broken`).
- **`--promote`:** CLI가 이전 dispatch의 `slot_index`+1 슬롯을 config에서 찾는다. 없으면 거부한다. 데몬은 새 dispatch의 `slot_index`가 이전보다 큰지 확인한다.

**`task-takeover --task N`**

- 코디네이터가 실패한(`failed`) task나 아직 dispatch되지 않은(`ready`) task를 직접 맡는다. 진행 중인 task면 먼저 `worker-stop`하라고 거부한다.
- `mode = takeover`인 dispatch를 만든다. 터미널은 코디네이터 터미널이고, `keep_open`은 항상 참이다. 코디네이터 터미널은 자동으로 닫지 않는다.
  - 지금 `dispatches.agent`는 `CHECK (agent IN ('claude','codex'))`다. 코디네이터 에이전트를 터미널 상태에서 알 수 없으면 `coordinator`를 허용하도록 마이그레이션한다.
  - `dispatches::current`(터미널의 활성 dispatch 조회)는 takeover dispatch를 제외한다. 그래야 코디네이터의 다른 `send`가 dispatch 발신으로 바뀌지 않는다. 코디네이터는 완료 보고 때 `--dispatch-id`를 명시한다.
- takeover dispatch의 `worker_done`은 검사를 하되 다르게 처리한다.
  - 경로 울타리(`path`)는 건너뛴다.
  - `tests`·`packages` 위반은 실패가 아니라 경고로 `dispatch_checks`(ok=1, warning=1)에 남기고 보고에 넣는다.
  - 완료 기준 명령은 돌리고, 실패하면 실패다. 돌려보내기는 없다. 코디네이터에게 결과를 그대로 알린다.
  - takeover 검사 대상 workdir는 이전 워커의 workdir이다. 코디네이터는 그곳에서 고치거나, `--workdir`로 자기 worktree를 지정할 수 있다.
- takeover dispatch는 실패 횟수와 상한에 넣지 않는다.

### 4. 위임 사슬

**수신자 고정과 escalation 사유**

- 활성 dispatch를 가진 워커 터미널의 `ask`·`send`(question, escalation, status)는 수신자를 자기 run 코디네이터로 고정한다. `--to`가 `me`, 다른 run, 다른 dispatch, 봇이면 거부한다.
  - 기존 예외는 유지한다. 자기 dispatch를 조정하는 Home Chat 봇에게 보내는 경우(`bot_mail_guard`)다.
  - 코디네이터 → 워커 방향(`note`, `reply`)은 바뀌지 않는다.
- escalation payload에 `reason`을 둔다.
  - 값: `fence_violation` | `repeated_failure` | `blocked` | `question_unanswerable`
  - 워커가 보낼 때는 `--reason`으로 고르고, 기본값은 `blocked`다. 데몬이 자동으로 만드는 것은 앞의 둘이다.

**결정 묶음 (`decision`)**

- 코디네이터는 사용자 결정이 필요한 것만 묶어서 `krill orchestration decide --file <json>`으로 올린다. JSON은 다음과 같다.

```json
{
  "title": "슬롯 정책 두 가지",
  "items": [
    {
      "question": "울타리 검사 실패 시 같은 워커에게 돌려보낼까?",
      "context": "현재 FAILURE_LIMIT 3, handover_after 2",
      "options": [
        {"key": "a", "label": "한 번 돌려보냄", "tradeoff": "맥락 유지, 코디네이터 안 깨움"},
        {"key": "b", "label": "바로 실패", "tradeoff": "단순, 새 워커 비용"}
      ],
      "recommended": "a",
      "tasks": [12],
      "question_seq": 41
    }
  ]
}
```

  - 항목은 1–20개다. 선택지는 항목당 0–6개다. 0개면 자유 입력만 받는다. 텍스트 길이 상한은 기존 메시지 본문 상한을 따른다.
  - `tasks`는 이 항목에 묶인 task이고, 같은 run에 속해야 한다. `question_seq`는 이 항목이 답하는 워커 question이며, 선택 사항이다.
- **데몬이 하는 일** (한 트랜잭션)
  1. `decisions` 행을 만든다(상태 `open`).
  2. 묶인 task를 `waiting_user`로 바꾸고, 이전 상태를 `resume_status`에 기억한다.
  3. 사용자 Inbox에 `InboxKind::Decision` 항목을 하나 만들고 푸시를 1건 보낸다. 코디네이터가 Home Chat 봇의 run이어도 Inbox 항목과 푸시는 똑같이 만든다. 그 Home Chat 대화에는 결정 요약과 Inbox 링크(`decision_id`)를 추가로 남긴다. 앱이 어느 경우든 `decision_id`로 버튼을 그릴 수 있게 하려는 것이다(내 판단. 메인 세션의 "Home Chat으로 보냄"을 "Home Chat에도 남김"으로 넓혔다).
  4. 코디네이터 메일함에 `decision` 메시지를 기록한다(이력용, 깨우지 않음).
- **run당 열린 묶음 하나:** 같은 run에 `open` decision이 있으면 새 `decide`는 `decision_open` 오류와 그 id로 거부한다. 코디네이터는 `decide --append <id> --file <json>`으로 항목을 덧붙인다. 덧붙일 때는 Inbox 항목만 갱신하고 푸시는 다시 보내지 않는다. 덧붙이기도 맞지 않으면 다음 묶음으로 미룬다. 이 규칙은 스킬에도 적는다.
- **`waiting_user`의 범위:** 묶인 task만 멈춘다.
  - 묶인 task가 `ready`였으면 dispatch할 수 없다.
  - `dispatched`였으면 워커는 이미 답을 기다리며 턴을 끝낸 상태다. dispatch는 그대로 두고 task 상태만 바꾼다.
  - 다른 task와 워커는 계속 진행한다. `pending` task는 의존 승격 규칙이 그대로 적용된다.
- **답하기:** `krill orchestration decide-answer --id D (--recommended | --item N --choice K | --item N --text …)`. `--item`은 반복할 수 있다.
  - `--recommended`는 추천이 있는 항목 전부에 추천을 적용한다. 추천이 없는 항목이 남으면 거부하고 그 항목 번호를 알려 준다.
  - 모든 항목에 답이 모이면 다음을 한 트랜잭션으로 처리한다.
    1. decision을 `answered`로 바꾼다.
    2. 묶인 task를 `resume_status`로 되돌린다.
    3. Inbox 항목을 완료로 처리한다.
    4. 코디네이터에게 `answer` 메시지(thread = decision 메시지, payload = 항목별 답)를 보내 깨운다.
  - 일부만 답하면 저장만 하고 깨우지 않는다.
  - 코디네이터가 그 답으로 워커 question에 `reply`한다. 데몬이 워커에게 자동으로 보내지 않는다. 코디네이터가 답을 해석해 지시를 붙이게 하려는 것이다(내 판단).
- **`decision-list`**는 run의 열린 결정과 답한 결정을 보여 준다. 코디네이터는 `decide --cancel <id>`로 취소할 수 있고, 이때 task는 원래 상태로 돌아간다.
- 응답 기한은 없다.
- `decide`, `decide --append`, `decide-answer`, `decide --cancel`은 모두 receipts 멱등 규칙을 따른다. 같은 답을 두 번 받아도 한 번만 반영한다. 이미 `answered`인 결정에 다른 답이 오면 `decision_closed`로 거부한다.
- 사용자 답은 CLI 외에 GUI·모바일에서도 같은 RPC(`orch.decision_answer`)로 들어온다. Inbox 항목은 `decision_id`로 결정에 연결된다.
- 에이전트가 사용자 대신 답하지 못하게 한다. `decision_answer`의 호출자 터미널이 그 run의 코디네이터 터미널이거나, 활성 dispatch의 워커 터미널이거나, 봇 Home Chat 터미널이면 거부한다(`decision_forbidden`). 호출자 터미널이 없는 GUI·모바일 호출은 받는다(내 판단).

### 5. 저장소 변경 (마이그레이션 1개 추가)

| 대상 | 변경 |
| --- | --- |
| `tasks` | `kind TEXT`, `fence TEXT`(JSON: allow, deny, done_cmds, verify_timeout), `resume_status TEXT`. status에 `waiting_user` 추가 |
| `runs` | `contract TEXT`(JSON glob 목록) |
| `dispatches` | `kind`, `slot`, `slot_index`, `mode`(worker·takeover), `base_commit`, `workdir`, `bounce_count`, `verify_started_at`. status에 `verifying`·`handover` 추가. agent CHECK에 `coordinator` 추가 |
| 새 `dispatch_checks` | dispatch_id, attempt_round(돌려보내기 전 0, 후 1), check_key, ok, warning, exit_code, duration_ms, output_tail, created_at |
| 새 `decisions` | id, run_id, status(open·answered·cancelled), title, items JSON, answers JSON, inbox_id, message_seq, created_at, updated_at |
| 새 `decision_tasks` | decision_id, task_id, item_index |
| bots `inbox` | 종류 `decision`, `decision_id` 연결 |

### 6. CLI·RPC

| CLI | RPC | 변경 |
| --- | --- | --- |
| `task-create --kind --allow --deny --done-cmd --verify-timeout` | `orch.task_create` | `kind`, `fence` 추가 |
| `task-update` | `orch.task_update` | 워커 호출자의 울타리 변경 거부 |
| `worker-start --kind --slot --slot-arg --promote --allow --deny --done-cmd --verify-timeout` | `orch.worker_prepare` | `kind`, `slot`, `slot_index`, `promote`, 인라인 task의 `fence` 추가. 결과에 `base_commit`, 건너뛴 미커밋 파일 |
| `slots` | 없음(CLI가 config만 읽음) | 새 명령 |
| `run-contract --add/--remove/--list` | `orch.run_contract` | 새 RPC |
| `task-takeover --task [--workdir]` | `orch.task_takeover` | 새 RPC |
| `decide --file`, `--append <id>`, `--cancel <id>` | `orch.decide` | 새 RPC |
| `decide-answer` | `orch.decision_answer` | 새 RPC |
| `decision-list` | `orch.decision_list` | 새 RPC |
| `send --type escalation --reason` | `orch.send` | `reason` 추가, 워커 수신자 고정 |
| `worker-show` | `orch.worker_show` | 검사 기록, 대기 수, 돌려보내기 여부 |

- 출력은 기존 관례(`--json`의 `result.next`)를 따른다.
- 새 오류 코드: `fence_requires_worktree`, `contract_dirty`, `handover_required`, `promote_unavailable`, `decision_open`, `decision_closed`, `fence_forbidden`(워커의 울타리 변경), `decision_forbidden`(에이전트의 대리 답).
- 모든 새 상태 변경 RPC는 `RequestKey`를 받는다.

### 7. 계층

- **protocol:** 와이어 타입과 오류 코드
- **core:** 종류·등급 표, 접기 계산, glob 판정, diff 분류, 실패·넘겨받기 판정, 결정 상태 전이, 마이그레이션, preamble
- **daemon:** 검사 실행(프로세스·시간 제한·출력 상한·동시 제한), 돌려보내기 전달, Inbox·푸시
- **frontend(`krill`):** config 슬롯 해석과 인자 조립, 새 명령

`architecture.toml` 계층 규칙은 바꾸지 않는다.

### 8. 스킬 문서

`skills/krill-orchestration/SKILL.md`에 코디네이터 절차를 더한다.

1. 계약(공통 타입·API·스키마)을 먼저 직접 커밋하고 `run-contract --add`로 올린다.
2. `slots`로 표를 보고 작업을 종류별 작은 단위로 쪼갠다.
3. 울타리 task를 별도 worktree에 띄운다.
4. handover escalation이 오면 takeover나 승격 중에서 고른다.
5. 사용자 결정은 스스로 해결을 먼저 시도한 뒤 모아서 `decide`로 올리고, 열린 묶음이 있으면 `--append`한다.

워커 절차에는 다음을 적는다.
- 울타리 절을 지킨다.
- 질문과 escalation은 코디네이터에게만 보낸다.
- 검사 실패 note를 받으면 고쳐서 다시 보고한다.

`references/`에 울타리·넘겨받기·결정 참조 문서를 하나씩 둔다.

## 시험

- **core 단위**
  - 접기 표(n=1–4)
  - glob 우선순위(금지 > 허용)
  - diff 분류(이름 바꾸기, 미추적 파일, 삭제된 시험 파일, lock 파일)
  - 실패 횟수와 넘겨받기 조건(`handover_after`, 같은 `check_key` 연속, 상한 3, handover 뒤 승격 1회)
  - 결정 상태 전이(append, 일부 답, 추천대로, 취소, 멱등)
  - `waiting_user` 복원
  - preamble 스냅샷 2개
- **daemon RPC 통합**
  - 울타리 통과 → completed와 의존 승격
  - 위반 → 돌려보내기 → 재보고 통과
  - 같은 위반 두 번 → handover escalation
  - 워커 터미널 종료 상태에서 위반 → 바로 escalation
  - 시간 초과 명령 종료
  - 출력 상한
  - 동시 검사 제한과 대기 수 보고
  - 데몬 재시작 뒤 verifying 재검사
  - 울타리·슬롯이 없는 task는 실패 2회에도 재시도할 수 있고 권고 escalation만 간다
  - 승격 dispatch도 돌려보내기를 한 번 받는다
  - 워커가 workdir의 `krill.toml`을 고치면 `path` 위반이고, 검사는 스냅샷 값을 쓴다
  - 완료 기준 명령이 워커 launch 환경의 PATH로 실행된다
  - 에이전트 터미널의 `decision_answer` 거부
  - 워커의 `--to me` 거부
  - 워커의 울타리 변경 거부
  - takeover 경고 기록
  - decision → answer → 코디네이터 깨우기
  - 두 번째 open decision 거부
- **CLI**
  - 인자 조립 순서(명시값 우선, `--slot-arg`, 다른 agent일 때 슬롯 args 제외)
  - 슬롯 없음 호환
  - `--promote` 다음 슬롯 계산
  - config 오류 메시지
- 마감 검사는 `scripts/check-rust.sh`와 `cargo build --release`다.

## 빌더에게 맡기는 것

- 마이그레이션 SQL의 세부와 인덱스
- 검사 스레드 구현 방식. 기존 데몬 스레드 관례를 따르고, 상주 루프는 두지 않는다.
- Windows 프로세스 트리 종료 방식
- 오류 메시지 문구(한국어 UI 문자열 관례)
- `slots` 출력 모양
- 결정 JSON 검증의 세부 상한(위에 적은 범위 안에서)

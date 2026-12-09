# krill AI 사용 분석 설계

2026-12-09 사용자 승인(방식 1: 데몬이 요청 때마다 이어서 색인).

## 목적

사용자는 AI를 어떻게 쓰고 있는지 여러 기준으로 나눠 보고 싶다. 어느 프로젝트가 토큰을 많이 쓰는지, 어떤 모델을 쓰는지, 어느 훅이 시간을 많이 잡아먹는지, 어느 도구를 많이 부르는지를 본다. orca agent usage의 분석 부분([02-orca 기능: agent usage](../../analysis/02-orca.md#기능-agent-usage))을 옮기되 훅·도구 분석을 더한다. 구독 한도 표시([설계](2026-12-09-krill-usage-limits-design.md))와는 별개다.

## 목표와 비목표

- 목표: 토큰을 프로젝트·모델·에이전트·세션·날짜로, 훅을 이름·이벤트로, 도구를 이름으로 집계한다. 기간을 고를 수 있다.
- 목표: 기록이 쌓여도 두 번째부터는 새로 늘어난 부분만 읽는다. 상주 감시자는 두지 않는다.
- 비목표: 비용(달러) 추정, GUI 화면(GUI 계획에서 같은 RPC를 쓴다), Claude·Codex 밖의 에이전트.
- 반목표: 대화 내용, 프롬프트, 도구 입력·출력을 저장하지 않는다. 숫자와 이름만 남긴다.

## 방식

| 후보 | 장단점 | 선택 |
| --- | --- | --- |
| 데몬이 요청 때 이어서 색인 | 첫 색인만 전체(이 맥 약 1.2 GB)를 읽고, 이후는 늘어난 부분만 읽는다 | 선택 |
| 매번 전부 읽기 | 저장소가 없지만 요청마다 수십 초 | 버림 |
| 색인을 별도 프로세스에서 | 순간 메모리를 데몬과 떼지만 경로가 하나 더 생긴다 | 버림 |

## 원본

- **Claude:** `~/.claude/projects/**/*.jsonl`(또는 `CLAUDE_CONFIG_DIR/projects`). 하위 에이전트 파일도 포함한다.
  - 토큰: `type: "assistant"` 줄의 `message.usage`(`input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens`), `message.model`, `cwd`, `sessionId`, `timestamp`. 한 응답이 여러 줄로 나뉘어 같은 `message.id`를 반복하므로, 파일마다 마지막으로 센 `message.id`를 기억해 연속 중복을 한 번만 센다.
  - 도구: `assistant` 줄의 `tool_use`(id, 이름, 시각)와 뒤따르는 `user` 줄의 `tool_result`(`tool_use_id`, `is_error`, 시각)를 짝지어 호출 수·오류 수·걸린 시간을 센다.
  - 훅: `attachment.type`이 `hook_`으로 시작하는 줄 가운데 `hookName`이 있는 것. `hookEvent`, `exitCode`, `durationMs`를 쓴다. `exitCode`가 0이 아니거나 형식 이름에 `error`가 들어가면 실패로 센다.
- **Codex:** `$CODEX_HOME/sessions/**/*.jsonl`(기본 `~/.codex/sessions`).
  - 토큰: `token_usage_record`의 `model`과 `usage`(`input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`). 프로젝트는 그 파일의 `turn_context.cwd`(없으면 `session_meta`의 `cwd`), 세션은 `session_id`.
  - 도구: `response_item`의 `function_call`·`custom_tool_call`(`call_id`, `name`)과 짝이 되는 `*_output`의 시각 차.
  - Codex 기록에는 훅 실행 시간이 없어 훅 분석은 Claude만 한다.
- 프로젝트는 기록된 `cwd`를 그대로 쓴다. 홈 아래는 `~`로 줄여 보인다(내 판단: git 루트를 찾는 비용을 피한다).

## 저장

- 세션 디렉터리의 `usage.sqlite`에 둔다. 다시 만들 수 있는 캐시이므로 데몬 DB 마이그레이션과 섞지 않는다(내 판단). 지우면 다음 요청 때 처음부터 다시 만든다.
- `files(path, agent, offset, size, last_message_id, project, session)`: 다음 읽기 위치와 파일 단위 문맥.
- 집계는 UTC 시(hour) 단위 버킷에 더한다. 하루 경계는 질의 때 클라이언트가 준 시간대 오프셋으로 정한다.
  - `tokens(hour, agent, project, model, session, input, cache_write, cache_read, output, reasoning, responses)`
  - `tools(hour, agent, project, tool, calls, errors, total_ms)`
  - `hooks(hour, project, hook, event, runs, failures, total_ms, max_ms)`
- 짝을 아직 못 찾은 도구 호출은 `pending_tools(path, call_id, tool, at_ms)`에 두고 다음 읽기에서 마저 짝짓는다. 하루 넘게 짝이 없으면 지운다.
- 마지막 줄이 줄바꿈으로 끝나지 않았으면 그 줄은 다음에 읽는다. 파일이 줄어들었으면 그 파일 기록을 지우지 않고 처음부터 다시 읽지도 않는다(드문 경우라 오차를 받아들인다, 내 판단).

## 색인

- `usage.stats`를 받으면 색인 스레드가 없을 때만 하나 띄우고, 지금까지 쌓인 결과를 바로 돌려준다. 결과에는 `indexing: {done, total}`이 붙는다. 상주하지 않고 끝나면 스레드가 사라진다.
- 파일 목록을 훑어 크기가 `offset`보다 큰 파일만 읽는다. 줄 단위로 읽고, 필요한 키가 들어 있는 줄만 JSON으로 파싱한다. 파일 하나를 끝낼 때마다 한 트랜잭션으로 집계와 `offset`을 함께 적는다.
- 끝나면 `usage_indexed` 이벤트를 보낸다.

## 와이어

- `usage.stats {kind, by, since?, until?, utc_offset_minutes?, agent?, project?, limit?}`
  - `kind`: `tokens` | `tools` | `hooks`.
  - `by`: `project` | `model` | `agent` | `session` | `day` | `tool` | `hook`(kind와 맞는 것만).
  - `since`·`until`: `YYYY-MM-DD`(오프셋 기준 날짜). 생략하면 최근 30일.
  - 결과 `{rows: [{key, input, cache_write, cache_read, output, reasoning, responses} | {key, calls, errors, total_ms} | {key, runs, failures, total_ms, max_ms}], indexing?}`. 행은 토큰 합계·호출 수·실행 시간 합 순.

## CLI

- `krill usage stats [--kind tokens|tools|hooks] [--by …] [--days N | --since D --until D] [--agent claude|codex] [--project P] [--limit N] [--json]`.
- 색인 중이면 진행률을 보이며 끝날 때까지 기다린 뒤 표를 출력한다. 기본값은 `--kind tokens --by project --days 30`.
- 시간대 오프셋은 Unix에서 `date +%z`로 얻고, 얻지 못하면 UTC로 본다.

## 빌더에게 남긴 것

- 표 열 이름과 숫자 단위(예: 1.2M).

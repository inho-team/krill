# krill 에이전트 CLI 업데이트 설계

2026-12-09 사용자 승인(방식 1: 데몬 RPC + CLI).

## 목적

orca의 "cli update"([02-orca 기능: cli update](../../analysis/02-orca.md#기능-cli-update))를 옮긴다. 사용자가 설치한 에이전트 CLI가 최신인지 확인하고, 그 CLI의 자체 업데이트 명령을 실행한다. 데몬에 두어 나중에 GUI와 폰이 같은 RPC로 확인·실행한다. krill 자체 업데이트(`krill update`)와는 다른 기능이다.

## 범위

- 대상: Claude(`claude`), Codex(`codex`), Antigravity(`agy`)(03 결정).
- 비목표: orca의 관리 사본(CLI가 없을 때 받아 두는 사본), 새 모델 요구 버전 표, 자동 주기 확인, GUI.

## 방식

| 후보 | 장단점 | 선택 |
| --- | --- | --- |
| 데몬 RPC + CLI | GUI·폰이 같은 경로를 쓴다. launchd로 뜬 데몬의 짧은 PATH를 보완해야 한다 | 선택 |
| CLI만 | 사용자 셸에서 바로 돌아 단순하지만 폰·GUI용으로 다시 만들어야 한다 | 버림 |

## 동작

- **PATH:** 요청이 `path`를 주면 그것을 쓴다(CLI는 자기 `PATH`를 보낸다). 없으면 Unix에서는 로그인 셸(`$SHELL -l -c`)이 출력한 PATH를, Windows에서는 데몬의 PATH를 쓴다.
- **탐지:** PATH에서 실행 파일을 찾고 realpath로 설치 방식을 본다. `--version`을 10초 제한으로 실행해 첫 `x.y.z`를 버전으로 읽는다.
- **최신 버전:** 시스템 `curl`로 조회하고 에이전트마다 1시간 캐시한다(내 판단: orca와 같은 주기).
  - Claude: `https://downloads.claude.ai/claude-code-releases/<채널>`. 채널은 `~/.claude/settings.json`(또는 `CLAUDE_CONFIG_DIR`)의 `autoUpdatesChannel`, 없으면 `latest`. 관리 설정 파일은 읽지 않는다(내 판단).
  - Codex: GitHub `openai/codex` 최신 릴리스 태그에서 `rust-v`를 뗀 값.
  - Antigravity: `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/<os>_<cpu>.json`의 `version`.
- **실행 계획:** orca 규칙을 따른다.
  - Claude: Homebrew `claude-code` cask면 `brew upgrade --cask …`, WinGet이면 `winget upgrade Anthropic.ClaudeCode`를 안내만 한다. 그 밖에는 `claude update`를 실행한다.
  - Codex: 0.126.0 이상이면 `codex update`를 실행한다. 미만이면 npm 설치는 `npm install -g @openai/codex@latest`, Homebrew는 `brew upgrade codex`를 안내한다.
  - Antigravity: `agy update`를 실행한다.
- **실행:** `agents.update.run`은 즉시 돌아오고 데몬 스레드가 업데이트를 돌린다. 원격 연결 하나가 몇 분씩 막히지 않게 하려는 것이다. 무출력 3분, 전체 10분이면 프로세스 그룹을 죽인다. 출력은 마지막 64KB만 남긴다. 같은 에이전트는 동시에 하나만 돈다.
- **성공 판정:** 종료 코드가 아니라 업데이트 뒤 다시 읽은 버전으로 판단한다(`updated` = 버전이 올랐음).
- 마지막 실행 결과는 메모리에만 둔다. 시작·종료 때 `agent_update` 이벤트를 보낸다.

## 와이어

- `agents.update.check {path?}` → `{agents: [AgentCli]}`. `AgentCli`는 `agent`, `binary?`, `installed?`, `latest?`, `update_available`, `plan?`(`{"kind":"run","args":[…]}` 또는 `{"kind":"manual","command":…}`), `running`, `last_run?`, `error?`.
- `agents.update.run {agent, path?}` → 시작한 에이전트의 `AgentCli`(`running: true`). 설치되지 않았거나 계획이 수동이면 오류다.
- 이벤트 `{"type":"agent_update","agent":…,"running":…}`.
- 프로토콜 버전은 2를 유지한다(아직 릴리스 전).

## CLI

- `krill agent update --check`: 표로 보인다.
- `krill agent update [claude|codex|antigravity]…`: 실행 가능한 대상을 시작하고 끝날 때까지 상태를 폴링해 결과와 실패 출력을 보인다. 대상을 생략하면 업데이트가 있는 실행 가능 대상 전부. 수동 대상은 칠 명령을 보인다.

## 빌더에게 남긴 것

- Windows에서 시간 초과 때 프로세스 트리 전체 종료(Job Object)는 하지 않는다. 직속 프로세스만 죽인다.

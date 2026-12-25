# Pitter 일 맡기기 O1(멈춤과 정리) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 맡긴 쪽이 `pitter task stop`·`close`·`retry`와 `--effort`로 맡긴 일을 멈추고, 끝난 채팅을 닫고, 다시 맡긴다.

**Architecture:** 작업 기록(`SavedTask`)에 처음 본문, 강도, 닫음 기록, 앞뒤 작업을 더한다. `CliTasks`가 새 명령 세 개를 처리한다. 멈춤은 orca에 정지를 보낸 뒤 `TaskWatch`가 보는 에이전트 상태로 쉬는 것을 확인하고 저장한다. 채팅을 만들고 글을 보내는 길은 지금의 `CliMessages`를 쓴다.

**Tech Stack:** TypeScript, Hono, zod, SQLite(`store.ts`의 docs), `node:util` parseArgs, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-pitter-task-stop-design.md`

**Branch:** `feat/task-stop`(`origin/main`의 `b7ca8da`에서 갈라짐). 본 체크아웃은 다른 세션이 쓰므로 별도 워크트리에서 작업한다.

## 작업 1: 적합성 시험

`packages/orca-client/conformance/task-stop.conformance.test.ts`를 만든다. 시험용 저장소 `krill-conformance`의 워크트리와 새 채팅만 쓴다. 다른 세션의 시험과 겹치지 않게 `PITTER_SCRATCH_PREFIX=krill-o1-`로 돌린다.

- [x] 구독 없이 fence를 모르는 채로 보낸 정지가 도는 차례를 멈춘다(0.1초 안).
- [x] 멈춘 차례의 `agent.wait`는 `done`·`cancellation`이다. 시작하자마자 멈춘 차례는 `unproven`이다.
- [x] 멈춘 뒤 `agent.send`로 보낸 글이 실행된다. 대기하던 글은 남아 있다가 함께 실행된다.
- [x] 질문 창에서 기다리는 Claude가 멈춘다. 기다리는 Codex는 차례만 끝나고 목록의 상태는 남는다.
- [ ] 승인 창에서의 정지. 맥북의 권한 설정이 묻지 않아 창이 뜨지 않았다.
- [x] 쉬는 채팅에 정지를 보내도 오류가 없다.
- [x] 닫은 채팅에 보낸 글은 채팅을 다시 연다.
- [x] `effort`를 준 채팅이 그 값으로 시작한다. 모르는 값에는 오류가 없다.
- [x] 맥북(Claude, Codex)과 맥미니(Claude)에서 돌리고 결과를 설계에 옮겼다.
- [ ] 파일서버. Claude와 Codex가 로그인되어 있지 않아 차례가 거절된다. 사용자가 로그인한 뒤 돌린다.

## 작업 2: 형식과 저장

- [x] `packages/protocol/src/cli-task.ts`: 상태 `halted`·`retried`, `CliTask`에 `effort`·`chatClosed`·`retryOf`·`retriedBy`, `CliTaskStart`에 `effort`, `CliTaskRetry` 입력.
- [x] `packages/server/src/task-store.ts`: `SavedTask`에 `body`·`effort`·`chatClosed`·`retryOf`·`retriedBy`. `isOver`에 새 상태 두 개. `taskView`에 새 값.
- [x] 옛 기록(새 칸이 없는 작업)을 읽는 시험.
- [x] `pnpm --filter @pitter/protocol test`, `pnpm --filter @pitter/server test`.

## 작업 3: 강도

- [x] `CliMessages.openChat`이 `effort`를 받는다.
- [x] `CliTasks.plan`: `--model` 없는 `--effort`를 거절한다. 새 채팅 전의 목록에 모델이 있으면 먼저 확인한다.
- [x] 채팅을 만든 뒤 그 채팅의 선택지와 지금 값으로 확인한다. 다르면 글을 보내지 않고 채팅을 닫고 실패한다.
- [x] 같은 요청인지 가리는 해시에 `effort`를 넣는다.
- [x] 명령 `task start --effort`와 도움말.

## 작업 4: 멈춤

- [x] `TaskWatchPort`에 "멈춘 것을 확인한다"를 더한다. 쉬는 중, 목록에 없고 열린 곳 0, 마지막 글의 `agent.wait`가 `done` 중 하나다. 10초까지 기다린다.
- [x] `CliTasks.stop`: 상태 갈래(시작하는 중, 이미 끝남, 일하는 중), 정지 보내기, 확인 뒤 `halted` 저장, 전하지 못한 소식은 `taken`으로. 마지막 글이 대기 중이었으면 알린다.
- [x] 멈춘 일의 `task send`는 채팅이 목록에 있는지 보지 않는다.
- [x] 멈춘 차례의 소식이 가지 않는 시험, 기다리던 `task wait`가 `halted`로 깨는 시험, 연결 끊김과 시간 초과 시험.
- [x] 경로 `POST /tasks/:id/stop`, 명령 `task stop`. 시간 안에 쉬지 않으면 종료 코드 1.

## 작업 5: 닫기

- [x] `CliTasks.close`: 끝난 일만, `closeAgentSession`, `chatClosed` 저장, 이미 닫힌 채팅은 0으로.
- [x] 닫은 뒤 `task send`의 안내에 `task retry`를 더한다.
- [x] 경로 `POST /tasks/:id/close`, 명령 `task close`, `list --all`과 `show`의 "채팅 닫음" 표시.

## 작업 6: 다시 맡기기

- [x] `task-text.ts`: 다시 맡길 때의 한 줄과 새 상태의 표시.
- [x] `CliTasks.retry`: 새 작업을 `start`와 같은 단계로 만들고(같은 워크트리, 새 채팅), `하는 중`이 된 뒤 앞 작업을 `retried`로 바꾼다. 한도와 "맡은 일을 하는 동안" 규칙을 적용한다.
- [x] 본문이 없는 옛 작업에 `--body-file`을 요구하는 시험, 요청을 잇는 시험(`--retry`), 에이전트·모델·강도를 바꾸는 시험.
- [x] 경로 `POST /tasks/:id/retry`, 명령 `task retry`.

## 작업 7: 스킬과 문서

- [x] `packages/cli/src/skills/pitter-team.md`: 세 명령, 쓰는 때, "Not available" 고치기.
- [x] `packages/cli/test/skills.test.ts`와 도움말 시험.
- [x] `pnpm check`.

## 작업 8: 실제 확인과 결과 문서

- [x] 개발 실행으로 설계의 완료 기준 흐름을 맥북과 다른 기기 한 대에서 한다. 격리한 `PITTER_HOME`을 쓰고 실사용 세션은 건드리지 않는다.
- [ ] 옛 명령(이 변경 전의 묶음)으로 `task list`를 불러 버전 안내가 나오는지 본다. 다른 기기에 설치한 명령에서만 나오므로 설치본을 바꿀 때 한다.
- [x] `docs/analysis/`에 결과 문서를 쓰고 색인에 더한다. 계획의 O1 상태를 고친다.
- [ ] 설치본 교체는 사용자에게 묻고 한다.

# Pitter 연결 C1(연결 목록과 SSH 터미널) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 저장해 둔 서버에 맥 창과 폰에서 SSH로 붙어 터미널을 쓴다. 호스트 키가 바뀐 서버는 멈추고 알린다.

**Architecture:** 새 패키지 `packages/connections`가 SSH 연결과 채널을 맡는다. 서버는 연결 목록을 `pitter.db`에, 비밀값을 키체인으로 잠가 저장한다. SSH 터미널은 `Terminals`가 id 앞머리로 갈라 보내는 세 번째 출처가 되고, 화면은 기존 터미널 탭을 그대로 쓴다.

**Tech Stack:** TypeScript, Hono, zod, SQLite(`storage/migrations.ts`), `ssh2`(후보, 작업 1에서 확인), xterm.js, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-pitter-connections-design.md`

**Branch:** 작업 1–4는 `feat/connections-c1`(#157로 병합), 작업 5는 `feat/connections-terminal`. 본 체크아웃은 다른 세션이 쓰므로 별도 워크트리에서 작업한다.

**시작 조건:** 진행 중인 화면 병합(`feat/orca-sidebars`, `feat/pitter-settings`, `feat/orca-ui`)이 끝난 뒤 시작한다(사용자 결정 2026-12-25). 작업 1–4는 화면 파일을 고치지 않으므로 먼저 해도 된다.

## 작업 1: 라이브러리와 시험 상대 확인

버리는 시험이다. `spikes/connections-ssh/`에 두고 커밋하지 않는다. 결과는 설계 4절에 있다.

- [x] `ssh2` 2.0.0은 MIT다. 네이티브 모듈 없이 Node와 Electron 45.8.2의 Node에서 붙는다.
- [x] 인증 네 가지: 비밀번호, 개인 키(암호 있음·없음), `ssh-agent`, 키보드 대화형.
- [x] 호스트 키 지문을 직접 비교, 창 크기 바꾸기, 한 연결의 채널 여러 개, 살아 있음 확인.
- [x] 시험용 sshd는 `ssh2`의 서버 기능으로 시험 안에 띄운다.
- [x] 메모리: 불러오면 5–9MB, 연결 하나에 약 12MB.
- [x] esbuild 한 파일 묶음: `cpu-features`와 `*.node`를 빼야 묶인다. 작업 5에서 빌드 스크립트에 넣었다.
- [ ] Windows. CI에서 확인한다.

## 작업 2: 형식

- [x] `packages/protocol/src/connection.ts`: 연결, 만들기·고치기 입력, 상태, 호스트 키와 질문·답, 실패 이유.
- [x] `kind`는 `ssh`만 받는다. 모르는 값은 오류다.
- [x] 응답 형식에 비밀값이 없다. `saved`로 있는지만 알린다.
- [x] `index.ts`에서 내보내고 시험을 둔다(9개).

## 작업 3: 저장

- [x] `packages/server/src/connections-store.ts`: 목록, 만들기, 고치기, 지우기. 지울 때 비밀값과, 다른 연결이 쓰지 않는 호스트 키를 함께 지운다.
- [x] 저장은 `storage/migrations.ts`의 4단계에서 만든 `connections`, `connection_secrets`, `connection_host_keys` 테이블을 쓴다.
- [x] 비밀값은 `SecretBox`(`seal`·`open`)로 잠가 base64로 둔다. 데스크톱의 `Cipher`와 모양이 같다. 서버 시작 옵션으로 넘기는 일은 작업 5에서 한다.
- [x] 키체인이 없으면 비밀값 저장을 거절한다. 평문으로 대신 저장하지 않는다.
- [x] 호스트 키는 서버 주소(`[이름]:포트`)마다 하나다. 같은 서버를 가리키는 연결이 함께 쓰고, 주소를 바꾸면 따라가지 않는다.
- [x] 거쳐 가는 연결은 없는 연결, 자기 자신, 돌아오는 길을 거절한다. 다른 연결이 거쳐 가는 연결은 지우지 못한다.
- [x] DB 파일과 화면용 응답에 평문이 없는지 찾는 시험(19개).

## 작업 4: SSH 연결

`packages/connections`를 만들었다.

- [x] `SshLink`: 붙기, 끊기, 상태 알림, 살아 있음 확인. 끊기면 알리기만 하고 다시 붙지 않는다.
- [x] 호스트 키: 받아 둔 키가 없거나 다르면 인증을 시작하기 전에 멈추고, 본 키와 옛 키를 담은 실패(`host_key`)로 끝낸다. 계획과 달라진 점: 답을 기다리며 연결을 쥐고 있지 않는다. 사람이 답하는 동안 핸드셰이크 시간이 지나기 때문이다. 서버가 답을 저장한 뒤 다시 붙는다(작업 5).
- [x] 실패 이유를 가른다: `auth`, `key`, `host_key`, `dns`, `refused`, `timeout`, `lost`, `network`. 오류 글에 비밀값이 없다.
- [x] 비밀번호를 묻는 말로만 받는 서버에는, 가리고 묻는 말 하나에만 비밀번호로 답한다.
- [x] 셸 채널: 열기(크기, `TERM`), 입력, 크기 바꾸기, 닫기, 끝난 값 알림. 듣는 곳이 붙기 전의 첫 출력을 모아 두고, 조각난 한글을 모아 푼다.
- [x] 시험용 sshd로 시험한다(27개). 처음·같음·바뀜 세 경우가 들어 있다.
- [x] 가져온 코드가 없어 `NOTICE.md`는 만들지 않았다.
- [x] 거쳐 가는 연결로 실제 붙기(작업 5에서 함).
- [x] 개인 키 파일(`keyPath`)과 `ssh-agent` 소켓 경로를 읽는 일(작업 5에서 함).

## 작업 5: 터미널에 태우기

브랜치 `feat/connections-terminal`. 시작 조건의 화면 병합 셋은 모두 `main`에 들어갔다.

- [x] SSH 터미널의 id는 `ssh:<세션>`, `hostId` 자리에는 `ssh:<연결 id>`를 둔다. 별도 칸을 더하면 중계, 폰 크기, 화면 저장소의 열쇠를 모두 바꿔야 해서, 이미 있는 자리를 쓰는 쪽을 골랐다. `Terminals`는 데몬과 SSH를 같은 모양의 주인으로 다룬다.
- [x] 스냅샷은 서버가 `@xterm/headless`로 화면을 함께 그려 만든다(지난 출력 5,000줄). 데몬은 Rust 호스트가 만들어 주므로 그 코드를 쓰지는 못한다. 단말 질의에는 서버만 답한다.
- [x] 폰 크기 맞춤은 데몬 터미널과 같은 코드가 한다.
- [x] 보는 화면이 없으면 5분 뒤 셸을 끊는다. 폰 앱이 뒤로 가거나 망이 바뀌는 동안을 견디려는 시간이다(내 판단). 터미널은 모두 20개까지다. 더 오래 유지하는 설정은 만들지 않았다. 써 본 뒤 정한다.
- [x] 경로: `/api/v1/connections`(목록·만들기·고치기·지우기), `/:id/open`, `/answer`, `/:id/host-key`. 저장하지 않은 비밀번호, 개인 키의 암호, 서버가 묻는 말은 열기의 답으로 묻고 `/answer`로 잇는다. 답은 저장하지 않는다.
- [x] 폰의 관리 잠금: 만들기·고치기·지우기, 운영 연결 열기, 바뀐 호스트 키 받기. 운영 서버를 거쳐 가는 연결도 운영으로 본다. 폰 크기 알림에 터미널 id가 실려 가므로, 운영 터미널은 잠금을 푼 적이 있는 기기만 붙게 서버가 막는다.
- [x] 거쳐 가는 연결로 붙는다. 한 연결의 터미널들은 SSH 연결 하나를 함께 쓰고, 다 닫으면 끊는다.
- [x] 개인 키 파일(`~` 포함, 32KB까지)과 `ssh-agent`(`SSH_AUTH_SOCK`, Windows는 OpenSSH의 파이프)를 읽는다. `ssh-agent`로 서버를 거쳐 붙는 것은 시험하지 않았다.
- [x] 데스크톱 빌드에서 `cpu-features`와 `*.node`를 뺐다. 묶은 파일이 Electron의 Node에서 시험용 sshd에 붙었고, 터미널 하나에 RSS가 73MB에서 79MB로 늘었다.
- [x] 시험 17개(`packages/server/test/ssh-terminals.test.ts`).

## 작업 6: 화면

- [x] `terminalId`가 `krill:`로 시작하는지 보는 곳(웹 9곳)에서 `ssh:`도 orca 터미널이 아닌 것으로 다룬다. 끝난 이유 `ssh_lost`에는 "다시 연결"을 보인다.
- [x] `apps/web/src/chrome/AppRail.tsx`에 "연결" 단추. 왼쪽 패널에 그룹별 목록(상태 점, 운영 표시).
- [x] 연결 만들기·고치기 창: 이름, 주소, 포트, 사용자, 인증 방식, 그룹, 색, 운영 표시. 비밀값 칸은 저장한 뒤 비워 보인다.
- [x] 호스트 키 창: 처음이면 지문을, 바뀌었으면 옛 지문과 새 지문을 함께 보인다. 기본 단추는 "취소"다.
- [x] 연결을 열면 터미널 탭이 생긴다. 운영 연결은 탭에 색으로 드러낸다. 끊기면 탭 안에 이유와 "다시 연결"을 보인다.
- [x] 폰: 더보기에서 연결 목록으로 가고, 터미널은 기존 폰 터미널 화면을 쓴다. 만들기·고치기·지우기와 빠른 이동도 된다.
- [x] 문구(`ko.ts`, `en.ts`), 모의 API(`api/mock.ts`, `test/fake-client.ts`).
- [x] 820, 1440 폭의 화면 시험. 390 폭은 만들지 않았다. 폰은 네이티브 앱이 맡는다.

## 작업 7: 확인과 문서

- [ ] `pnpm check`. 병합 뒤 `main`의 CI(Windows 포함)를 확인한다.
- [x] iOS 시뮬레이터와 Android 에뮬레이터에서 연결을 열고 명령을 실행한다.
- [ ] 설치본에서 실제 서버 하나에 붙는다. 어느 서버를 쓸지는 사용자에게 묻는다. 운영 서버에서는 읽는 명령만 실행한다.
- [ ] 앱 전체 메모리를 연결 전후로 잰다.
- [x] 결과와 한계를 [분석 53](../../analysis/53-connections-ssh.md)에 적고 색인에 올렸다.
- [ ] 사용자가 써 본 뒤 [C2 계획 초안](2026-12-25-pitter-connections-c2.md)을 확정한다.

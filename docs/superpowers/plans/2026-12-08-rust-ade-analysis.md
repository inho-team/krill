# Rust ADE 준비 — orca·herdr 분석 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** orca·herdr를 고정 버전 소스로 분석해, Rust ADE의 MVP 계획을 바로 세울 수 있는 문서 네 개를 `docs/analysis/`에 만든다.

**Architecture:** 두 저장소를 `~/orca/external/`에 blobless clone하고 태그로 고정한다. 모든 근거는 고정 해시 GitHub 링크로 달고, 링크 검사 스크립트로 기계 검증한다. orca 메모리는 이 맥의 실행 중인 Orca 1.4.295에서 측정한다.

**Tech Stack:** git, gh, bash(macOS 기본 도구), `orca diagnostics memory --json`, `/usr/bin/footprint`, `ps`.

**Spec:** `docs/superpowers/specs/2026-12-08-rust-ade-analysis-design.md`

## Global Constraints

- 문서 언어: 한국어. 코드 식별자·경로·명령은 원문.
- 소스 고정: herdr `v0.9.5`, herdr-app `v0.1.20`, herdr-core(herdr-app v0.1.20이 참조하는 버전, 불명확하면 `v0.1.23`), orca `v1.4.295`. 해시는 `docs/analysis/README.md`에 기록.
- 근거 링크 형식: `https://github.com/<owner>/<repo>/blob/<40자 해시>/<경로>#L<시작>[-L<끝>]`. 저장소는 `herdrdev/herdr`, `herdrdev/herdr-app`, `herdrdev/herdr-core`, `stablyai/orca`만.
- 소스로 확인 못 한 내용은 `(추정)` 표시.
- 문서에 `/Users/` 절대 경로 금지(`~` 사용). `TBD` 금지.
- Rust 대안은 macOS와 Windows를 각각 적는다.
- 측정은 요약값만 커밋. 프로세스 원본 목록·실행 인자 전체는 남기지 않는다(`--type=` 값과 `*-entry.js` 파일명만 추출).
- orca의 "무거움" 기준은 메모리. RSS와 phys_footprint를 병기.
- 10개 기능: git, browser, bot, cli, orchestration, browser use, computer use, agent usage, cli update, caffeinate.

## Review Focus

1. 링크는 살아 있지만 그 줄이 주장을 뒷받침하지 않음 → 각 문서 태스크의 리뷰어가 링크 5개 이상을 무작위로 골라 원문과 대조한다.
2. 기능이 orca 저장소 밖(번들의 `Orca Computer Use.app`, `agent-browser-darwin-arm64`, `relay`, `plugins` 등)에 있어 소스가 없음 → 번들 경로를 근거로 쓰고 `(번들 확인, 소스 없음)`으로 표시. Task 4의 검사가 10개 기능 모두 "구현 구조" 항목을 갖는지 본다.
3. 태그 `v1.4.295` 소스와 설치본 버전 불일치 → Task 1에서 태그의 `package.json` version이 `1.4.295`인지 확인.
4. RSS 합계의 공유 메모리 중복 → Task 3 측정표가 RSS와 footprint 두 열을 모두 갖는지 검사.
5. Windows 대안 누락 → Task 4 검사가 기능마다 `macOS`·`Windows` 두 줄이 있는지 센다.

---

### Task 1: 소스 확보, 버전 고정, 링크 검사 스크립트

**Files:**
- Create: `scripts/check-analysis-links.sh`
- Create: `docs/analysis/README.md`

**Interfaces:**
- Produces: `scripts/check-analysis-links.sh <md파일>...` — 각 파일의 herdr/orca GitHub 링크를 검사. 실패 시 `BAD <파일>: <링크> <사유>`를 출력하고 종료 코드 1, 모두 통과면 `OK <링크 수>`와 종료 코드 0. 사유: `UNPINNED_HASH`(README의 고정 해시와 다름), `NO_FILE`(해당 커밋에 경로 없음), `LINE_OUT_OF_RANGE`.
- Produces: `docs/analysis/README.md` — 문서 목차와 `| 저장소 | 태그 | 해시 |` 표. 스크립트는 이 표에서 해시를 읽는다.

- [ ] **Step 1: clone**

```bash
git clone --filter=blob:none https://github.com/herdrdev/herdr.git ~/orca/external/herdr
git clone --filter=blob:none https://github.com/stablyai/orca.git ~/orca/external/orca
git -C ~/orca/external/herdr checkout -q v0.9.5
git -C ~/orca/external/orca checkout -q v1.4.295
```

- [ ] **Step 2: 버전 확인**

Run: `git -C ~/orca/external/orca show HEAD:package.json | grep '"version"'`
Expected: `"version": "1.4.295"`. 다르면 멈추고 보고한다.

- [ ] **Step 3: `docs/analysis/README.md` 작성** — 해시 표(`git rev-parse HEAD`의 40자), 네 문서 목차, 근거 규칙 요약.

- [ ] **Step 4: 링크 검사 스크립트 작성** — 해시는 README 표에서 읽고, 파일 존재는 `git -C ~/orca/external/<repo> cat-file -e <hash>:<path>`, 줄 수는 `git show <hash>:<path> | awk 'END{print NR}'`(마지막 줄바꿈 없는 파일 대응). macOS 기본 `grep -oE`·`sed -E`만 쓴다.

- [ ] **Step 5: 스크립트 자체 검사** — 임시 md를 scratch에 만들어 확인한다.
  - 올바른 링크 1개(`herdr`의 `Cargo.toml#L1`) → `OK 1`, 종료 0
  - 해시 한 글자 바꾼 링크 → `UNPINNED_HASH`, 종료 1
  - 없는 경로 → `NO_FILE`, 줄 99999 → `LINE_OUT_OF_RANGE`

- [ ] **Step 6: Commit** — `git add scripts/check-analysis-links.sh docs/analysis/README.md && git commit -m "docs(analysis): 소스 고정 정보와 링크 검사 스크립트"`

---

### Task 2: `01-herdr.md`

**Files:** Create: `docs/analysis/01-herdr.md`

**Interfaces:** Consumes: Task 1의 해시와 검사 스크립트.

필수 섹션(헤딩 그대로):
- `## 개요` — 무엇이고 어떻게 실행되는지(TUI 여부 포함).
- `## 시각 디자인` — 레이아웃, 사이드바·에이전트 상태 표시(blocked/working/done/idle의 모양), 색·글꼴·밀도, 테마 정의 위치. herdr.dev·README 이미지 URL과 소스의 테마·렌더링 코드 링크.
- `## 데몬과 클라이언트 구조`
- `## PTY와 세션 영속`
- `## 소켓 API`
- `## 에이전트 상태 감지`
- `## 주요 crate` — 표: crate, 용도, 근거(`Cargo.toml` 링크).
- `## 내 ADE에 가져올 것` — 미감 항목과 참고할 구현 패턴, 각각 근거 링크.

- [ ] **Step 1: 소스 읽고 문서 작성**
- [ ] **Step 2: 검사**

Run: `scripts/check-analysis-links.sh docs/analysis/01-herdr.md && for h in '## 개요' '## 시각 디자인' '## 데몬과 클라이언트 구조' '## PTY와 세션 영속' '## 소켓 API' '## 에이전트 상태 감지' '## 주요 crate' '## 내 ADE에 가져올 것'; do grep -qF "$h" docs/analysis/01-herdr.md || echo "MISSING $h"; done; grep -nE '/Users/|TBD' docs/analysis/01-herdr.md`
Expected: `OK <n>`(n ≥ 15), `MISSING` 없음, 마지막 grep 출력 없음.

- [ ] **Step 3: Commit** — `git add docs/analysis/01-herdr.md && git commit -m "docs(analysis): herdr 분석"`

---

### Task 2b: herdr-app·herdr-core 분석 추가 (2026-12-08 사용자 결정으로 추가)

사용자가 깔끔하다고 본 herdr는 데스크톱 앱이다. `01-herdr.md`의 시각 디자인 기준을 TUI에서 herdr-app으로 바꾸고, 앱 구조 장을 더한다.

**Files:**
- Modify: `scripts/check-analysis-links.sh` (허용 저장소에 `herdrdev/herdr-app`, `herdrdev/herdr-core` 추가)
- Modify: `docs/analysis/README.md` (해시 표에 두 저장소 행 추가)
- Modify: `docs/analysis/01-herdr.md`

**Interfaces:**
- Consumes: Task 1의 스크립트·README 해시 표 형식, Task 2의 `01-herdr.md`.
- Produces: 로컬 사본 `~/orca/external/herdr-app`, `~/orca/external/herdr-core`(blobless clone, 태그 checkout). 스크립트는 README 표에서 네 저장소의 해시를 읽는다.

- [ ] **Step 1: clone과 고정** — herdr-app `v0.1.20` checkout. herdr-core는 herdr-app `v0.1.20`의 `Cargo.toml`/`Cargo.lock`이 가리키는 버전·커밋으로 checkout(불명확하면 `v0.1.23`)하고, 고른 근거를 README에 한 줄로 적는다.
- [ ] **Step 2: 스크립트와 README 갱신** — 허용 저장소 두 개 추가. 자체 검사: herdr-app의 `Cargo.toml#L1` 링크 → `OK 1`, 해시 한 글자 바꿈 → `UNPINNED_HASH`.
- [ ] **Step 3: `01-herdr.md` 갱신**
  - `## 시각 디자인`을 herdr-app 기준으로 다시 쓴다(TUI와 다른 점은 짧게 비교).
  - 새 헤딩 `## 데스크톱 앱 구조 (herdr-app)`: GUI 프레임워크·렌더링 방식, herdr-core와의 경계(무엇이 core, 무엇이 app), 앱과 세션/데몬의 연결 방식, 모바일(iOS·Android) 구성(소스에 있으면 소스로, 없으면 `(사이트 기준, 소스 미확인)`), 주요 crate.
  - `## 내 ADE에 가져올 것`에 herdr-app 근거 항목 추가.
  - 기존 "사이트 기준, 소스 미확인" 표시 중 herdr-app 소스로 확인된 것은 고친다.
- [ ] **Step 4: 검사**

Run: `scripts/check-analysis-links.sh docs/analysis/*.md && grep -qF '## 데스크톱 앱 구조 (herdr-app)' docs/analysis/01-herdr.md && grep -c 'herdrdev/herdr-app/blob/' docs/analysis/01-herdr.md; grep -nE '/Users/|TBD' docs/analysis/01-herdr.md`
Expected: `OK`, herdr-app 링크 10개 이상, 마지막 grep 출력 없음.

- [ ] **Step 5: Commit** — `git add scripts/check-analysis-links.sh docs/analysis/README.md docs/analysis/01-herdr.md && git commit -m "docs(analysis): herdr-app·herdr-core 분석 추가"`

---

### Task 3: `02-orca.md` — 구조 개요와 메모리 측정

**Files:** Create: `docs/analysis/02-orca.md`

**Interfaces:** Produces: `02-orca.md`의 `## 구조 개요`, `## 메모리 측정` 섹션. Task 4가 같은 파일에 기능 섹션을 덧붙인다.

- [ ] **Step 1: 측정** — 1분 간격 3회, 중앙값 사용. 원자료는 scratch에만 둔다.
  - `orca diagnostics memory --json` (Orca 자체 집계)
  - `ps -axo pid=,ppid=,rss=,comm=`에서 comm이 `/Applications/Orca.app/`로 시작하는 프로세스, 각 PID에 `footprint <pid>`로 phys_footprint
  - 프로세스 종류: `ps -o args= -p <pid> | grep -oE -- '--type=[a-z-]+|[A-Za-z0-9-]+-entry\.js'` 결과만 사용
  - 측정 조건: 열린 워크트리·터미널·에이전트 수(`orca` CLI 또는 diagnostics 출력으로 확인, 불가하면 "확인 못 함"), 이 작업 세션이 Orca 안에서 돌고 있다는 사실.
- [ ] **Step 2: 작성** — `## 구조 개요`(프로세스 구성, 데몬, 원격 접속·relay·모바일 런타임을 소스 링크로), `## 메모리 측정`(표: 프로세스 종류 | 개수 | RSS 합(MB) | footprint 합(MB) | 대응 소스; 합계 행; 측정 조건 목록; diagnostics 값과의 차이 설명).
- [ ] **Step 3: 검사**

Run: `scripts/check-analysis-links.sh docs/analysis/02-orca.md && grep -c 'footprint' docs/analysis/02-orca.md && grep -nE '/Users/|TBD|--[a-z-]+=[^ ]*(token|key|secret)' docs/analysis/02-orca.md`
Expected: `OK <n>`, footprint 1 이상, 마지막 grep 출력 없음.

- [ ] **Step 4: Commit** — `git commit -m "docs(analysis): orca 구조 개요와 메모리 측정"`

---

### Task 4: `02-orca.md` — 10개 기능 분석

**Files:** Modify: `docs/analysis/02-orca.md`

**Interfaces:** Consumes: Task 3의 측정표(③ 메모리 기여에서 인용).

기능마다 `## 기능: <이름>` 헤딩, 이름은 `git`, `browser`, `bot`, `cli`, `orchestration`, `browser use`, `computer use`, `agent usage`, `cli update`, `caffeinate` 그대로. 각 섹션에 소제목 `### 동작`, `### 구현 구조`, `### 메모리 기여`, `### Rust 대안`, `### 난이도`. `### Rust 대안`에는 `- macOS:`와 `- Windows:` 줄. 난이도는 `상/중/하` + 한 줄 이유. 이름 해석(spec의 "내가 정한 것")이 소스와 다르면 `### 동작` 첫 줄에 정정.

- [ ] **Step 1: 기능별 소스 조사·작성**
- [ ] **Step 2: 검사**

Run:
```bash
f=docs/analysis/02-orca.md; scripts/check-analysis-links.sh $f
for n in git browser bot cli orchestration 'browser use' 'computer use' 'agent usage' 'cli update' caffeinate; do grep -qxF "## 기능: $n" $f || echo "MISSING $n"; done
for s in '### 동작' '### 구현 구조' '### 메모리 기여' '### Rust 대안' '### 난이도'; do echo "$s $(grep -cxF "$s" $f)"; done
echo "mac $(grep -c '^- macOS:' $f) win $(grep -c '^- Windows:' $f)"
```
Expected: `OK`, `MISSING` 없음, 소제목 각각 10, `mac 10 win 10` 이상.

- [ ] **Step 3: Commit** — `git commit -m "docs(analysis): orca 10개 기능 분석"`

---

### Task 5: `03-requirements.md`

**Files:** Create: `docs/analysis/03-requirements.md`

**Interfaces:** Consumes: `01-herdr.md`, `02-orca.md`의 섹션(상대 링크로 인용).

필수 섹션: `## 가져올 것과 버릴 것`(표: 항목 | 출처 herdr/orca | 가져옴/버림 | 이유), `## MVP 우선순위`(표: 10개 기능 | 1차/2차/나중 | 의존 기능 | 이유; 맨 위에 "의존 관계·난이도 기준 초안, 사용자 확정 필요"), `## 구성 요소 경계`(데몬 / 데스크톱 GUI / 모바일 앱이 각각 맡는 일, 통신 방식 후보), `## 비기능 목표 제안`(메모리 목표값은 "제안, 사용자 확정 필요"; 근거로 Task 3 측정값 인용), `## 다음 단계에서 정할 것`.

- [ ] **Step 1: 작성**
- [ ] **Step 2: 검사** — 필수 헤딩 5개 grep, 10개 기능 이름이 MVP 표에 모두 있는지 grep, `/Users/|TBD` 없음, `scripts/check-analysis-links.sh` 통과.
- [ ] **Step 3: Commit** — `git commit -m "docs(analysis): 비교와 요구사항 초안"`

---

### Task 6: `04-gui-frameworks.md`와 전체 재검사

**Files:** Create: `docs/analysis/04-gui-frameworks.md`; Modify: `docs/analysis/README.md`(완료 표시)

후보: gpui, iced, egui, Tauri(참고용) + 최대 2개(예: Slint, wgpu 직접). herdr-app이 실제로 쓰는 GUI 방식(`01-herdr.md`의 `## 데스크톱 앱 구조 (herdr-app)`)이 위 목록에 없으면 추가 후보로 반드시 넣고, 있으면 그 사실을 표에 표시한다. 각 후보의 저장소·버전·라이선스는 `gh api repos/<owner>/<repo>`로 확인해 적는다. 비교표 열: 터미널 직접 렌더링 | 메모리 | macOS | Windows | 임베디드 브라우저 | 한국어 IME | 성숙도 | 라이선스. 근거는 공식 문서·저장소 URL. `## 추천 순위`에 1~3위와 이유, "최종 결정 아님" 명시. 예제 빌드는 하지 않는다.

- [ ] **Step 1: 작성**
- [ ] **Step 2: 전체 검사**

Run: `scripts/check-analysis-links.sh docs/analysis/*.md && grep -nE '/Users/|TBD' docs/analysis/*.md; for c in gpui iced egui Tauri; do grep -q "$c" docs/analysis/04-gui-frameworks.md || echo "MISSING $c"; done`
Expected: `OK`, 출력 없음, `MISSING` 없음.

- [ ] **Step 3: Commit** — `git commit -m "docs(analysis): Rust GUI 프레임워크 후보 비교"`

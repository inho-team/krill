# krill 편집기 설계

- 날짜: 2026-12-09
- 상태: **초안, re_editor 시험 구현 결과 대기.** `[시험 후 확정]` 표시는 시험 결과로 채우거나 바꾼다
- 선행 문서: [GUI 설계](2026-12-09-krill-gui-design.md)(Flutter 앱, 원격 연결, D3 Files·Changes), [03-requirements](../../analysis/03-requirements.md)(메모리 원칙), [02-orca](../../analysis/02-orca.md)(Monaco diff와 diff 메모)
- 시험 구현: 브랜치 `spike/editor-re-editor`의 `spikes/flutter-editor/`

## 의도와 이유

krill 앱 안에서 코드를 보고 고친다. 주 용도는 **에이전트가 바꾼 코드를 검토하고 조금 고치는 것**이다. 그래도 실제 코딩을 할 수 있어야 하고, 기능 수준은 IntelliJ급을 목표로 한다(사용자 결정). 지금 GUI 계획의 D3 Files·Changes는 파일 트리와 `git diff` 텍스트를 읽기만 한다. 이 문서는 그것을 편집기로 넓힌다.

## 사용자가 정한 것 (2026-12-09)

| 항목 | 결정 |
| --- | --- |
| 용도 | 에이전트 변경 검토 + 조금 고치기. 실제 코딩도 가능해야 한다 |
| 기능 수준 | IntelliJ급 |
| 언어 | Rust, TypeScript, JavaScript, Dart, Java, Kotlin, C#, C, Python, Go |
| 언어 서버 메모리 | 데몬 메모리 목표(150 MB) 밖. 열 때 켜고 10분 유휴 시 끄며, 동시 3개까지(넘으면 가장 오래 안 쓴 것부터 끔). 서버별 메모리를 화면에 보인다 |
| 범위 | 전체 검색, git(blame·hunk·파일 이력), 테스트·실행을 넣는다. 디버거는 다음 단계 |
| LSP 세션 | 데몬이 각 언어 서버의 유일한 클라이언트가 되어 요청 id·문서 버전을 다중화한다. 메시지 본문은 LSP 형식 그대로. 한 문서는 한 기기만 편집(편집 임대) |
| 그리는 방식 | 아래 "접근"의 A(Flutter 네이티브, re_editor). 본 설계 전에 시험 구현으로 위험을 먼저 확인한다 |

## 접근

| 방안 | 내용 | 트레이드오프 |
| --- | --- | --- |
| **A. Flutter 네이티브 (선택)** | [re_editor](https://pub.dev/packages/re_editor)(MIT)를 글자 편집 핵심으로 쓰고, 언어 서버 화면(완성·hover·진단·이름 바꾸기·빠른 수정)과 diff·git 표시는 krill이 만든다 | 메모리가 가장 적고 터미널의 네이티브 렌더러(`xterm_plus`) 결정과 방향이 같다. 모바일과 부품을 공유한다. 만들 것이 가장 많고, re_editor 관리 주체가 사실상 하나이며, 한글 입력·여러 커서·큰 파일 성능이 미검증이다 |
| B. WebView + Monaco | VS Code 편집기 부품을 그대로 쓴다 | IntelliJ급 사용감에 가장 빨리 닿는다. 편집기를 열 때마다 WebView 프로세스가 붙고(이전 시험에서 WebView 터미널 4개 362 MiB), Flutter 데스크톱 WebView 지원이 약하며(Windows는 서드파티), 포커스·겹침·IME 처리가 까다롭다 |
| C. 검토는 네이티브, 편집은 Monaco | 두 방식을 섞는다 | 편집기를 두 벌 유지해야 해서 뺐다 |
| D. 외부 IDE 연결 | IntelliJ·VS Code Remote로 연다 | "앱 안에서 검토하고 고친다"는 목적과 맞지 않아 뺐다 |

사용자가 A를 골랐다. 시험 구현에서 막는 문제가 나오면 B로 바꾼다.

## 정한 방식

### 1. 구성 요소

| 위치 | 맡는 일 |
| --- | --- |
| 앱(Flutter, `app/`) | 편집기 화면: re_editor, 탭, diff 화면, 자동 완성·hover·진단·코드 액션 팝업, gutter, 검색 화면 |
| 새 frontend 크레이트 `krill-editor`(내 판단) | 편집기의 Rust 로직: 문서 모델(버전·변경 묶음), LSP 메시지 조립·해석, 진단·심볼 캐시. `krill-bridge`가 frb로 앱에 낸다. 데스크톱과 모바일이 같은 코드를 쓴다 |
| `krill-protocol` | `fs.*`, `lsp.*`, `search.*`, `git.*` 확장 메서드와 이벤트 |
| `krill-core` | 언어 서버 찾기·실행 규칙, 검색, git 명령 래퍼, 파일 저장 충돌 판정 |
| `krill-daemon` | 언어 서버 프로세스 수명(유휴 종료·상한), LSP 세션 다중화, 열린 파일 감시 |

계층 표는 바꾸지 않는다. `krill-editor`는 frontend 계층이라 `client`와 `protocol`만 쓴다.

### 2. 파일 읽기와 저장

- 파일은 데몬 머신에 있다. 앱은 원격이든 로컬이든 `fs.read`·`fs.write` RPC로 읽고 쓴다.
- **저장 충돌:** 에이전트가 같은 파일을 동시에 고칠 수 있다. `fs.read`는 내용과 해시를 주고, `fs.write`는 읽은 해시를 함께 보낸다. 디스크 해시가 다르면 쓰지 않고 `fs_conflict`를 돌려준다. 앱은 "디스크 버전과 비교" diff를 보여 주고 사용자가 고른다(내 판단). 조용히 덮어쓰지 않는다.
- **바깥 변경 반영:** 편집기에서 **열려 있는 파일만** 데몬이 감시한다(`fs.watch`, 파일 수 상한 200, 내 판단). 편집기를 닫으면 감시를 해제한다. 저장하지 않은 수정이 없으면 다시 읽고, 있으면 충돌 표시를 띄운다. 저장소 전체 감시자는 두지 않는다(03 메모리 원칙).
- 큰 파일과 바이너리: `[시험 후 확정]` 편집 상한(예: 5 MB 또는 5만 줄)을 넘으면 읽기 전용으로 열고, 바이너리는 열지 않는다.

### 3. 언어 서버

- **서버 목록(기본값, 내 판단):**

  | 언어 | 서버 |
  | --- | --- |
  | Rust | rust-analyzer |
  | TypeScript·JavaScript | vtsls(없으면 typescript-language-server) |
  | Dart | `dart language-server` |
  | Java | jdtls |
  | Kotlin | kotlin-lsp(JetBrains) |
  | C# | Roslyn LSP(없으면 csharp-ls) |
  | C | clangd |
  | Python | basedpyright(없으면 pyright) |
  | Go | gopls |

  사용자 설정(`config.toml [editor.lsp.<lang>] command = [...]`)으로 바꿀 수 있다.
- **설치:** krill이 서버를 번들하지 않는다. PATH와 도구 체인 경로(rustup, Dart SDK 등)에서 찾고, 없으면 그 언어의 설치 명령을 안내한다(내 판단, orca 관리형 CLI 사본을 버린 이유와 같다). 데몬이 launchd 아래에서 돌아 PATH가 좁을 수 있으므로, 봇 기반 설계의 환경 스냅샷 방식을 따라 CLI·앱이 사용자 셸 환경을 넘겨 저장한다.
- **수명:** 해당 언어 파일을 편집기에서 열 때 `(작업 폴더 루트, 언어)` 단위로 켠다. 마지막 요청과 열린 문서가 모두 없어진 뒤 10분이면 끈다. 동시 3개를 넘으면 가장 오래 쓰지 않은 서버를 끈다. 상한과 유휴 시간은 `config.toml [editor]`에서 바꿀 수 있다.
- **메모리 표시:** 데몬이 서버 프로세스 트리의 footprint를 요청 때 재서 `lsp.status`로 준다. 편집기 상태줄에 서버별 메모리와 "끄기" 버튼을 둔다.
- **LSP 세션 다중화(사용자 결정, 2026-12-09):** 처음에는 "데몬이 원문을 그대로 중계"로 제안했다. 하지만 데스크톱과 폰이 같은 서버를 동시에 쓰면 요청 id와 문서 버전이 부딪힌다. 그래서 데몬이 각 서버의 **유일한 LSP 클라이언트**가 된다.
  - `initialize`와 capability 협상은 데몬이 한 번 한다.
  - 앱의 요청은 데몬이 id를 바꿔 넘기고 응답을 돌려준다. 메시지 본문은 LSP 형식 그대로 둔다(데몬이 기능별 API를 새로 만들지 않는다).
  - 문서 동기화(`didOpen`·`didChange`·`didClose`)는 데몬이 문서별로 관리한다. 한 문서는 한 번에 한 기기만 편집한다(편집 임대, 다른 기기는 읽기 전용으로 보고 "여기서 편집" 버튼으로 가져온다).
  - `publishDiagnostics` 같은 서버 알림은 그 문서를 연 모든 기기에 이벤트로 보낸다.
- **IntelliJ급 기능과 LSP 메서드:**

  | 기능 | LSP |
  | --- | --- |
  | 자동 완성 | `completion`, `completionItem/resolve`, `signatureHelp` |
  | 정의·구현·타입 정의로 이동, 사용처 찾기 | `definition`, `implementation`, `typeDefinition`, `references` |
  | 오류·경고 표시 | `publishDiagnostics`(pull 모델 서버는 `textDocument/diagnostic`) |
  | 설명 말풍선 | `hover` |
  | 이름 바꾸기 | `prepareRename`, `rename` |
  | 빠른 수정·리팩터링 | `codeAction`, `workspace/applyEdit` |
  | 구조 보기, 심볼로 이동 | `documentSymbol`, `workspace/symbol` |
  | 의미 기반 강조 | `semanticTokens` |
  | 서식 | `formatting`, `rangeFormatting` |
  | 인레이 힌트 | `inlayHint` |
  | 실행·테스트 버튼 | `codeLens` |

  서버가 지원하지 않는 기능은 메뉴에서 숨긴다.

### 4. 편집기 화면(데스크톱)

- **열기:** Files 트리, Changes 목록, 빠른 열기(⌘P), 심볼 이동(⌘⇧O·⌘T), 터미널의 `path:line` 클릭, 에이전트 Chat의 파일 링크.
- **배치:** space의 작업 열에 편집기 탭으로 열린다. 터미널 페인과 같은 분할 규칙을 따른다(레이아웃 문서에 편집기 노드 종류를 더한다, 내 판단).
- **diff 검토:** Changes에서 파일을 누르면 diff 화면이 열린다. 좌우 나란히 또는 한 줄 보기를 고른다. **오른쪽(작업 트리) 쪽은 바로 편집**할 수 있다. 줄에 메모를 달아 에이전트 터미널로 보낸다(orca 형식 `File / Line / User comment`). 받는 터미널은 그 space의 에이전트 터미널 중 사용자가 고른다.
- **git 표시:** gutter에 추가·수정·삭제 표시, 누르면 그 hunk의 diff·되돌리기·스테이징. 줄별 blame 토글, 파일 이력(커밋 목록 → 그 시점 diff).
- **검색:** 저장소 전체 텍스트 검색·바꾸기(정규식, 대소문자, 단어, 포함·제외 glob). 데몬이 요청 때 `.gitignore`를 따라 찾는다. 결과는 최대 1만 개로 자르고 스트리밍한다(내 판단).
- **테스트·실행:** `codeLens`의 실행·테스트 항목을 줄 위 ▶로 보인다. 누르면 그 space에 새 터미널 탭을 열어 명령을 실행한다. 서버가 실행 명령을 주지 않는 언어는 다음 단계로 미룬다.
- **기본 편집:** 찾기·바꾸기, 여러 커서 `[시험 후 확정]`, 접기, 줄 이동·복제, 주석 토글, 들여쓰기 규칙(`.editorconfig`), 자동 저장 없음(내 판단, 에이전트와 충돌을 줄이려고 명시 저장).

### 5. 모바일

- diff 검토, 줄 메모 보내기, 간단한 수정과 저장까지 한다(제안, 사용자 이의 없음).
- 언어 서버 기능은 이번 범위에서 진단 표시만 쓴다. 자동 완성·리팩터링은 넣지 않는다(내 판단).
- 다른 기기가 편집 임대를 갖고 있으면 읽기 전용으로 보이고 가져오기를 묻는다.

### 6. 문법 강조

- `[시험 후 확정]` re_editor의 re_highlight(정규식 기반)로 시작하고, 언어 서버가 켜져 있으면 `semanticTokens`를 위에 덧씌운다. 큰 파일에서 느리면 tree-sitter(Rust 쪽)로 바꾼다.

### 7. 데몬 RPC(초안, 이름은 빌더)

- `fs.read`, `fs.write`(해시 조건), `fs.watch`·`fs.unwatch`, 기존 `fs.list`
- `lsp.open`(서버 켜기와 문서 열기), `lsp.request`, `lsp.notify`, `lsp.close`, `lsp.status`, `lsp.stop`, 이벤트 `lsp.message`
- `search.text`(스트리밍), `search.files`
- `git.blame`, `git.log_file`, `git.show`, `git.stage_hunk`, `git.revert_hunk`

## 목표

1. Changes에서 에이전트가 바꾼 파일을 diff로 열고, 그 자리에서 고쳐 저장하고, 줄 메모를 에이전트 터미널로 보낼 수 있다.
2. 10개 언어에서 서버가 설치돼 있으면 자동 완성, 정의 이동, 사용처, 진단, hover, 이름 바꾸기, 코드 액션, 심볼 이동, 서식이 동작한다.
3. 저장소 전체 검색·바꾸기, blame, hunk 되돌리기·스테이징, 파일 이력, codeLens 실행이 동작한다.
4. 에이전트가 같은 파일을 바꾼 뒤 저장하면 덮어쓰지 않고 충돌을 보인다.
5. 언어 서버는 10분 유휴 뒤 꺼지고 동시 3개를 넘지 않는다. 편집기를 닫으면 감시와 서버가 정리된다.
6. 한글 조합 입력이 편집기에서 깨지지 않는다.
7. **메모리:** 편집기를 쓰지 않을 때 데몬·앱 메모리가 이 단계 전과 같다. `[시험 후 확정]` 편집기에 1만 줄 파일과 diff를 연 상태에서 앱 footprint 증가 상한.

## 비목표

- 디버거(DAP)
- 확장(플러그인) 시스템, 사용자 테마 편집
- 노트북, 원격 페어 프로그래밍
- 언어 서버 자동 설치·번들
- Windows 데스크톱에서의 언어 서버(Windows는 원격 전용이므로 서버는 데몬 머신에서 돈다. 데몬을 Windows에서 돌리는 경우는 이번 범위 밖)

## 실패 조건

동작하더라도 다음이면 실패로 본다.

- 저장이 에이전트나 다른 기기의 변경을 조용히 덮어쓴다.
- 편집기를 닫은 뒤에도 언어 서버나 파일 감시가 남는다. 유휴 10분 뒤에도 서버가 남는다.
- 한글 조합 중 글자가 문서에 자모로 들어가거나 Backspace 취소가 남는다.
- 데스크톱과 폰이 같은 문서를 동시에 편집해 내용이 섞인다.
- 저장소 전체 감시자나 주기 스캔을 둔다.

## 제약

- 코드 규칙(`CLAUDE.md`)과 `scripts/check-rust.sh`를 통과한다. 새 외부 크레이트는 `deny.toml` 허용 목록 안에서 고른다.
- Flutter 패키지는 버전을 고정한다(re_editor 포함).
- macOS 먼저. Windows 데스크톱은 원격으로 같은 화면을 쓴다.
- GUI 계획(D1–D3)이 먼저 있어야 한다. 이 문서는 그 위에 편집기를 얹는다.

## 시험 구현으로 확정할 것

- re_editor 채택 여부(A 유지 또는 B 전환)와 그 조건
- 한글 조합, 큰 파일 성능, 편집 상한
- 진단 밑줄·hover·완성 팝업·gutter·diff 줄 배경·스크롤 동기화를 re_editor로 만들 수 있는지, 없으면 패치 범위
- 여러 커서 지원 여부와 비용
- 문법 강조 방식
- 편집기 열림 상태의 앱 메모리 상한

## 빌더에게 맡기는 것

- RPC 메서드 이름과 페이로드 모양(기존 규칙을 따름)
- 검색 구현 크레이트(`ignore`·`grep` 계열 등, 라이선스 조건 안에서)
- 서버별 초기화 옵션과 작업 폴더 루트 찾기 규칙
- 편집 임대의 시간 제한과 가져오기 문구
- 단축키 목록(DESIGN.md·OmD 와이어프레임으로 정함)

# krill 편집기 계획 2 — 언어 서버 관리와 LSP 다중화 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 데몬이 10개 언어의 언어 서버를 찾아 `(작업 폴더 루트, 언어)` 단위로 켜고(10분 유휴 종료, 동시 3개·LRU), 각 서버의 유일한 LSP 클라이언트로서 여러 기기의 요청·문서 동기화·서버발 요청을 다중화하며, `lsp.status`로 서버별 메모리를 보인다.

**Architecture:** `lsp.*` 와이어 타입은 `krill-protocol::lsp`에 더한다. 그 모듈의 언어 표(`Lang`, `lang_of`, `server_lang`, `language_id`, `FromStr`)와 `krill-protocol::uri`·`krill-protocol::text`는 계획 1 Task 2가 만들고 이 계획은 쓰기만 한다. 순수 규칙(프레이밍, 서버 표, 찾기, 루트 찾기, 설정, client capabilities)은 `krill-core::lsp`에, 프로세스·스레드·다중화·수명은 `krill-daemon::lsp`에 둔다. 데몬은 계획 1의 `DocStore`에 `DocObserver`로 붙어 `didOpen`·`didChange`·`didClose`·`didSave`를 내보내고, 문서를 늦게 연 연결에 마지막 진단을 다시 보낸다. 언어 서버 응답을 기다리는 동안 연결의 다른 RPC(터미널 입력, `doc.change`, `lsp.cancel`)가 막히지 않도록 RPC 서버에 지연 응답(deferred reply)을 더한다.

**Tech Stack:** Rust 1.96.1, serde_json(원시 JSON, LSP 타입 크레이트 쓰지 않음), toml(기존), rustix(기존, `process` 기능 추가), libc(기존, macOS), 테스트용 가짜 서버는 python3 스크립트.

**Spec:** [docs/superpowers/specs/2026-12-09-krill-editor-design.md](../specs/2026-12-09-krill-editor-design.md) §3 언어 서버. 계획 사이 계약: [2026-12-09-krill-editor-0-overview.md](2026-12-09-krill-editor-0-overview.md) 계약 1–4.

## Global Constraints

- 코드 규칙은 `CLAUDE.md`를 따른다. 배포 코드에 `unwrap`·`expect`·`panic!`·`println!`·인덱스 접근 금지, 함수 80줄·인자 6개·중첩 4단계·인지 복잡도 15 이하, `mod.rs` 금지, 주석은 영어, `#[allow]` 금지, `unsafe`는 `// SAFETY:`와 함께 이미 `#![expect(unsafe_code)]`가 있는 `platform/macos.rs`에만.
- 각 태스크 커밋 전에 `scripts/check-rust.sh`를 통과시킨다. 커밋 메시지는 `영역(범위): 한국어 요약` + 빈 줄 + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 계층 표는 바꾸지 않는다. 새 크레이트를 만들지 않는다. 새 외부 크레이트를 들이지 않는다(`lsp-types`는 서버 capability를 엄격한 enum으로 해석해 실제 서버 응답을 거부할 위험이 있고, 데몬은 본문을 LSP 형식 그대로 중계하므로 원시 `serde_json::Value`로 충분하다). `rustix`에 `process` 기능만 더한다.
- 언어 id는 계약 1의 열 개(`rust|typescript|javascript|dart|java|kotlin|csharp|c|python|go`)로 고정한다. 확장자 → 언어 표와 파일 URI는 계획 1의 `krill-protocol::lsp`·`krill-protocol::uri`만 쓰고 따로 만들지 않는다.
- 데몬이 지어낸 `krill/*` LSP 메서드는 두지 않는다(계약 2). 서버 capability와 상태는 `lsp.status`로, 늦게 연 연결의 진단은 `Lsp` 이벤트 재전송으로, 서버 미설치는 `lsp_not_installed` 오류의 `data.install`로 알린다.
- 위치는 UTF-16이고 `positionEncoding`을 협상하지 않는다(계약 1). client capabilities에 `general.positionEncodings`를 넣지 않는다.
- 상한(설계 §3, 개요 공통 제약): 동시 서버 3개(`config.toml [editor] lsp_max_servers`, 허용 1–8), 유휴 10분(`[editor] lsp_idle_minutes`, 허용 1–1440). 서버 명령은 `config.toml [editor.lsp.<lang>] command = [...]`로 바꾼다. `config.toml`은 `<KRILL_HOME>/config.toml`이다.
- 이 계획이 정하는 값: 요청 제한 시간 30초, `initialize` 제한 60초, 서버발 `applyEdit` 응답 대기 60초, 연결당 진행 중 지연 응답 64개, 서버당 쓰기 대기열 1,024개, LSP 메시지 최대 64 MiB, 헤더 줄 최대 1 KiB, 서버 stderr 로그 1 MiB, 종료는 `shutdown`(5초) → `exit` → 2초 → 프로세스 그룹 SIGTERM → 2초 → SIGKILL, 재시작 지연 1초·5초·30초이고 5분 안에 세 번 죽으면 `failed`.
- 편집기를 쓰지 않을 때 데몬 메모리가 이 계획 전과 같아야 한다: 서버가 하나도 없으면 LSP 관련 스레드가 0개다(타이머 스레드는 인스턴스가 있을 때만, `store_handle.rs`의 지연 시작 패턴).
- 데몬은 이 계획에서 unix에서만 언어 서버를 띄운다(설계 비목표: Windows 데몬). Windows 빌드에서 `lsp.*`는 `lsp_unavailable`을 돌려준다.
- 저장소 전체 감시자를 두지 않는다. client capabilities에 `workspace.didChangeWatchedFiles`를 선언하지 않는다.

## Review Focus

1. **서버가 켜지자마자 죽는 경우(깨진 도구 체인):** 1·5·30초 뒤 다시 켜고 5분 안에 세 번 죽으면 `failed`로 멈추며, 그 뒤 요청은 기다리지 않고 바로 `lsp_unavailable`을 받는다. → Task 9 `crash_loop_gives_up_after_three`.
2. **느린 요청이 연결을 막는 경우:** `references`가 10초 걸리는 동안 같은 연결의 터미널 입력·`doc.change`·`lsp.cancel`이 바로 처리되고, 취소된 요청은 곧바로 `lsp_cancelled`로 끝난다. → Task 10 `deferred_reply_does_not_block_next_request`, `cancel_from_same_connection_while_pending`.
3. **서버발 `applyEdit`를 받을 기기가 끊긴 경우:** 원인 요청을 보낸 연결이 답하기 전에 끊기면 서버는 곧바로 `{ applied: false }`를 받고, 토큰과 대기 요청이 남지 않는다. → Task 8 `apply_edit_owner_disconnect_rejects`.
4. **공백·한글이 든 경로와 서버가 다르게 인코딩한 URI:** `/tmp/a b/한.rs`의 진단을 서버가 `%3a`·소문자 hex로 보내도 그 문서를 연 연결에 가고, 나중에 연 연결도 같은 진단을 받는다. → Task 2 `uri_round_trips_non_ascii`(계획 1 `uri` 계약 확인), Task 8 `diagnostics_match_differently_encoded_uri`, Task 10 `late_opener_gets_last_diagnostics`.
5. **launchd의 좁은 PATH:** 셸 환경 스냅샷이 없어도 `~/.cargo/bin`·`/opt/homebrew/bin` 같은 도구 체인 경로에서 서버를 찾고, 스냅샷이 있으면 그 PATH가 먼저다. → Task 3 `finds_server_in_toolchain_dir_without_path`, `snapshot_path_wins`.

---

### Task 1: 프로토콜 — `lsp.*` 메서드, `LspTarget`, `Event::Lsp`, 오류 코드

**Files:**
- Modify: `crates/krill-protocol/src/lsp.rs`(계획 1 Task 2가 만든 모듈에 RPC 타입을 더함), `crates/krill-protocol/src/api.rs` (`Event::Lsp`, `METHODS`에 여섯 메서드), `crates/krill-protocol/src/errors.rs` (`LSP_UNAVAILABLE`, `LSP_NOT_INSTALLED`, `LSP_ERROR`, `LSP_CANCELLED`), `crates/krill-protocol/src/paths.rs` (`shell_env()`, `user_config()`)
- Test: `crates/krill-protocol/src/lsp.rs` 안 `mod tests`

**Interfaces:**
- Consumes: 계획 1 Task 2 `krill_protocol::lsp::{Lang, lang_of, server_lang, language_id}`(`Lang::id() -> &str`, `impl FromStr for Lang`), 계획 1 Task 1 `EditKey { request_id: String }`
- Produces:
  - 상수 `LSP_REQUEST = "lsp.request"`, `LSP_CANCEL = "lsp.cancel"`, `LSP_NOTIFY = "lsp.notify"`, `LSP_REPLY = "lsp.reply"`, `LSP_STATUS = "lsp.status"`, `LSP_STOP = "lsp.stop"`
  - `enum LspTarget { Path { path: String }, Workspace { lang: String, root: String } }`(`#[serde(untagged)]`, JSON `{"path": …}` 또는 `{"lang": …, "root": …}`; 두 모양에 모두 맞지 않으면 역직렬화 실패)
  - `LspRequestParams { request_id: String, target: LspTarget, method: String, params: Value }` → `LspRequestResult { result: Value }`
  - `LspCancelParams { request_id: String }`, `LspNotifyParams { target: LspTarget, method: String, params: Value }`
  - `LspReplyParams { token: String, result: Option<Value>, error: Option<LspReplyError> }`, `LspReplyError { code: i64, message: String }`
  - `LspStopParams { key: EditKey, lang: String, root: String }`
  - `LspStatusResult { servers: Vec<LspServer> }`, `LspServer { lang: String, root: String, server: String, pid: Option<u32>, footprint_bytes: u64, state: LspState, last_used: i64, capabilities: Option<Value> }`(`last_used`는 Unix 밀리초, `pid`·`capabilities`는 없으면 `null`), `enum LspState { Starting, Running, Restarting, Failed, Stopping }`(serde lowercase)
  - `Event::Lsp { lang: String, root: String, method: String, params: Value, token: Option<String> }` (`#[serde(rename = "lsp")]`, `token`은 없으면 직렬화하지 않음)
  - `SessionPaths::shell_env(&self) -> PathBuf`(`<root>/shell-env.json`), `SessionPaths::user_config(&self) -> Option<PathBuf>`(`root`의 조부모 = `KRILL_HOME`의 `config.toml`; 다른 계획이 먼저 같은 기능을 넣었으면 그것을 쓴다)

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn lsp_event_wire_shape() {
    let event = Event::Lsp { lang: "rust".into(), root: "/r".into(), method: "$/progress".into(),
        params: json!({"token": 1}), token: None };
    assert_eq!(serde_json::to_value(&event).unwrap(),
        json!({"type": "lsp", "lang": "rust", "root": "/r", "method": "$/progress", "params": {"token": 1}}));
}

#[test]
fn target_is_path_or_workspace() {
    let path: LspTarget = serde_json::from_value(json!({"path": "/r/a.rs"})).unwrap();
    assert_eq!(path, LspTarget::Path { path: "/r/a.rs".into() });
    let ws: LspTarget = serde_json::from_value(json!({"lang": "go", "root": "/r"})).unwrap();
    assert_eq!(ws, LspTarget::Workspace { lang: "go".into(), root: "/r".into() });
    assert!(serde_json::from_value::<LspTarget>(json!({"root": "/r"})).is_err());
}

#[test]
fn reply_carries_result_or_error() {
    let p: LspReplyParams = serde_json::from_value(
        json!({"token": "1:1", "error": {"code": -32800, "message": "no"}})).unwrap();
    assert_eq!((p.result, p.error.map(|e| e.code)), (None, Some(-32800)));
}

#[test]
fn status_server_wire_shape() {
    let s = LspServer { lang: "rust".into(), root: "/r".into(), server: "rust-analyzer".into(),
        pid: None, footprint_bytes: 0, state: LspState::Restarting, last_used: 5, capabilities: None };
    assert_eq!(serde_json::to_value(&s).unwrap(), json!({"lang": "rust", "root": "/r",
        "server": "rust-analyzer", "pid": null, "footprint_bytes": 0, "state": "restarting",
        "last_used": 5, "capabilities": null}));
}

#[test]
fn every_lsp_method_is_advertised() {
    for method in [LSP_REQUEST, LSP_CANCEL, LSP_NOTIFY, LSP_REPLY, LSP_STATUS, LSP_STOP] {
        assert!(api::METHODS.contains(&method), "{method}");
    }
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-protocol lsp` → 컴파일 실패(`LspTarget` 없음)
- [ ] **Step 3: 구현** — 위 타입을 공개 문서 주석과 함께 만든다. `Event::Lsp`는 `serde_json::Value`를 담으므로 `Event`의 `Eq` derive가 그대로 유지되는지 확인한다(`Value: Eq`). 오류 코드 문자열은 계약 2의 `lsp_unavailable`·`lsp_not_installed`·`lsp_error`·`lsp_cancelled`. `Lang`·`lang_of`·`server_lang`·`language_id`·`FromStr`는 계획 1의 것을 그대로 쓰고 이 태스크에서 다시 만들지 않는다(언어 id 해석은 `str::parse::<Lang>()`).
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-protocol lsp` → PASS
- [ ] **Step 5: 커밋** — `feat(protocol): 언어 서버 메서드와 Lsp 이벤트, 취소·응답 타입 추가`

### Task 2: LSP 메시지 프레이밍

**Files:**
- Create: `crates/krill-core/src/lsp.rs`, `crates/krill-core/src/lsp/jsonrpc.rs`
- Modify: `crates/krill-core/src/lib.rs` (`pub mod lsp;`)
- Test: `crates/krill-core/src/lsp/jsonrpc.rs` `mod tests`, `crates/krill-core/src/lsp.rs` `mod tests`(계획 1 `uri` 계약 확인)

**Interfaces:**
- Consumes: 계획 1 Task 2 `krill_protocol::uri::{file_uri, path_of}`(이 계획은 URI 변환을 따로 만들지 않는다)
- Produces:
  - `pub const MAX_MESSAGE: usize = 64 << 20;`, `const MAX_HEADER_LINE: usize = 1024;`
  - `pub fn read_message(reader: &mut impl BufRead) -> io::Result<Option<Value>>`: 헤더 끝 전 EOF는 `Ok(None)`, 본문 중간 EOF는 `UnexpectedEof`, `Content-Length` 없음·숫자 아님·상한 초과·헤더 줄 1 KiB 초과·JSON 아님은 `InvalidData`. 헤더 이름은 대소문자 무시, `Content-Type`은 무시.
  - `pub fn write_message(writer: &mut impl Write, message: &Value) -> io::Result<()>`: `Content-Length: N\r\n\r\n` + 본문, 한 번의 `write_all` 뒤 `flush`.

- [ ] **Step 1: 실패하는 테스트 작성** — `jsonrpc`: `reads_back_to_back_messages`(한 버퍼에 두 메시지 → 두 번 `Some`, 세 번째 `None`), `header_names_are_case_insensitive`(`content-length`), `ignores_content_type`, `rejects_missing_length`, `rejects_oversized_length`(`MAX_MESSAGE + 1` → `InvalidData`, 본문을 할당하지 않음), `eof_mid_body_is_unexpected`, `write_then_read_round_trips`. `lsp.rs`에는 서버가 보내는 URI를 계획 1의 함수가 받아 주는지 확인하는 계약 테스트를 둔다(계획 1 구현이 이미 있으면 처음부터 통과한다):

```rust
#[test]
fn uri_round_trips_non_ascii() {
    let path = Path::new("/tmp/a b/한.rs");
    let uri = file_uri("/tmp/a b/한.rs");
    assert_eq!(path_of(&uri).as_deref(), Some(path));
    assert_eq!(path_of("file:///tmp/a%20b/%ed%95%9c.rs").as_deref(), Some(path));
    assert_eq!(path_of("file:///tmp/x%3a.rs").as_deref(), Some(Path::new("/tmp/x:.rs")));
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core lsp::` → 컴파일 실패(`jsonrpc` 없음)
- [ ] **Step 3: 구현** — 헤더는 `read_until(b'\n')`로 한 줄씩 읽되 1 KiB를 넘으면 중단한다. 본문 버퍼는 길이 검사 뒤에만 `vec![0; n]`로 만든다. `uri_round_trips_non_ascii`가 실패하면 이 계획에서 고치지 않고 계획 1 담당에 알린다(URI 해독은 계획 1 소유).
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core lsp::` → PASS
- [ ] **Step 5: 커밋** — `feat(core): LSP 메시지 프레이밍 추가`

### Task 3: 서버 표, 설정, 서버 찾기

**Files:**
- Create: `crates/krill-core/src/lsp/servers.rs`, `crates/krill-core/src/lsp/config.rs`, `crates/krill-core/src/lsp/discover.rs`
- Test: 각 파일 `mod tests` (임시 디렉터리에 실행 비트 켠 빈 파일로 서버를 흉내 냄)

**Interfaces:**
- Consumes: 계획 1 Task 2 `Lang`·`server_lang`·`FromStr`
- Produces:
  - `pub struct Candidate { pub name: &'static str, pub program: &'static str, pub args: &'static [&'static str] }`(`name`은 상태줄에 보일 서버 이름), `pub struct ServerSpec { pub lang: Lang, pub candidates: &'static [Candidate], pub install_hint: &'static str }`, `pub fn spec(lang: Lang) -> &'static ServerSpec` (`server_lang(lang)` 기준). 기본 후보(앞이 우선, 설계 §3 표):

    | lang | 후보(`name`: 명령) | install_hint |
    | --- | --- | --- |
    | rust | `rust-analyzer`: `rust-analyzer` | `rustup component add rust-analyzer` |
    | typescript | `vtsls`: `vtsls --stdio`, `typescript-language-server`: `typescript-language-server --stdio` | `npm i -g @vtsls/language-server` |
    | dart | `dart language-server`: `dart language-server --protocol=lsp` | `Dart 또는 Flutter SDK를 설치하세요` |
    | java | `jdtls`: `jdtls -data {data}` | `brew install jdtls` |
    | kotlin | `kotlin-lsp`: `kotlin-lsp --stdio` | `brew install JetBrains/utils/kotlin-lsp` |
    | csharp | `roslyn`: `Microsoft.CodeAnalysis.LanguageServer --stdio --logLevel=Information --extensionLogDirectory {logs}`, `csharp-ls`: `csharp-ls` | `dotnet tool install -g csharp-ls` |
    | c | `clangd`: `clangd` | `xcode-select --install 또는 brew install llvm` |
    | python | `basedpyright`: `basedpyright-langserver --stdio`, `pyright`: `pyright-langserver --stdio` | `pipx install basedpyright` |
    | go | `gopls`: `gopls` | `go install golang.org/x/tools/gopls@latest` |

    `{data}`는 `<session>/lsp/data/<lang>-<root sha256 앞 12자>`, `{logs}`는 `<session>/lsp/logs`로 데몬이 바꾼다. `install_hint`는 `lsp_not_installed` 오류의 `data.install`로 나간다(계약 2).
  - `pub struct EditorConfig { pub max_servers: usize, pub idle: Duration, pub langs: BTreeMap<Lang, LangConfig> }`(기본 3, 10분), `pub struct LangConfig { pub command: Option<Vec<String>>, pub settings: Option<Value>, pub init_options: Option<Value> }`
  - `pub fn load(path: Option<&Path>) -> Result<EditorConfig, ConfigError>`: 파일이 없으면 기본값. `[editor] lsp_max_servers`(1–8), `lsp_idle_minutes`(1–1440), `[editor.lsp.<lang>] command`(빈 배열 거절), `settings`, `init_options`(TOML 표 → JSON). 알 수 없는 언어 키·범위 밖은 `ConfigError::Invalid(String)`. `editor` 밖의 표는 무시한다.
  - `pub fn configuration_item(settings: Option<&Value>, section: Option<&str>) -> Value`: `section` `"a.b"`를 점으로 따라 내려간 값, 없으면 `Value::Null`; `section`이 없으면 설정 전체.
  - `pub const ENV_KEYS: &[&str]`: 스냅샷에 남길 변수 — `PATH HOME USER SHELL LANG LC_ALL LC_CTYPE TMPDIR JAVA_HOME GOPATH GOROOT GOFLAGS CARGO_HOME RUSTUP_HOME RUSTUP_TOOLCHAIN DOTNET_ROOT NVM_DIR VOLTA_HOME PYENV_ROOT VIRTUAL_ENV CONDA_PREFIX FLUTTER_ROOT PUB_CACHE ANDROID_HOME ANDROID_SDK_ROOT XDG_CONFIG_HOME XDG_CACHE_HOME XDG_DATA_HOME`
  - `pub fn load_shell_env(path: &Path) -> io::Result<Option<Vec<(String, String)>>>`: JSON `[[k, v], …]`, 없으면 `Ok(None)`, `ENV_KEYS` 밖 키는 버린다.
  - `pub fn toolchain_dirs(home: &Path, env: &[(String, String)]) -> Vec<PathBuf>`: 순서대로 `$CARGO_HOME/bin`(없으면 `~/.cargo/bin`), `$GOPATH/bin`(없으면 `~/go/bin`), `~/.dotnet/tools`, `~/.local/bin`, `~/.volta/bin`, `~/.npm-global/bin`, `$FLUTTER_ROOT/bin`, `~/flutter/bin`, `~/fvm/default/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, `/Library/Developer/CommandLineTools/usr/bin`, `/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin`. 존재하는 디렉터리만.
  - `pub fn child_env(snapshot: Option<&[(String, String)]>, daemon: &[(String, String)], home: &Path) -> Vec<(String, String)>`: 데몬 환경 위에 스냅샷을 덮고, `PATH` = (스냅샷 PATH 또는 데몬 PATH) + 그 안에 없는 `toolchain_dirs`.
  - `pub enum Found { Command { argv: Vec<String>, name: String }, NotInstalled { tried: Vec<String>, hint: String } }`, `pub fn find(spec: &ServerSpec, override_cmd: Option<&[String]>, path_var: &str) -> Found`: 덮어쓴 명령이 있으면 그것만 본다(`/`가 들어 있으면 그 경로의 실행 비트, 아니면 PATH 검색; 못 찾으면 hint `config.toml [editor.lsp.<lang>] command를 확인하세요`). `argv`의 첫 요소는 찾은 절대 경로다. `name`은 기본 후보면 그 `Candidate::name`, 덮어쓴 명령이면 첫 요소의 파일 이름(`/x/bin/ra` → `ra`)이다.
  - `pub fn which(program: &str, path_var: &str) -> Option<PathBuf>` (unix 실행 비트 검사)

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn falls_back_to_second_candidate() {
    let bin = temp_bin(&["typescript-language-server"]);
    let Found::Command { argv, name } = find(spec(Lang::Javascript), None, bin.path_var()) else { panic!() };
    assert!(argv[0].ends_with("/typescript-language-server"));
    assert_eq!(&argv[1..], ["--stdio"]);
    assert_eq!(name, "typescript-language-server");
}

#[test]
fn override_name_is_executable_file_name() {
    let bin = temp_bin(&["my-ra"]);
    let cmd = [bin.dir().join("my-ra").display().to_string(), "--x".into()];
    let Found::Command { name, .. } = find(spec(Lang::Rust), Some(&cmd), "") else { panic!() };
    assert_eq!(name, "my-ra");
}

#[test]
fn not_installed_reports_tried_and_hint() {
    let Found::NotInstalled { tried, hint } = find(spec(Lang::Python), None, "") else { panic!() };
    assert_eq!(tried, ["basedpyright-langserver", "pyright-langserver"]);
    assert_eq!(hint, "pipx install basedpyright");
}

#[test]
fn finds_server_in_toolchain_dir_without_path() {
    let home = temp_home_with(".cargo/bin/rust-analyzer");
    let env = child_env(None, &[("PATH".into(), "/usr/bin:/bin".into())], home.path());
    let Found::Command { argv, .. } = find(spec(Lang::Rust), None, path_var_of(&env)) else { panic!() };
    assert_eq!(Path::new(&argv[0]), home.path().join(".cargo/bin/rust-analyzer"));
}

#[test]
fn snapshot_path_wins() {
    // snapshot PATH=/snap/bin, daemon PATH=/usr/bin → child PATH starts with "/snap/bin:"
    // and does not contain "/usr/bin" unless it is a toolchain dir.
}
```

  그 밖: `override_command_is_used_alone`(PATH에 `rust-analyzer`가 있어도 덮어쓴 `/x/ra`가 없으면 `NotInstalled`), `non_executable_file_is_ignored`, `config_defaults_without_file`(3, 10분), `config_rejects_out_of_range`(`lsp_max_servers = 0`, `9`, `lsp_idle_minutes = 0` → `Invalid`), `config_reads_lang_command_and_settings`, `configuration_item_follows_dotted_section`(`{"rust-analyzer":{"check":{"command":"clippy"}}}`, `"rust-analyzer.check"` → `{"command":"clippy"}`, 없는 절 → `null`), `shell_env_drops_unlisted_keys`(`GITHUB_TOKEN` 버림).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core lsp::` → 컴파일 실패
- [ ] **Step 3: 구현** — 표는 `static` 배열. `toml::Table`은 `serde_json::to_value`로 바꾼다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core lsp::` → PASS
- [ ] **Step 5: 커밋** — `feat(core): 언어 서버 표와 설정, PATH·도구 체인 찾기 추가`

### Task 4: 작업 폴더 루트 찾기와 initialize·문서 동기화 메시지

**Files:**
- Create: `crates/krill-core/src/lsp/root.rs`, `crates/krill-core/src/lsp/client.rs`
- Test: 각 파일 `mod tests`

**Interfaces:**
- Consumes: 계획 1 `Lang`, `krill_protocol::uri::file_uri`, `krill_protocol::text::Change`(계약 1 `{ range: Option<Range>, text }`)
- Produces:
  - `pub fn workspace_root(file: &Path, lang: Lang, home: &Path) -> PathBuf`. 위로 걸어 올라가는 경계는 가장 가까운 git 최상위(`.git` 디렉터리 또는 파일이 있는 폴더)이고, git이 없으면 `home`과 `/`는 루트로 고르지 않는다. 규칙(앞에서부터, 첫 일치):

    | lang | 규칙 |
    | --- | --- |
    | rust | `[workspace]`가 든 `Cargo.toml` 중 가장 바깥, 없으면 가장 가까운 `Cargo.toml` |
    | typescript·javascript | `package.json`·`tsconfig.json`·`jsconfig.json` 중 가장 바깥 |
    | dart | 가장 가까운 `pubspec.yaml` |
    | java·kotlin | `settings.gradle`·`settings.gradle.kts` 가장 바깥 → `pom.xml` 가장 바깥 → `build.gradle`·`build.gradle.kts` 가장 가까운 것 |
    | csharp | 가장 가까운 `*.sln` → 가장 가까운 `*.csproj` |
    | c | 가장 가까운 `.clangd`·`compile_commands.json`·`compile_flags.txt` → 가장 바깥 `CMakeLists.txt` |
    | python | 가장 가까운 `pyproject.toml`·`setup.py`·`setup.cfg`·`pyrightconfig.json` |
    | go | 가장 바깥 `go.work` → 가장 가까운 `go.mod` |

    일치가 없으면 git 최상위, 그것도 없으면 파일의 폴더.
  - `pub fn initialize_params(root: &Path, process_id: u32, init_options: Option<&Value>) -> Value`: `processId`, `clientInfo { name: "krill", version: 크레이트 버전 }`, `rootUri`, `rootPath`, `workspaceFolders: [{ uri, name: 폴더 이름 }]`, `initializationOptions`(있을 때), `trace: "off"`, `capabilities`(아래).
  - client capabilities(모든 `dynamicRegistration: false`): `textDocument.synchronization { didSave: true }`, `completion { contextSupport: true, completionItem { snippetSupport: true, insertReplaceSupport: true, labelDetailsSupport: true, documentationFormat: ["markdown","plaintext"], resolveSupport { properties: ["documentation","detail","additionalTextEdits"] } } }`, `hover { contentFormat: ["markdown","plaintext"] }`, `signatureHelp { signatureInformation { documentationFormat: ["markdown","plaintext"], parameterInformation { labelOffsetSupport: true } } }`, `definition`·`typeDefinition`·`implementation { linkSupport: true }`, `references {}`, `documentSymbol { hierarchicalDocumentSymbolSupport: true }`, `codeAction { codeActionLiteralSupport { codeActionKind { valueSet: ["", "quickfix", "refactor", "refactor.extract", "refactor.inline", "refactor.rewrite", "source", "source.organizeImports"] } }, resolveSupport { properties: ["edit"] }, dataSupport: true, isPreferredSupport: true }`, `rename { prepareSupport: true }`, `formatting {}`, `rangeFormatting {}`, `semanticTokens { requests { full: true, range: true }, tokenTypes: LSP 3.17 표준 23개, tokenModifiers: 표준 10개, formats: ["relative"] }`, `inlayHint { resolveSupport { properties: ["tooltip","textEdits","label.tooltip","label.location","label.command"] } }`, `codeLens {}`, `callHierarchy {}`, `typeHierarchy {}`, `publishDiagnostics { relatedInformation: true, versionSupport: true, tagSupport { valueSet: [1, 2] } }`, `diagnostic { relatedDocumentSupport: false }`; `workspace { applyEdit: true, workspaceEdit { documentChanges: true, resourceOperations: ["create", "rename", "delete"], failureHandling: "abort" }, symbol {}, executeCommand {}, configuration: true, workspaceFolders: true, semanticTokens { refreshSupport: true }, inlayHint { refreshSupport: true }, codeLens { refreshSupport: true }, diagnostics { refreshSupport: true } }`; `window { workDoneProgress: true, showMessage {}, showDocument { support: false } }`. `resourceOperations`는 계획 1 `edit.apply`의 `EditStep::{Create, Rename, Delete}`(계약 2)에 맞춰 세 가지를 선언한다. `rootUri`·`workspaceFolders[].uri`는 `file_uri`로 만든다.
  - `pub enum SyncKind { None, Full, Incremental }`, `pub fn sync_kind(server_caps: &Value) -> SyncKind`(`textDocumentSync`가 숫자 또는 `{ change }` 객체, 없으면 `None`)
  - `pub fn did_open(uri: &str, language_id: &str, version: i64, text: &str) -> Value`, `pub fn did_change(uri: &str, version: i64, changes: &[Change]) -> Value`(`range: None`이면 `range` 키를 넣지 않음), `pub fn did_change_full(uri: &str, version: i64, text: &str) -> Value`, `pub fn did_close(uri: &str) -> Value`, `pub fn did_save(uri: &str) -> Value` — 각각 `params` 값만 만든다.

- [ ] **Step 1: 실패하는 테스트 작성** — `root`: `cargo_workspace_is_outermost`(`/w/Cargo.toml`에 `[workspace]`, 파일 `/w/crates/a/src/x.rs` → `/w`), `cargo_without_workspace_is_nearest`, `ts_monorepo_uses_outermost_package_json`, `go_work_beats_go_mod`, `csharp_prefers_sln`, `marker_above_git_top_is_ignored`(`/p/Cargo.toml` 있고 git 최상위가 `/p/repo` → `/p/repo`), `no_git_no_marker_uses_file_dir`, `never_picks_home`(git 없음, `~/pyproject.toml`이 있어도 `~/proj/x.py`의 루트는 `~/proj`). `client`:

```rust
#[test]
fn initialize_declares_used_features_statically() {
    let params = initialize_params(Path::new("/w"), 42, None);
    for pointer in ["/capabilities/textDocument/completion/completionItem/snippetSupport",
        "/capabilities/textDocument/rename/prepareSupport",
        "/capabilities/textDocument/diagnostic", "/capabilities/textDocument/typeHierarchy",
        "/capabilities/workspace/applyEdit", "/capabilities/workspace/configuration",
        "/capabilities/workspace/workspaceEdit/resourceOperations",
        "/capabilities/window/workDoneProgress"] {
        assert!(params.pointer(pointer).is_some(), "{pointer}");
    }
    assert!(params.pointer("/capabilities/general/positionEncodings").is_none());
    assert!(params.pointer("/capabilities/workspace/didChangeWatchedFiles").is_none());
    assert_eq!(params["workspaceFolders"][0]["uri"], "file:///w");
    assert!(!params.to_string().contains("\"dynamicRegistration\":true"));
}

#[test]
fn whole_document_change_omits_range() {
    let p = did_change("file:///a", 3, &[Change { range: None, text: "x".into() }]);
    assert_eq!(p["contentChanges"][0], json!({"text": "x"}));
    assert_eq!(p["textDocument"]["version"], 3);
}
```

  그리고 `sync_kind_reads_number_and_object`(`1` → Full, `{"change":2}` → Incremental, 없음 → None).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core lsp::` → 컴파일 실패
- [ ] **Step 3: 구현** — 루트 찾기는 `fs::metadata`·`read_dir`만 쓴다(`*.sln` 확인). `Cargo.toml`의 `[workspace]`는 `toml::Table`로 읽어 키 존재만 본다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core lsp::` → PASS
- [ ] **Step 5: 커밋** — `feat(core): 언어별 작업 폴더 루트와 LSP initialize·문서 동기화 메시지 추가`

### Task 5: RPC 지연 응답

**Files:**
- Create: `crates/krill-daemon/src/server/deferred.rs`
- Modify: `crates/krill-daemon/src/server/connection.rs` (`Connection`에 `sink: Arc<ReplySink>`), `crates/krill-daemon/src/server/writer.rs` (응답 대기열이 비면 `sink`에서 꺼냄), `crates/krill-daemon/src/server/worker.rs` (`deferred`면 응답하지 않음), `crates/krill-daemon/src/server/methods.rs` (`Reply.deferred: bool`, `dispatch`의 인자를 `CallContext`로 묶음), `crates/krill-daemon/src/server.rs` (`mod deferred;`)
- Test: `crates/krill-daemon/src/server/deferred.rs` `mod tests`, `crates/krill-daemon/tests/rpc/lsp.rs`(Task 10에서 만드는 파일에 이 태스크 테스트 하나를 먼저 둔다)

**Interfaces:**
- Produces:
  - `pub(crate) struct ReplySink`: `fn new(wake: Weak<Wake>) -> Arc<Self>`, `fn defer(self: &Arc<Self>, id: u64) -> Option<DeferredReply>`(진행 중 64개면 `None` → 호출 쪽이 `-32005 too_many`), `fn close(&self)`(이후 `send`는 버림), `pub(super) fn next(&self) -> Option<Response>`
  - `pub(crate) struct DeferredReply { id: u64, sink: Arc<ReplySink> }`: `fn send(self, result: Result<Value, RpcError>)`. `send` 없이 drop되면 `-32000 lsp_error`(`data.reason = "dropped"`)를 보낸다(대기 요청이 조용히 사라지지 않게).
  - `pub(super) struct CallContext<'c> { peer: &'c Peer /* 계획 1 Task 5 */, sink: &'c Arc<ReplySink>, next_channel: Option<u32>, wake: Weak<Wake> }`; `dispatch(server, ctx, request) -> Reply`(계획 1이 `dispatch`에 더한 `&Peer`를 이 묶음으로 옮긴다)
  - writer는 `sink`의 응답도 `bounded_packet`을 거쳐 1 MiB 상한을 지킨다.

- [ ] **Step 1: 실패하는 테스트 작성** — 단위: `deferred_cap_is_64`(65번째 `defer` → `None`, 하나 `send` 뒤 다시 `Some`), `send_after_close_is_dropped`(패닉 없음, `next()` → `None`), `drop_without_send_reports_error`. 연결 전체를 거치는 검증은 가짜 서버가 생긴 뒤 Task 10의 `deferred_reply_does_not_block_next_request`가 맡는다.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon server::deferred` → 컴파일 실패
- [ ] **Step 3: 구현** — `ReplySink { queue: Mutex<VecDeque<Response>>, outstanding: AtomicUsize, closed: AtomicBool, wake: Weak<Wake> }`. `send`는 큐에 넣고 `wake.notify()`. 연결이 닫힐 때(`Connection::close`) `sink.close()`. 기존 메서드 동작은 그대로다(`deferred: false`).
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon` → PASS(기존 RPC 테스트 포함)
- [ ] **Step 5: 커밋** — `feat(daemon): 연결을 막지 않는 RPC 지연 응답 추가`

### Task 6: 서버 프로세스와 프로세스 그룹 메모리

**Files:**
- Create: `crates/krill-daemon/src/lsp.rs`(모듈 선언만, `#[cfg(unix)]`), `crates/krill-daemon/src/lsp/process.rs`, `crates/krill-daemon/tests/fixtures/fake_lsp.py`
- Modify: `crates/krill-daemon/src/platform.rs` (`group_members`), `crates/krill-daemon/src/platform/macos.rs`, `crates/krill-daemon/src/platform/linux.rs`, `crates/krill-daemon/Cargo.toml` (`rustix` 기능에 `"process"`), `crates/krill-daemon/src/lib.rs` (`mod lsp;`)
- Test: `crates/krill-daemon/src/lsp/process.rs` `mod tests`

**Interfaces:**
- Consumes: `crate::memory::sample`
- Produces:
  - `pub(crate) fn group_members(pgid: u32) -> io::Result<Vec<u32>>`: macOS는 `libc::proc_listpids(PROC_PGRP_ONLY, pgid, …)`(libc에 상수가 없으면 값 2를 이름 붙인 상수로), Linux는 `/proc/*/stat`의 5번째 필드.
  - `pub(crate) struct ServerProcess { child: Child, pgid: u32 }`
  - `pub(crate) fn spawn(argv: &[String], cwd: &Path, env: &[(String, String)], log: &Path) -> io::Result<(ServerProcess, ChildStdin, ChildStdout)>`: `env_clear()` 뒤 `env`, `process_group(0)`, stdin·stdout 파이프, stderr는 스레드가 읽어 `log`에 처음 1 MiB만 쓰고 나머지는 버린다(파일은 spawn 때 비움, 권한 0600).
  - `ServerProcess::pid(&self) -> u32`, `try_exit(&mut self) -> io::Result<Option<ExitStatus>>`, `footprint_bytes(&self) -> u64`(그룹 구성원마다 `footprint_kib` → 없으면 `pss_kib` → `rss_kib`, 합 × 1024, 실패한 구성원은 건너뜀), `kill_group(&mut self, grace: Duration)`(SIGTERM → `grace` 동안 대기 → SIGKILL, 자식 `wait`로 좀비를 남기지 않음)
  - `fake_lsp.py`(실행 비트, `#!/usr/bin/env python3`): stdin JSON-RPC. 받은 메시지를 `FAKE_LSP_LOG`에 JSON 줄로 남긴다. `initialize` → `{ capabilities: { textDocumentSync: 2 또는 full_sync면 1, hoverProvider: true, ... } }`. 그 밖 요청은 `{ "echo": method, "params": params }`. `FAKE_LSP_MODE`(쉼표 목록): `full_sync`, `child`(시작 때 `sleep 600` 자식), `no_init`(initialize에 답하지 않음), `crash_after_init`(initialized 받으면 종료 코드 3), `slow`(`test/slow`는 `params.ms` 뒤 응답), `apply_edit`(`workspace/executeCommand`를 받으면 `workspace/applyEdit`를 보내고 그 답을 결과로 돌려줌), `ask_config`(initialized 뒤 `workspace/configuration { items: [{ section: "fake.answer" }] }` 요청, 답을 로그), `progress`(initialized 뒤 `window/workDoneProgress/create` 뒤 `$/progress`), `diag`(`didOpen`마다 그 URI의 `:`·한글을 소문자 `%xx`로 다시 인코딩해 `publishDiagnostics`), `unknown_request`(initialized 뒤 `custom/ask` 요청). `exit` 또는 EOF면 끝난다.

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn group_footprint_includes_children_and_kill_reaps_them() {
    let (mut proc, _stdin, _stdout) = spawn(&fake(&["child"]), tmp(), &base_env(), &log()).unwrap();
    wait_until(|| group_members(proc.pgid).unwrap().len() >= 2);
    let child_pid = *group_members(proc.pgid).unwrap().iter().find(|p| **p != proc.pid()).unwrap();
    #[cfg(target_os = "macos")]
    assert!(proc.footprint_bytes() > 0);
    proc.kill_group(Duration::from_secs(2));
    assert!(!alive(child_pid));
}

#[test]
fn stderr_log_is_capped() { /* fake writes 3 MiB to stderr → log file len == 1 << 20 */ }

#[test]
fn env_is_exactly_the_given_env() { /* FAKE_LSP_LOG records os.environ on start; no daemon-only var */ }
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon lsp::process` → 컴파일 실패
- [ ] **Step 3: 구현** — 그룹 시그널은 `rustix::process::kill_process_group`. stderr 스레드 이름 `lsp-stderr`.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon lsp::process` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 언어 서버 프로세스 실행과 프로세스 그룹 메모리 측정 추가`

### Task 7: 서버 인스턴스 — initialize, 요청 id 다시 매기기, 제한 시간, 취소

**Files:**
- Create: `crates/krill-daemon/src/lsp/instance.rs`, `crates/krill-daemon/src/lsp/instance/pending.rs`
- Test: `crates/krill-daemon/src/lsp/instance.rs` `mod tests`(Task 6 가짜 서버 사용)

**Interfaces:**
- Consumes: Task 1 `LspState`·`LspReplyError`, Task 2 `read_message`·`write_message`, Task 4 `initialize_params`·`sync_kind`·`did_*`, Task 5 `DeferredReply`, Task 6 `spawn`·`ServerProcess`, 계획 1 `uri::file_uri`·`lsp::language_id`
- Produces:
  - `pub(crate) struct InstanceKey { pub root: PathBuf, pub lang: Lang /* server_lang */ }`(`Eq + Hash + Clone`)
  - `pub(crate) struct StartSpec { pub argv: Vec<String>, pub name: String /* Task 3 Found::Command::name */, pub env: Vec<(String, String)>, pub init_options: Option<Value>, pub settings: Option<Value>, pub log: PathBuf }`
  - `pub(crate) trait Hooks: Send + Sync { fn server_request(&self, key: &InstanceKey, id: Value, method: &str, params: Value); fn server_notification(&self, key: &InstanceKey, method: &str, params: Value); fn ready(&self, key: &InstanceKey); fn exited(&self, key: &InstanceKey, during_init: bool); }`
  - `pub(crate) struct Instance`: `start(key, spec, hooks: Arc<dyn Hooks>) -> Instance`(쓰기 스레드 `lsp-writer`가 spawn → `initialize`(60초) → `initialized` → `workspace/didChangeConfiguration { settings }`(설정이 있을 때) → 대기열 처리; 읽기 스레드 `lsp-reader`)
  - `request(&self, conn: ConnId, request_id: &str, method: &str, params: Value, reply: DeferredReply)`: 서버 id는 인스턴스마다 1부터 늘리는 `i64`. 같은 연결의 `request_id` 중복 검사는 연결 단위라 Task 9 `Manager`가 먼저 한다. 응답의 `result`는 `LspRequestResult`로, `error`는 `lsp_error`(`data.lsp`에 LSP 오류 객체 그대로). 단, 서버가 `-32800 RequestCancelled`로 답하면 `lsp_cancelled`다. `initialize`가 끝나기 전에 온 요청은 대기열에서 기다리며 제한 시간은 받은 때부터 잰다.
  - `has_request(&self, conn: ConnId, request_id: &str) -> bool`
  - `cancel(&self, conn: ConnId, request_id: &str) -> bool`: 진행 중이면 서버에 `$/cancelRequest { id: 서버 id }`를 보내고(아직 서버에 보내지 않은 요청이면 대기열에서 빼기만 한다) 지연 응답을 바로 `lsp_cancelled`로 끝낸 뒤 `true`. 그 요청에 대한 서버의 늦은 응답은 버린다. 없으면 `false`(이미 끝남).
  - `cancel_conn(&self, conn: ConnId)`: 그 연결의 대기 요청을 모두 취소하고 지연 응답을 버린다.
  - `respond(&self, id: Value, result: Result<Value, LspReplyError>)`: 서버발 요청에 답한다(`Err`면 JSON-RPC `error { code, message }`).
  - `did_open(&self, path: &Path, language_id: &str, version: i64, text: &str)`, `did_open_current(&self, path: &Path, current: impl FnOnce() -> Option<(i64, String)>)`(쓰기 시점에 `current`로 버전·내용을 가져와 `didOpen`, None이면 보내지 않음; `renamed`·재시작용), `did_change(&self, path: &Path, version: i64, changes: &[Change], full_text: impl FnOnce() -> Option<(i64, String)>)`(서버가 Full이면 쓰기 시점에 `full_text`로 현재 내용을 가져와 `did_change_full`, None이면 보내지 않음), `did_close(&self, path: &Path)`, `did_save(&self, path: &Path)`. URI는 모두 `krill_protocol::uri::file_uri`, `languageId`는 `krill_protocol::lsp::language_id`.
  - `sweep(&self, now: Instant) -> Option<Instant>`: 30초 넘은 요청에 `lsp_error`(`data.reason = "timeout"`)를 보내고 `$/cancelRequest`; 다음 마감 시각을 돌려준다.
  - `server_name(&self) -> &str`, `capabilities(&self) -> Option<Value>`(`initialize` 결과의 `capabilities` 원문, 실행 중일 때만), `state(&self) -> LspState`, `pid(&self) -> Option<u32>`, `footprint_bytes(&self) -> u64`(프로세스가 없으면 0), `has_pending(&self) -> bool`, `shutdown(self)`(Global Constraints의 종료 순서; 대기 요청은 `lsp_unavailable`)
  - 쓰기 대기열이 1,024개를 넘으면: 요청은 바로 `lsp_unavailable`(`data.reason = "busy"`), 문서 알림은 대기열을 비우고 그 인스턴스에 `resync` 표시 → 다음 처리 때 열린 문서마다 `didClose`+`didOpen`(Task 9가 문서 내용을 공급).

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn ids_are_rewritten_per_server_and_answers_return_to_their_caller() {
    let inst = start_fake(&[]);
    // A = ConnId(1), B = ConnId(2)
    let (a, ra) = deferred(); let (b, rb) = deferred();
    inst.request(A, "1", "textDocument/hover", json!({"n": "a"}), a);
    inst.request(B, "1", "textDocument/hover", json!({"n": "b"}), b);
    assert_eq!(ra.wait()["result"]["params"]["n"], "a");
    assert_eq!(rb.wait()["result"]["params"]["n"], "b");
    let ids = logged_request_ids(&inst, "textDocument/hover");
    assert_eq!(ids.len(), 2);
    assert_ne!(ids[0], ids[1]);
}

#[test]
fn cancel_ends_request_with_lsp_cancelled() {
    // slow ms=60000 as (A, "s1"); inst.cancel(A, "s1") == true → reply error lsp_cancelled at once;
    // log contains $/cancelRequest with the server id; a later server answer is dropped;
    // inst.cancel(A, "s1") == false and inst.has_request(A, "s1") == false
}

#[test]
fn server_cancelled_answer_maps_to_lsp_cancelled() { /* fake answers -32800 → reply error lsp_cancelled */ }

#[test]
fn capabilities_are_initialize_result() { /* after ready: capabilities()["hoverProvider"] == true, pid().is_some() */ }

#[test]
fn request_times_out_after_30s_and_cancels() {
    // slow ms=60000; inst.sweep(start + 31s) → reply error lsp_error reason "timeout";
    // log contains $/cancelRequest with the server id.
}

#[test]
fn initialize_timeout_reports_exit_during_init() { /* no_init; sweep past 60s → hooks.exited(during_init = true), process killed */ }

#[test]
fn full_sync_server_gets_whole_text() { /* full_sync; did_change → logged contentChanges == [{"text": <full_text>}] */ }

#[test]
fn shutdown_sends_shutdown_then_exit_and_reaps() { /* log order: shutdown, exit; pid not alive */ }
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon lsp::instance` → 컴파일 실패
- [ ] **Step 3: 구현** — 대기 항목은 받은 시각 `Instant::now()`를 기록하고, 만료 판단은 `sweep(now)`에서만 한다(테스트는 `sweep(Instant::now() + 31s)`로 검사). 대기 표는 `pending.rs`의 `Pending { by_server: HashMap<i64, Entry>, by_key: HashMap<(ConnId, String), i64> }`. 취소·제한 시간으로 지운 서버 id에 늦게 온 응답은 `by_server`에 없으므로 버린다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon lsp::instance` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 언어 서버 인스턴스의 요청 다중화와 제한 시간·취소 추가`

### Task 8: 서버발 메시지 경로

**Files:**
- Create: `crates/krill-daemon/src/lsp/routing.rs`
- Test: `crates/krill-daemon/src/lsp/routing.rs` `mod tests`(가짜 `DocSource`·`EventSink`, 가짜 서버)

**Interfaces:**
- Consumes: Task 7 `Hooks`·`Instance::respond`, Task 3 `configuration_item`, Task 1 `LspReplyError`, 계획 1 `krill_protocol::uri::path_of`
- Produces:
  - `pub(crate) trait DocSource: Send + Sync { fn openers(&self, path: &Path) -> Vec<ConnId>; fn open_paths(&self) -> Vec<PathBuf>; fn text(&self, path: &Path) -> Option<(i64, String)>; }` — 계획 1 `DocStore`의 같은 이름 읽기 메서드(계약 3, 잠금 밖에서 부름)를 감싼 추상. 테스트에서 가짜로 바꾸려고 둔다. 어댑터는 Task 10이 붙인다.
  - `pub(crate) trait EventSink: Send + Sync { fn send_all(&self, conns: &[ConnId], event: &Event); }` — 계획 1 `Outbox::send_all`의 얇은 추상(테스트에서 가짜로 바꾸려고 둔다)
  - `ConnId`는 계획 1 Task 5의 `crate::editor` 타입(`Copy, Ord`)이다. 아래 모든 `conn` 인자는 `ConnId`다.
  - `pub(crate) struct Router`: 서버발 요청·알림을 아래 표대로 처리한다. 토큰은 `"<인스턴스 번호>:<순번>"`.

    | 서버 → 데몬 | 처리 |
    | --- | --- |
    | `workspace/applyEdit` | 그 인스턴스에서 진행 중인 앱 요청 중 가장 최근 것(같은 순간이면 `workspace/executeCommand`·`codeAction/resolve`를 우선)의 연결로 `Event::Lsp { token: Some }`. 진행 중 요청이 없으면 `{ applied: false, failureReason: "no requesting client" }`. 60초 안에 `lsp.reply`가 없거나 그 연결이 끊기면 `{ applied: false }` |
    | `workspace/configuration` | `items`마다 `configuration_item(settings, section)` |
    | `window/workDoneProgress/create`, `client/registerCapability`, `client/unregisterCapability` | `null`로 승인 |
    | `workspace/workspaceFolders` | `[{ uri: root, name }]` |
    | `workspace/{semanticTokens,inlayHint,codeLens,diagnostic}/refresh` | `null`로 답하고, 이 인스턴스의 열린 문서를 연 연결 전부에 `Event::Lsp`(token 없음) |
    | `window/showMessageRequest` | `null` |
    | `window/showDocument` | `{ success: false }` |
    | 그 밖 | 오류 `-32601` |
    | `textDocument/publishDiagnostics`(알림) | URI → `path_of` → `openers(path)`. 연 연결이 없으면 버린다. `params.uri`를 `file_uri(path)`로 바꿔(앱이 같은 문자열로 찾게) 보내고, 그 `params`를 열린 문서별 마지막 값으로 보관(문서당 진단 1,000개까지, 문서를 닫으면 지움) |
    | `$/progress`, `window/showMessage`(알림) | 이 인스턴스의 열린 문서를 연 연결 전부 |
    | `window/logMessage`, `telemetry/event`, `$/logTrace` | 버린다 |

  - `Router::reply(&self, conn: ConnId, token: &str, result: Option<Value>, error: Option<LspReplyError>) -> Result<(), RpcError>`: `error`가 있으면 서버에 JSON-RPC 오류 응답 `{ code, message }`, 없으면 `result`(없으면 `null`)로 답한다. 토큰이 없거나 다른 연결의 것이면 `not_found`.
  - `Router::conn_closed(&self, conn: ConnId)`: 그 연결의 토큰을 모두 `{ applied: false }`로 닫는다.
  - `Router::attached(&self, path: &Path, conn: ConnId)`: 그 문서의 마지막 진단이 있으면 그 연결에만 `Event::Lsp { method: "textDocument/publishDiagnostics", params, token: None }`을 보낸다(계약 2·3의 늦게 연 연결 재전송). `Router::last_diagnostics(&self, path: &Path) -> Option<Value>`(테스트·재전송용), `Router::doc_closed(&self, path: &Path)`
  - `Router::sweep(&self, now: Instant) -> Option<Instant>`(토큰 60초 마감)

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn apply_edit_goes_to_requesting_connection() {
    // apply_edit mode; conn-a sends workspace/executeCommand (pending)
    let ev = sink.wait_event(A);
    assert_eq!(ev.method, "workspace/applyEdit");
    router.reply(A, ev.token.as_deref().unwrap(), Some(json!({"applied": true})), None).unwrap();
    assert_eq!(reply_a.wait()["result"], json!({"applied": true}));
    assert!(sink.events_for(B).is_empty());
}

#[test]
fn reply_error_reaches_server() {
    // token issued to conn-a; router.reply(A, token, None, Some(LspReplyError { code: -32603, message: "x" }))
    // → fake log has a response with error {"code": -32603, "message": "x"}
}

#[test]
fn apply_edit_without_requester_is_rejected() { /* server sends applyEdit unprompted → logged response applied=false */ }

#[test]
fn apply_edit_owner_disconnect_rejects() {
    // token issued to conn-a; router.conn_closed(A) → server receives {"applied": false} immediately;
    // router.reply(A, token, ..) → Err(not_found)
}

#[test]
fn reply_with_foreign_token_is_not_found() {}

#[test]
fn configuration_is_answered_from_settings() { /* ask_config, settings {"fake":{"answer":42}} → logged result [42] */ }

#[test]
fn progress_reaches_all_openers_of_instance_docs() {}

#[test]
fn diagnostics_match_differently_encoded_uri() {
    // doc "/tmp/a b/한:x.rs" opened by conn-a and conn-b; diag mode re-encodes the URI in lowercase hex
    // → both conns receive Event::Lsp textDocument/publishDiagnostics with params.uri == file_uri(path);
    // router.last_diagnostics(path) is Some with the same uri
}

#[test]
fn attached_resends_last_diagnostics_only_to_that_conn() {
    // diag published while only conn-a had the doc open; docs fake adds conn-c;
    // router.attached(path, C) → C gets one Event::Lsp publishDiagnostics, A gets nothing new;
    // after router.doc_closed(path), attached sends nothing
}

#[test]
fn unknown_server_request_gets_method_not_found() { /* unknown_request → logged error code -32601 */ }
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon lsp::routing` → 컴파일 실패
- [ ] **Step 3: 구현** — `Router`가 `Hooks`를 구현한다. 진행 중 요청 조회는 `Instance`에 `latest_requester(&self) -> Option<ConnId>`를 더해 쓴다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon lsp::routing` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 서버발 applyEdit·configuration·진행률·진단 경로 추가`

### Task 9: 관리자 — 문서 관찰, 켜기, 유휴 종료, 동시 3개 LRU, 재시작

**Files:**
- Create: `crates/krill-daemon/src/lsp/manager.rs`, `crates/krill-daemon/src/lsp/manager/timer.rs`
- Test: `crates/krill-daemon/src/lsp/manager.rs` `mod tests`(가짜 `DocSource`·`EventSink`, `config.toml`로 가짜 서버 지정)

**Interfaces:**
- Consumes: Task 1 `LspTarget`·`LspStatusResult`·`LspReplyError`, 계획 1 `server_lang`·`FromStr`(`str::parse::<Lang>()`), Task 3 `load`·`find`·`child_env`·`load_shell_env`, Task 4 `workspace_root`, Task 7 `Instance`, Task 8 `Router`·`DocSource`·`EventSink`, 계획 1 `lang_of`·`language_id`, 계약 3 `DocObserver`(`opened(&Path, i64, &str)`, `changed(&Path, i64, &[Change])`, `closed(&Path)`, `saved(&Path)`, `renamed(&Path, &Path)`, `attached(&Path, ConnId)`, `DocStore` 잠금 안에서 불림)
- Produces:
  - `pub(crate) struct LspPaths { pub config: Option<PathBuf>, pub shell_env: PathBuf, pub data: PathBuf /* <session>/lsp/data */, pub logs: PathBuf /* <session>/lsp/logs */, pub home: PathBuf }`
  - `pub(crate) struct Manager`: `new(paths: LspPaths, docs: Arc<dyn DocSource>, events: Arc<dyn EventSink>) -> Arc<Manager>`(스레드 없음)
  - `impl DocObserver for Manager`(관찰자 메서드는 `DocSource`를 부르지 않는다. 계획 1이 잠금을 쥔 채 부르므로, 문서 내용이 더 필요하면 인스턴스 쓰기 스레드가 잠금 밖에서 가져온다):
    - `opened(path, version, text)` → `lang_of`가 있으면 인스턴스 확보(없으면 켜기) 후 `did_open`. 서버를 못 찾으면 이벤트를 보내지 않고 로그만 남긴다(앱은 첫 `lsp.request`의 `lsp_not_installed`로 안다).
    - `changed` → `did_change`(Full이면 `docs.text`). `closed` → `did_close` + `router.doc_closed`. `saved` → `did_save`.
    - `renamed(from, to)` → 옛 인스턴스에 `did_close(from)` + `router.doc_closed(from)`, 새 경로의 인스턴스(언어·루트가 바뀌면 다른 인스턴스, 없으면 켜기)에 `did_open_current(to, || docs.text(to))`. 새 경로에 언어가 없으면 닫기만 한다.
    - `attached(path, conn)` → `router.attached(path, conn)`.
  - `request(&self, conn: ConnId, request_id: &str, target: &LspTarget, method: &str, params: Value, reply: DeferredReply)`: Task 10의 검사를 통과한 뒤 호출된다. 먼저 모든 인스턴스의 `has_request(conn, request_id)`를 보고 있으면 `request_conflict`(같은 연결에서 서버가 달라도 충돌). `Path`는 그 문서의 인스턴스, `Workspace { lang, root }`는 `(root, server_lang(lang))` 인스턴스로 보낸다. 인스턴스가 없으면(유휴 종료·LRU·`lsp.stop` 뒤) 다시 켜고 그 `(root, lang)`의 열린 문서를 모두 `did_open_current`한다.
  - `conn_has_doc_in(&self, conn: ConnId, lang: Lang, root: &Path) -> bool`: `doc_keys`에서 `(root, server_lang(lang))`에 속한 열린 문서 중 `docs.openers(path)`에 `conn`이 있는 것이 있는지(RPC 처리 중, 잠금 밖에서 부름). Task 10의 `Workspace` 대상 검사에 쓴다.
  - `cancel(&self, conn: ConnId, request_id: &str)`: 인스턴스마다 `Instance::cancel`을 불러 처음 `true`인 곳에서 멈춘다. 어디에도 없으면 아무것도 하지 않는다(이미 끝남, 계약 2).
  - `notify(&self, conn: ConnId, target: &LspTarget, method: &str, params: Value) -> Result<(), RpcError>`: 그 인스턴스에 알림을 그대로 보낸다. `$/cancelRequest`(→ `lsp.cancel`을 쓴다)와 `initialized`·`exit`·`textDocument/did*`(데몬만 보냄)는 `invalid_params`. 인스턴스가 없으면 켜지 않고 버린다.
  - `reply(&self, conn: ConnId, token: &str, result: Option<Value>, error: Option<LspReplyError>) -> Result<(), RpcError>`, `status(&self) -> LspStatusResult`(요청 때 측정; `server`는 `Instance::server_name`, `capabilities`는 `Running`일 때만, 프로세스 없는 `Restarting`·`Failed`는 `pid: None`), `stop(&self, lang: Lang, root: &Path) -> Result<(), RpcError>`(없으면 `not_found`), `conn_closed(&self, conn: ConnId)`(인스턴스마다 `cancel_conn` + `router.conn_closed`), `stop_all(&self)`
  - `tick(&self, now: Instant) -> Option<Instant>`: 유휴(열린 문서 0개, 대기 요청 0개, 마지막 사용 뒤 `idle`) 종료, 재시작 예약 실행, `Instance::sweep`·`Router::sweep`. 다음 깰 시각을 돌려준다. `timer.rs`는 인스턴스가 하나 이상일 때만 `lsp-timer` 스레드를 띄워 `tick`을 부르고, 0개가 되면 끝난다.
  - 켜기: 설정이 잘못됐으면 `lsp_unavailable`(`data.reason = "config_invalid"`, `detail`). 서버를 못 찾으면 `lsp_not_installed`(`data: { install: hint, tried }`)이고 인스턴스를 만들지 않는다(요청마다 다시 찾으므로 설치 뒤 데몬을 다시 켤 필요가 없다). 이미 `max_servers`개면 `last_used`가 가장 오래된 인스턴스를 `shutdown`(열린 문서가 있어도). `last_used`는 요청·문서 열기·변경 때 갱신.
  - 비정상 종료(`Hooks::exited`): 열린 문서가 없으면 지운다. 있으면 `Restarting`으로 두고 1초·5초·30초 뒤 다시 켜며 열린 문서를 다시 `didOpen`한다. 최근 5분 안 종료가 3번째면 `Failed` — 이후 요청은 바로 `lsp_unavailable`(`data.reason = "failed"`)이고, 이 상태는 `lsp.stop` 또는 그 `(root, lang)`의 문서가 새로 열릴 때 지운다. 상태는 `lsp.status`로만 알린다(별도 `krill/*` 이벤트 없음).
  - `javascript` 문서는 `typescript` 인스턴스를 쓴다(`server_lang`).

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn fourth_server_evicts_least_recently_used() {
    let m = manager_with_fake_for_all_langs();
    for (i, file) in ["/w1/a.rs", "/w2/b.go", "/w3/c.py"].iter().enumerate() { open(&m, file); touch(&m, file, i); }
    touch(&m, "/w1/a.rs", 9); // w1 becomes most recent
    open(&m, "/w4/d.dart");
    let langs: Vec<_> = m.status().servers.into_iter().map(|s| s.lang).collect();
    assert_eq!(langs.len(), 3);
    assert!(!langs.contains(&"go".to_owned()));
}

#[test]
fn idle_stop_waits_for_close_and_ten_minutes() {
    // open a.rs at t0; tick(t0 + 11min) → still running (doc open)
    // close at t1; tick(t1 + 9min) → running; tick(t1 + 10min) → status empty and timer stopped
}

#[test]
fn crash_loop_gives_up_after_three() {
    // crash_after_init; open a.rs → exits; tick(+1s) restart → exits; tick(+5s) → exits;
    // state Failed with pid None, no restart at +30s; request → lsp_unavailable reason "failed" without waiting
}

#[test]
fn restart_reopens_open_documents() { /* after crash+restart, log of new process has didOpen for each open doc with DocSource text */ }

#[test]
fn javascript_shares_typescript_instance() { /* open a.ts and b.js in same root → one server, lang "typescript" */ }

#[test]
fn missing_server_request_returns_install_hint() {
    // PATH empty, no override; open a.rs → no event sent; request → lsp_not_installed
    // with data.install == "rustup component add rust-analyzer"; status().servers is empty
}

#[test]
fn duplicate_request_id_on_same_connection_conflicts() {
    // slow (A, "s1") on the rust server; (A, "s1") to a go server → request_conflict; (B, "s1") → accepted
}

#[test]
fn renamed_closes_old_uri_and_opens_new() {
    // open /w/a.rs; renamed(/w/a.rs, /w/b.rs) → fake log: didClose file:///w/a.rs then didOpen file:///w/b.rs
    // with DocSource text and version; renamed to /w/c.txt → only didClose
}

#[test]
fn status_reports_server_name_pid_and_capabilities() {
    // override command .../fake_lsp.py → server == "fake_lsp.py", state "running", pid Some,
    // capabilities.hoverProvider == true; after crash while restarting → pid None, capabilities None
}

#[test]
fn workspace_target_uses_lang_and_root() { /* Workspace { lang: "javascript", root: "/w" } with a.ts open → the typescript instance */ }

#[test]
fn stop_kills_process_group_and_allows_respawn() { /* stop → pid dead; request → new pid */ }

#[test]
fn no_threads_without_servers() { /* Manager::new → timer_running() == false; after last stop → false */ }
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon lsp::manager` → 컴파일 실패
- [ ] **Step 3: 구현** — 상태는 `Mutex<State { instances: HashMap<InstanceKey, Slot>, doc_keys: HashMap<PathBuf, InstanceKey>, root_cache: HashMap<PathBuf /*폴더*/, PathBuf>, config: EditorConfig }>`; 루트 캐시는 열린 문서의 폴더만, 문서가 닫히면 지운다. 설정·셸 환경은 서버를 켤 때마다 다시 읽는다(상주 감시 없음). `{data}`·`{logs}` 치환은 Task 3 표대로.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon lsp::manager` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 언어 서버 수명 관리(유휴 종료, 동시 3개, 재시작) 추가`

### Task 10: `lsp.*` RPC 연결과 종단 테스트

**Files:**
- Create: `crates/krill-daemon/src/server/methods/lsp.rs`, `crates/krill-daemon/tests/rpc/lsp.rs`
- Modify: `crates/krill-daemon/src/server.rs` (`Server.lsp: Arc<lsp::Manager>` — unix; `Server`를 만들 때 계획 1 `Editor`의 `DocStore`에 `add_observer(manager)`; 데몬 종료 경로에서 `stop_all()`), `crates/krill-daemon/src/server/connection.rs` (계획 1 Task 5가 `editor.disconnected(conn)`을 부르는 곳 바로 뒤에 `lsp.conn_closed(conn)`), `crates/krill-daemon/src/server/methods.rs` (여섯 메서드 분기), `crates/krill-daemon/tests/rpc.rs` (`#[path = "rpc/lsp.rs"] mod lsp;`)
- Test: `crates/krill-daemon/tests/rpc/lsp.rs`

계획 1 파일(`editor.rs`, `editor/docs.rs`)은 고치지 않는다. `DocStore`의 `openers`·`open_paths`·`text`와 `add_observer`는 계획 1이 만든 것을 그대로 쓴다(계약 3).

**Interfaces:**
- Consumes: Task 5 `CallContext`·`ReplySink::defer`, Task 9 `Manager`, 계획 1 `DocStore::{add_observer, openers, open_paths, text}`, `Outbox::send_all`, `Peer`, `ConnId`, `EditKey`, `lang_of`(어댑터 `DocSource for DocStore`와 `EventSink for Outbox`를 `methods/lsp.rs`에 둔다)
- Produces: RPC 동작
  - `lsp.request`: 대상 검사 — `Path { path }`는 이 연결이 그 문서를 열지 않았으면(`openers(path)`에 이 연결이 없으면) `doc_not_open`(등록된 project·worktree 검사를 계획 1의 `doc.open`에 맡기고, 열린 문서만 서버를 켤 수 있게 한다). `Workspace { lang, root }`는 `lang.parse::<Lang>()` 실패면 `invalid_params`, `Manager::conn_has_doc_in`이 `false`면 `doc_not_open`. 언어가 없으면 `lsp_unavailable`(`reason: "unsupported_language"`). `method`가 `initialize`·`shutdown`·`exit`·`textDocument/did*`·`$/cancelRequest`면 `invalid_params`. 지연 응답 64개를 넘으면 `-32005 too_many`. 그 밖은 `Manager::request`에 지연 응답으로 넘긴다(`request_id` 중복은 `request_conflict`).
  - `lsp.cancel`: `Manager::cancel` 뒤 바로 `{}`. 원 요청은 `lsp_cancelled`로 끝난다.
  - `lsp.notify`: 같은 대상 검사 뒤 `Manager::notify`.
  - `lsp.reply`·`lsp.status`·`lsp.stop`: Manager로. `lsp.stop`의 `lang`은 `javascript`도 받는다(`server_lang`). `lsp.stop`의 `key`는 계획 1 `EditKey` 영수증 규칙을 따른다.
  - Windows: 여섯 메서드 모두 `lsp_unavailable`(`reason: "unsupported_platform"`).

- [ ] **Step 1: 실패하는 테스트 작성** — 데몬 픽스처의 `KRILL_HOME/config.toml`에 `[editor.lsp.rust] command = ["<fixture>/fake_lsp.py"]`를 쓰고, 데몬 환경에 `FAKE_LSP_MODE=diag,slow`를 넣고(서버 환경은 데몬 환경에서 만든다), 임시 git 저장소의 `src/a.rs`를 `doc.open`한다.

```rust
#[test]
fn hover_round_trips_through_fake_server() {
    let (daemon, mut c) = daemon_with_fake_rust();
    c.call("doc.open", json!({"path": a_rs()}));
    let r = c.call("lsp.request", json!({"request_id": "h1", "target": {"path": a_rs()},
        "method": "textDocument/hover", "params": {"position": {"line": 0, "character": 0}}}));
    assert_eq!(r["result"]["echo"], "textDocument/hover");
    let s = c.call("lsp.status", json!({}));
    let server = &s["servers"][0];
    assert_eq!((server["lang"].as_str(), server["server"].as_str()), (Some("rust"), Some("fake_lsp.py")));
    assert_eq!(server["state"], "running");
    assert!(server["pid"].as_u64().unwrap() > 0);
    assert!(server["footprint_bytes"].as_u64().unwrap() > 0);
    assert_eq!(server["capabilities"]["hoverProvider"], true);
}

#[test]
fn deferred_reply_does_not_block_next_request() {
    // send lsp.request test/slow {ms: 10000} without waiting, then `ls` and `doc.change` on the same connection:
    // both replies arrive within 1 s, before the slow reply.
}

#[test]
fn cancel_from_same_connection_while_pending() {
    // lsp.request test/slow {ms: 10000} request_id "s1" (no wait); lsp.cancel {request_id: "s1"} → {};
    // the "s1" reply is error lsp_cancelled within 1 s; fake log has $/cancelRequest;
    // lsp.cancel {request_id: "s1"} again → {} (already finished)
}

#[test]
fn late_opener_gets_last_diagnostics() {
    // conn A doc.open a.rs → A receives {"type": "lsp", "method": "textDocument/publishDiagnostics"};
    // conn B doc.open a.rs later → B receives the same params without the server publishing again
}

#[test]
fn missing_server_is_reported_with_install_command() {
    // config command points to a missing file → lsp.request error message starts with "lsp_not_installed",
    // data.install is the config hint
}

#[test]
fn request_on_unopened_doc_is_refused() { /* Path target not opened by this connection → doc_not_open */ }

#[test]
fn workspace_target_requires_open_doc_in_root() {
    // Workspace { lang: "rust", root: <repo> } before doc.open → doc_not_open; after doc.open → result echo
}

#[test]
fn document_sync_methods_are_daemon_only() { /* lsp.notify textDocument/didChange and $/cancelRequest → invalid_params */ }

#[test]
fn closing_connection_closes_docs_on_server() {
    // open a.rs, drop the connection → fake log gets textDocument/didClose for a.rs within 5 s
    // (the 10-minute idle stop itself is pinned by Task 9 idle_stop_waits_for_close_and_ten_minutes)
}

#[test]
fn daemon_stop_leaves_no_server() { /* daemon.stop → fake pid and its child gone */ }
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test rpc lsp` → FAIL(`method_not_found`)
- [ ] **Step 3: 구현** — `methods/lsp.rs`에 메서드별 함수와 두 어댑터. 어댑터는 `DocStore` 읽기 메서드를 잠금 밖에서 부르는 것만 한다.
- [ ] **Step 4: 통과 확인** — `scripts/check-rust.sh` → 모두 통과
- [ ] **Step 5: 커밋** — `feat(daemon): lsp.* RPC와 문서 관찰자 연결`

### Task 11: CLI 셸 환경 스냅샷

**Files:**
- Create: `crates/krill/src/shell_env.rs`
- Modify: `crates/krill/src/commands/run.rs` (`environment()` 결과로 `shell_env::save_if_changed` 호출), `crates/krill/src/commands.rs` (`krill editor env` 하위 명령), `crates/krill/src/main.rs` 또는 `lib.rs` (`mod shell_env;`)
- Test: `crates/krill/src/shell_env.rs` `mod tests`

**Interfaces:**
- Consumes: Task 1 `SessionPaths::shell_env`, Task 3 `ENV_KEYS`
- Produces:
  - `pub(crate) fn save_if_changed(path: &Path, env: &[(String, String)]) -> io::Result<bool>`: `ENV_KEYS`만 골라 키 순 정렬 후 JSON `[[k, v], …]`. 기존 내용과 같으면 쓰지 않고 `false`. 임시 파일에 0600으로 쓰고 rename.
  - `krill editor env`: 지금 셸 환경으로 스냅샷을 새로 쓰고 저장한 키 이름과 PATH 항목 수를 출력(`--json`이면 `{ path, keys }`). `krill run`(로컬 데몬일 때)은 자동으로 `save_if_changed`를 부르고 실패는 경고만 남긴다.

- [ ] **Step 1: 실패하는 테스트 작성** — `keeps_only_listed_keys`(`OPENAI_API_KEY` 없음), `unchanged_env_is_not_rewritten`(두 번째 호출 `false`, 수정 시각 그대로), `file_is_private`(모드 0o600), `daemon_reads_what_cli_wrote`(`krill_core::lsp::load_shell_env`로 읽어 같은 목록).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill shell_env` → 컴파일 실패
- [ ] **Step 3: 구현** — 기존 `atomic` 쓰기 도우미가 있으면 재사용한다(`crates/krill/src/agents/`의 `atomic::edit` 참고).
- [ ] **Step 4: 통과 확인** — `cargo test -p krill shell_env` → PASS, `scripts/check-rust.sh` → 통과
- [ ] **Step 5: 커밋** — `feat(cli): 언어 서버용 셸 환경 스냅샷 저장 추가`

## 개요 반영 결과

개요(계약 1–3)에서 이 계획 메모로부터 나온 결정(2-N)을 다음처럼 반영했다.

- **2-1 연결 식별:** 계획 1 `ConnId`·`Peer`·`Outbox`를 쓴다(Task 8 `EventSink`, Task 10 어댑터).
- **2-2 `DocStore` 읽기:** `openers`·`open_paths`·`text`는 계획 1이 만든다. Task 10은 계획 1 파일을 고치지 않고 소비만 한다.
- **2-3 지연 응답·취소:** Task 5 지연 응답 유지. `lsp.request { request_id, target, method, params }`(`RequestKey` 제거), `lsp.cancel { request_id }` → `$/cancelRequest` + 원 요청 `lsp_cancelled`(Task 1·7·9·10). `request_id` 중복은 연결 단위로 검사한다(Task 9).
- **2-4 언어 표·URI:** `Lang`·`lang_of`·`server_lang`·`language_id`·`FromStr`, `uri::file_uri`·`path_of`, `text`는 계획 1 것을 쓴다(이 계획의 `parse_lang`·`server_lang` 정의는 뺐다). Task 2의 URI 변환은 지우고 계약 확인 테스트만 남겼다.
- **2-5·2-6 상태와 진단:** `LspServer`에 `server`·`pid: Option<u32>`·`capabilities`, 상태 `running`. `krill/capabilities`·`krill/diagnostics`를 지우고 `DocObserver::attached`에서 마지막 진단을 그 연결에 재전송한다(Task 8·9). `renamed`는 `didClose`+`didOpen`.
- **2-7 `lsp.reply`:** `result`·`error { code, message }`를 받는다(Task 1·8).
- **2-9 서버 이름:** `Candidate::name`, 덮어쓴 명령은 실행 파일 이름(Task 3).
- **2-10·이벤트·오류:** 이벤트 태그 `"lsp"`, `lsp_not_installed`의 `data.install`, `lsp_cancelled`.
- 개요 계약 2의 `EditStep::{Create, Rename, Delete}`에 맞춰 client capabilities에 `resourceOperations`를 선언했다(Task 4).

남은 의문(구현 전에 정할 것):

1. **`krill/notInstalled`·`krill/serverState` 이벤트 제거:** 개요의 "`krill/*` 메서드는 두지 않는다"에 맞춰 둘 다 뺐다. 앱은 서버 미설치를 첫 `lsp.request` 오류로, 상태 변화를 `lsp.status` 조회로만 안다. 상태줄이 즉시 갱신돼야 하면 개요에 상태 이벤트를 더해야 한다.
2. **`Workspace` 대상의 권한:** 임의 폴더에서 서버를 켜지 않도록, 그 `(root, lang)`에 이 연결이 연 문서가 있어야 한다고 정했다(Task 10). 개요에는 없는 제한이다.
3. **진단 재전송 순서:** `attached`는 `DocStore` 잠금 안에서 불리므로 재전송 이벤트가 `doc.open` 응답보다 먼저 도착할 수 있다. 계획 5·7의 진단 저장소가 경로로 받으면 문제없다.

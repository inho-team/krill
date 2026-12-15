# krill 개발 상태

## 전체 현황

이 절은 짧게 유지한다. 작업별 기록은 아래 날짜별 절에 쌓는다. 기준은 2026-12-13, 버전은 0.3.1이다.

**크레이트:** `krill-protocol`(와이어 타입), `krill-core`(데몬 공통 기반), `krill-ide`(IDE 엔진), `krill-ai`(AI 엔진), `krill-daemon`(데몬·holder 바이너리), `krill-client`(데몬 연결), `krill-editor`(프런트엔드 공용 편집기 로직), `krill`(CLI), `krill-bridge`(Flutter 브리지), `krill-desktop`(gpui 데스크톱, 골격 단계). 앱은 `app/`(Flutter, macOS·Windows·iOS·Android)에 있다.

**main에 들어간 계획:**

- 1단계 데몬·holder·CLI, 에이전트 도구(cli·orchestration·browser use·computer use), 자체 업데이트, 봇 기반
- GUI 계획 1·3–7([인수 기록](gui-acceptance.md)에 실기 미확인 항목이 남아 있다)
- 편집기 계획 1–4(데몬 파일, LSP, `krill-editor` 크레이트, 데스크톱 편집기. 메모리 기준은 시작 객체 0개·교차 중앙값 ±5 MiB로 통과)
- 편집기 계획 5(데스크톱 코드 분석, 저장소 검색·바꾸기, 빠른 열기와 실행. 실기 확인 대기)
- 편집기 계획 6(여러 커서와 여러 선택, 성능 후속 최적화. Profile 합격선은 2026-12-11 재측정 두 번에서 통과)
- 편집기 계획 7(모바일 검토 전용: 변경 목록·한 줄 diff·읽기 전용 보기·진단·줄 메모. iOS 시뮬레이터와 Android 에뮬레이터에서 확인)
- 봇 장기 메모리(데몬과 CLI)
- orchestration 등급 슬롯·계약 울타리·넘겨받기·위임 사슬(Windows 실기 검증 대기)
- 위키(데몬·CLI와 앱의 위키 갈래·묶음 검토)
- git 소스 컨트롤(데몬 RPC·`krill git` CLI, 데스크톱 패널·커밋 기록, 폰 변경 사항 화면)
- 앱 Inbox 승인(위키 묶음·봇 메모리 제안·orchestration 결정 답하기, `inbox`·`decision` 푸시. Android 알림 수신과 탭 이동은 2026-12-11 에뮬레이터에서 확인)
- 성숙도 1단계(orca 대조 뒤 조용한 실패·데이터 손실 막기, [계획](maturity/plan.md))
- 성숙도 2단계 데몬·엔진(파일·git 감시, 목록 다음 페이지, 빠른 열기 서버 검색, 검색 종료 상태, 대형·바이너리 판별)과 3단계 모바일(푸시 열람 기준·재시도, 채팅 이전 이력·전송 확인, 연결 주소 우선순위·재시도)
- 성숙도 3단계 나머지(사용량 한도 관측 시각·출처·실패, 잠자기 방지 갱신·재시도, Unix 포어그라운드 그룹 종료, macOS computer use 권한 확인 공유·기한)
- 기기 연결 상태 Rust 이전(MachineWatch: Dart `MachineState`의 상태 기계를 `krill-client::watch`로, Windows 실기 미확인)
- 성숙도 4단계 공유 위키(호스트 페어링·git 동기화·정리 담당·사본 편집·담당 교체·이관 init/join/leave, 모바일 화면, 두 데몬 인수 시험. 동기화는 Unix만, 실제 맥북·맥미니 이관은 아직 하지 않았다)

**남은 계획:** orca 상세 비교와 단계별 순서는 [로드맵](roadmap.md)에 정리했다.

- 성숙도 2단계 화면 항목과 내장 브라우저 탭 수명주기(Rust 데스크톱으로 넘김)
- 실사용 점검: 새 계획에 앞서 맥북(필요하면 맥미니)에 설치해 실제로 쓰고 피드백을 받는다(2026-12-13 사용자 요청). 공유 위키의 실제 이관은 `join --dry-run` 결과를 보이고 승인받은 뒤
- Rust 데스크톱 전환 3단계 이후(gpui `krill-desktop`, [설계](../superpowers/specs/2026-12-11-krill-rust-desktop-design.md))
- 봇 대화 원문 보관
- 보류: Linux 검증, macOS Developer ID 서명, Windows computer use(2026-12-13 사용자 재확인)

## 2026-12-15 Rust 데스크톱 E2a 편집

[E 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md#e-tasks)의 E2를 둘로 나눈 앞부분이다. E1의 읽기 전용 파일 탭에서 편집할 수 있게 했다. 디스크 변경·충돌 표시, 저장 안 한 탭 닫기 확인, 복구본, 되돌리기(`doc.revert`)는 E2b에서 한다.
- **글 모델:** 줄 목록(`Vec<String>`)에 줄 단위로 고쳐 넣어, 1만 줄 파일에서도 글자마다 파일 전체를 복사하지 않는다. 캐럿·선택은 바이트 열로 들고, 데몬에 보내는 `Change`는 UTF-16 위치로 만든다. 넣는 줄바꿈은 문서의 첫 줄바꿈(LF·CRLF·CR)을 따른다.
- **편집:** 누르기·끌기·Shift+누르기·두 번(낱말)·세 번(줄) 눌러 선택, 화살표·⌥ 낱말(한글 포함)·⌘←→ 줄 처음·끝·⌘↑↓ 문서 처음·끝·Home·End·PageUp·PageDown과 Shift 조합, 글자 입력, Return(들여쓰기 유지), Tab(공백 4칸), Backspace·Delete(⌥ 낱말, ⌘ 줄 처음까지), ⌘A·⌘C·⌘X·⌘V, ⌘Z·⌘⇧Z. 한글 조합 중인 글자는 캐럿 자리에 밑줄로 보이고 확정되면 들어간다. 캐럿이 화면 밖으로 나가면 스크롤한다.
- **되돌리기:** 이어 친 글자는 한 단계로 묶고, 캐럿 이동·클릭·1초 쉼에서 끊는다(최대 500단계).
- **데몬 동기화:** 첫 편집 때 `doc.open`으로 임대를 다시 확인하고 `doc.lease`를 받는다. 다른 기기가 임대 중이면 그 기기 이름과 「편집 가져오기」 단추를 한 줄로 보이고 몰래 가져오지 않는다. 편집은 40ms 모아 `doc.change`로 하나씩 차례로 보낸다. 거절되면(`doc_version_mismatch`·`doc_not_leased` 등) 다시 불러오고 알린다. ⌘S는 `doc.save`(마지막으로 아는 디스크 해시를 `base_hash`로)이고, 머리에 저장 중·저장함·실패를 보인다. 저장하지 않은 파일 탭에는 점을 찍는다. `read_only` 파일은 편집을 받지 않는다.
- **구문 강조:** 편집한 `Change`를 `Highlighter::edit`에 넘겨 증분으로 갱신하고 보이는 줄을 다시 요청한다. 새 답이 오기 전까지는 기존 span을 줄 수 변화만큼 옮겨 쓴다.
- **메모리·프레임:** 캐럿은 입력 뒤 500ms마다 깜박이다가 5초 동안 입력이 없거나 포커스를 잃으면 보이는 채로 멈추고, 그 뒤로는 타이머가 없다. 데몬 응답은 보이는 상태(저장 상태·알림·더티·임대)가 바뀔 때만 다시 그린다.
- 새 외부 크레이트는 없다(`Cargo.lock` 변화 없음). 자세한 차이는 계획의 "E2a에서 계획과 달라진 점"에 적었다.

**확인:**
- 시험: 줄 모델(줄 안·여러 줄 바꾸기, CRLF, 한글·이모지 UTF-16 위치를 데몬의 `apply` 결과와 대조, 1만 줄 파일에서 줄 목록을 옮기지 않음), 선택 바꾸기, 되돌리기 묶음(이어 치기·이동·쉼·다시 하기 버리기), Return 들여쓰기, 낱말 이동(한글), 표시 열 위·아래 이동, 키 → 명령(macOS·Windows), 임대·변경·저장 순서(첫 편집 확인→임대→변경, 다른 기기 임대 중 차단과 가져오기, 열어 둔 사이 빼앗긴 임대, 버전 불일치·임대 잃음 뒤 다시 불러오기, 저장 대기와 충돌, 읽기 전용, 다시 불러오기 실패), 깜박임 멈춤, 강조기 증분 갱신, 탭 펼친 열 ↔ 원본 열, 조합 글자 끼워 그리기. `krill-desktop` 단위 시험 264개(그중 `file_view` 54개).
- `scripts/check-rust.sh` 통과(시험 2,253개 통과, 실패 0, 무시 7), `cargo build --release --locked -p krill-desktop -p krill-daemon` 경고 0.
- 앱에서의 확인(편집·저장·한글 조합·다른 기기 임대 표시·메모리)은 아직 하지 않았다.

## 2026-12-15 Rust 데스크톱 E1 파일 보기

[E 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md#e-tasks)의 E1이다. 가운데 칸에 읽기 전용 「파일」 탭을 더했다.
- **열기:** 오른쪽 패널 Files 탭에서 바뀌지 않은 파일을 누르면 선택한 공간의 탭 줄 끝에 파일 탭(▤)이 생긴다(경로 복사는 없앴다). 이미 열린 파일은 그 탭으로 간다. 바뀐 파일은 지금처럼 Git 탭 diff를 연다.
- **탭:** 파일 탭은 클라이언트 표현 상태라 데몬 레이아웃을 바꾸지 않는다(`file_tabs.rs`, `workspace/files.rs`). 종류(`TabKind::File`)와 별도 동작(`SelectFile`·`CloseFile`)으로 데몬 탭과 가른다. 이름 바꾸기·끌어 옮기기는 받지 않는다. 마지막 탭을 닫으면 `doc.close`를 보낸다.
- **보기:** `doc.open`으로 연 본문을 `uniform_list`로 보이는 줄만 그린다. 줄 번호, 터미널 글꼴, 탭 4칸, 한 줄 2,000바이트까지, 가로·세로 휠 스크롤. 바이너리·너무 큼·없는 파일은 안내만 보인다.
- **구문 강조:** `krill-editor` 의존을 더해(workspace 크레이트라 `Cargo.lock`에는 의존 줄 하나만 늘었다) `Highlighter`의 span을 `theme::syntax` 색으로 칠한다. 스크롤 위치로 보이는 줄을 계산해 위아래 40줄을 더한 범위를 한 번 요청하고, 그 범위를 벗어날 때만 다시 요청한다. 타이머나 변화 없는 다시 그리기는 없다. 언어를 모르거나 5 MiB·5만 줄을 넘으면 글자만 그린다.
- **메모리:** 파일 탭을 보는 동안 그 공간의 터미널·Chat은 떼어 내고, 돌아오면 다시 붙인다. 문서는 연결에 묶여 있어 재연결 뒤에는 보이는 파일만 다시 연다.
- 자세한 차이는 계획의 "E1에서 계획과 달라진 점"에 적었다.

**확인:**
- 시험: 탭 모델(열기·중복·선택·닫기 뒤 이웃·공간별 상태·공간 삭제·공유 문서), UTF-16 열 → 바이트(한글·이모지·서로게이트 중간·탭 펼침·긴 줄 자르기), 스크롤 위치 → 보이는 줄, 강조 요청 범위와 오래된 답 버리기, 1만 줄 파일에서 요청한 줄만 강조, `doc.open` 실패 문구.
- `scripts/check-rust.sh` 통과(시험 2,208개 통과, 실패 0), `cargo build --release --locked -p krill-desktop -p krill-daemon` 경고 0.
- 격리 데몬 앱 확인: 1만 줄 Rust 파일(한글·이모지 포함)을 열면 줄 번호와 구문 강조가 보이고, 약 5,000번째 줄까지 스크롤해도 강조가 따라온다. Python 파일 탭을 하나 더 열고 터미널 탭으로 돌아오면 터미널이 다시 붙는다.
- 메모리(footprint): 파일 열기 전 72 MB, 1만 줄 파일을 연 채 유휴 92 MB, 탭을 닫은 뒤 89 MB. 빠르게 스크롤하는 동안 최대 202 MB까지 오르고 60초 안에 92 MB로 돌아온다(프레임마다 잡는 GPU 메모리). 첫 측정 한 번은 스크롤 뒤 60초 동안 218 MB에 머물렀는데, 같은 순서로 세 번 더 했을 때는 재현되지 않았다.
- 등록하지 않은 폴더의 공간에서 파일을 누르면 데몬이 `fs_forbidden`으로 거절한다(편집기 RPC는 등록한 저장소·워크트리 안만 허용). 안내문에 `krill repo add <폴더>`를 넣었다.

## 2026-12-15 릴리스에 데스크톱·Android 추가

2026-12-13 사용자 결정: 데스크톱 릴리스는 gpui `krill-desktop`으로 하고, iOS는 시뮬레이터 빌드 확인만 한다. Android는 릴리스 전용 키로 서명하고 푸시를 켠다.

- `release.yml`: Flutter Windows 앱(`windows-app`) 작업을 지우고 `desktop-macos`(universal, ad hoc 서명), `desktop-windows`, `android`(arm64 Release APK) 작업을 더했다. CLI·데몬 묶음의 파일 이름은 `krill update`가 찾으므로 바꾸지 않았고, 데스크톱 앱은 `krill-desktop-<태그>-…` 별도 파일로 올린다.
- Android 작업은 시크릿 `ANDROID_KEYSTORE_BASE64`·`ANDROID_KEYSTORE_PASSWORD`·`ANDROID_KEY_ALIAS`·`GOOGLE_SERVICES_JSON`이 하나라도 없으면 실패한다. 키가 바뀌면 설치된 앱 위에 업데이트할 수 없고, Firebase 설정이 빠지면 푸시 없는 APK가 나가기 때문이다.
- `build.gradle.kts`: `KRILL_ANDROID_KEYSTORE`가 있으면 릴리스 키로, 없으면 지금처럼 debug 키로 서명한다.
- 릴리스 키는 맥북의 `~/.krill-signing/`에 있다(비밀번호 파일 포함, 권한 700). 이 키를 잃으면 이후 APK를 기존 앱 위에 설치할 수 없으므로 따로 백업해야 한다.
- `krill-desktop`은 Windows에서 콘솔 창 없이 뜬다(`windows_subsystem = "windows"`).
- Flutter Windows 앱에 넣던 MSVC 런타임 DLL 세 개(0.3.1에서 맞춘 검색 규칙 그대로)를 `krill-desktop.exe` 옆에 넣어, vc_redist 없이 뜨게 한다.
- 12-13에 멈췄던 변경을 main `e7257644` 위로 옮겨 마무리했다.
- `app.yml`은 바꾸지 않았다. Flutter macOS 작업이 모바일 브리지 바인딩도 확인한다.

## 2026-12-15 데스크톱 유휴 메모리 출렁임 수정

D5c에서 본 유휴 footprint 출렁임(약 60 ↔ 170 MB)의 원인을 찾아 고쳤다.
- **원인:** 상태바 미터가 30초마다 원격 접속 수를 다시 읽고, 값이 같아도 `cx.notify()`로 창 전체를 다시 그렸다. macOS gpui는 프레임을 그릴 때마다 Metal drawable과 GPU 메모리(graphics 약 106 MB, IOSurface 약 37 MB)를 잡았다가 1초 안팎 뒤 놓는다. 폴링 주기를 7초로 바꾸자 출렁임 주기도 7초가 되어 확인했다.
- **수정:** 원격 접속 수가 바뀔 때만 다시 그린다. 초기화까지 남은 시간은 설정 「AI 사용량」에만 보이므로, 그 페이지가 열려 있는 동안만 30초마다 다시 그린다.

**확인(격리 데몬, release):**
- 고치기 전: 90초 동안 30초마다 68 → 179 MB.
- 고친 뒤: 146초 동안 57 MB 그대로. 「AI 사용량」을 열면 30초마다 다시 그리고(59 → 169 MB), 닫으면 70초 동안 59 MB 그대로.
- `scripts/check-rust.sh` 통과(2,094 통과, 0 실패), `cargo build --release` 경고 0.

**남은 사실:** 화면을 그리는 동안(입력, 출력 스크롤 등)은 프레임마다 약 110 MB의 GPU 메모리가 잠시 더 든다. gpui 렌더러 안의 동작이라 이번에는 바꾸지 않았다. 메모리를 잴 때는 한 번 값 대신 60초 최대값을 함께 적는다.

## 2026-12-15 Rust 데스크톱 D5c 한국어·영어 전환

데스크톱 문자열을 `text` 모듈로 모으고 영어를 더했다. 설정 「일반」에서 시스템 언어·한국어·English를 고르면 바로 바뀌고 앱 폴더 `desktop.json`에 저장된다.
- 옮긴 문구: shell 50, chat 68, workspace 106, panel 113개. 배포 코드에 남은 한국어 문자열 리터럴은 없다(시험 코드만).
- 알림 설정의 방해 금지 시간 줄은 라벨 글자("끝")로 시작·끝을 가르던 것을 번호로 바꿨다. 번역하면 깨지기 때문이다.
- 의존성: `sys-locale 0.3.2`를 직접 의존으로 올렸다. 이미 gpui를 통해 빌드에 있던 크레이트다.

**확인:**
- 앱(격리 데몬): 기본은 시스템 언어(한국어). English를 누르자 사이드바·탭·설정·알림·Git 패널·상태바가 바로 영어로 바뀌고 `desktop.json`에 `"language": "en"`이 저장됐다. 다시 실행해도 영어였고, 시스템 언어로 되돌리자 한국어로 돌아왔다.
- `scripts/check-rust.sh` 통과(2,094 통과, 0 실패), `cargo build --release` 경고 0.

**메모리 관찰:** 앱을 가만히 두어도 footprint가 약 70 MB와 170–180 MB 사이를 오간다. 늘어난 부분은 대부분 GPU 메모리(graphics 106 MB, IOSurface 37 MB)이고 쌓이지는 않는다. D5b 바이너리도 60초 동안 최대 167 MB여서 이번 변경 때문은 아니다. D5a·D5b에 적은 71–72 MB는 낮은 쪽에서 잰 값이다. 원인은 따로 조사한다.

## 2026-12-15 Rust 데스크톱 D5b 알림 설정

설정에 「알림」 페이지를 더했다. D5-0의 `push.settings`를 쓴다.
- 폰 알림 전체 켜기, 종류별(답 기다림·결정·끝남·Inbox) 켜기, 방해 금지 시간(30분 단위 −·+)을 누를 때마다 저장한다. 실패하면 데몬 값을 다시 읽는다.
- 푸시 게이트웨이 주소를 보이고, 없으면 알림이 나가지 않는다고 알린다. 푸시가 없는 데몬(Windows)은 `method_not_found`를 받아 안내만 보인다.

**확인:**
- 앱(격리 데몬, 게이트웨이를 `https://push.example.invalid`로 잠시 설정): "에이전트가 끝났을 때"를 끄고 방해 금지 시간을 켜자 `remote/push.toml`에 `muted = ["done"]`, `start = 1380`, `end = 420`이 저장됐다. 시작 +, 끝 −로 23:30–06:30(1410·390), 전체 스위치를 끄자 `enabled = false`가 되고 종류 목록이 흐려졌다.
- 앱 footprint 72 MB, 스레드 9개.

## 2026-12-15 Rust 데스크톱 D5a 상태바 미터와 AI 사용량

[D5 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md#d5-tasks)의 D5a다.
- **상태바:** 터미널 수 앞에 Claude·Codex 사용량(가장 많이 쓴 창, 80%↑ 노랑·95%↑ 빨강), caffeinate 모드, 원격 접속 수를 보인다. caffeinate 칸을 누르면 에이전트 → 항상 → 끔 순으로 바뀐다.
- **설정 「AI 사용량」:** 엔진별 창(5시간·주간)의 사용률과 초기화까지 남은 시간, 플랜, 한도를 못 읽은 이유를 보인다.
- 미터(`meter.rs`)는 이벤트 구독을 하나 더 열어 `usage`·`power`만 쓰고, 원격 접속 수는 30초마다 다시 읽는다. 라벨은 `meter_model.rs`에 모아 시험한다.

**확인:**
- 앱(격리 데몬): `krill hook statusline`으로 Claude 한도(5시간 83%, 주간 21%)를 보내자 상태바에 `Claude 83%`가 노란색으로 바로 보였다. caffeinate 칸을 눌러 항상·끔·에이전트로 바뀌는 것을 `krill caffeinate`로 대조했다. 원격 연결을 켜자 30초 안에 `원격 0`이 보였다. 설정 「AI 사용량」에 Claude 두 창과 초기화 시각, Codex의 "최근 Codex 기록에 한도가 없어요."가 보였다.
- 앱 footprint 71 MB, 스레드 10개(패널 닫힘).
- `scripts/check-rust.sh` 2,089 통과·실패 0, `cargo build --release` 경고 0.

## 2026-12-15 데몬 알림 설정(D5-0)

[D5 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md#d5-tasks)의 첫 PR이다. 데스크톱 알림 설정 화면(D5b)이 쓸 프로토콜을 더했다.
- `push.settings`(읽기)·`push.settings.set`(바꾸기): `PushSettings{enabled, muted: [blocked|decision|done|inbox], quiet: {start, end}}`. `quiet`는 데몬 시간대의 자정 뒤 분이고 자정을 넘을 수 있다. 원격 기기도 바꿀 수 있다(게이트웨이 주소와 달리 로컬 전용이 아니다).
- 데몬은 `remote/push.toml`에 저장하고, 보내기 전에 전체 스위치·끈 종류·방해 금지 시간을 본다. 시험 알림(`push.test`)은 늘 보낸다. 파일이 없거나 읽지 못하면 모든 알림을 켠 채로 둔다.
- Unix 전용이다(푸시 자체가 Unix 데몬에만 있다).
- 확인: `scripts/check-rust.sh` 2,083 통과·실패 0(push 통합 시험 24개 포함), `cargo build --release` 경고 0.

## 2026-12-15 공유 위키 시험 대기 시간과 칸 머리 브랜치 이름

**공유 위키 시험 시간 초과(macOS CI):** `share_session::both_main_tips_are_sent_when_epoch_takeover_diverged`가 main CI에서 세 번(83fb63d2, 4c490fdf, b59997f9) 15초 시간 초과로 실패했다.
- 로컬에서 단계별로 재 보니 동기화 교환 한 번이 약 4.3초 걸렸다. 양쪽 Hello가 0.7초씩, 묶음 설치가 각각 1.7–1.8초였고, 양쪽이 git 하위 프로세스를 수십 번 띄운다.
- 실패한 CI 기록에서는 교환이 마감 0.6초 뒤에 끝났다. 코드 결함이 아니라 부하가 걸린 runner에서 시간 상한이 모자란 것이다.
- `tests/share/session.rs`의 `WAIT`를 15초에서 45초로 올렸다. 사본 편집 시험(`edits.rs`)이 이미 쓰는 값이고, 기다림의 상한일 뿐이라 통과하는 시험의 시간은 늘지 않는다.

**칸 머리 브랜치 이름:** 오른쪽 패널이나 바깥에서 브랜치를 바꿔도 칸 머리의 브랜치 이름이 그대로였다.
- 패널이 같은 워크트리의 상태를 다시 읽었을 때 브랜치가 달라졌으면 `PanelEvent::BranchChanged`를 보낸다. 워크스페이스는 브랜치 캐시를 다시 묻는 상태로 바꾸고(`Branches::refresh`, 기존 이름은 답이 올 때까지 유지) 선택한 space의 브랜치를 다시 읽는다.
- 패널이 열려 있지 않을 때 바깥에서 바꾼 브랜치는 여전히 다음 재연결이나 space 전환 때 반영된다.

**확인:**
- `scripts/check-rust.sh`: 2,077 통과, 실패 0, 무시 7. 데스크톱 193+9. cargo deny 통과.
  - 첫 실행에서 `lsp::instance::tests::oversized_write_fails_only_its_request`와 `chat::subscribe_seeks_past_large_metadata_prefix`가 시간 초과로 실패했다. 따로 세 번씩 돌리면 모두 통과했고, 두 번째 전체 실행은 모두 통과했다.
- `cargo build --release`: 경고 0.
- 앱(격리 데몬): 패널 브랜치 메뉴에서 topic으로 바꾸자 칸 머리가 `~/proj · topic`으로 바뀌었다. 바깥 셸에서 `git switch main` 하자 칸 머리와 패널이 `main`으로 바뀌었다. 패널을 연 앱의 footprint는 95 MB, 스레드 14개였다(터미널 1개, 새 격리 데몬).

## 2026-12-14 Rust 데스크톱 D4c 파일·티켓 탭

[디자인 적용 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md)의 D4c를 `feat/krill-desktop-d4c`에서 만들었다. 데몬 코드와 프로토콜은 바꾸지 않았고 새 의존성도 없다. `fs.list`, `fs.watch`, `bots.ticket_list`, `bots.ticket_create`와 `fs_changed`·`ticket` 이벤트를 쓴다. 계획과 달라진 점은 계획 문서의 "D4c에서 계획과 달라진 점"에 적었다.

- **탭:** 오른쪽 패널 맨 위에 「Git」「파일」「티켓」을 두었다. 결과 알림은 탭을 바꾸면 지운다.
- **파일 탭(`panel/files.rs`, `files_panel.rs`):** worktree 뿌리(저장소가 아니면 터미널 폴더)부터 펼친 폴더만 읽는다. 점 파일과 무시 파일은 숨긴다. 펼친 폴더를 `fs.watch`로 알리고, `fs_changed`가 오면 그 폴더만, `overflow`면 모두 다시 읽는다. 파일 옆에 Git 글자(M·A·D·?·U)를 붙이고, 바뀐 파일이 있는 폴더는 노란색으로 보인다. 바뀐 파일을 누르면 Git 탭의 diff를, 그 밖의 파일은 전체 경로를 클립보드에 복사한다.
- **티켓 탭(`panel/tickets.rs`, `tickets_panel.rs`):** 진행 중·할 일·막힘·완료로 묶어 번호·제목·담당·우선순위·막힌 이유를 보인다. 열린 묶음은 우선순위 높은 순, 완료는 최근 20개다. 「+ 새 티켓」으로 제목·내용을 받아 만든다. `ticket` 이벤트가 오면 다시 읽는다.

### 검사

- `scripts/check-rust.sh`: 아키텍처·주석·fmt·clippy·doc 통과. `cargo test` 2,077 통과 / 0 실패 / 7 무시.
- `cargo test -p krill-desktop`: 200 통과(단위 191, 통합 9).
- `cargo deny check`: advisories·bans·licenses·sources 통과.
- `cargo build --release`: 경고 0.

### 앱 확인

D4b와 같은 격리 데몬과 시험 저장소로 확인했다. 티켓은 CLI(`krill ticket`)로 만들고 바꿨다.

| 항목 | 결과 |
| --- | --- |
| 파일 목록 | 통과. `.hidden`·`.gitignore`와 무시한 `build/`는 숨겨졌고, 폴더 `src`·`src/deep`이 펼쳐졌다 |
| git 표시 | 통과. `a.txt`에 M, 추적하지 않는 `src/new.rs`와 통째로 새 폴더 안의 `src/deep/lib.rs`에 ?, 그 폴더들은 노란색이었다 |
| 바깥 변경 | 통과. 셸에서 `src/zeta.rs`를 만들자 2초 안에 ?와 함께 나타났다 |
| 경로 복사 | 통과. `c.txt`를 누르자 전체 경로가 클립보드에 들어가고 "경로를 복사했어요"를 보였다 |
| diff 열기 | 통과. `a.txt`를 누르자 Git 탭으로 넘어가 diff를 열었다 |
| 티켓 목록 | 통과. 진행 중·할 일·막힘으로 묶였고 높음·낮음 표시와 막힌 이유가 보였다 |
| 이벤트 갱신 | 통과. CLI로 #1을 완료로 바꾸자 「완료」 묶음으로 옮겨졌다 |
| 티켓 만들기 | 통과. 제목을 적고 Enter를 누르자 #4가 생겨 「할 일」에 붙고 "티켓을 만들었어요 · #4"를 보였다 |

메모리: 위 확인을 마친 앱의 phys_footprint는 73 MB, 스레드는 9개였다.

## 2026-12-14 Rust 데스크톱 D4b 커밋 그래프·브랜치 전환

[디자인 적용 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md)의 D4b를 `feat/krill-desktop-d4b`에서 만들었다. 데몬 코드와 프로토콜은 바꾸지 않았고 새 의존성도 없다. `git.log`, `git.show_commit`, `git.branches`, `git.checkout`, `git.cherry_pick`, `git.revert`를 쓴다. 계획과 달라진 점은 계획 문서의 "D4b에서 계획과 달라진 점"에 적었다.

- **보기 전환:** 오른쪽 패널 머리 아래에 「변경」「기록」 탭을 두었다. 기록 탭은 열 때와 `git_changed`가 올 때 첫 쪽을 다시 읽는다.
- **그래프(`git_graph.rs`):** 부모 해시로 줄을 계산해 글자로 그린다. 50개씩 읽고 「더 보기」로 잇는다.
- **커밋 상세(`panel/history.rs`, `panel/history_view.rs`):** 고르면 제목·해시·작성자·본문과 색을 입힌 patch(600줄까지)를 보인다. 현재 브랜치면 「Revert」, 다른 브랜치를 보고 있으면 「Cherry-pick」을 두고, 둘 다 한 번 더 눌러야 실행한다. 충돌이 나면 변경 탭의 작업 카드로 넘어간다. 「여기서 브랜치 만들기」는 이름을 받아 그 커밋에서 새 브랜치로 전환한다.
- **브랜치 전환:** 머리의 브랜치 이름을 누르면 로컬 브랜치와 로컬에 없는 `origin/*`를 보인다. 현재 브랜치와 다른 워크트리가 쓰는 브랜치는 고를 수 없다. 결과에 저장 참조와 경고를 붙여 보인다.
- **보는 브랜치:** 기록 탭에서 다른 브랜치의 기록을 고를 수 있다.

### 검사

- `scripts/check-rust.sh`: 아키텍처·주석·fmt·clippy·doc 통과. `cargo test` 2,069 통과 / 0 실패 / 7 무시.
- `cargo test -p krill-desktop`: 193 통과(단위 184, 통합 9).
- `cargo deny check`: advisories·bans·licenses·sources 통과.
- `cargo build --release`: 경고 0.

### 앱 확인

D4a와 같은 격리 데몬(데몬 감시 수정이 들어간 빌드)과 병합 커밋이 있는 시험 저장소로 확인했다.

| 항목 | 결과 |
| --- | --- |
| 그래프 | 통과. 병합 커밋이 ◆, 갈라진 줄이 ╮ │ ╯로 보였다 |
| 자동 갱신 | 통과. 셸에서 커밋하자 기록 맨 위에 바로 붙었고, 갱신은 한 번만 일어났다 |
| 커밋 상세 | 통과. 제목·해시·작성자·색을 입힌 patch가 보였다 |
| Revert | 통과. 「topic에 Revert 확인」을 한 번 더 누르자 되돌리는 커밋이 생기고 "Revert했어요"를 보였다 |
| 보는 브랜치·Cherry-pick | 통과. side를 고르자 side 기록이 보였고, 「Cherry-pick」을 두 번 눌러 실행했다. a.txt 충돌로 "충돌이 났어요: a.txt"와 변경 탭의 작업 카드가 떴고, 「중단」 두 번으로 되돌렸다 |
| 여기서 브랜치 만들기 | 통과. topic을 만들고 "브랜치를 전환했어요 · topic"을 보였다 |
| 브랜치 전환 | 통과. 메뉴에서 topic은 "현재 브랜치"로 막혔고, main을 고르자 전환하고 ↑5·Push 5를 보였다 |

알려진 점: 패널에서 브랜치를 바꿔도 터미널 칸 머리의 브랜치 이름은 바로 바뀌지 않는다(작업 공간이 따로 들고 있다, D4a 이전부터 있던 동작).

메모리: 위 확인을 마친 앱의 phys_footprint는 67 MB, 스레드는 10개였다.

## 2026-12-14 Rust 데스크톱 D4a 오른쪽 패널·Git 변경과 커밋

[디자인 적용 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md)의 D4a를 `feat/krill-desktop-d4a`에서 만들었다. 데몬 코드와 프로토콜은 바꾸지 않았고 새 의존성도 없다. 패널이 `git_changed`마다 다시 읽으므로 바로 아래 데몬 감시 수정(PR #63)이 먼저 들어가야 한다. Git 범위는 사용자 결정(2026-12-14)대로 데몬에 있는 동작만 그린다. 계획과 달라진 점은 계획 문서의 "D4a에서 계획과 달라진 점"에 적었다.

- **패널(`workspace/right.rs`):** 탭 줄 오른쪽 끝 ▥와 Cmd+Shift+B(Windows Ctrl+Shift+B)로 접고 편다. 왼쪽 가장자리를 끌어 폭을 바꾼다. 창이 980 px보다 좁으면 그리지 않는다. 포커스된 칸 터미널의 작업 폴더를 따라간다.
- **이벤트(`panel.rs`):** 같은 연결에 이벤트 구독을 하나 더 열어 `git_changed`·`git_job`·`git_watch_incomplete`만 고른다. `git.watch_status`로 보고 있는 워크트리의 바깥 변경도 받는다. 패널을 닫거나 다시 연결하면 구독을 닫는다.
- **Git(`panel/git.rs`, `panel/view.rs`, `git_panel.rs`):** 브랜치·앞섬·뒤처짐, 스테이지됨·변경 목록과 체크·「모두 담기」「모두 빼기」, 파일 diff, 여러 줄 커밋 메시지와 「Commit」「Commit & push」, 「Push n」, 현재 브랜치 PR 보기와 「Create PR」(제목·본문·초안), 멈춘 Cherry-pick·Revert의 충돌 파일과 「이어가기」「건너뛰기」「중단」. 오류 문구는 모바일 소스 컨트롤과 같다.

### 검사

- `scripts/check-rust.sh`: 통과. 아키텍처·주석·fmt·clippy·doc, `cargo test` 2,064 통과 / 0 실패 / 7 무시(데스크톱 188: 단위 179, 통합 9), `cargo deny` 통과.
- `cargo build --release`: 경고 0.

### 앱 확인

D3와 같은 격리 데몬에서, 로컬 bare 원격을 둔 시험 저장소로 확인했다.

| 항목 | 결과 |
| --- | --- |
| 패널 열기·닫기 | 통과. ▥와 Cmd+Shift+B로 접고 폈다. 닫으면 스레드가 12개에서 9개로 줄었다 |
| 변경 목록 | 통과. 수정·삭제(스테이지됨)·새 파일이 나뉘어 보였다. 데몬은 porcelain v2라 바뀌지 않은 쪽을 `.`로 보내며, 이것을 바뀌지 않음으로 읽도록 고쳤다 |
| 스테이지 | 통과. 체크와 「모두 담기」로 담았다 |
| 바깥 변경 | 통과. 셸에서 만든 파일이 3초 안에 목록에 나타났다 |
| diff | 통과. 새 파일 diff를 색으로 나눠 보였다 |
| 커밋 | 통과. Enter로 커밋하고 결과 문구·↑1·「Push 1」을 보였고 입력창이 비었다 |
| 푸시 | 통과. 원격 main이 같은 커밋으로 올라갔다 |
| Commit & push 거절 | 통과. 원격이 앞서 있을 때 커밋 뒤 "원격이 앞서 있어요…"를 보였다 |
| 멈춘 Cherry-pick | 통과. 충돌 카드와 충돌 파일을 보였다. 충돌 중 「이어가기」는 git 오류를 보였고, 바깥에서 해결한 뒤 「이어가기」로 마쳤다. 「중단」은 「정말 중단」을 한 번 더 눌러야 중단했다 |
| 칸 전환 | 통과. 다른 탭의 터미널로 옮기자 그 폴더 기준으로 바뀌었다 |
| PR | 부분. 로컬 원격이라 "이 저장소의 호스팅 서비스에서…" 안내만 확인했다. 실제 GitHub PR 생성은 확인하지 못했다 |

메모리: 패널을 연 상태 phys_footprint 82 MB, 스레드 12개(닫으면 9개).

## 2026-12-14 데몬 macOS git 감시가 git 읽기를 변경으로 알리던 문제

데스크톱 D4 Git 패널을 확인하다 찾았다. macOS에서 `git.watch_status`로 저장소를 감시하는 클라이언트가 `git_changed`를 받을 때마다 `git.status`를 다시 읽으면, 알림이 초당 3번쯤 끝없이 이어졌다. 모바일 Git 화면도 같은 흐름이라 같은 반복을 겪는다.

- **원인:** git은 `.git/index`를 mmap으로 읽는다. APFS는 mmap 읽기마다 접근 시각(atime)을 바꾸고, kqueue는 이를 `NOTE_ATTRIB`로 알린다. 데몬은 `NOTE_ATTRIB`를 모두 변경으로 여겼으므로 상태 읽기 한 번이 다음 알림을 낳았다. 일반 `read`는 atime을 relatime처럼 한 번만 바꾸고 알림도 없어서, 파일 읽기만으로는 재현되지 않는다.
- **수정(`editor/watch/macos.rs`):** 감시하는 파일마다 마지막으로 본 상태 변경 시각(ctime)을 둔다. 속성 알림이 왔는데 ctime이 그대로이면 접근 시각만 바뀐 것으로 보고 버린다. 권한·소유자·내용이 바뀌면 ctime도 바뀌므로 그대로 알린다. ctime은 kqueue 등록 전에 읽어서, 등록과 기록 사이에 생긴 진짜 변경을 놓치지 않는다. 프로토콜과 다른 플랫폼은 바꾸지 않았다.
- **시험:** `editor::watch::tests::git_reading_its_index_is_not_a_change`(macOS). 실제 `git status` 두 번은 알림을 내지 않고, index 권한 변경은 알린다. 수정 전 코드에서는 실패하고 수정 뒤에는 통과한다.

### 앱 확인

격리 데몬에 저장소 감시를 걸고, `git_changed`마다 `git.status`를 다시 읽는 작은 클라이언트로 10초 동안 알림 수를 셌다. 4초쯤 셸에서 저장소 파일 하나를 고쳤다.

| 데몬 | 10초 동안 `git_changed` |
| --- | --- |
| 수정 전(main) | 21번, 계속 늘어남 |
| 수정 뒤 | 1번(실제 변경 한 번) |

### 검사

- `scripts/check-rust.sh`: 아키텍처·주석·fmt·clippy·doc 통과. `cargo test` 2,059 통과 / 0 실패 / 7 무시.
- `cargo deny check`: advisories·bans·licenses·sources 통과.
- `cargo build --release`: 경고 0.

## 2026-12-14 Rust 데스크톱 D3b 답장·선택지 카드·중지

[디자인 적용 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md)의 D3b를 `feat/krill-desktop-d3b`에서 만들었다. 데몬 코드와 프로토콜은 바꾸지 않았고 새 의존성도 없다. `chat.reply`(`confirm`), `prompt.answer`(`expect`), `send`(Esc)를 쓴다. 계획과 달라진 점은 계획 문서의 "D3b에서 계획과 달라진 점"에 적었다.

- **입력창(`text_field.rs`):** `TextField`에 여러 줄 모드를 더했다. Enter는 보내기, Shift+Enter는 줄바꿈이고, 글은 감싸서 보이며 160 px까지 자란 뒤 스크롤한다. 모든 입력칸에서 Cmd+V(Windows Ctrl+V) 붙여넣기가 된다.
- **답장(`chat_view/reply.rs`, `chat.rs`):** 16 KiB까지 보낸다. 결과는 모바일과 같이 나눈다. 확인되면 지우고, 그 밖에는 확인 안 됨·거절·대기열 가득·닫힘·쓰기 실패를 보이며 「다시 보내기」「복사」「지우기」를 둔다. 확인 안 됨에는 다시 보내기 전에 터미널을 보라는 안내를 붙인다. 초안과 보낼 줄은 메모리에만 둔다.
- **선택지 카드:** 에이전트가 확인 필요이고 데몬이 대화상자를 읽었으면 입력창 위에 제목·본문·번호 선택지를 보인다. 고르면 `prompt.answer`, −32012면 "선택지가 바뀌었어요". 「나중에」는 같은 대화상자가 다시 뜰 때까지 숨긴다.
- **중지:** 작업 중이면 입력창 옆과 카드에 「중지」를 두고 Esc 한 번을 보낸다.
- **포커스:** Chat 칸에 포커스가 가면 입력창이 키보드를 받는다.

### 검사

- `scripts/check-rust.sh`: 아키텍처·주석·fmt·clippy·doc 통과. `cargo test`(데스크톱 제외) 1,875 통과 / 1 실패 / 7 무시. 실패한 것은 데몬 시간 측정 테스트 `chat::subscribe_seeks_past_large_metadata_prefix`(2초 기준에 3.4초)다. 다른 작업의 C++ 빌드로 부하 평균이 44일 때였고, D3b는 데몬을 바꾸지 않는다. 따로 네 번 돌려 1.2~1.7초로 모두 통과했다.
- `cargo test -p krill-desktop`: 183 통과(단위 174, 통합 9).
- `cargo deny check`: advisories·bans·licenses·sources 통과.
- `cargo build --release`: 경고 0.

### 앱 확인

D3a와 같은 격리 데몬·가짜 대화 기록으로 확인했다. 확인 필요·작업 중 상태는 `krill hook PermissionRequest`·`UserPromptSubmit`으로, 대화상자는 셸에 Claude 권한 대화상자 모양을 찍어서 만들었다.

| 항목 | 결과 |
| --- | --- |
| 여러 줄 입력 | 통과. Shift+Enter로 둘째 줄이 생기고 Enter로 보냈다 |
| 답장 | 통과. 두 줄이 터미널에 그대로 써졌고, 확인된 답장은 목록에서 빠지고 입력창이 비었다 |
| 선택지 카드 | 통과. "Do you want to proceed?", 본문 3줄, 선택지 3개, 「나중에」「중지」가 떴다 |
| 카드 중 답장 | 통과. "위 카드에서 먼저 답해 주세요."를 보이고 글은 남았다 |
| 선택 | 통과. 「1. Yes」를 누르자 터미널에 `1`이 써지고 카드가 사라졌다 |
| 바뀐 선택지 | 통과. 대화상자를 지운 뒤 고르자 "선택지가 바뀌었어요"를 보이고 터미널에는 쓰지 않았다 |
| 거절된 답장 | 통과. 확인 필요 상태에서 보내자 데몬이 거절했고 글이 입력창으로 돌아왔다 |
| 중지 | 통과. 작업 중에 「중지」가 보였고, 누르자 터미널에 Esc(`^[`)가 들어갔다 |

### 메모리

위 확인을 마친 앱의 `phys_footprint`는 98 MB, 스레드는 11개였다.

## 2026-12-14 Rust 데스크톱 D3a Chat 보기

[디자인 적용 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md)의 D3a를 `feat/krill-desktop-d3a`에서 만들었다. 데몬 코드와 프로토콜은 바꾸지 않았고 새 의존성도 없다. 모바일 Chat이 쓰는 `chat.history`·`chat.subscribe`를 그대로 쓴다. 계획과 달라진 점은 계획 문서의 "D3a에서 계획과 달라진 점"에 적었다.

- **기록 모델(`chat.rs`):** 첫 쪽, 이전 쪽 앞에 붙이기, 실시간 줄 더하기를 화면과 떼어 둔다. 상한은 모바일과 같은 행 800개·4 MiB이고, 넘으면 오래된 행부터 같은 커서 묶음째 버린다. 실시간 커서보다 오래된 줄은 무시하고, 다른 세션이거나 뒤로 가지 않는 이전 쪽은 거절해 처음부터 다시 읽는다.
- **Chat 보기(`chat_view.rs`):** 칸마다 엔티티 하나다. 첫 쪽을 읽은 뒤 `resume` 커서로 구독하고, 구독 줄은 전용 스레드가 읽어 묶음으로 넘긴다. 사용자 말은 오른쪽 말풍선, 에이전트 글은 왼쪽, 도구 호출·결과는 첫 줄만 보이고 눌러 펼친다. 맨 위에 닿으면 이전 쪽(200행)을 읽고, 상한에 닿으면 안내를 보인다. `reset`이면 비우고 다시 읽는다. 칸이 사라지면 구독을 닫는다. 구식 데몬(−32601)은 기록 없이 구독만 한다.
- **전환(`workspace.rs`, `pane.rs`):** 대화 기록 경로가 보고된 에이전트 터미널은 Chat이 기본이다. 칸 머리의 「터미널로 보기」·「대화로 보기」로 바꾸고, 선택은 이 클라이언트가 터미널마다 기억한다. Chat을 보이는 동안 그 칸의 터미널은 붙이지 않는다.

### 검사

- `scripts/check-rust.sh` 통과(워크스페이스 시험 2,056개 통과·0 실패·7 무시). `krill-desktop` 단위 171개(이번에 더한 5개 포함).
- `cargo build --release` 경고 없음.

### 앱 확인

격리 데몬(`/tmp/kd1`)과 Release 앱으로 확인했다. 가짜 Claude 대화 기록(JSONL)을 만들고, scratchpad의 시험 클라이언트로 `agent.session.report`를 보내 새 탭 터미널에 붙였다(저장소에 넣지 않음).

| 항목 | 결과 |
| --- | --- |
| 첫 쪽 | 통과. 302턴 기록에서 마지막 200행이 바로 보였고 맨 아래에 머물렀다 |
| 도구 줄 | 통과. 결과는 첫 줄과 「…」만 보이고, 누르면 20줄 전체가 펼쳐졌다. 오류 결과는 빨간 글씨다 |
| 실시간 줄 | 통과. 기록 파일에 2턴을 덧붙이자 바로 아래에 붙고 화면이 따라갔다 |
| 이전 쪽 | 통과. 위로 올리자 이전 쪽을 세 번 읽어 800행(102턴부터)이 됐고, 맨 위에 "더 이전 대화는 메모리 한도로 숨겼어요"가 떴다 |
| 잘린 항목 | 통과. 16 KiB를 넘는 답변 끝에 "(일부 생략)"이 붙었다 |
| 전환 | 통과. 「터미널로 보기」로 셸이 붙고, 「대화로 보기」로 Chat이 돌아왔다 |
| reset | 통과. 기록 파일을 3턴으로 갈아쓰자 처음부터 다시 읽어 3턴만 보였다 |
| 구독 정리 | 통과. 두 Chat 탭을 다섯 번 오가도 앱 스레드 수가 11개로 같았다 |

### 메모리

`measure.py` 시나리오에는 에이전트 세션이 없어 Chat을 쓰지 않으므로, Chat 칸 하나를 띄운 앱의 `phys_footprint`를 쟀다. 짧은 기록 3턴일 때 87 MB, 첫 쪽 200행일 때 91 MB, 이전 쪽을 읽어 800행이 된 뒤 91 MB, 16 KiB짜리 긴 답변 칸으로 바꾼 뒤와 탭을 다섯 번 오간 뒤도 91 MB였다.

## 2026-12-14 Rust 데스크톱 D2b 설정 창·폰 크기 띠·메모리 재측정

[디자인 적용 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md)의 D2b를 `feat/krill-desktop-d2b`에서 만들었다. 데몬 코드와 프로토콜은 바꾸지 않았고 새 의존성도 없다. 기존 `term.size.*` RPC만 쓴다. 계획과 달라진 점은 계획 문서의 "D2b에서 계획과 달라진 점"에 적었다.

- **폰 크기 띠(`pane.rs`):** 폰이 칸의 터미널 크기를 정하는 동안 칸 머리 아래에 띠를 둔다. 조작 중이면 「되찾기」, 폰이 떠나 크기만 남았으면 「데스크톱 크기로」와 「이 컴퓨터 전부 데스크톱 크기로」. 문구는 Flutter 띠와 같다. 요청은 백그라운드에서 하나씩 하고 실패하면 배너에 사유를 보인다.
- **설정(`workspace/settings.rs`):** Cmd+,(Windows Ctrl+,)와 팔레트 「설정…」으로 여는 창 안 패널이다. 「일반」은 이 기계의 폰 크기 복원 기본 정책(유지, 1·5·30분, 그 밖의 저장값)과 모두 되돌리기, 「데몬」은 기계 목록·연결 상태·전환·추가·관리다. 기계를 바꾸면 연결된 뒤 정책을 다시 읽는다.

### 검사

- `scripts/check-rust.sh` 통과(워크스페이스 시험 2,051개 통과·0 실패·7 무시). `krill-desktop` 단위 166개(이번에 더한 2개 포함).
- `cargo build --release` 경고 없음.

### 앱 확인

격리 데몬(`/tmp/kd1`)과 Release 앱으로 확인했다. 폰 역할(`ViewerRole::Phone`)로 붙었다 떠나는 시험 클라이언트를 scratchpad에 따로 만들어 썼다(저장소에 넣지 않음).

| 항목 | 결과 |
| --- | --- |
| 조작 중 띠 | 통과. 폰이 붙자 「폰이 조작 중이에요 · 데스크톱 입력은 멈췄어요 · 되찾기」가 떴다 |
| 되찾기 | 통과. 폰이 붙은 채 누르자 데몬 크기가 `desktop`(107열)으로 돌아오고 띠가 사라졌다 |
| 남은 폰 크기 띠 | 통과. 폰이 떠나자 「폰 크기로 맞춰져 있어요」와 두 버튼이 떴다 |
| 데스크톱 크기로 | 통과. 그 칸만 `desktop`으로 돌아왔다 |
| 전부 되돌리기 | 통과. 실행 중인 터미널 7개가 모두 `desktop`이 됐다 |
| 설정 열기·닫기 | 통과. Cmd+,로 열리고 Esc로 닫혔다 |
| 복원 정책 | 통과. 「5분 뒤 복원 · 기본」을 읽어 왔고, 30분으로 바꾸자 다시 열어도 유지됐다. 폰이 떠난 뒤 데몬의 복원 시각이 30.0분 뒤였다 |
| 데몬 페이지 | 통과. 「이 컴퓨터 · 연결됨」과 「기계 추가…」·「관리…」가 보였다 |

- **재현되지 않은 멈춤 1건:** 첫 시험에서 폰이 붙어 있는 동안 「되찾기」를 누른 뒤 앱이 데몬 변경(크기, 새 터미널)을 더 받지 않았다. 데몬은 이미 `desktop`이었고, CLI 이벤트 스트림은 `size` 이벤트를 정상으로 보냈다. 앱 스레드 표본에서 이벤트 수신 스레드는 프레임을 기다리고 있었다. 앱을 다시 띄워 같은 순서와 폰 접속·이탈 3회 반복을 했지만 재현되지 않았다. 원인은 아직 모른다.

### 메모리 재측정

`app/tool/measure.py`(격리 데몬, 터미널 10개, 한 탭 4분할 표시, 각 셸 `seq 1 20000` 출력 뒤 5초)로 Rust 앱과 Flutter 앱을 번갈아 3회 쟀다. Flutter 앱은 같은 커밋의 `app/tool/build.sh` Release 빌드다.

| 앱 | 1회 | 2회 | 3회 | 중앙값 |
| --- | --- | --- | --- | --- |
| Rust(`krill-desktop`) | 100.66 | 101.20 | 100.94 | 100.94 MiB |
| Flutter(`Krill.app`) | 153.30 | 155.17 | 152.92 | 153.30 MiB |

GUI `phys_footprint` 중앙값은 Rust가 52.36 MiB(약 34%) 작다. 데몬은 8.5–9.4 MiB, holder는 6.3–7.0 MiB로 두 앱이 같은 범위다.

## 2026-12-14 Rust 데스크톱 D2a 기계 전환

[디자인 적용 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md)의 D2a를 `feat/krill-desktop-d2a`에서 만들었다. 데몬 코드와 프로토콜은 바꾸지 않았고 새 의존성도 없다. 계획과 달라진 점은 계획 문서의 "D2a에서 계획과 달라진 점"에 적었다.

- **`krill-client::machines`:** 브리지에 있던 기계 저장소(목록, 페어링 저장, 삭제, 키 파일, 잠금, 원자적 쓰기, 마지막 주소 기억, 원격 연결)를 옮겼다. 브리지는 이를 감싸기만 하고 FRB 타입과 iOS 백업 제외는 그대로 둔다. `machines.json` 형식과 Flutter 동작은 바뀌지 않는다.
- **기계 줄과 메뉴:** 사이드바 아래(레일에서는 맨 아래 버튼)에 지금 기계를 보이고, 누르면 기계 목록(활성 체크), 「기계 추가…」, 「관리…」를 연다. 저장 위치는 Flutter와 같다(`KRILL_APP_DIR`, macOS `~/Library/Application Support/dev.krill.app`, Windows `%APPDATA%/krill`). Windows는 원격만 보이고, 기계가 없으면 페어링 양식부터 보인다.
- **전환:** 기계를 고르면 연결 세대(epoch)를 올리고 지금 연결의 상태를 비운 뒤 새 `Watch`를 시작한다. 이전 기계에서 늦게 온 결과는 세대가 달라 버린다.
- **기계 추가:** 페어링 주소, 기계 이름, 이 기기 이름(기본 `COMPUTERNAME`·`HOSTNAME`, 없으면 "krill 데스크톱")을 받아 백그라운드에서 페어링하고, 실패 사유를 한국어로 보인다. 성공하면 그 기계로 전환한다.
- **관리:** 원격 기계를 지운다. 「지우기」를 누르면 그 줄이 「지우기 확인」·「취소」로 바뀌고, 한 번 더 눌러야 지운다. 활성 기계를 지우면 남은 첫 기계로 돌아간다.
- **끊김 표시:** 재연결 중이면 기계 줄에 ⚠와 마지막 오류를 보인다. 칸 머리의 "연결 끊김"은 그대로다.
- **입력칸:** 긴 글은 칸 안에서 자르고, 포커스가 없는 칸은 전체 선택 강조를 그리지 않는다.

### 검사

- `scripts/check-rust.sh` 통과(워크스페이스 시험 2,049개 통과·0 실패·7 무시). `krill-desktop` 단위 164개, `krill-client` 단위 50개(옮긴 기계 저장소 시험 포함), 브리지 54개 통과.
- `cargo build --release` 경고 없음.

### 앱 확인

격리 데몬 두 개(`/tmp/kd1` 로컬, `/tmp/kd2`는 `krill remote enable --listen 127.0.0.1:17731`)와 격리 앱 폴더(`KRILL_APP_DIR=/tmp/kd1/app`)로 Release 앱을 확인했다.

| 항목 | 결과 |
| --- | --- |
| 기계 메뉴 | 통과. 「이 컴퓨터」에 체크, 「기계 추가…」·「관리…」가 보였다 |
| 추가 | 통과. `krill remote pair` 주소로 페어링하자 `machines.json`과 키 파일이 생기고 원격으로 전환됐다(원격 터미널 1개) |
| 잘못된 입력 | 통과. 기계 이름을 비우자 "기계 이름을 입력하세요."가 떴다 |
| 전환 | 통과. 로컬↔원격을 오가며 각 기계의 탭·공간이 보였다. 원격 데몬을 다시 띄운 뒤에도 저장된 키로 붙었다 |
| 끊김 | 통과. 원격 데몬을 멈추자 기계 줄에 「⚠ 원격 시험 · Connection refused」, 상태줄에 「다시 연결 중」이 떴다 |
| 삭제 | 통과. 「지우기 확인」 뒤 `machines.json`이 비고 키 파일이 지워졌으며 이 컴퓨터로 돌아왔다 |
| 동시 연결 | 통과. 같은 앱 폴더(같은 기기 키)의 앱 두 개가 같은 원격에 붙었다(원격 데몬 「연결 2개」). 원격에서 만든 터미널이 두 앱에 모두 바로 보였다 |

- 처음 시험에서 세 문제를 찾아 고쳤다. macOS 기본 확인 창은 자동 시험으로 누를 수 없어 앱 안 확인으로 바꿨고, 긴 페어링 주소가 칸 밖으로 넘쳤고, 끊김 경고가 있을 때 메뉴가 기계 줄을 가렸다.
- Flutter 앱과의 동시 연결은 Flutter 앱 대신 Rust 앱 두 개로 확인했다. 두 앱이 이제 같은 `connect_remote`를 쓴다.

## 2026-12-14 Rust 데스크톱 D1b 팔레트·이동·토스트·레일

[디자인 적용 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md)의 D1b를 `feat/krill-desktop-d1b`에서 만들었다. 데몬 코드와 프로토콜은 바꾸지 않았고 새 의존성도 없다. 3c 설계와 달라진 점은 계획 문서의 "D1b에서 3c 설계와 달라진 점"에 적었다.

- **명령 팔레트(`picker.rs`, `fuzzy.rs`):** Cmd+Shift+P(Windows Ctrl+Shift+P)로 연다. 최근 10개, 탭, 칸, 공간, 에이전트, 앱 명령 순서로 묶고, 검색어가 있으면 묶음 안을 점수순으로 정렬한다. 점수는 Flutter `fuzzy.dart` 규칙(연속 일치는 앞쪽일수록 높고, 그다음 부분 수열)을 옮겼다. 일치 글자는 강조하고 결과 개수를 보인다. 위·아래 화살표, Enter, Esc, 바깥 클릭을 받는다.
- **이동(Go to):** 탭과 에이전트를 공간별로 묶고 막힘이 먼저 오게 정렬한다. 탭에 없는 에이전트는 현재 공간 아래에 둔다. 검색어가 없으면 조용한 공간은 첫 하나만 보이고 나머지는 "조용한 공간 N개 더 보기"로 접는다. 아래에 "새 탭"·"새 공간"을 둔다.
- **토스트(`toasts.rs`):** 첫 실시간 스냅샷 뒤에 에이전트가 막힘으로 바뀌면 오른쪽 아래에 띄운다. 최대 4개, 5초 뒤 사라지고, 누르면 그 에이전트로 간다(탭에 없으면 새 탭).
- **레일과 폭 조절:** 사이드바 머리의 `«`로 접고 `»`로 편다. 레일에는 공간 머리글자와 공간별 막힘(빨강)·완료(파랑) 표시를 보인다. 창 폭이 760 미만이면 자동으로 레일이다. 사이드바 오른쪽 가장자리를 끌어 폭을 180–420 사이로 바꾼다.
- **루트 포커스:** 터미널에 포커스가 없을 때(종료된 터미널 칸 등) 창 루트가 포커스를 받아 단축키가 닿게 했다.

### 검사

- `cargo test -p krill-desktop`: 단위 161개(이번에 더한 15개 포함)·데몬 연동 9개 통과. clippy `-D warnings`, fmt 통과.
- `scripts/check-rust.sh` 통과(워크스페이스 시험 2,042개 통과·0 실패·7 무시). `cargo build --release` 경고 없음.

### 앱 확인

D1a와 같은 격리 데몬·Release 앱으로 확인했다.

| 항목 | 결과 |
| --- | --- |
| 팔레트 열기 | 통과. 터미널에 포커스가 있을 때와 없을 때 모두 열렸다 |
| 검색 | 통과. 「공간」 입력에 "새 공간"만 남고 일치 글자가 강조되며 「결과 1개」 |
| 이동 | 통과. 팔레트의 "이동…"으로 열려 막힘·작업 중 배지와 함께 공간별로 보였고, 탭에 없는 에이전트를 고르자 새 탭으로 열렸다 |
| 토스트 | 통과. 막힘을 보고하자 「확인 필요 · 서하」가 떴고, 누르자 그 에이전트가 새 탭으로 열렸다. 누르지 않으면 5초 뒤 사라졌다 |
| 레일 | 통과. 접자 공간 머리글자와 막힌 공간의 빨간 표시가 보였고, 다시 펼쳐졌다 |
| 폭 조절 | 통과. 가장자리를 끌어 약 340으로 넓혔다 |
| Esc | 통과 |

- 처음 시험에서 두 문제를 찾아 고쳤다. 종료된 터미널 칸만 있을 때 포커스가 없어 단축키가 닿지 않았고, 팔레트 패널이 창 아래까지 늘어났다.
- 창을 760 미만으로 줄였을 때의 자동 레일은 화면에서 보지 못했다(창 크기 조절 도구가 없음). 같은 분기의 수동 접기는 확인했다.
- 메모리: 창 1100×720, 탭 3개, 앱을 새로 띄운 직후 `phys_footprint` 53 MB. 앞선 실행에서 화면 캡처를 여러 번 한 뒤에는 93 MB였다(3b 기록의 캡처 뒤 93 MB와 같다).

## 2026-12-14 Rust 데스크톱 D1a 사이드바 에이전트·공간 탭

[디자인 적용 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md)의 D1a를 `feat/krill-desktop-d1`에서 만들었다. 데몬 코드와 프로토콜은 바꾸지 않았고 새 의존성도 없다. 기존 `repo.list`·`worktree.list` RPC만 읽는다.

- **사이드바 탭:** 머리에 「에이전트 N」·「공간 N」 탭과 `+`(새 공간)를 둔다. 폭은 248.
- **에이전트 탭(`agents.rs`):** 실행 중이고 에이전트 종류나 상태가 있는 터미널을 공간별로 묶는다. 공간은 그 터미널을 놓은 탭의 공간, 없으면 작업 폴더를 가장 가깝게 품은 공간이고, 둘 다 없으면 「배치 안 됨」 묶음에 들어간다. 묶음은 레이아웃 순서이고 접을 수 있다(접힘은 이 클라이언트만 기억). 줄은 아바타·이름·상태 배지·엔진 글자(C/X)와 둘째 줄 "경과 시간 · 폴더", 막힘이 먼저다.
- **탭에 없는 에이전트 열기:** 에이전트 줄이나 터미널 목록, 상단 「확인 필요」 배지를 눌렀을 때 그 터미널이 어느 탭에도 없으면 현재 공간에 새 탭으로 놓고 보여 준다(3c 설계). 공간이 없으면 "에이전트를 열 공간을 먼저 고르세요."를 띄운다.
- **공간 탭(`worktrees.rs`):** 공간 목록 아래, 선택한 공간의 저장소 관리 워크트리를 보인다. 워크트리 공간은 저장소 폴더 밖에 있으므로 묶인 워크트리나 같은 폴더의 워크트리로 저장소를 찾는다. 워크트리를 누르면 묶인 공간 → 같은 폴더의 묶이지 않은 공간 → 새 공간(워크트리에 묶음) 순으로 간다. 목록은 연결마다 한 번, 그리고 공간 탭을 열 때 다시 읽는다. 아래에 터미널 목록을 둔다.

### 검사

- `cargo test -p krill-desktop`: 단위 146개(이번에 더한 12개 포함)·데몬 연동 9개 통과. clippy `-D warnings`, fmt 통과.
- `scripts/check-rust.sh` 통과(워크스페이스 시험 2,027개 통과·0 실패·7 무시, 아키텍처·주석·fmt·clippy·doc·deny 포함). `cargo build --release` 경고 없음.

### 앱 확인

격리 데몬과 Release 앱으로 확인했다. 저장소 1개(`krill repo add`), 워크트리 2개(`krill worktree create --setup skip`), 터미널 3개를 만들고 둘은 훅으로 막힘·작업 중을 보고했다.

| 항목 | 결과 |
| --- | --- |
| 에이전트 묶음 | 통과. 공간이 없을 때는 둘 다 「배치 안 됨」, 저장소 공간을 만들자 서하가 그 공간으로, 워크트리 공간을 만들자 민준이 그 공간으로 옮겨졌다. 셸은 빠졌다 |
| 묶음 접기 | 통과 |
| 탭에 없는 에이전트 | 통과. 서하를 누르자 현재 공간에 새 탭이 생기고 그 터미널이 붙었다 |
| 워크트리 새 공간 | 통과. feat-a를 누르자 feat-a 공간이 만들어져 선택됐다 |
| 워크트리 기존 공간 | 통과. 다시 누르자 새로 만들지 않고 그 공간으로 갔고, 워크트리 공간에서도 목록과 현재 표시가 보였다 |
| 확인 필요 배지 | 통과. 탭에 놓인 막힌 터미널로 갔다 |

- 같은 폴더 공간을 재사용하는 경우는 단위 시험으로만 확인했다.
- 앱이 뜨기 전에 바뀐 상태는 변경 시각을 모르므로 둘째 줄에 경과 시간이 빠진다.
- 처음 시험에서 공간 탭의 에이전트 수가 0으로 보이고, 워크트리 공간에서 목록이 안 보이며, 이름과 브랜치가 같으면 두 번 적히는 문제를 찾아 고쳤다.
- 공간·저장소 경로는 글자 그대로 비교한다(macOS `/tmp` → `/private/tmp` 같은 심볼릭 링크는 같은 폴더로 보지 않는다).
- 메모리: 창 1100×720, 탭 1개(셸 1개) 뒤 `phys_footprint` 67 MB.

## 2026-12-14 Rust 데스크톱 D0 디자인 토큰과 셸

사용자가 보낸 디자인 시안 「krill ADE 레이아웃 개선」을 Rust 데스크톱에 적용하기로 했다(사용자 결정). 단계 D0–D7과 결정 사항은 [디자인 적용 계획](../superpowers/plans/2026-12-14-krill-desktop-design.md)에 적었고, D7(팀·워크플로)은 로드맵 R2.5로 넣었다. D0은 3b(`feat/krill-desktop-terminal-3b`, PR #53) 위의 `feat/krill-desktop-design-d0`에서 만들었다. 데몬 코드와 프로토콜은 바꾸지 않았고 새 의존성도 없다.

- **`theme.rs`:** 시안의 색 토큰과 에이전트 상태 배지 색. 화면 모듈(`sidebar`, `tab_row`, `pane`, `sheet`, `text_field`, `workspace`, `new_space`, `terminal_view`)에 흩어져 있던 색 상수를 지우고 토큰을 쓴다. 터미널 기본 글자·배경색도 토큰(`TEXT`, `BG`)을 따른다. ANSI 16색은 그대로다.
- **`top_bar.rs`:** macOS 제목 표시줄 자리에 로고와 「확인 필요 N」 배지를 둔다. N은 실행 중이고 상태가 막힘인 터미널 수이고, 0이면 숨긴다. 누르면 가장 최근에 막힌 터미널의 탭으로 간다(클라이언트가 본 변경 시각, 같으면 보고 순번). Windows에서도 시스템 제목 표시줄 아래에 같은 바를 그린다(창 이동은 macOS만).
- **`status_bar.rs`:** 아래 바에 `krill v0.3.1`, 실행 중 터미널 수, 연결 상태(연결됨·연결 중·다시 연결 중)를 보인다.
- **탭 줄:** 높이 40, 선택 탭은 위쪽 강조선과 `BG` 배경, 앞 아이콘은 에이전트 터미널이 있으면 `◆`, 아니면 `>_`.
- 사이드바 구조(공간·터미널 목록)는 그대로이고 색만 바뀌었다. 에이전트 그룹·Spaces 트리는 D1(3c)에서 바꾼다.

### 검사

- `cargo test -p krill-desktop`: 단위 134개(이번에 더한 10개 포함)·데몬 연동 9개 통과. `cargo clippy -p krill-desktop --all-targets -D warnings`, `cargo fmt --check` 통과. `cargo build --release` 경고 없음.
- `scripts/check-rust.sh` 통과(워크스페이스 시험 2,015개 통과·0 실패·7 무시, 아키텍처·주석·fmt·clippy·doc·deny 포함).

### 앱 확인

격리 데몬(`KRILL_HOME`·`KRILL_SESSION`·`HOME`과 위키·호스트·봇 폴더를 `/tmp` 아래로)과 Release 앱으로 확인했다. 막힘 상태는 `krill hook PermissionRequest`로 보고했다.

| 항목 | 결과 |
| --- | --- |
| 색과 배치 | 통과. 상단 바, 사이드바(`PANEL`), 탭 줄, 칸, 상태바가 시안 토큰으로 그려졌다 |
| 확인 필요 배지 | 통과. 탭 밖 터미널 1개가 막혔을 때 「확인 필요 1」, 탭 안 터미널이 더 막히자 「확인 필요 2」. 다른 탭을 보던 중 배지를 누르자 막힌 터미널의 탭으로 돌아갔다 |
| 탭 줄 | 통과. 선택 탭 위 강조선, 막힌 탭의 빨간 점 |
| 상태바 | 통과. 버전, 터미널 수(새 탭을 열 때마다 늘어남), 연결됨 |
| 4분할 | 통과. 한 탭을 4분할해 셸 4개를 띄웠다 |

- 에이전트 탭 아이콘(`◆`)은 화면에서 보지 못했다. CLI로 만든 터미널을 레이아웃에 놓을 방법이 없고, 훅 보고는 `TermInfo.agent`를 채우지 않기 때문이다. 단위 시험으로만 확인했다.
- 탭에 놓이지 않은 막힌 터미널이 가장 최근이면 배지를 눌렀을 때 3a의 "어느 탭에도 놓여 있지 않습니다" 안내가 뜬다. 3c 설계("어디에도 없으면 현재 공간에 새 탭으로 연다")를 D1에서 넣으면 바뀐다.
- 메모리: 창 1100×720, 한 탭 4분할(셸 4개), 출력 없음, 화면 캡처 몇 번 뒤 `phys_footprint` 81 MB(3번 같음). 3b의 같은 조건 출력 전 값(66–79 MB, 캡처 뒤 93 MB)과 같은 범위다. 3b 앱과 번갈아 잰 비교는 하지 않았다.

## 2026-12-13 모바일 데몬 호출 타입화

[설계](../superpowers/specs/2026-12-13-krill-mobile-typed-api-design.md)와 [계획](../superpowers/plans/2026-12-13-krill-mobile-typed-api.md)대로 모바일 앱이 데몬을 부르던 JSON 경로(`Session.call`)를 `krill-bridge`의 타입 함수로 옮겼다. 매개변수는 protocol 타입이나 bridge 전용 구조체로 만들고, 결과는 화면이 읽는 필드만 담은 브리지 타입으로 받는다. 데몬에 보내는 요청 JSON과 응답 해석은 바꾸기 전 Dart와 같게 맞췄다(와이어 형식 불변). 브랜치 `feat/mobile-typed-api`, main 미병합.

| 묶음 | 내용 |
| --- | --- |
| 1–2 | 채팅 기록·답장·선택지, 터미널 크기 정책·되돌리기, 푸시 등록·열람 |
| 3 | 편집기 문서(`doc.*`), `fs.read`, 모바일 diff |
| 4–5 | git 읽기·쓰기와 SCM 화면 |
| 6 | Inbox·결정·위키·봇 메모리 |
| 7 | 채팅 구독(`ChatChannel`)과 기기 이벤트(`WatchEvent`) |
| 8 | 쓰이지 않는 구독·JSON 해석 정리, main 병합(#44 공유 위키 모바일 포함) |
| 병합 뒤 | 공유 위키·호스트(`wiki.share_status`·`hosts.*`·`wiki.curator_*`)도 타입 경로로. 최종 검토 지적 반영(아래) |

### 최종 검토 뒤 고친 것

- 실시간 채팅에서 읽을 수 없는 항목을 스트림 오류로 보내면 Flutter 스트림이 첫 오류에서 끝나 그 뒤 채팅이 멈췄다. 이제 `ChatUpdateView::Skipped`로 보내고 앱은 로그만 남긴다. 채널 종료(`closed:`)만 오류로 남는다.
- `doc.open`에 `disk_changed`가 없으면(필드 이전 데몬) 예전 Dart처럼 `dirty`와 해시 비교로 충돌을 추정한다. 계획은 "Rust에서 필수"라는 전제로 이 처리를 지우라고 했으나 protocol은 `#[serde(default)]`여서 설계의 관대 해석 규칙을 따랐다.
- 화면이 읽지 않는 필드 때문에 실패하지 않게: `hosts.offer`, Inbox 배지(항목 수만 센다), 위키 검색 결과의 `branch`(null은 공용, 못 읽으면 그 행만 `Unknown`), `term.size.policy`(`effective`만), `fs.read`의 `hash`(저장 충돌 화면만 필수), 정수가 아닌 `git_job.job`.
- 요청 모양: `doc.save`는 없는 `base_hash`·false `expect_missing`을 생략하고(데몬 영수증이 매개변수 그대로 계산되므로), `git.log` 페이지 요청은 `skip: 0`을 그대로 보낸다.
- 앱이 모르는 위키 브랜치의 페이지는 데몬에 보내지 않고 업데이트 안내를 보인다. PR 번호가 없으면 `#0` 대신 번호 없는 라벨을 보인다.
- main에도 있던 버그 수정: `HostsSettings._refresh`가 `setState`에 Future를 넘겨 assert가 났다.

### 검증

- `f3e63c8b`(main `83fb63d2` 병합 뒤): `scripts/check-rust.sh` 통과(Rust 2,037개 통과, 0 실패, 7개 제외), `cargo build --release --locked` 경고 0, `flutter analyze` 진단 0, `flutter test` 573개 통과·10개 제외, `tool/codegen.sh` 재생성 diff 없음.
- Android 에뮬레이터(krill-api36, 실기 미확인): 채팅 기록·답장, 선택지 답, 크기 정책 바꾸기·되돌리기, 변경 목록·diff, `push.view`(가짜 게이트웨이). macOS: Inbox, 위키 브라우저.
- 새 `unsafe`는 없다(생성된 `frb_generated.rs`의 기존 형태만 늘었다).

### 참고

- 남은 JSON 경로는 데스크톱 전용이다: `git.status`(`desktop/shell.dart`, `editor/desktop/editor_tab_view.dart`), `git.diff`(`desktop/side_panel.dart`, `editor/git_gutter.dart`), `term.size.reclaim`(`desktop/shell.dart`), `chat.reply`(`editor/comments.dart`), `fs.read`(`desktop/shell.dart`, `editor/desktop/intel/locations_view.dart`, `editor/desktop/search_view.dart`, `editor/intel/edit_applier.dart`, `editor/intel/navigation.dart`), `layout.*`(`callOnceJson`). 모바일 경로에는 없다.
- LSP `oversized_write_fails_only_its_request`는 부하에 민감한 flaky다. 부하 52–58에서 브랜치 3/3 통과, main(`6d214b4b`) 1/3 실패. 이 브랜치 원인이 아니다.
- `check-rust.sh`를 `nohup`으로 돌리면 자식 데몬이 SIGHUP 무시를 물려받아 hangup·재시작 시험(`kill_defaults_to_hangup` 등)이 거짓으로 실패한다. 도구의 백그라운드 실행을 쓴다.
- 봇·위키·호스트 기본 폴더가 `$HOME/krill/{bots,wiki,hosts}`라서, `KRILL_HOME`만 격리한 시험 데몬이 `~/krill/bots`에 봇을 만든 적이 있다(지웠다). 브리지 통합 시험은 이제 세 폴더도 격리 경로로 준다. 기본 폴더를 `KRILL_HOME` 아래로 옮기는 일은 사용자가 정했고, 실사용 데이터 이전을 포함한 별도 계획으로 한다(`KRILL_WORKTREES`·`CLAUDE_CONFIG_DIR`·`CODEX_HOME`도 함께 검토).

### 남은 것

- 동작 확인(부하 50–110과 에뮬레이터 ANR로 못 함): Android 스테이지·파일 보기·줄 메모 전송·Inbox 결정·위키 묶음 적용·메모리 결정, macOS 편집기(열기·편집·저장·충돌)·SCM.
- 원인 미확인: 크기 되돌리기 뒤 데몬은 데스크톱 크기인데 앱 배너가 "Phone size"를 유지했다. macOS 앱이 한 번 스스로 종료했다(로그 끝 `Engine handle was invalid`).
- 메모리: `54a2522f` 대비 5회씩 번갈아 TOTAL PSS 중앙값 +5 MiB 이하인지 아직 재지 못했다.

## 2026-12-13 0.3.1 릴리스 준비

v0.3.0 릴리스(12-09)가 그 뒤 main 기능을 담지 않아 맥미니와 파일서버(Windows)를 릴리스로 맞추기로 했다(사용자 결정).

- 모든 크레이트와 앱 버전을 0.3.1(`0.3.1+2`)로 올렸다.
- `release.yml` windows-app 작업이 Visual Studio의 MSVC 재배포 폴더에서 `vcruntime140.dll`·`vcruntime140_1.dll`·`msvcp140.dll`을 앱 폴더에 넣는다. 파일서버처럼 재배포 패키지가 없는 Windows에서도 zip만 풀면 앱이 뜬다. CLI zip(`krill.exe`)은 아직 재배포 패키지가 필요하다.
- 확인 상태: 2026-12-13 기준 맥북 0.3.0(main `54a2522f`), 맥미니 0.2.0, 파일서버는 krill 없음.

### 결과

- PR #49 병합(`e3fa6b8d`) 뒤 `v0.3.1` 태그로 릴리스를 게시했다(version·macos·windows·windows-app·publish 통과). 파일: macOS 유니버설 tarball, Windows CLI zip, Windows 앱 zip, `SHA256SUMS`. 병합 뒤 main CI(rust macOS·Windows·deny, app, CodeQL)도 통과했다.
- DLL 단계는 브랜치에서 `release.yml`을 수동 실행해 세 번 만에 맞췄다. 러너(Visual Studio 18)의 폴더 구조가 처음 패턴과 달랐고, 두 번째는 `spectre` 폴더의 DLL을 골라 제외했다. 최종 zip에는 `MSVC\14.52.37025\x64\Microsoft.VC145.CRT`의 DLL 세 개가 들어 있다.
- **맥미니:** `krill update`로 0.2.0 → 0.3.1(데몬 빌드 `0.3.1-39488608`). 원격 연결(`0.0.0.0:7731`)과 실행 중 터미널 1개가 유지됐다. 업데이트 전 데이터와 0.2.0 바이너리를 `~/.krill/backup-20261213`에 백업했다. Krill Computer Use가 바뀌어 맥미니에서 권한을 다시 줘야 한다.
- **파일서버:** 앱 zip을 받아 체크섬을 대조하고 `%LOCALAPPDATA%\Programs\Krill`에 풀고 시작 메뉴 바로가기를 만들었다. 실행은 스마트 앱 컨트롤(강제 모드, `VerifiedAndReputablePolicyState = 1`)이 서명 없는 `Krill.exe`를 막아 실패했다(CodeIntegrity 3118 "Smart App Control Block"). 스마트 앱 컨트롤을 끌지, Windows 코드 서명을 들일지는 사용자 결정을 기다린다. 앱이 뜨면 맥미니와 `krill remote pair`로 페어링한다.
- 맥북은 아직 main `54a2522f` 빌드(0.3.0)다.

## 2026-12-13 성숙도 4단계 공유 위키

[구현 계획](../superpowers/plans/2026-12-13-krill-shared-wiki.md)의 4A–4N을 마쳤다. 맥북과 맥미니처럼 여러 호스트가 한 위키를 나눠 쓴다. 공용 갈래는 정리 담당 한 곳이 승인하고, 호스트 갈래는 그 호스트가 주인이다. 동기화는 git bundle을 인증된 호스트 연결로 주고받으며 Unix에서만 켠다(Windows는 `wiki.share_status`가 `enabled: false`).

| 묶음 | 내용 | PR |
| --- | --- | --- |
| 4A 계약 골격 | 공유 와이어 타입·오류 코드·메서드 이름. 메서드는 구현될 때만 광고 | #26 |
| 4B 호스트 페어링 | `krill host offer/join/remove`, 호스트 키 인증, 다이얼러 | #30 |
| 4C git 동기화 기본기 | bundle 생성·검증·설치, ref 목록 상한, 최소 git 2.32.0 | #25 |
| 4D 공유 모델 | 파일 형식, ref 규칙, 보낼 것 계산 | #29 |
| 4E 동기화 세션 | Hello 교환, 조각 전송, 변경 트리거, 재시도(30초부터) | #35 |
| 4F 정리 담당 흐름 | 노트 보낼 함, 담당의 수집·묶음 제안 | #34 |
| 4G 호스트 ref | 호스트 사실 파일, 빈 루트 커밋, 자기 ref에만 커밋 | #33 |
| 4H 봇 지침·검색 | 호스트 갈래 검색·`list/show --host` | #32 |
| 4W 연결 | 수신→정리·재색인·호스트 ref 훅, 종료 플러시 | #37 |
| 4I 사본 편집 | 사본 직접 편집을 주인에게 패치로 보내 3방향 적용, 충돌은 Inbox, `wiki.edit_resolve`(keep/revert) | #39 |
| 4J 담당 교체 | `wiki.curator_show/handover/takeover`, 같은 epoch 분할은 orphans ref와 Inbox 알림, 하루 한 묶음(`Krill-Last-Batch`) | #38 |
| 4K 이관 | `krill wiki share init/join(--dry-run)/leave`, `master`→`main`, 충돌 페이지는 한 번짜리 이관 묶음 | #42 |
| 4L 모바일 | 갈래 선택(공용·이 서버·다른 서버), 담당 배너, 설정 › 호스트(로컬은 QR, 원격은 CLI 안내), 사본 편집 해결 버튼. Flutter 데스크톱도 같은 위젯 | #44 |
| 4M 데스크톱 요구사항 | [요구사항](desktop/shared-wiki-requirements.md)(Rust 데스크톱에 넘김) | 문서 |
| 4N 인수 시험 | 설계 목표 1–8을 두 데몬으로 확인, 쉬는 동안 메모리 측정 | #47 |
| 동기화 안정화 | 이관 중 담당 슬롯 반납 전 재연결 경합, 명부 밖 호스트 자동 접속, 시험 정리 중 이중 패닉 | #46 |

### 검증

- 마지막 통합(`f31ce25d`): `scripts/check-rust.sh` 통과(Rust 1,874개 통과, 7개 제외), 릴리스 빌드, Windows 대상 교차 clippy 통과. #46은 같은 소스로 macOS CI 3회 통과.
- 4L: Flutter 545개 통과, iOS 시뮬레이터에서 격리한 두 데몬에 붙여 화면 확인. Android 에뮬레이터는 두 데몬 연결까지 확인했고, 화면 통합 시험은 에뮬레이터 입력 응답 시간 초과로 끝내지 못했다.
- 통합 때 고친 것: 4J의 이전 담당 직접 편집 재전달을 4I의 `edits::stage_patch_as`로 합쳤다. 4J 하루 제한 검사는 4K 이관 묶음일 때만 건너뛴다. 미리 보기 시험 저장소는 Windows `autocrlf`를 끈다.
- 새 `unsafe`는 없다(생성된 `frb_generated.rs`의 기존 형태만 늘었다).

### 실패 조건과 시험

| 실패 조건 | 막는 시험 |
| --- | --- |
| 같은 epoch에서 main이 갈라졌는데 알리지 않음 | `same_epoch_split_kept_in_orphans_with_inbox_notice` |
| 호스트 연결이 일반 RPC·승인을 실행 | `host_connection_never_reaches_rpc`, `host_connection_cannot_call_curator_methods` |
| 미페어링·제거 호스트나 기기가 ref·파일을 받음 | `unpaired_host_key_gets_no_sync_bytes`, `removed_host_key_rejected`, `device_key_in_host_mode_rejected` |
| 이관·담당 교체 뒤 기존 자료가 어느 ref에도 없음 | `joining_two_existing_wikis_preserves_data_and_groups_conflicts`, `handover_moves_curation_and_retains_notes_from_both_hosts` |
| 사본 편집이 알림 없이 덮이거나 사라짐 | `replica_edits_merge_or_raise_conflict_without_losing_local_text`, `refresh_defers_only_edited_files` |
| 주인이 아닌 ref·메모리에 씀 | `approved_host_page_is_committed_by_owner_and_mirrored`, `bot_memory_log_replicates_but_foreign_bot_cannot_write_it`, `own_host_ref_is_never_accepted` |
| 이관 예외 밖에서 하루 한 묶음을 넘음 | `inherited_batch_date_blocks_direct_proposal`, `conflicting_pages_become_one_migration_batch` |
| 보낼 것이 없을 때 주기 깨움·상주 작업 | `sharing_idle_rss_and_threads_after_three_syncs`, `retry_only_while_something_to_send`, `clock_exits_after_the_last_host_retry_is_cleared` |
| bundle 전체를 메모리에 올림 | `interrupted_transfer_leaves_no_partial_ref_or_temp_file`, `oversize_session_aborts_at_limit`(최고 RSS는 재지 않음) |

### 메모리

- 공유를 켜고 동기화 세 번 뒤 60초 쉬었을 때 릴리스 데몬 RSS 증가: 세 번 측정에서 최대 819,200 B(목표 1 MB 미만). 다른 빌드와 겹친 상태였다. 쉬는 동안 `bots-clock`·`wiki-sync`·`wiki-sync-debounce` 스레드는 없었다.
- 묶음별: 4B 호스트 페어링 +368 KiB, 4E 공유 켬 +616 KiB(모두 쉬는 데몬), 4G 업데이터 캐시 +248 B. 4L 앱 PSS는 측정마다 차이가 커서 판단하지 못했다.

### 남은 것

- 실제 맥북·맥미니 이관은 하지 않았다. 맥미니에서 `krill wiki share join --dry-run` 결과를 보이고 승인받은 뒤 실행한다.
- 세션 정리 로그에 macOS `EINVAL`(닫힌 소켓 시간 제한 재설정)과 WebSocket reset이 남는다. 실패는 아니다.
- 로컬 부하에서 `bot_memory_log_exports_to_host_ref`가 "데몬 응답 대기 시간이 초과되었습니다"로 실패한 적이 있다(동시 데몬 8–10개, 단독 통과). 브라우저 파이프와 LSP `oversized_write_fails_only_its_request` 시험이 단독에서도 실패했다는 워커 보고가 있다. 실사용 점검 전에 확인한다.
- 이관 예외 사용 기록은 담당의 SQLite에 있어, 담당 교체 직후 예외 재사용은 시험하지 않았다.
- 4J 알려진 제약: 강제 넘겨받기 때 묶음 id가 겹칠 수 있고, 호스트로 넘긴 결과의 정산이 빠질 수 있다. 옛 담당 main의 처리 기록으로 지워진 보낼 함 항목은 orphans ref 이력에만 남는다.
- 공유 시험이 중간에 실패하거나 abort되면 fixture 데몬이 남는다(2026-12-13 다른 세션이 남은 16개를 정리했다). #46으로 정리 중 이중 패닉은 고쳤다.
- Android 화면 통합 시험, Windows 동기화(미지원).

## 2026-12-13 Rust 데스크톱 3a 작업 공간·탭·분할

[구현 계획](../superpowers/plans/2026-12-13-krill-desktop-workspace-3a.md)대로 `feat/krill-desktop-workspace`에서 3a를 만들었다. 데몬 코드는 바꾸지 않았다.

- **`krill-client::layout`:** Flutter `layout_editor.dart`의 편집 함수(공간·탭·분할·닫기·이름·순서·비율)를 옮겼다. `STALE_REV`이면 다시 읽고 한 번 재적용하고, 두 번째 충돌은 "레이아웃 충돌"로 알린다. 결과가 같으면 RPC를 보내지 않는다. 새 셸은 `term.run_idempotent`(동작마다 `request_id` 하나)로 띄우고 `layout.terminal_set`으로 놓는다. 배치에 실패하면 레이아웃에 없는 그 터미널만 SIGHUP → `term.wait` → `rm`으로 치운다.
- **데스크톱:** 터미널 목록·레이아웃을 `Watch`로 받는다. 사이드바 공간 목록(첫 글자, 이름, 선택된 공간의 브랜치)과 새 공간 입력, 탭 줄(상태 점, 선택된 탭만 닫기, 끌어 옮기기, 더블클릭 이름 바꾸기), 칸 머리줄(오른쪽·아래 분할, 확대·복귀, 닫기), 분할선 끌기, 닫기 확인 창, 보이는 칸만 붙이기, 재연결 뒤 같은 `request_id`로 재시도를 갖췄다.

### 검사

- `scripts/check-rust.sh`: 아키텍처·주석 검사, `cargo fmt --check`, `clippy -D warnings`, `cargo doc`(경고 거부) 통과. `cargo test --workspace --exclude krill-desktop` 단계에서 멈췄다(1,481개 통과, 5개 제외). 실패한 것:
  - `krill-daemon` lib `lsp::instance::tests::oversized_write_fails_only_its_request`: "LSP fixture timed out"(8초 기한). 단독 재실행에서도 같은 이유로 실패했다.
  - `krill-daemon --test rpc`: `share_session::both_main_tips_are_sent_when_epoch_takeover_diverged`, `share_migrate::join_preserves_everything`, `share_session::curator::archived_secretary_revokes_handover_eligibility`, `share_session::curator::handover_moves_curation_and_old_curator_skips`가 실패했고, `share_migrate::join_commits_dirty_tree_first`가 소켓 읽기 `WouldBlock` 뒤 정리 중 패닉으로 시험 바이너리 전체를 중단(SIGABRT)시켰다.
- 하나씩 재실행(단일 스레드): 위 `share_*` 다섯 개는 다시 실패했다(`join_preserves_everything`은 또 SIGABRT). `share_migrate::master_branch_renamed_to_main_before_share`만 통과했다. `share_`를 뺀 rpc 재실행은 327개 통과, 6개 실패(`bots::wiki::show_with_host_branch_reads_host_worktree`, `bots::wiki::unknown_host_branch_rejected`, `bots::wiki::wiki_section_points_to_shared_and_own_host_index`, `host_ref::daemon_shutdown_waits_for_active_update_facts_write`, `host_ref::host_ref_commit_moves_only_own_ref`, `hosts::shared_hosts_list_uses_membership_and_curator`), 1개 제외다.
  - 실패한 시험은 모두 3a가 바꾸지 않은 데몬 코드에 있다. 부하 평균 40–60인 기계에서 돌렸다. 부하 때문인지 실제 결함인지는 가리지 못했다.
  - 중단된 시험 바이너리가 정리를 건너뛰어 `serve --build-id sync-fixture`·`migration-fixture`·`cli-test` 시험 데몬이 남는다.
- 스크립트가 멈춘 뒤 나머지 단계를 따로 돌렸다: `cargo build -p krill-daemon` 통과, `cargo test -p krill-desktop` 60개 통과(단위 53, 데몬 연동 7), `cargo test -p krill-client` 84개 통과, `cargo deny check` 통과(advisories·bans·licenses·sources).
- `cargo build --release -p krill-desktop`: 경고 없이 통과.

### 최종 검토 뒤 고친 것

브랜치 전체 검토에서 병합 전에 고칠 것 세 가지가 나와 고쳤다. 각 수정은 실패하는 시험을 먼저 확인했다.

- 탭을 닫을 때 "터미널 N개가 아직 종료 중입니다" 안내가 이웃 탭이 붙자마자 지워졌다. 안내 규칙을 `Banner`(`banner.rs`)로 모아, 붙이기 성공은 안내를 지우지 않는다.
- 재시도하지 않는 배치 실패(예: `request_conflict`, 저장소 오류) 뒤 띄운 셸이 어느 칸에도 없이 남았다. `SaveError::is_retryable()`을 두고, 재시도하지 않는 모든 실패에서 그 셸을 치운다(`open_terminal_discards_shell_after_request_conflict`).
- 탭 이름을 바꾸면 기존 이름 뒤에 글자가 붙었다. 입력 칸이 기존 이름을 전체 선택한 채 열리고, Cmd/Ctrl+A와 Cmd/Ctrl+Backspace를 받는다. 고유 제목이 없는 탭은 빈 칸으로 연다.
- main(`8e4d5356`)에 다시 올린 뒤: `cargo test -p krill-client` 86개, `cargo test -p krill-desktop` 68개 통과, clippy·fmt 통과.

### 앱 확인

격리 데몬(`KRILL_HOME`·`KRILL_SESSION`을 `/tmp` 아래로 지정)으로 디버그 앱을 띄우고 `orca computer`로 조작했다. 레이아웃은 작은 시험 클라이언트로 `layout.get`을 불러 대조했다.

| 항목 | 결과 |
| --- | --- |
| 새 공간 | 확인. 경로 입력 → "만들기"로 공간이 생기고 빈 상태가 "새 탭"으로 바뀐다 |
| 새 탭 | 확인. 빈 상태 버튼과 탭 줄 "+" 모두 셸을 띄워 탭을 만든다 |
| 오른쪽·아래 분할 | 확인. 새 칸이 오른쪽·아래에 생기고 비율은 0.5다 |
| 분할선 끌기 | 확인. 놓을 때 한 번 저장된다(리비전 +1, 비율 0.318) |
| 확대·복귀 | 확인. 레이아웃을 쓰지 않는다 |
| 탭 이름 바꾸기 | 확인. "빌드 탭"이 저장됐다. 합성 입력은 IME 조합이 아니라 완성 글자를 넣으므로 한글 조합 자체는 확인하지 못했다 |
| 탭 끌어 옮기기 | 데몬 레이아웃에서 순서가 바뀐 것은 확인. 화면 반영은 확인하지 못했다(아래) |
| 칸·탭 닫기 확인 창 | 확인하지 못했다 |
| 다른 클라이언트의 변경 | 시험 클라이언트로 공간 이름을 바꿔 데몬에 들어간 것까지만 확인. 화면 반영은 확인하지 못했다 |
| 데몬 종료 뒤 재연결 | 데몬을 PID로 종료하자 앱이 몇 초 안에 격리 데몬을 다시 띄웠고, 터미널 4개와 레이아웃이 그대로 남았다. 화면의 끊김 문구와 "다시 연결" 버튼은 확인하지 못했다 |

- 탭 끌기 직후 다른 앱 창이 앱 창을 완전히 덮었다. macOS가 가려진 창으로 보아 gpui가 새로 그리지 않았고, 이후 화면 캡처가 그대로였다. 20분 넘게 기다렸지만 창이 드러나지 않았다. 사용자 화면을 빼앗는 앞으로 가져오기는 쓰지 않았다.
- 앱을 바이너리로 직접 띄우면 창이 앞으로 나온다. 다음 확인에서는 이 점을 감안한다.

### 남은 것

- 앱 화면 확인: 탭 끌기 뒤 화면, 닫기 확인 창, 다른 클라이언트 변경의 즉시 반영, 끊김 문구와 "다시 연결".
- 실제 키보드로 한글 조합 확인(탭 이름 입력, 앱 시작 직후 터미널).
- 원격 Windows 호스트 셸: 3a는 원격에 `/bin/sh -l`을 쓴다. Windows 원격 호스트를 어떻게 다룰지는 3a 밖의 열린 항목이고, 코디네이터를 거쳐 사용자 결정을 기다린다.
- 위 데몬 시험 실패 12개와 남은 시험 데몬 정리.
- 작은 후속: 탭 줄과 공간 목록에 스크롤이 없다. 한 줄 입력 필드에 마우스로 커서 놓기와 Delete 키가 없다. 다른 동작이 도는 동안 누른 동작은 안내 없이 버려진다.
- 3b(스크롤백·선택·복사·붙여넣기·글자 크기), 3c(에이전트 구역·레일·명령 팔레트·이동·토스트·워크트리 전환), 3d(기계 전환·폰 크기 띠·끊김 표시·Windows 한글 IME·메모리 재측정).

## 2026-12-14 Rust 데스크톱 3b 터미널 기본기

[구현 계획](../superpowers/plans/2026-12-14-krill-desktop-terminal-3b.md)대로 `feat/krill-desktop-terminal-3b`에서 3b를 만들었다. 데몬 코드와 프로토콜은 바꾸지 않았고 새 의존성도 없다.

- **스크롤백(`grid.rs`):** 칸마다 `SCROLLBACK_LINES`줄을 남긴다. 맨 아래에 있을 때만 새 출력을 따라 내려가고, 위로 올라가 있으면 기록이 가득 찬 뒤에도 보던 줄을 지킨다. 크기가 바뀌면 맨 아래로 돌아간다.
- **선택(`grid/selection.rs`):** 끌기는 칸 단위, 더블클릭은 단어(영숫자·한글과 `-_./~:@%+#=?&`), 세 번 클릭은 줄 단위다. 넓은 글자는 한 번만 복사하고, 이어 붙인 줄은 줄바꿈 없이 잇는다.
- **복사·붙여넣기(`clipboard.rs`):** macOS는 Cmd+C·Cmd+V, Windows는 Ctrl+Shift+C·Ctrl+Insert·Ctrl+Shift+V·Shift+Insert다. Windows Ctrl+C는 터미널로 간다. 붙여넣는 글의 줄바꿈은 `\r`로 바꾸고, 글 안의 bracketed paste 표지는 지운 뒤 프로그램이 원하면 감싼다.
- **휠(`wheel.rs`):** 마우스 보고 모드면 마우스 보고(SGR 1006 또는 기본 인코딩)로, 대체 화면이면 위·아래 화살표로, 그 밖에는 스크롤백으로 보낸다.
- **글자 크기(`font_size.rs`):** Cmd/Ctrl + `=`·`+`는 키우기, `-`는 줄이기, `0`은 되돌리기다. 기본 13, 8–32, 한 번에 1씩이다. 앱 전체에 적용하고 저장하지 않는다.

### 검사

- 검사: 최종 수정(f87684b9) 뒤 `scripts/check-rust.sh` 통과(워크스페이스 시험 2,005개 통과·0 실패·7 무시, 그중 `krill-desktop` 단위 124개·데몬 9개). `cargo build --release --locked` 통과.
- 측정 뒤 상한 변경 커밋에서 `cargo test -p krill-desktop` 124개 통과(단위 115, 데몬 연동 9), `cargo clippy -p krill-desktop --all-targets -D warnings`·`cargo fmt --check` 통과, `cargo build --release -p krill-desktop` 경고 없이 통과.

### 메모리 측정과 스크롤백 상한

격리 데몬(`KRILL_HOME`·`KRILL_SESSION`과 위키·호스트·봇 폴더를 `/tmp` 아래로 지정)과 Release 앱으로 쟀다. 창 1100×720에서 탭 하나를 4분할했고 칸 하나는 약 54열·15행이다. 각 칸에서 `yes "$(printf '%0.s가나다라마' {1..40})" | head -n 12000`(한 줄 400열, 칸에서 약 8행으로 접힘)을 돌려 상한보다 많은 행을 쌓았다. 값은 `footprint`의 `phys_footprint`이고, 출력 전후에 3번씩 재 세 번 모두 같았다.

| 상한 | 출력 전 | 출력 뒤 | 증가 | 판정 |
| --- | --- | --- | --- | --- |
| 10,000줄 | 93 MB | 162 MB | 69 MB | 64 MB 초과 → 5,000으로 낮춤 |
| 5,000줄(1회) | 70 MB | 132 MB | 62 MB | 통과 |
| 5,000줄(2회) | 66 MB | 127 MB | 61 MB | 통과 |

- **정한 상한: 5,000줄**(`perf(desktop)` 커밋). 3,000줄로는 내리지 않았다.
- 10,000줄 측정의 출력 전 값은 같은 앱에서 셸 4개를 띄운 직후 79 MB였다가, 합성 입력과 화면 캡처 뒤 93 MB로 올라 그 값을 썼다. 79 MB를 기준으로 하면 증가는 83 MB다.
- 5,000줄 2회의 종류별 증가: `Malloc Small` 14 → 50 MB(+36 MB), `IOSurface` 37 → 62 MB(+25 MB). 스크롤백 몫은 `Malloc Small` 쪽으로, 계산값(5,000행 × 54열 × 32 B × 4칸 ≈ 35 MB)과 맞는다. `IOSurface`는 빠르게 다시 그리는 동안 늘어난 그리기 버퍼다.
- 증가분은 칸 열 수에 비례한다. 칸이 넓을수록(예: 160열) 같은 상한에서 더 많이 쓴다.
- 화면 캡처 직후 한 번은 순간 값이 180–249 MB로 튀었다가 몇 초 안에 돌아왔다. 측정값에서는 뺐다.

### 앱 확인

같은 격리 환경에서 Release 앱을 띄우고 `orca computer`로 조작했다. 칸 안 글은 화면 캡처로, 셸 입력은 격리 데몬에 붙는 `krill send`로 넣었다. 복사는 사용자의 실제 시스템 클립보드에 썼다(시험 문자열만 넣었다).

| 항목 | 결과 |
| --- | --- |
| 1. 휠 스크롤 | 통과. 위로 굴리면 지난 줄(`seq` 2975–2989)이, 아래로 굴리면 맨 아래가 보인다. 합성 휠 이벤트로만 확인했고 트랙패드의 픽셀 단위 스크롤은 확인하지 못했다 |
| 2. 출력 중 위에 머무르기 | 통과. 기록이 차기 전(3,000줄)과 상한을 넘긴 뒤(8,000줄) 모두, 위로 올린 채 새 줄을 흘려도 보던 줄이 그대로였다 |
| 3. 끌기·더블클릭·세 번 클릭 | 통과. 끌기는 `stream90`–`stream92` 세 줄, 더블클릭은 `beta-gamma/delta.txt`와 `한글단어`, 세 번 클릭은 줄 전체가 복사됐다 |
| 4. 다른 칸에 붙여넣기 | 통과. 복사한 세 줄이 다른 칸의 zsh 입력 줄에 들어갔다 |
| 5. 여러 줄 bracketed paste | 통과. zsh가 붙여넣은 세 줄을 강조한 채 실행하지 않았다 |
| 6. `vim`에서 휠 | 통과. `mouse=`(마우스 꺼짐)에서는 커서가 화살표처럼 움직였고, `mouse=a`에서는 vim 화면이 1–14에서 37–50으로 넘어갔다가 위로 굴리자 돌아왔다. 셸 스크롤백은 움직이지 않았다 |
| 7. 글자 크기 | 통과. 13 → 15에서 `stty size`가 15×54 → 14×47, 12에서 17×59, 되돌리기로 15×54가 됐다. 네 칸 모두 바뀌었다. `+`(Shift+`=`)와 Windows Ctrl 키는 확인하지 못했다 |

- 탭 닫기 확인 창(3a에서 남은 항목)도 이번에 확인했다. "닫기"를 누르면 그 탭의 터미널 4개가 데몬 목록에서 빠진다.
- 앱을 바이너리로 띄우면 창이 앞으로 나온다. 닫기 확인 창의 버튼 누름도 앞쪽 입력으로 처리됐다.

### 최종 검토 뒤 수정

- **기록이 찬 칸의 선택(I1):** 선택 줄 번호를 터미널 시작부터 센 절대 줄로 바꿨다. 버려진 줄 수는 vt100 0.18.1의 `Callbacks::on_scroll`로 센다(주 화면 줄만). 그래서 기록이 찬 칸에서 새 출력이나 화면만 바뀌는 출력(스피너·상태 줄)이 와도 선택이 같은 글에 남는다. `feed`의 화면 스냅샷 비교(`contents_formatted` 두 번)와 `Feed.trimmed` 알림을 지웠다.
- **대체 화면 전환(M1):** `TermGrid::generation`이 reset과 주·대체 화면 전환 때 바뀐다. 보기는 선택을 만들 때의 값을 기억하고, 값이 다르면 그리기·복사·끌기에서 선택을 쓰지 않고 지운다. 읽는 스레드와 경쟁하지 않는다.
- **같은 크기 resize(M4):** `resize`가 offset을 0으로 둔 뒤 vt100 보기 위치도 맞춘다.

### 남은 제약

- 다시 붙이면 지난 출력이 데몬이 보관한 마지막 1 MiB까지만 돌아온다. 그보다 앞의 출력은 다시 붙인 뒤 볼 수 없다.
- 마우스 클릭 보고는 없다. 휠만 프로그램에 보낸다.
- 선택한 줄이 기록 맨 위에서 밀려나면 선택이 남은 줄로 줄어들고, 전부 밀려나면 풀린다.
- 마우스 인코딩 Utf8(1005)는 기본 인코딩 바이트로 보낸다. 좌표 95 이상에서 틀릴 수 있다.
- 휠 방향 부호는 Windows에서 확인하지 못했다.

### 확인 중 본 것

- 세 번 클릭으로 고른 줄의 강조가 `vim`으로 대체 화면에 들어간 뒤에도 같은 행에 남았다. 복사 결과에는 영향을 주지 않았지만 화면이 어긋나 보인다. (최종 검토 뒤 수정: 주·대체 화면이 바뀌면 선택을 지운다.)
- `orca computer type-text`로 터미널 칸에 넣은 글이 `aaa…`로 바뀌어 들어갔다. 같은 방식으로 앱의 한 줄 입력 칸에는 경로가 바르게 들어갔다. 최종 검토에서 원인을 찾았다. gpui-pre-macos 0.3.14가 `key`와 `key_char`를 모두 keyCode로 만들고, 합성 이벤트는 keyCode 0(=a)을 싣기 때문이다. 한 줄 입력 칸은 IME 경로로 실제 문자열을 받아 정상이었다. 3b 이전부터 있던 동작이고 실제 키보드에서는 keyCode가 맞다. 다만 Caps Lock을 켠 상태에서는 소문자가 나갈 수 있어(코드로만 판단) 후속으로 확인한다.

## 2026-12-13 Rust 데스크톱 한글 간격과 제목 표시줄

사용자가 Rust 데스크톱(`krill-desktop`)을 직접 쓰며 고칠 점을 하나씩 정하기로 했다. 첫 두 가지를 고쳤다.

- **한글 간격:** Menlo에 한글이 없어 대체 글꼴의 음절이 두 칸보다 좁게 그려졌고, "김진성"이 "김 진 성"처럼 벌어져 보였다. 넓은 글자는 두 칸을 채우도록 최대 1.3배까지 키우고, 남는 틈은 양쪽에 나눠 가운데에 둔다(`metrics::wide_scale`, `metrics::centered`). 조합 중 글자도 같은 방식으로 그린다.
- **제목 표시줄:** 어두운 앱 위에 흰 시스템 제목 표시줄이 보였다. macOS에서는 제목 표시줄을 투명하게 하고 사이드바 색의 40px 바를 그린다. 끌면 창을 옮기고 두 번 누르면 확대한다. Windows는 시스템 제목 표시줄을 유지한다.

### 검증

- 격리 데몬(`KRILL_HOME`·`KRILL_SESSION` 지정)으로 Release 앱을 띄워 창을 캡처했다. 한글이 붙어 보이고 제목 표시줄이 어둡게 바뀐 것을 확인했다. 바를 끌어 창을 옮기는 동작은 실제로 해 보지 않았다.
- 격리 환경에서 `scripts/check-rust.sh` 통과(Rust 시험 1,865개 통과, 6개 제외). `krill-desktop` 단위 시험 32개에 새 시험 3개가 들어 있다.

### 남은 것

- Flutter 앱의 디자인 기준(`app/lib/theme/tokens.dart`: JetBrains Mono·Geist·Pretendard, 색, 268px 사이드바, 30px 행)을 Rust 데스크톱으로 옮긴다. 사용자 결정(2026-12-13): 3a가 main에 들어간 뒤 한다.

## 2026-12-13 성숙도 3단계 나머지

[계획](maturity/plan.md) 3단계의 남은 항목을 했다. 사용자 결정(2026-12-13)으로 Windows computer use는 지원하지 않는 상태를 유지하고, 내장 브라우저 탭 수명주기는 Rust 데스크톱 요구사항으로 넘겼다. 대신 에이전트 보고서 8절의 macOS 권한 확인 항목을 더했다. 묶음마다 실패를 먼저 재현하는 시험을 쓰고 고쳤다.

| 묶음 | 내용 |
| --- | --- |
| 3D 사용량 관측 | `usage.limits` 공급자마다 선택 필드 `source`(`claude_hook`·`codex_local_log`, 확인되면 런타임·계정)와 `failure`를 더했다. `observed_ms`는 그 출처의 마지막 성공 시각이다. 같은 출처의 마지막 성공값은 구간이 만료될 때까지 보존하고, 계정·런타임이 바뀌면 버린다. 통계 로그 탐색은 요청이 시작한 작업 스레드가 하고 첫 조회는 기다리지 않는다 |
| 3E 잠자기 방지 | 표시 상태가 같아도 새 `Working` 보고마다 유효 기간을 갱신한다. 재시작 때 복원·재생한 상태는 갱신으로 치지 않는다. 잠자기 방지 실행이 실패하면 기존 제어 스레드가 5초부터 5분까지 간격을 늘려 재시도한다 |
| 3F 포어그라운드 그룹 종료 | Unix에서 터미널을 닫거나 종료 신호를 보낼 때 PTY의 포어그라운드 그룹을 확인하고, 같은 세션 소속일 때만 신호를 보낸 뒤 유예 후 남으면 SIGKILL로 끝낸다. 셸 자체에 보내는 기존 신호는 그대로다 |
| 3G macOS 권한 확인 | `permissionStatus`를 동시에 부르면 진행 중인 확인을 공유하고, 실제 helper 실행은 최소 5초 간격, 허용 결과는 3초 재사용, 5초 기한을 넘기면 그 helper만 종료한다 |
| 데스크톱 시험 | `spawn_then_list_shows_running_shell`이 가끔 시간 초과로 실패했다. 시작을 마친 대화형 셸은 기본 종료 신호 SIGTERM을 무시하므로 시험이 SIGKILL을 보내게 고쳤다(Rust 데스크톱 세션, 제품 코드 변경 없음) |

### 검증

- 통합(PR #24, `4fa59f9e`): `scripts/check-rust.sh` 통과(Rust 1,666개 통과, 6개 제외), 릴리스 빌드, Windows 대상 교차 clippy, 생성 바인딩 차이 없음, `flutter analyze`, Flutter 537개, re_editor 93개 통과. PR CI 19개 통과.
- 3F는 Windows에서 `Pty`에 `Drop`이 없어 `drop(pty.take())`가 lint에 걸렸다. 통합 때 `*pty = None;`으로 고쳤다.
- 새 `unsafe`는 한 곳이다. `crates/krill-core/src/platform/unix.rs`의 `member_in_session`이 macOS `proc_listpgrppids`로 그룹 구성원을 읽어 세션 소속을 확인한다(`// SAFETY:` 주석 있음).

### 메모리

- 3D: 쉬는 데몬 RSS 13,536→13,296 KiB(차이 없음). 한도 보고·조회 64회 뒤 중앙값 +560 KiB(디버그 빌드, Codex 로그 읽기 버퍼를 할당기가 붙잡은 것으로 본다(추정)). 공급자마다 최신 요약 하나만 둔다.
- 3E: macOS 런타임 상태 384→416 B. 3F: holder `Process` 48→64 B. 3G: 증가 없음. 새 상주 스레드·프로세스는 없다.

### 남은 것

- 기본 종료 신호(SIGTERM)는 시작을 마친 대화형 셸을 끝내지 못한다. `krill kill`의 기본 신호를 바꿀지는 정하지 않았다.
- 4단계 공유 위키 구현 계획(PR #19)의 열린 질문 세 가지를 사용자에게 물었다.

## 2026-12-12 성숙도 2단계 데몬·엔진과 3단계 모바일

[계획](maturity/plan.md)의 2단계는 사용자 결정대로 데몬·엔진 항목만 하고 화면 항목은 Rust 데스크톱 요구사항으로 넘겼다. 3단계는 모바일 항목(권고 7–9)만 먼저 했다. iOS 푸시는 Developer 계정 이후로 미뤘다. 묶음마다 실패를 먼저 재현하는 시험을 쓰고 고쳤다.

| 묶음 | 내용 |
| --- | --- |
| 2A 감시·목록 | `fs.watch`(활성 루트·펼친 경로만, 100 ms 묶음, overflow 시 다시 읽기), `git.watch_status`(작업 트리·index·HEAD·refs, 변경이 멎은 뒤 한 번 더, `index.lock` 대기), `fs.list` 다음 페이지 커서와 점 파일·gitignore·감시 제외 필터 |
| 2B 검색·파일 판별 | `search.files` 검색어 상위 후보(기본 32, 최대 128)와 completed·empty·truncated 구분, 최근 경로 확인, 같은 연결의 이전 요청 취소. `search.text` 종료 상태(completed·timed_out·result_cap·failed·cancelled)와 건너뛴 이유별 건수, 15초 예산. 열기에서 크기·한도와 바이너리·대형 전환 상태 |
| 3A 푸시 | `push.view`로 폰이 보는 화면을 알리고 같은 화면일 때만 푸시 생략. 게이트웨이 도달 불가·5xx는 2초 뒤 한 번 재시도, 수락된 뒤에만 중복 억제 시각 기록 |
| 3B 채팅 이력 | `chat.history` 이전 페이지(커서, 기본 약 1 MiB). 모바일은 위로 넘기면 읽는 위치를 유지하며 이전 페이지를 붙인다(최대 800행·4 MiB). `chat.reply`의 `confirm`으로 holder 쓰기 영수증을 받아야 전송 대기열에서 지운다 |
| 3C 모바일 연결 | 페어링 주소를 tailnet·LAN·기타 순 최대 8개, 내부 브리지·VPN 제외. 후보 전체에 접속 기한 하나, 마지막 성공 주소 우선. `krill-client` Watch에 1·2·5·15·30·60초 재시도와 대기 상태, 전면 복귀·네트워크 변경 시 즉시 재시도 |
| 브리지 holder 정리 | `krill-bridge` 시험이 `kill` 직후 데몬을 꺼 holder가 남던 경합을 시험 픽스처에서 고침(남는 holder 2→0). 제품 코드 변경 없음 |

### 검증

- 3단계 통합(PR #13, `80d63383`): `scripts/check-rust.sh` 통과(Rust 1,594개), 릴리스 빌드, 생성 바인딩 차이 없음, Flutter 537개, re_editor 93개 통과. PR CI 19개 통과.
- 2단계 통합(PR #17, `5f57da01`, `krill-desktop` 병합 뒤): `scripts/check-rust.sh` 통과(Rust 1,647개), 릴리스 빌드, 생성 바인딩 차이 없음, `flutter analyze`, Flutter 537개, re_editor 93개 통과. PR CI 19개 통과.
- 2B는 macOS에서만 보이던 `DeferredReply` 재내보내기 때문에 Windows 빌드가 깨져 통합 때 고쳤다(Windows 대상 교차 clippy로 확인).
- 3C는 main에 먼저 들어온 MachineWatch와 겹쳐 재시도 정책을 Dart에서 `krill-client` Watch로 옮겨 다시 만들었다.
- Android 에뮬레이터(`krill-api36`)에서 열람 상태 보고, 대체 주소 접속·재시도 대기·전면 복귀·Wi-Fi 변경 뒤 재연결을, iOS 시뮬레이터에서 채팅 화면 시험 14개를 확인했다. 실기 미확인: FCM 실제 수신, 실제 폰의 재연결과 메모리.
- 새 `unsafe`는 없다.

### 메모리

- 2A: Files 루트 1개 감시 시 데몬 RSS +320 KiB(감시 스레드 1개, 해제하면 종료), Git 작업 트리 1개 +1.2 MiB. 감시 수에 상한이 있다.
- 2B: 열린 문서 메타데이터 +24 B/문서, 빠른 열기 힙 최대 128개. 상주 스레드·인덱스 없음.
- 3A: 연결당 상태 108→126 B. 3C: 앱이 전면일 때만 네트워크 감시(macOS 단독 측정 +352 KiB).
- 3B: 모바일 채팅 화면이 800행을 보관하면 Flutter 프로세스 RSS가 200행보다 약 25 MB 크다(3.2 KB 메시지 기준, 화면이 열린 동안만).

### 남은 것

- 2단계 API 계약은 Rust 데스크톱 세션에 넘겼다. Flutter 데스크톱에는 새 화면을 만들지 않았다.
- 폰 앱을 새로 설치해야 푸시 열람 보고, 채팅 이전 이력, 새 재시도 정책이 적용된다.

## 2026-12-12 Rust 데스크톱 골격(gpui, 전환 2단계)

[구현 계획](../superpowers/plans/2026-12-12-krill-desktop-skeleton.md)대로 `feat/krill-desktop`에서 `krill-desktop` 크레이트를 만들었다. gpui(`gpui-pre` 0.3.14)로 그리고, 데몬과는 `krill-client`로만 이야기한다.

- 창, 사이드바(터미널 목록·상태 점·새 터미널), 터미널 한 개(색, 커서, 넓은 글자, 크기 변경, 키 입력, 한글 조합)를 갖췄다.
- 출력은 읽기 스레드가 vt100 격자에 넣고 채널로 알릴 때만 다시 그린다. 유휴 상태에서 30초 동안 CPU 0.02초를 썼다.
- 출력 유실로 데몬이 재생을 다시 보내면 화면을 비우고 다시 그린다. 터미널이 끝나면 종료 문구를 보이고 입력을 막는다.
- 데몬에 연결하지 못하면 원인 문구와 "다시 연결" 버튼을 보인다.
- gpui가 `serde_json`의 `preserve_order`를 켜므로 `scripts/check-rust.sh`는 `krill-desktop` 시험을 따로 돌린다. 데몬·CLI 시험은 배포 빌드(`-p krill -p krill-daemon`)와 같은 feature 조합으로 돈다.

### 메모리 관문

격리 데몬에 셸 10개를 띄우고 각 앱을 60초 둔 뒤 `footprint`로 쟀다(Release 빌드).

| 앱 | 화면 | phys_footprint | 최고치 |
| --- | --- | --- | --- |
| Rust(`krill-desktop`) | 사이드바 10개, 터미널 1개 표시 | 54 MB | 165 MB |
| Flutter(`Krill.app`) | space가 없어 터미널 0개 표시 | 108 MB | 381 MB |

조건이 같지는 않다. Flutter판은 space가 없어 터미널을 보이지 않았는데도 Rust판의 두 배였다. 관문(Rust판이 더 크면 멈춤)은 통과로 판정했다. 03 시나리오의 4분할은 분할이 3단계 기능이라 3단계에서 같은 조건으로 다시 잰다.

### 검증

- `CARGO_BUILD_JOBS=6 RUST_TEST_THREADS=1 scripts/check-rust.sh` 통과: Rust 시험 1,573개 통과, 실패 0개, 기본 제외 6개(`krill-desktop` 단위 29개, 데몬 연동 2개 포함).
- 격리 데몬으로 앱을 띄워 확인: `ls -G` 색, 한글 확정 입력, 창 크기 변경 뒤 `tput cols` 139→88, vim 입력·Esc·화살표(application cursor), Ctrl-C, `exit` 뒤 종료 문구, 새 터미널·전환·재생, 종료 시 상태 점 변화, 데몬 없음 오류 화면.
- 한글 조합: 두 번째 시도에서 "안녕"이 정상 조합되고 조합 중 Backspace가 자모만 지웠다. 앱을 띄운 직후 첫 시도에서는 자모가 따로 확정됐다. 합성 키 이벤트 때문인지 실제 문제인지 실제 키보드로 확인해야 한다.
- 클릭은 `orca computer`로 확인했다. `CGEvent.postToPid` 클릭은 gpui에 닿지 않았다.

### 남은 일

- 실제 키보드로 앱 시작 직후 한글 조합 확인.
- Windows 한글 IME 확인(3단계).
- 3단계: 분할, 탭, 워크트리 전환, 에이전트 상태 표시, 4분할 메모리 재측정.
- 터미널 목록 갱신은 2초마다 UI 스레드에서 `ls`를 부른다. 느려지면 백그라운드로 옮긴다.
- 연결·터미널 붙이기·새 터미널은 아직 UI 스레드에서 동기로 부른다. 3단계에서 작업 공간과 함께 비동기로 바꾼다.

### 최종 리뷰 반영

- 키 입력은 `input::Writer`가 큐로 받아 별도 스레드에서 데몬에 보낸다. 키마다 UI 스레드가 데몬 응답을 기다리지 않는다.
- 터미널 목록 조회가 실패하면 연결을 버리고 "다시 연결" 화면을 보인다. 격리 데몬을 종료한 뒤 버튼을 눌러 같은 셸에 다시 붙고 입력이 전달되는 것을 확인했다.
- `scripts/check-rust.sh`는 `krill-desktop` 시험 전에 `krill-daemon`을 빌드한다.
- 반영 뒤 `scripts/check-rust.sh` 통과: Rust 시험 1,574개 통과, 실패 0개, 기본 제외 6개. PR #9 검사 19개 통과.

## 2026-12-12 브리지 통합 테스트의 holder 정리

- 터미널을 여는 두 브리지 테스트에서 `kill` RPC가 신호를 전달하자마자 픽스처가 데몬을 종료하고 임시 세션을 지웠다. 데몬이 `Exited`를 받고 `Release`를 보내기 전에 연결이 끊기면, holder는 다음 데몬이 인수할 수 있도록 종료된 터미널의 상태를 보존한다.
- 픽스처는 테스트 자식 프로세스가 끝나면 격리 세션의 holder에 직접 접속해 터미널을 해제하고 소켓이 제거될 때까지 기다린다. `cargo test -p krill-bridge`의 테스트 37개가 통과했다. 워크트리에서 실행한 holder는 수정 전에는 테스트 전후 0개에서 2개로 늘었고, 수정 후에는 전후 모두 0개였다.
- `RUST_TEST_THREADS=2 CARGO_BUILD_JOBS=4 scripts/check-rust.sh`에서 테스트 1,582개가 통과했고 6개가 제외됐다. 전체 검사 뒤에도 이 워크트리에서 실행한 브리지 holder는 남지 않았다.

## 2026-12-12 기기 연결 상태 Rust 이전(MachineWatch)

브랜치 `feat/mobile-machine-watch`(`main` `724f7266`에서 분기)에서 Dart `MachineState`가 맡던 기기 연결 상태 기계를 Rust로 옮겼다. [설계](../superpowers/specs/2026-12-11-krill-machine-watch-design.md)

- `krill-client::watch`에 입출력 없는 상태 `WatchState`와 구동기 `Watch`를 두었다. 연결·재연결, 이벤트 처리(`snapshot`·`missed`·`status` seq·`layout` rev), `ls`·`layout.get` 묶음 갱신, 상태 변경 시각을 Rust가 처리한다. 기기 하나당 이벤트 스레드와 처리 스레드 두 개를 쓴다.
- `krill-bridge::api::watch`가 `MachineWatch`와 `WatchUpdate`(스냅샷·원본 이벤트·재연결됨) 스트림을 Flutter에 노출한다. 닫기는 UI 스레드를 막지 않는다.
- Dart `MachineState`는 공개 API를 유지하는 어댑터가 됐다. 모바일 `Fleet`(재연결 30초)과 Flutter 데스크톱(1초)이 같은 구현을 쓴다.
- 병합 전 리뷰를 반영했다. Dart 어댑터는 `Reconnected`를 받으면 표시만 해 두고, 다음 live 상태와 세션을 반영한 뒤 재연결 알림을 보내고 그다음에 새 Inbox 배지를 붙인다(재연결 직후 편집기·SCM 호출이 `-32004`로 실패하던 문제). 실패한 `ls` 재시도는 터미널 이벤트나 `refresh` 요청이 있을 때만 다시 연다. 진행 중인 `ls`가 실패하면 그사이 들어온 `refresh`도 그 오류를 받는지, 끊긴 연결의 줄이 버려지는지를 가짜 데몬 테스트로 확인한다.
- `Watch` 구동기와 브리지 통합 테스트는 unix 전용(`#[cfg(unix)]`)이다. Windows(데스크톱 원격 모드)는 실제 앱에서 확인하지 않았다(미확인).

### 검사

- `RUST_TEST_THREADS=2 CARGO_BUILD_JOBS=4 scripts/check-rust.sh`가 통과했다. Rust 테스트 1,538개 통과, 실패 0개, 기존 제외 6개다. `cargo deny`의 경고 9건(중복 버전 8건, `allo-isolate` 라이선스 선언 누락 1건)은 기존 경고다. 앞선 `RUST_TEST_THREADS=4` 실행에서는 1,536개가 통과하고 `agents::agent_run_passes_settings_and_env`(데몬 응답 시간 초과)와 `run_after_holder_empty_exit_uses_new_holder`(`Disconnected`)가 실패했다. 두 테스트는 단독으로 세 번씩 다시 돌렸을 때 모두 통과했다.
- `cargo build --release --locked`는 경고 없이 통과했다.
- `flutter analyze`는 문제 0건, 릴리스 Rust 브리지(`KRILL_BRIDGE_DYLIB`)를 쓴 `flutter test`는 529개가 통과했다.

### 동작 확인

에뮬레이터·시뮬레이터와 이 맥북의 격리 데몬(`KRILL_HOME`과 `KRILL_SESSION`을 `/tmp` 아래로 지정)으로 확인했다. 데몬은 `127.0.0.1`에서만 원격 연결을 받고, Android는 `adb reverse`로 연결했다. 터미널 10개는 `agent = claude`와 이름을 붙인 셸로 만들었다. 실기는 미확인이다.

| 항목 | 결과 |
| --- | --- |
| Android 세션 목록 | Android 16(API 36) `krill-api36`에서 Release APK를 ‘주소 붙여넣기’로 페어링했다. M1에 ‘대기 10개’와 세션 10개가 표시됐다. |
| Android 데몬 재시작 | 데몬을 멈추자 연결 줄에 ‘오프라인’과 재연결 버튼이 나타났다. 데몬을 다시 띄운 뒤 버튼을 누르지 않아도 24초 만에 연결 줄이 사라지고 live로 돌아왔다(재시도 간격 30초). 재연결 버튼을 누른 시험에서는 2초 안에 돌아왔다. |
| Android 백그라운드 복귀 | 홈으로 보내자 데몬의 원격 연결 수가 1에서 0이 됐고 앱의 `krill-watch`·`krill-watch-eve`·원격 연결 스레드가 모두 사라졌다. 앱으로 돌아오자 연결 1개와 네 스레드가 다시 생겼다. |
| Android 터미널 열기 | 세션 → 터미널로 전환에서 폰 크기(50×31)로 붙었다. 앱에서 입력한 `echo MW_TERM_$((6*7))`의 결과 `MW_TERM_42`를 데몬의 `term.read`로 확인했다. |
| macOS 세션 목록·레이아웃 | 릴리스 앱의 사이드바에 세션 10개가 표시됐다. 데몬에서 터미널 생성·종료와 space 이름 변경(`layout.set`)을 일으키자 앱이 `ls` 6회와 `layout.get` 1회로 반영했다. 사이드바로 다른 탭을 열면 그 터미널 하나만 붙었고, 오른쪽 분할은 새 터미널 하나만 붙였다. |
| macOS 다시 붙지 않음 | 앱과 데몬 사이에 메서드 이름만 기록하는 소켓 중계를 두고 `attach` 호출을 셌다. 위 이벤트와 레이아웃 변경 동안 이미 붙은 터미널의 `attach`는 0건이었다. |
| macOS 데몬 재시작 | 데몬을 멈추자 상태 표시줄 경고와 페인의 ‘재연결 중…’이 나타났다. 1초 간격으로 다시 시도해 데몬이 뜬 직후 연결됐다. 보이는 페인 둘이 `resume`과 함께 한 번씩 다시 붙었고, 이후 이벤트에서는 다시 붙지 않았다. |

### 메모리

모든 값은 `main`(`724f7266`) 빌드와 이 브랜치 빌드를 번갈아 실행해 쟀다. 페어링한 기기 1대, 터미널 10개, 세션 목록 화면, 실행 60초 뒤 유휴 상태다.

| 플랫폼 | 지표 | `main` 5회(중앙값) | 브랜치 5회(중앙값) | 차이 |
| --- | --- | --- | --- | --- |
| Android Release APK | TOTAL PSS KiB | 90,898 · 89,150 · 90,415 · 90,970 · 91,001 (90,898) | 89,763 · 89,654 · 91,482 · 90,155 · 91,476 (90,155) | −743 KiB(−0.73 MiB) |
| iOS 시뮬레이터 Debug | footprint MiB | 193.16 · 203.85 · 192.52 · 192.94 · 194.72 (193.16) | 193.42 · 192.27 · 187.99 · 188.55 · 196.25 (192.27) | −0.89 MiB |

Android는 합격선(중앙값 증가 +5 MiB 이하)을 통과했다. `adb shell dumpsys meminfo dev.krill.app`의 TOTAL PSS를 읽었고 에뮬레이터는 `-gpu swiftshader_indirect`로 띄웠다. 두 APK는 같은 디버그 키로 서명해 앱 데이터를 유지한 채 바꿔 설치했다. iOS 27.2 시뮬레이터 `KrillMobileAcceptance`는 Debug 빌드만 가능해서 기록만 한다. 페어링 정보는 제품 브리지로 등록한 뒤 앱 데이터 디렉터리에 복사했다.

macOS 데스크톱은 `app/tool/measure.py`(터미널 10개, 4개 분할 표시)로 번갈아 3회 쟀다. GUI footprint는 `main` 151.49·157.00·135.08 MiB(중앙값 151.49), 브랜치 151.19·160.41·147.02 MiB(중앙값 151.19)로 차이는 −0.30 MiB였다. 기록만 한다.

### 참고

- 이 맥북의 기본 JDK 17로는 Release APK의 `lintVitalAnalyzeRelease`가 `List.removeLast()` 오류로 실패했다. `JAVA_HOME`을 JDK 21로 지정해 두 빌드를 만들었다.
- 생성 코드는 병합 전 리뷰에서 다시 만들어 커밋했다.

### main 병합

`main`(`25e1994c`, 엔진 분리·Rust 1.100.1)을 병합했다. frb 생성 파일 충돌은 1.100.1로 다시 생성해 풀었다.

- fmt·clippy·doc 통과. `cargo test --workspace`는 1,572개 통과, 실패 3개(`krill` CLI `events_reconnect_after_daemon_restart`·`kill_defaults_to_hangup`, 데몬 `layout::terminal_close_retries_unconfirmed_exit_across_daemon_restart`)였다. 부하 평균 100 이상에서 돌았고, 세 시험은 단독으로 세 번씩 모두 통과했다. 이 브랜치가 고치지 않은 크레이트다. `cargo deny` 통과.
- `cargo build --release --locked` 경고 0건.
- `flutter analyze` 문제 0건. `flutter test`는 529개 통과, 10개 건너뜀, 실패 1개(`line_diff_test.dart`의 200 ms 한도 시험이 동시 빌드 중 280 ms). 단독으로 세 번 통과했다.
- `krill-bridge` 통합 테스트(`tests/bridge.rs`의 `/tmp/kbr-*` 픽스처)가 끝난 뒤 holder 프로세스가 남는 경우가 있었다. 이번 실행에서 남은 세 개를 종료했다. 이 브랜치에서 바꾸지 않은 기존 테스트다.

## 2026-12-12 엔진 크레이트 분리와 툴체인 1.100.1(Rust 데스크톱 전환 1단계)

[Rust 데스크톱 전환 설계](../superpowers/specs/2026-12-11-krill-rust-desktop-design.md)의 1단계를 `feat/rust-desktop-2` 브랜치에서 진행했다. 최신 main(성숙도 1A 포함) 위에서 분리를 다시 만들었다. 동작은 바꾸지 않았다. [구현 계획](../superpowers/plans/2026-12-11-krill-core-split.md)

- `krill-core`를 세 크레이트로 나눴다. `krill-core`(공통: 저장소, 플랫폼, 상태 보고, 원격 접속), `krill-ide`(편집기, LSP, git, 워크트리, 검색, 터미널 화면·holder·`terminal_archive`), `krill-ai`(에이전트 CLI, 봇, orchestration, 대화 기록, 사용량, 위키).
- 계층 `ide`와 `ai`를 추가했다. core ← ide ← ai ← daemon 방향으로만 쓸 수 있다.
- 경계를 넘던 참조를 정리했다. 변경 타입은 `krill_ide::git::change`로, 명령 실행기와 `login_path`는 `krill_core::platform`으로 옮겼다.
- 크레이트 밖에서 쓰게 된 플랫폼 항목과 `worktree::setup::read_config`를 공개하고 문서 주석을 달았다.
- 툴체인을 1.96.1에서 1.100.1로 올렸다. gpui(`gpui-pre` 0.3.14)가 1.96.1에서 빌드되지 않기 때문이다. 새 lint에 맞춰 `assert!(x.is_empty())`를 `assert_eq!`로 바꾸고, `fetch_update`를 `try_update`로 바꿨다. Cargo 1.100에서 시험 바이너리 위치가 바뀌어, `krill-client`·`krill-bridge` 시험은 `krill-daemon`을 상위 디렉터리에서 찾는다.

### 검증

- `CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=1 scripts/check-rust.sh` 통과(1.100.1): Rust 시험 1,542개 통과, 실패 0개, 기본 제외 6개.
- `CARGO_BUILD_JOBS=4 cargo build --release --locked` 통과, 경고 0건.
- Windows 대상 검사는 로컬에서 하지 못했다. 번들 SQLite를 교차 컴파일하려면 Windows SDK 헤더가 필요하다. CI의 Windows 작업에서 확인한다.

## 2026-12-12 성숙도 1단계

orca v1.4.295와 코드로 대조한 [보고서 세 개](maturity/plan.md)에서 나온 P0 항목을 다섯 묶음으로 나눠 고쳤다. 묶음마다 실패를 먼저 재현하는 시험을 쓰고 고쳤다.

| 묶음 | 내용 | main |
| --- | --- | --- |
| 1D orchestration | 워커 종료 정산, 결정 답변 버전(`expected_version`, 구형 요청은 업데이트 안내와 함께 거절), 예약 실행 장애 후 대조, CLI 재생 요청 구분, 스킬 번들 교체·되돌리기. SQLite 마이그레이션 11 | `724f7266` |
| 1C 업데이트·저장 | 자체 업데이트 잠금·복구 기록·기대 빌드 확인(Windows는 후보 확인 생략), 에이전트 CLI 설치 후 버전 검증, 프로필 DB·세션 JSON 백업 2개와 손상 시 격리·복원 | `6bef0461` |
| 1B 작업 수명 | 탭 생성·분할·닫기 재시도 안전, 워크트리·브랜치 삭제 직전 재검증, 분리 HEAD 보존(`refs/krill/detached/`)과 git 훅 오류 뒤 결과 대조 | `6bef0461` |
| 1E 편집 데이터 | 미저장 초안 체크포인트(편집 때만 1초 모음, 유휴 깨어남 없음)와 복구, 잘린 검색의 바꾸기 범위, 채팅 초안·전송 대기열 | `6bef0461` |
| 1A 터미널 입출력 | PTY 입력 결과 전달(`term.send_confirmed`), VT 파싱 뒤 크레딧 반환과 같은 스트림 복구, 터미널 출력 디스크 보관(0700/0600, 터미널당 4 MiB, 전체 128 MiB) | `085a5169` |

### 검증

- 묶음마다 PR로 Windows CI를 먼저 통과시켰다(PR #3·#4·#5·#7). PR CI가 Windows 전용 clippy 오류 2건과 생성 바인딩 불일치 2건을 잡아 고쳤다.
- 1B·1C·1E 통합: Rust 1,531개 중 CLI 재연결 시험 1개가 고부하(부하 평균 35 이상)에서 실패, 단독 5회·파일 전체 3회 통과. Flutter 516개, re_editor 93개 통과. 릴리스 빌드 통과.
- 1A 통합: 처음에는 출력 많은 시험이 간헐 실패했다. 원인은 1A의 보관이 작은 PTY 읽기마다 holder 상태 잠금 아래 파일 헤더를 다시 읽고 쓴 것으로, 조회자 없는 5.47 MiB 출력이 main 0.3–0.5초 대비 3–25초 걸렸다. 1 KiB 이상 읽으면 8 KiB 버퍼 안에서 최대 2 ms 모아 쓰도록 고쳐 중앙값 0.97→0.32초. 수정 후 `scripts/check-rust.sh` 통과(Rust 1,542개), Flutter 520개, re_editor 93개 통과.
- 부하가 높을 때 시간 제한에 걸리는 기존 시험(LSP 64 MiB 직렬화, 채팅 대형 기록, 줄 비교 속도)이 반복 관찰됐다. 단독 실행에서는 통과한다.
- 새 `unsafe`는 없다.

### 메모리

- 1A: PTY 6개에 2 MiB씩 출력 후 종료했을 때 데몬 RSS 23.7→16.5 MiB(종료 터미널의 메모리 꼬리를 디스크 보관으로 대체).
- 1C: 빈 세션 데몬 RSS +368 KiB. 1B·1D: 측정 범위 안의 변화 없음. 상주 보조 프로세스 추가 없음.

### 남은 것

- 채팅 전송(`chat.reply`)을 1A의 입력 확인에 연결.
- 폰 앱은 결정 답변 버전 때문에 새로 설치해야 결정에 답할 수 있다.

## 2026-12-11 모바일 GUI와 Android 푸시 인수

에뮬레이터·시뮬레이터 기준으로 확인했다. Android 16(API 36) Google APIs arm64 `krill-api36`의 Release APK(0.3.0, versionCode 2001)와 iPhone 18 Pro(iOS 27.2) 시뮬레이터의 Debug 앱을 사용했다. 데몬은 이 워크트리에서 빌드해 별도 소켓과 데이터 디렉터리로 실행했다. 실물 휴대전화에서 시험하거나 푸시를 보내지 않았다. [GUI 인수 판정](gui-acceptance.md#목표별-판정).

| 항목 | 확인 결과 |
| --- | --- |
| ① 첫 연결 | Android 에뮬레이터 카메라가 시험용 QR을 인식하지 못해 앱의 ‘주소 붙여넣기’로 격리 데몬에 페어링하고 M1을 열었다. iOS는 제품 클라이언트로 등록한 시험용 페어링을 시뮬레이터 앱에 넣어 이후 항목을 확인했다. |
| ② M1 정렬 | Android와 iOS에서 ‘응답 필요’ 세션이 완료·작업 중 세션보다 위에 표시됐다. |
| ③ M2 승인 | Android의 Claude 승인 카드에서 `Yes`를 누르자 원격 PTY에 `1`이 전달되고 카드가 사라졌다. |
| ④ Chat 답장 | Android Chat에서 `7319`로 끝나는 답장을 보냈다. 입력한 내용이 붙여넣기 제어 시퀀스와 줄바꿈을 포함해 원격 PTY에 전달됐다. |
| ⑤ 한글 입력 | iOS 한국어 키보드에서 `한글`을, Android Gboard 한국어 두벌식에서 `한국`을 입력했다. `iutf8`을 켠 시험용 M3 PTY에서 각각 줄바꿈까지 정확한 UTF-8 바이트를 확인했다. Android는 후보를 골라 `한국`을 확정했고, 스페이스로 확정한 시험에서는 `한국` 뒤에 공백 한 칸이 전달됐다. |
| ⑥ 5분 뒤 크기 복원 | 로컬 CLI가 붙은 106×32 PTY를 iOS M3에서 49×26으로 줄였다. 앱을 백그라운드에 둔 뒤 295초에도 `phone_sized`와 49×26을 유지했고, 305초에 `desktop`과 106×32로 돌아왔다. |
| ⑦ `blocked` 푸시 | Android 화면을 `KEYCODE_POWER`로 끈 뒤 ‘응답이 필요해요’가 게시됐다. 화면이 꺼져 있었음을 수신 전후에 확인했다. 화면을 켜고 알림을 누르자 해당 세션의 M2와 승인 카드가 열렸다. |
| `inbox` 푸시 | 실제 비서 터미널의 `krill notify`로 ‘검토할 항목이 있어요’를 수신하고, 알림을 눌러 생성한 항목의 제목과 본문을 확인했다. 기본 설정(Lavapipe)과 `-gpu swiftshader_indirect`에서 앱 프로세스 종료·백그라운드·포그라운드 상태를 각각 재시험했다. 6건 모두 해당 항목 상세가 열렸고, `blocked` 대조군도 두 모드에서 M2가 열렸다. 포그라운드 탭은 앱이 연결을 끊었을 때 받은 알림을 앱을 다시 열고 눌러 확인했다. |
| `decision` 푸시 | 격리 데몬에서 결정 묶음을 올려 ‘결정이 필요해요’를 수신했다. 알림을 눌러 DecisionReview의 묶음 제목, 질문, 추천 선택지, 답변 버튼을 확인했다. |

최초 `inbox` 알림을 눌렀을 때는 Flutter의 `1.raster` 스레드에서 `libflutter.so`의 널 포인터 참조로 `SIGSEGV`가 한 번 발생했다. tombstone과 백트레이스를 임시 시험 디렉터리에 보관했다. 동일 APK의 두 그래픽 모드 재시험에서 종료가 재현되지 않아 원인은 확인하지 못했다.

Firebase를 켠 초기 Release APK에서는 리소스 축소 과정에서 알림 아이콘이 빠져 알림 권한 요청과 푸시 등록까지 진행되지 않았다. `09122cb9`에서 `tools:keep="@drawable/ic_krill_notification"`으로 이 아이콘만 보존했다. 축소를 켠 채 다시 빌드해 `aapt2 dump resources`에서 `drawable/ic_krill_notification`과 `krill_push_enabled=true`를 확인했다. 새로 페어링한 뒤 앱이 알림 권한을 물었고, 허용 뒤 격리 데몬의 기기 목록에 `push=true`가 표시됐다. 게이트웨이는 앞서 배포한 `1f710fdd-cc6a-4b7d-9626-7db4a5439c0d`를 사용했다. Firebase 설정 사본은 빌드가 끝난 뒤 지웠다.

SwiftShader 모드에서 세션 3개를 보인 M1의 Release APK TOTAL PSS를 `adb shell dumpsys meminfo dev.krill.app`으로 3회 측정했다. 129,519 KiB, 136,218 KiB, 136,206 KiB였고 중앙값은 136,206 KiB(약 133.0 MiB)였다.

## 2026-12-11 앱 Inbox 승인·위키·소스 컨트롤

- `origin/main`의 봇 메모리 마이그레이션 9와 orchestration 마이그레이션 10을 유지했다. 데몬과 게이트웨이는 결정 알림 `decision`과 새 Inbox 항목 알림 `inbox`를 모두 처리한다.
- 데스크톱과 폰의 Inbox에서 위키 묶음과 봇 메모리 제안을 검토하고, orchestration 결정에 답할 수 있다. 폰에서 `d<id>` 알림을 누르면 해당 머신이 연결된 뒤 결정 상세가 열린다. 결정에 연결된 열린 항목이 없으면 Inbox 목록이 열린다.
- `orch.decision_show`와 `orch.decision_answer`는 모두 응답의 `decision`에 묶음을 돌려준다. 저장된 답은 `answers`의 1부터 시작하는 항목 번호 아래 `choice` 또는 `text` 키로 읽는다. 추천 일괄 적용은 저장된 답도 덮어쓸 수 있으므로 화면에 저장된 답이 있으면 남은 항목의 추천만 `picks`로 보낸다.
- DESIGN.md에 Inbox 버튼·행, 검토 머리·동작, 변경 행, 패치 보기, 소스 컨트롤 패널·진행 띠를 기록했다. 독립 문서로서 Portable Core 검사를 통과했다. 기존 `.omd/system/manifest.json`의 DESIGN.md 해시는 앞선 편집기 변경부터 실제 파일과 달랐으며, 시스템 그래프의 재컴파일과 채택은 별도 검토 항목으로 남겼다.

### 검증

- `RUST_TEST_THREADS=4 CARGO_BUILD_JOBS=4 scripts/check-rust.sh`에서 1,488개가 통과했고, 실패 0개와 기존 제외 6개를 확인했다. 병합 직후 기본 설정에서도 전체 검사가 통과했다. 병렬 빌드 중 시행한 한 차례에서는 `chat::subscribe_seeks_past_large_metadata_prefix`가 실행 시간 기준을 넘겼다. `cargo build --release --locked`는 통과했다.
- `flutter analyze`에서 문제를 찾지 못했다. `flutter test`는 506개가 통과했고 10개는 제외됐다. `re_editor`의 `flutter test`는 93개가 통과했다. 게이트웨이는 `npm test` 25개와 `npx tsc --noEmit`을 통과했다.
- 격리한 macOS Profile 앱에 로컬 머신 한 대를 연결한 뒤 VM 서비스에서 GC를 실행했다. Inbox와 위키·봇 메모리·결정·패치·소스 컨트롤 관련 지정 클래스 10종의 인스턴스가 모두 0개였고 `InboxBadge`는 1개였다.
- Android API 36 arm64 에뮬레이터에서 격리 데몬에 페어링했다. Inbox 목록에서 결정 상세를 열어 선택 답변을 부분 저장한 뒤 직접 입력한 답을 보내 읽기 전용 결과와 배지 0개를 확인했다. 세션 메뉴에서 소스 컨트롤을 열어 브랜치, 변경 파일, 최근 커밋을 확인했다. 파일의 스테이지와 해제는 실제 Git 인덱스에서 확인했다. iOS 시뮬레이터는 실행하지 않았다.

### 푸시 게이트웨이 배포

- `decision`과 `inbox`의 FCM payload 테스트를 포함한 `npm test` 25개와 `npx tsc --noEmit`을 통과한 뒤 `krill-push`에 배포했다. Wrangler에서 Version ID `1f710fdd-cc6a-4b7d-9626-7db4a5439c0d`가 트래픽 100%를 받는 것을 확인했다. 원격 D1에 적용할 마이그레이션은 없었다.
- `app/android/app/google-services.json`이 없어 에뮬레이터에 설치한 APK의 `krill_push_enabled`가 `false`였다. 앱은 이 경우 Firebase 초기화 전에 푸시 설정을 건너뛰므로, 에뮬레이터에서 FCM 수신과 알림 탭은 확인하지 못했다. 실제 기기로 푸시를 보내지 않았다.

## 2026-12-10 orchestration 등급 슬롯·계약 울타리·넘겨받기·위임 사슬

- CLI는 설정의 슬롯과 작업 종류를 연결한다. 기존 task를 시작하거나 재시도할 때는 task에 저장된 종류를 사용하며, `--kind`로 이번 dispatch에만 다른 종류를 적용할 수 있다. 슬롯 없이 실행하려면 `--agent`를 지정한다. 슬롯 설정이 비었을 때 `--slot`을 지정하면 오류가 발생한다.
- 데몬은 task를 생성할 때 코디네이터 저장소 루트의 `krill.toml [orch]`를 읽어 울타리 설정을 저장한다. 울타리가 있는 워커는 코디네이터와 다른 Git 워크트리에서 시작한다. 데몬은 성공 보고를 받은 뒤 기준 커밋과 변경 사항을 비교하고 저장된 완료 기준 명령을 실행한다.
- 반복 실패로 일반 재시도가 막히면 코디네이터가 직접 맡거나 승격할 수 있다. CLI는 현재 슬롯이 `on_repeat = "promote"`이고 상위 슬롯이 있으면 `promote_allowed`를 설정한다. 이전 기준 커밋이 있으면 워커의 미커밋 변경도 이어받는 작업 결과로 보고 검사한다. 이전 기준 커밋이 없으면 작업 경로의 HEAD를 사용하고, 작업 시작 전에 있던 미커밋 변경을 검사에 포함하며 경고로 알린다.
- 코디네이터는 사용자에게 물을 항목을 결정 묶음으로 올린다. `decide`는 `--file`, `--append <id> --file`, `--cancel <id>` 세 형태를 받는다. `decision-list`는 요약을 반환하며 `--limit`, `--before`, `next_before`로 페이지를 이동한다. 에이전트 터미널(어느 run이든 코디네이터, 활성 워커, 봇 Home Chat)은 `decision-show`와 `decide-answer`를 호출할 수 없다. 사용자는 `--pick N=KEY`, `--text N=TEXT`, 또는 `--recommended`로 답한다. 결정 하나는 전체 512 KiB, 텍스트 필드 하나는 16 KiB까지 저장할 수 있다.
- 스킬에 코디네이터와 워커 절차를 추가하고, 울타리·넘겨받기·결정 참조 문서가 함께 설치되도록 포함 목록과 설치 테스트를 갱신했다.
- 푸시 게이트웨이에 `decision` 종류를 받는 버전을 2026-12-10에 배포했다(Version ID `a2eea208-98fb-4c75-8be9-a7a42b9f1e38`). 앱의 결정 화면과 결정 푸시 처리는 GUI 작업에 남아 있다. Windows 실기기에서 Job Object 기반 검사 실행기를 검증하는 일도 남아 있다.
- 브랜치 리뷰 후속 수정에서 하위 디렉터리에서도 저장소 전체의 변경을 검사하도록 했다. 재시작할 때 일부 터미널을 읽을 수 없어도 검사 대기열을 복원한다. 내부 검사 오류는 실패로 기록하고, 기록에 실패하면 다음 검사 요청에서 재시도한다. 코디네이터는 검사 중에도 dispatch를 멈출 수 있다.
- 워커 실패 보고, 시작 실패, 중단에 설정한 넘겨받기 기준을 적용한다. 명시한 에이전트가 슬롯과 다르면 해당 슬롯의 인자·모델·메타데이터를 제외한다.

### 검증

- 첫 Rust 전체 검사에서는 `append_does_not_push_again` 테스트가 HTTP 요청 첫 줄을 읽는 중 `WouldBlock`으로 실패했다. 단독 실행과 두 번째 전체 검사에서는 이 테스트가 통과했다. 후속 수정에서 수락 소켓을 blocking 모드로 전환하고, 요청이 늦게 도착하는 경우를 회귀 시험에 추가했다.
- 두 번째 전체 검사에서는 위키 CLI 테스트 네 건이 실패했다. 이 중 두 건에서 데몬 응답 시간 초과가 발생했다.
- `RUST_TEST_THREADS=4 CARGO_BUILD_JOBS=4 scripts/check-rust.sh`는 종료 코드 0으로 완료됐다. Rust 테스트 1,457개가 통과했고, 실패는 0개였으며, 6개는 기존 설정에 따라 건너뛰었다. Clippy와 rustdoc은 경고 없이 통과했다. `cargo deny`도 통과했다. 중복 버전 8건과 `allo-isolate`의 라이선스 선언 누락 1건은 `main`에도 있는 기존 의존성 경고다.
- `CARGO_BUILD_JOBS=4 cargo build --release`가 경고 없이 통과했다.
- 푸시 게이트웨이의 `npm test`에서 테스트 23개가 통과했다.
- 리뷰 후속 수정은 `RUST_TEST_THREADS=2 CARGO_BUILD_JOBS=4 scripts/check-rust.sh`에서 Rust 테스트 1,482개가 통과했고, 실패 0개, 기존 제외 6개를 확인했다. Clippy·rustdoc과 `CARGO_BUILD_JOBS=4 cargo build --release --locked`는 경고 없이 통과했다. `cargo deny`는 기존 의존성 경고 9건을 보고했다. `append_does_not_push_again`은 20회 연속 통과했다.

## 2026-12-10 편집기 계획 7 공통 검토 기능

[모바일 편집기 계획](../superpowers/plans/2026-12-09-krill-editor-7-mobile.md) 작업 3–7을 `dev-inho/krill-ed-mobile`에 구현했다. 모바일 Chat과 터미널에서 변경 목록, 한 줄 diff, 파일 보기, 진단과 줄 메모를 사용할 수 있다. 편집 진입과 임대 가져오기는 관문 판정 뒤 연결할 수 있도록 화면 콜백으로 두었다. 현재는 검토 전용으로 연다.

| 작업 | 커밋 | Flutter 전체 통과 |
| --- | --- | --- |
| 3 변경 목록 | `eed73bf` | 327 |
| 4 한 줄 diff와 코드 보기 | `0af40fa` | 340 |
| 5 파일 보기와 편집 임대 표시 | `b94df6a` | 351 |
| 6 진단 표시 | `fb885f1` | 359 |
| 7 줄 메모와 터미널 전송 | `a5b9871` | 369 |

작업 3–7에서 구현 전 시험 실패를 확인했고 각 커밋의 `flutter analyze`는 진단 0건이다. 최종 시험은 릴리스 Rust 브리지로 실행했다. `review_only_never_sends_mutations`는 변경 목록부터 파일 보기와 메모 전송까지 통과하고 편집 RPC를 보내지 않는 것을 확인한다.

| Review Focus | 시험과 결과 |
| --- | --- |
| 미저장 버퍼와 디스크 diff에서 진단 숨김 | `dirty_elsewhere_hides_diagnostics_and_shows_banner` 및 실제 브리지 `diff_underlines_only_on_new_side_rows` 통과 |
| 조합 중 임대 상실 | `lease_lost_mid_edit_switches_read_only` 검토 전용 판정으로 작업 8 제외 |
| 재연결 버전과 임대 재획득 | `reconnect_reacquires_only_when_version_matches` 검토 전용 판정으로 작업 8 제외. 검토 전용 재연결 `pause_sends_nothing_resume_reopens` 통과 |
| 파일 삭제 띠와 열린 버퍼 | `disk_deleted_shows_banner` 통과 |
| 한글·이모지 진단의 UTF-16 경계 | `diagnostic_range_clamps_surrogates_and_line_end` 실제 브리지 통과 |

가변 높이 코드 행과 접힌 줄로 바로 이동할 수 있도록 중심을 지정한 가상 Sliver 목록을 썼다. 파일 보기와 diff는 열린 문서를 공유하며 앱을 백그라운드로 보내 `Fleet` 연결이 교체되면 기존 `EditorDocument`가 다시 연다. 작업 트리 diff가 빈 스테이징 항목은 index diff를 조회한다. 줄 메모의 받는 터미널은 최신 `Fleet` 상태에서 같은 머신·space로 제한하고, 터미널 작성 시트의 기존 붙여넣기 모드를 유지하면서 전송 순서를 공용화했다. 강조 성능 시험은 프로덕션 번들에서 픽스처를 제외하고 시험 코드에 동일한 351,293바이트 픽스처를 압축해 둔다.

`CARGO_BUILD_JOBS=4 cargo build --release`를 통과했다. `scripts/check-rust.sh` 두 실행은 각각 1,279개 통과, 2개 실패, 기본 제외 6개였다. 첫 실행에서 CLI의 에이전트 실행 시험 두 개가 실패했고 단일 시험 스레드 재실행에서는 두 시험이 통과했다. 재실행에서 실패한 `chat::subscribe_seeks_past_large_metadata_prefix`와 `orchestration::pointer_held_after_human_input`는 개별 재실행에서 통과했다. 아키텍처, 포맷, Clippy, rustdoc 검사와 별도로 실행한 `cargo deny --all-features check`를 통과했다.

계획 6이 포함된 `origin/main`의 `798c16d`를 병합하고 릴리스 시점의 Rust 브리지를 다시 빌드했다. 병합 후 `scripts/check-rust.sh`는 1,295개 통과, 실패 0개, 기본 제외 6개를 기록했다. `CARGO_BUILD_JOBS=4 cargo build --release`를 통과했고, `flutter analyze`는 진단 0건, `flutter test`는 381개 통과였다. re_editor 사본의 P14와 P-MC를 반영했다.

사용자가 2026-12-10에 iOS 시뮬레이터와 Android 에뮬레이터 기준으로 검토 전용 갈래를 확정했다. X3 Gboard 스페이스바 커서 이동 중 줄바꿈 삭제는 편집을 다시 열 때 고칠 항목이다. iOS M1 앱 RSS는 +61.95 MiB, Android는 앱 RSS +17.43 MiB와 TOTAL PSS +11.46 MiB였다. 실기는 미확인이다. [입력·성능·브리지 결과](https://github.com/inho-team/krill/blob/spike/editor-mobile/spikes/mobile-editor/RESULTS.md).

B1은 iOS와 Android에서 Rust·Kotlin·C# 강조 스모크 각각 3개를 통과했다. iOS 기기용 Runner·제품 시뮬레이터 Runner·제품 Android APK 빌드를 확인했다. B2에서 iOS 앱은 23.14 MiB 증가했다. 2026-12-11에 `c5a1a91^`와 `c5a1a91`을 비교하니 Android arm64 Release APK는 31,521,796바이트에서 54,230,020바이트로, APK에 포함된 브리지는 1,779,488바이트에서 24,493,592바이트로 늘었다. 두 증가량은 각각 21.66 MiB였고 브리지는 계약 4의 약 20 MiB 추정치를 1.66 MiB 넘었다. [관문 결과](../superpowers/plans/2026-12-09-krill-editor-7-mobile.md#관문-결과).

맥북에서 `origin/main`의 `8eb133b4`를 병합해 계획 6 성능 후속과 봇 장기 메모리를 반영했다. `re_editor`는 계획 4·5와 P-MC 순서를 유지했고, 검토 전용 계획 7은 사본을 수정하지 않았다. 데몬이 데스크톱 편집 임대를 `local`로 알려 주면 모바일에서 페어링한 컴퓨터 이름을 표시하도록 수정했다.

작업 9의 iOS 제품 앱을 iPhone 18 Pro Max(iOS 27.2)에서 검증했다. XCUITest 1개가 변경 목록, 1만 줄 파일 diff, 줄 메모 수신, 진단 칩·밑줄·시트, 읽기 전용 파일과 원격 임대 띠 및 미저장 변경 반영을 확인했다. 제품 Rust 브리지에서 등록한 페어링 정보를 앱에 넣고, 데스크톱 쪽 편집은 로컬 RPC로 재현했다. 격리 데몬과 시뮬레이터는 종료했다. [iOS 동작 확인](../superpowers/plans/2026-12-09-krill-editor-7-mobile.md#맥북-ios-시뮬레이터-확인), [수신 메모와 메모리 원시값](editor-plan-7-ios.json).

iOS Debug 앱에서 변경 목록을 열기 전 Chat과 비교해 diff의 RSS는 49.28 MiB, 물리 메모리는 20.97 MiB 증가했다. 파일 보기에서는 각각 82.70 MiB와 57.45 MiB 증가했다. 이 값은 동작 확인 중에 수집했고 메모리 기준은 Release 앱의 재측정에 적용했다. [iOS Debug 메모리 측정](../superpowers/plans/2026-12-09-krill-editor-7-mobile.md#ios-앱-메모리).

맥북에서 `CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=1 scripts/check-rust.sh`가 통과했다. Rust 시험은 1,358개 통과, 실패 0개, 기본 제외 6개였다. 첫 병렬 실행에서 제한 시간을 넘긴 `chat::subscribe_seeks_past_large_metadata_prefix`도 단일 스레드에서 통과했다. `CARGO_BUILD_JOBS=4 cargo build --release`가 통과했고, `flutter analyze`는 진단 0건, 릴리스 Rust 브리지를 사용한 `flutter test`는 384개 통과였다.

### Android Release 제품 앱 확인

2026-12-11에 Android 16(API 36) Google APIs arm64 에뮬레이터 `krill-api36`에서 제품 Release APK(`cf9cea7e`)를 격리 데몬에 연결했다. 변경 목록과 10,000줄 파일 diff, 줄 메모 수신, 진단 칩·밑줄·시트, 읽기 전용 파일 보기와 데스크톱 임대 띠 및 미저장 변경 반영을 확인했다. 시험 후 격리 데몬을 종료했다. 검토 전용 범위에서 작업 2·8과 작업 9의 편집 항목 5–7은 제외했다. 실기에서는 확인하지 않았다. [작업 9의 Android 동작](../superpowers/plans/2026-12-09-krill-editor-7-mobile.md#android-release-제품-앱-확인).

첫 측정의 TOTAL PSS 중앙값은 M1 Agents에서 106.46 MiB, diff에서 152.62 MiB(+46.16), 파일 보기에서 153.53 MiB(+47.07)였다. diff와 파일 보기는 각각 100 MiB와 80 MiB 증가 기준을 통과했다. 화면을 닫고 M1으로 돌아온 뒤 131.99 MiB(+25.53), 추가 대기 뒤 131.93 MiB(+25.46)로 ±5 MiB 기준은 충족하지 못했다. 화면 종료 뒤 LSP `didClose` 한 건을 확인했다. [Android PSS 표본](../superpowers/plans/2026-12-09-krill-editor-7-mobile.md#android-앱-메모리).

같은 Release APK를 새로 실행해 10,000줄 파일 보기와 diff를 다섯 번 열고 닫았다. M1 기준은 98.60 MiB였고 종료 뒤 TOTAL PSS는 차례로 129.02, 127.41, 130.16, 130.43, 129.56 MiB였다. 2분 유휴 뒤 129.51 MiB(+30.91)로 ±5 MiB 기준에는 미달했다. 유휴 뒤 증가분은 주로 `Unknown`(+17.98 MiB), Native Heap PSS(+9.84 MiB), Code(+2.82 MiB)에 남았고 Graphics는 0이었다. 메인 세션은 반복해도 늘지 않고 GC 뒤 편집기 객체와 Rust 핸들이 0개인 점을 근거로, iOS와 같은 일회성 할당자·코드 페이지 유지로 판정해 계획 7을 마쳤다. ±5 MiB 기준 미달은 그대로 기록한다. [Android 반복 측정](../superpowers/plans/2026-12-09-krill-editor-7-mobile.md#android-화면-종료-후-반복-측정).

임시 계측을 넣은 Profile APK에서 다섯 번 모두 GC 뒤 `EditorDocument`, 강조기, `SpanCache`, 화면 위젯과 re_editor 컨트롤러 등 22개 클래스의 인스턴스가 각각 0개였다. 매회 `doc.close` 응답 1건과 Rust 강조기 2개의 해제를 확인했고, 마지막 Rust 핸들 수는 0이었다. GC 뒤 살아 있는 Dart 힙은 1회에서 5회까지 13.13 KiB 늘었다. 측정 범위에서 편집기 객체나 핸들이 누적되는 증거는 없었으며, 남은 PSS는 초기 사용 후 할당자와 코드 매핑이 페이지를 유지하는 현상에 부합했다. [Dart·Rust 해제 확인](../superpowers/plans/2026-12-09-krill-editor-7-mobile.md#android-화면-종료-후-반복-측정).

S3 독립 복사는 같은 에뮬레이터의 관문 Profile 시험 앱에서 통과했다. 선택 도구 막대의 **Copy**를 눌렀을 때 선택한 `keeps` 5바이트가 클립보드에 정확히 들어갔고 원문은 그대로였다. 앞선 Google Play 이미지에서는 여러 줄 잘라내기와 붙여넣기를 확인했다. [관문 결과](../superpowers/plans/2026-12-09-krill-editor-7-mobile.md#관문-결과).

### iOS Release 메모리 재측정

Apple M3 Pro 맥북과 iPhone 18 Pro Max 시뮬레이터(iOS 27.2)에서 제품 앱 `32a92c4b`를 측정했다. Xcode 27.2의 Release 설정에서 arm64 AOT 스냅샷을 빌드했다. 관문과 같은 방식으로 스냅샷과 Flutter 3.50.1 기기용 Release 엔진의 Mach-O 대상을 `IOSSIMULATOR`로 바꾸고, 시뮬레이터용 Metal 셰이더 세 개를 사용했다. 시뮬레이터 번들에서만 광색역을 껐다. [관문 빌드 절차](https://github.com/inho-team/krill/blob/spike/editor-mobile/spikes/mobile-editor/RESULTS.md#ios-빌드와-측정).

격리 데몬에 연결한 한 Runner에서 10,000줄 `review.rs`의 한 줄 변경을 열었다. 예비 실행에서 변경 목록을 다시 불러오는 데 실패해, 최종 측정에서는 같은 목록에서 diff와 파일 보기를 차례로 열고 두 화면을 닫아 목록으로 돌아오는 흐름을 다섯 번 반복했다. 화면을 연 뒤 1초, 닫은 뒤 2초부터 `proc_pid_rusage`의 RSS와 물리 메모리를 각각 1.5초 간격으로 세 번 읽어 중앙값을 구했다. [측정 표본](editor-plan-7-ios-release.json).

첫 변경 목록의 기준값은 RSS 292.33 MiB, 물리 메모리 41.77 MiB였다. 표에서 괄호는 이 기준값과 RSS의 차이다. 최초 Chat의 RSS는 306.98 MiB였다.

| 회차 | diff RSS (MiB) | 파일 보기 RSS (MiB) | 닫은 뒤 RSS (MiB) | 닫은 뒤 물리 메모리 (MiB) | LSP `didClose` 누계 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 316.00 (+23.67) | 293.41 (+1.08) | 283.31 (−9.02) | 50.66 | 1 |
| 2 | 307.58 (+15.25) | 265.56 (−26.77) | 284.09 (−8.23) | 55.00 | 2 |
| 3 | 278.55 (−13.78) | 245.69 (−46.64) | 241.41 (−50.92) | 61.47 | 3 |
| 4 | 259.84 (−32.48) | 243.80 (−48.53) | 228.11 (−64.22) | 49.33 | 4 |
| 5 | 255.62 (−36.70) | 232.70 (−59.62) | 226.58 (−65.75) | 52.69 | 5 |

첫 변경 목록 또는 직전 회차에서 화면을 닫은 직후의 값과 비교하면, diff의 RSS는 최대 27.52 MiB, 파일 보기의 RSS는 최대 4.59 MiB 늘었다. 각각 100 MiB와 80 MiB 기준을 충족했다. 두 화면을 닫은 뒤의 RSS는 매번 초기 기준값보다 5 MiB 이상 낮아 초기 기준의 ±5 MiB 범위에 들지 않았다. 닫은 뒤 물리 메모리는 초기보다 7.56–19.70 MiB 높았고, 다섯 번째에는 초기보다 10.92 MiB 높았다. 닫은 뒤의 RSS와 물리 메모리 모두 다섯 회차 동안 누적 증가하지 않았다. 이 결과는 편집기 사용 뒤 할당자나 런타임이 일부 페이지를 상주시키는 양상과 일치한다. 남은 페이지의 소유자는 이번 측정에서 따로 확인하지 않았다.

기존 위젯 시험은 `doc.close` 한 번과 이전·현재 버전 구문 강조기의 `dispose`가 각각 한 번 호출되는 것을 확인한다. 파일 보기는 diff의 `MobileDoc`을 공유한다. 파일 보기를 닫을 때 화면의 구독을 해제하고, diff까지 닫으면 `MobileDoc`이 연결과 문서 변경 구독을 취소한다. `EditorDocument`는 문서 이벤트 구독을 취소하고 `doc.close`를 보낸 뒤 `SpanCache`와 구문 강조기를 해제한다. `MobileEditorRpc`는 연결과 이벤트 구독을 취소하고, 진단은 마지막 화면이 닫힐 때 구독과 저장소가 함께 해제된다.

별도 Debug 실행에서 Dart VM 서비스의 `getAllocationProfile(gc=true)`로 아홉 클래스의 인스턴스를 셌다. 화면을 열었을 때 `MobileDoc` 1개, `EditorDocument` 1개, `SpanCache` 2개, `_RustSyntax` 2개가 확인됐다. 두 화면을 닫을 때마다 이 객체와 RPC, 진단 구독, 두 화면의 상태 객체가 GC 뒤 각각 0개였다. 두 실행에 쓴 격리 데몬과 시뮬레이터는 종료했다. [GC 후 클래스별 인스턴스 수](editor-plan-7-ios-release.json).

Release와 Debug에서 XCUITest를 한 개씩 통과했다. `flutter analyze`는 진단 0건이었고, 릴리스 Rust 브리지로 실행한 `flutter test`는 모바일 diff·파일 위젯 시험 20개를 포함해 384개를 통과했다.


## 2026-12-10 봇 장기 메모리

[봇 장기 메모리 계획](../superpowers/plans/2026-12-10-krill-bot-memory.md)의 데몬과 CLI를 `feat/bot-memory`에 구현했다.

- 봇별 `MEMORY.md`에 업무 선호도, 업무 프로세스, 작업 기록을 저장한다. 오래된 기록은 월별 파일로 옮긴다. 예약 작업 결과와 티켓 상태 변경은 커밋 뒤 자동으로 기록한다. 문서 형식이 깨져 밀린 기록은 문서를 고친 뒤 데몬이 시작될 때 반영한다.
- 봇이 낸 규칙 변경 제안은 승인 RPC에서 적용한다. 홈 채팅 지시 파일에는 세션 시작 때의 메모리 스냅샷을 넣고, 별도 작업 폴더를 지정한 예약 작업에는 파일 경로와 명령 사용법을 안내한다.
- `krill bot memory show|log|propose`와 `krill bot recall`을 제공한다. 검색은 해당 봇의 대화와 작업 기록을 요청 시 읽고, 보관된 Codex 원문을 찾으면 경로를 갱신한다. 찾을 수 없는 원문은 만료로 표시한다. 데몬 전체에서 동시에 검색 두 건을 처리한다.
- 데스크톱·모바일 메모리 화면과 제안 승인 화면, 대화 원문을 장기 보관하는 기능은 후속 작업으로 남았다.
- 알려진 한계로, 메모리 파일을 교체한 직후 DB 커밋 전에 데몬이 강제 종료되면 다음 기록에서 `MEMORY.md`가 Krill 밖에서 바뀌었다는 알림이 잘못 뜰 수 있다.

### 상주 메모리 측정

2026-12-10에 MacBook Pro(Mac15,7, Apple M3 Pro, 메모리 36 GiB, macOS 27.2.1)에서 두 릴리스 데몬을 별도의 빈 `KRILL_HOME`으로 실행했다. 각 시점에 데몬 PID의 `ps -o rss=` 값을 세 번 읽어 중앙값을 구했다.

| 릴리스 빌드 | 시작 10초 뒤 (MiB) | 작업 직후 (MiB) | 작업 뒤 30초 유휴 (MiB) |
| --- | ---: | ---: | ---: |
| (a) `origin/main` `798c16d8be468d98daa51f44b29b8b27bff7d93a` | 7.4 | 7.4 | 7.4 |
| (b) `feat/bot-memory` `20ec9cba1f00a557f95f4eb24d13e187a71c175e` | 7.5 | 14.3 | 14.3 |

(b)에서는 봇 하나를 생성하고 메모리 조회 1회, 작업 기록 20회, 변경 제안 1회와 데스크톱 연결 승인 1회, recall 1회를 실행했다. 임시 DB에 봇 홈 채팅의 터미널 식별자와 Claude 세션을 등록했다. 합성 Claude 원문은 65,536줄(74.1 MiB)이었으며 recall에서 검색어와 일치하는 항목 한 건을 확인했다. 작업은 약 1.24초 걸렸고, (a)에서는 같은 시간 동안 유휴 상태를 유지했다. recall 중 0.1초 간격으로 관측한 최대 RSS는 14.4 MiB였다.

시작 10초 뒤의 RSS 차이는 +0.1 MiB로 ±2 MiB 기준을 통과했다. (b)의 30초 유휴 RSS는 시작 10초 뒤보다 6.8 MiB 높아 +5 MiB 기준을 1.8 MiB 초과했다. 두 데몬은 각 PID에 `SIGTERM`을 보낸 뒤 프로세스와 소켓이 사라졌음을 확인했다.

#### 30초 유휴 뒤 RSS가 남는 원인 조사

2026-12-10에 같은 MacBook Pro에서 검토 수정까지 반영한 `feat/bot-memory`의 `c028d637a97a3ad0c0799945a7ae0edd01edbddd`와 위의 `origin/main` 릴리스를 비교했다. 실험마다 별도의 빈 `KRILL_HOME`을 썼다. 시작 10초 뒤와 각 작업을 끝내고 30초 유휴 상태를 유지한 뒤 데몬 PID의 RSS를 세 번 재서 중앙값을 구했다. 괄호에는 직전 단계와의 차이를 표시했다. recall에는 앞서 사용한 65,536줄(74.1 MiB)의 합성 Claude 원문을 사용했고, 매번 일치 항목 한 건을 확인했다.

| 단계 | recall 포함 RSS (MiB) | recall 제외 RSS (MiB) |
| --- | ---: | ---: |
| 시작 10초 뒤 | 5.7 | 7.4 |
| 봇 생성 | 11.8 (+6.1) | 9.6 (+2.2) |
| 메모리 조회 | 12.0 (+0.2) | 9.8 (+0.2) |
| 작업 기록 20회 | 12.6 (+0.6) | 11.8 (+2.0) |
| 변경 제안 | 11.8 (−0.8) | 12.2 (+0.5) |
| 승인 | 11.5 (−0.2) | 9.6 (−2.7) |
| recall | 12.4 (+0.9) | 실행하지 않음 |

단계별 측정에서는 봇을 처음 생성할 때 RSS가 가장 많이 늘었다. recall 중 0.1초 간격으로 관측한 최대 RSS는 12.5 MiB였고, 30초 뒤 RSS는 시작보다 6.7 MiB 높아 +5 MiB 기준을 초과했다.

두 반복 실험에서 각각 한 데몬을 계속 사용했다. 전체 작업을 반복할 때는 회차마다 새 봇을 만들었다. recall만 반복할 때는 같은 봇과 원문을 검색했고, 첫 검색 전 RSS는 12.8 MiB였다.

| 회차 | 전체 작업 30초 뒤 RSS (MiB) | 같은 봇의 recall 30초 뒤 RSS (MiB) |
| --- | ---: | ---: |
| 시작 10초 뒤 | 7.5 | 7.4 |
| 1 | 11.5 | 13.2 |
| 2 | 12.4 | 10.5 |
| 3 | 11.2 | 11.2 |
| 4 | 10.7 | 11.2 |
| 5 | 9.7 | 10.3 |

| 비교 실험 | 시작 RSS (MiB) | 선행 작업 뒤 RSS (MiB) | 대상 작업 1회 뒤 RSS (MiB) | 대상 작업 2회 뒤 RSS (MiB) |
| --- | ---: | --- | --- | --- |
| `origin/main`에서 봇 생성 | 7.4 | 해당 없음 | 8.8 (+1.5) | 실행하지 않음 |
| `origin/main`에서 편집기 RPC | 7.4 | 저장소 등록 9.0 | 65,536줄 문서 열기·닫기 15.0 (+6.0) | 같은 문서 열기·닫기 15.1 |
| `feat/bot-memory`에서 DB 열기 | 5.7 | 해당 없음 | `krill repo list` 8.8 (+3.1) | 봇 생성 9.9 (+1.0) |

괄호의 증감은 반올림하기 전 값으로 계산했다. 편집기 실험의 문서는 1.0 MiB이며, 원문과 줄 수를 맞췄다. `origin/main`에서도 문서를 닫고 30초 뒤 RSS가 저장소 등록 직후보다 6.0 MiB 높게 남았고, 두 번째로 열고 닫았을 때는 48 KiB 더 늘었다. 조사 브랜치에서 메모리 명령을 호출하기 전에 `krill repo list`만 실행해도 공용 DB를 처음 열면서 RSS가 3.1 MiB 늘었다.

- recall 작업 스레드는 요청이 끝나면 종료된다. `Reader`와 부분 줄 버퍼는 세션을 읽는 동안, `BufReader`와 파싱한 줄·문자열은 배치를 처리하는 동안에만 유지된다. 결과 벡터는 응답으로 넘기며, 응답을 전송하거나 연결을 닫으면 큐에서 제거된다. 장기 저장 구조나 세션 객체에는 검색 버퍼나 결과를 보관하지 않는다.
- recall의 DB 조회는 기존 공용 SQLite 연결을 사용한다. 준비된 문은 조회를 마치면 해제되고, 트랜잭션은 원문 파일을 읽기 전에 끝난다. 페이지 캐시 설정은 `origin/main`과 같은 `cache_size = -2048`(2 MiB)이다. DB 열기 실험에서 마지막 DB 접근 5분 5초 뒤에 DB 관련 열린 파일과 매핑이 모두 사라졌다. 살아 있는 할당은 봇 생성 후 862,240바이트에서 228,320바이트로 줄었고 RSS는 8.9 MiB로 내려갔다.
- 승인 후와 recall 후의 `heap -s` 결과는 모두 살아 있는 할당 4,528개, 575,648바이트였다. 같은 구간에서 `vmmap`의 malloc 상주량은 1,792 KiB에서 2,432 KiB로 늘었고, 스왑량은 1,040 KiB에서 592 KiB로 줄었다.

#### 회복 기준 변경과 판정(2026-12-10, 메인 세션 결정)

회복 기준을 "작업 30초 뒤 +5 MiB 이하"에서 "**DB 유휴 종료(마지막 DB 접근 5분 뒤) 30초 뒤 +5 MiB 이하**"로 바꿨다. +5 MiB·30초 기준은 메인 세션이 정한 것이고, 사용자가 정한 기준이 아니다. 바꾼 이유는 다음과 같다.

- 30초 뒤에 남은 증가분은 이 기능이 붙잡은 메모리가 아니다. 살아 있는 힙이 승인 뒤와 recall 뒤에 같았다(575,648바이트).
- 반복해도 늘지 않았다. 5회 반복에서 오히려 9.7~10.3 MiB로 내려왔다.
- 공용 SQLite 연결이 열려 있는 동안의 비용과, 할당자가 잡아 두는 페이지가 남은 몫이다. `origin/main`에서도 65,536줄 문서를 열고 닫은 뒤 +6.0 MiB가 남았다.

**판정: 통과.** 측정값은 DB 열기 실험(`krill repo list` → 봇 생성)에서 마지막 DB 접근 5분 5초 뒤 8.9 MiB였다.

- 이 실험의 시작값 5.7 MiB 대비로는 +3.2 MiB다.
- 같은 머신의 다른 데몬이 보인 일반 유휴값 7.4 MiB 대비로는 +1.5 MiB다.
- 어느 쪽 기준으로도 +5 MiB 안이다.

**한계:** 전체 시나리오(로그 20회·제안·승인·recall)를 마친 뒤 5분이 지난 값은 따로 재지 않았다. 다음에 상주 메모리를 측정할 때 함께 잰다.

전체 작업과 recall 단독 반복 모두 5회째 RSS가 1회째보다 낮았다. 처음 공용 DB를 열면서 상주량이 늘었고, 검색 뒤의 차이는 해제된 메모리를 할당자가 보유하거나 운영체제가 힙 페이지를 상주 상태로 유지하는 양상과 일치한다. 조사에서 누적 누수나 크기를 줄일 수 있는 봇 메모리 전용 캐시는 발견되지 않아 코드는 수정하지 않았다. 실험용 데몬 일곱 개는 각 PID에 `SIGTERM`을 보낸 뒤 프로세스와 소켓이 사라졌음을 확인했다.

## 2026-12-10 편집기 계획 6

`dev-inho/krill-ed-multi`에 여러 커서와 여러 선택을 구현했다. ⌘D로 다음 일치를 추가하고 ⌘⇧L로 모든 일치를 선택하며 Esc로 주 선택을 남긴다. Alt-클릭으로 커서를 추가하거나 제거하고 Alt-끌기로 줄마다 세로 범위를 선택한다. 선택은 최대 10,000개다. 한 번의 편집은 문서 줄과 UTF-16 열 기준으로 묶어 `doc.change`와 증분 문법 강조에 각각 한 번 보낸다. [계획 6](../superpowers/plans/2026-12-09-krill-editor-6-multi-cursor.md)

| 작업 | 변경 | 커밋 |
| --- | --- | --- |
| 1 | 상류 고정 커밋 확인과 사본 분석 정리 | `eb6a6ff` |
| 2 | 정렬된 선택 목록과 주 선택 | `8d7ea54` |
| 3 | 일괄 편집 엔진과 역변경 기록 | `503dd5e` |
| 4 | 줄바꿈·들여쓰기·주석·이동·복제·삭제 | `6d7e037` |
| 5 | 여러 선택 복사·잘라내기·붙여넣기 | `996b237` |
| 6 | 여러 커서 이동과 선택 확장 | `7bd2634` |
| 7 | 주 커서 한글 조합과 확정 글 복제 | `deb69e9` |
| 8 | 화면 범위 그리기와 캐럿 유휴 전환 | `0ecffba` |
| 9 | ⌘D·⌘⇧L·Esc | `d139ba2` |
| 10 | Alt-클릭과 Alt-끌기 | `da273d8` |
| 11 | 정규 경로의 문서 변경·강조 갱신 | `d78e811` |
| 12 | 100개 커서 프로필 측정과 편집·강조 최적화 | `49f2d49` |
| 후속 | 계획 5가 들어간 main 병합 | `fec166a` |
| 후속 | 편집과 문단 배치 비용 절감, 분할 뷰 강조 갱신 확인 | `db7ac46`, `918095e` |

| 검토 항목 | 통과한 시험 |
| --- | --- |
| 닿은 접힘만 열고 문서 줄로 편집 | `fold_touch_expands_only_touched_chunk` |
| 여러 커서에서 이모지와 겹친 삭제 처리 | `backspace_after_emoji_at_each_cursor`, `overlapping_deletes_on_same_line_clip` |
| 끝 줄바꿈이 있는 CRLF 클립보드 분배 | `paste_crlf_with_trailing_break_per_cursor` |
| 임대·크기 제한 문서의 선택과 편집 차단 | `read_only_allows_selection_blocks_edit`, `large_document_allows_selection_blocks_edit` |
| 한글 표시와 취소, 받침 이동, 확정 묶음 | `korean_composition_primary_only_then_replicated`, `korean_backspace_cancel_leaves_no_jamo_anywhere`, `korean_batchim_moves_to_next_syllable`, `korean_commit_sends_only_final_syllable_in_one_batch` |
| RPC·강조 갱신 횟수, 진행 중 변경과 역변경 | `multi_cursor_edit_sends_one_doc_change`, `multi_cursor_edit_calls_highlighter_edit_once`, `batches_coalesce_sequentially_while_in_flight`, `undo_sends_inverse_as_one_doc_change` |
| 원격 편집, 완성 수락과 여러 선택 | `remote_changes_keep_secondary_carets`, `remote_full_replacement_keeps_only_the_primary`, `completion_accept_applies_to_primary_only` |
| 보이는 선택만 그림, 5초 유휴 후 캐럿 고정 | `paints_only_visible_selections`, `multiple_carets_share_the_idle_blink_timer`, `p13_pointer_motion_keeps_caret_blink_phase` |
| Rust 강조의 일괄 처리와 순차 적용이 같은 결과 | `descending_line_batch_matches_sequential_tree_edits`, `descending_line_batch_preserves_fallback_inputs`, `descending_line_batch_clamps_against_each_current_line` |

상류 HEAD와 고정 커밋 `7426377`이 같았다. 사본 단독 `flutter analyze`에서 발견한 기존 14건은 색과 키 API 이관, 미사용 코드 제거로 해결했다. Cupertino 선택 핸들은 `material_ui`가 이미 가져오는 `cupertino_ui`를 쓴다. Profile 드라이버는 기존 전이 SDK 의존성 `flutter_driver`를 직접 개발 의존성으로 선언했다. [사본 패치](../../app/third_party/re_editor/PATCHES.md)

편집 엔진은 변경 사이의 줄을 한 번 순회하고, 손대지 않은 전체 줄 묶음은 재사용한다. 1,000개 캐럿을 쓰는 디버그 회귀 시험은 워밍업 뒤 세 번의 조작 시간 중앙값을 50 ms 기준으로 확인한다. 단어 경계 이동은 방향 이름과 실제 바인딩 방향이 다른 상류 메서드를 기존 키와 함께 쓴다. 세로 선택은 두 x 좌표가 모두 줄 끝을 넘을 때만 끝에 접힌 캐럿을 둔다.

성능 측정에 맞춰 여러 커서 편집에서 줄 목록의 임시 사본을 없애고, 강조 갱신에서 기존 문단을 최대 256개까지 재사용한다. 큰 내림차순 단일 줄 변경 묶음은 Rust 강조기에서 한 번에 적용한다. Rust 회귀 시험 세 개가 일반 순차 적용과 같은 텍스트·줄 인덱스·tree-sitter 편집을 확인한다. 순서가 다르거나 줄바꿈을 건드리는 변경과 현재 줄에서 UTF-16 위치 보정이 필요한 변경은 기존 순차 적용 경로를 쓴다.

계획 5가 들어간 `origin/main` `ad5aa28`을 `fec166a`로 병합했다. 충돌한 상태 문서는 main의 전체 현황과 계획 6의 기록을 모두 보존했다. 사본은 계획 4의 패치 위에서 계획 5가 사용하는 API와 P-MC를 유지한다.

Mac mini M1에서 병합 직후 타임라인을 기록했다. B의 화면에는 편집 대상 46줄이 들어왔다. 입력마다 본문 위젯 하나를 빌드하고 문단 46개를 배치했다. 화면의 같은 46줄을 조회한 A에서는 편집된 한 줄만 배치했다. B의 span 빌더 호출 합계 p95는 0.170 ms, 문단 배치 합계는 6.061 ms였다. Stopwatch 내에서 가장 큰 구간은 A의 편집 엔진과 B의 네이티브 강조 갱신이었다. 강조 갱신을 대기 중인 텍스트 편집과 함께 배치하고, 접힘 없는 줄 묶음의 줄 수와 장식 없는 문단의 네이티브 글자 스타일을 재사용했다. [계측 방법과 패치 접점](../../app/third_party/re_editor/PATCHES.md#p-mc-여러-커서)

`flutter pub get`과 `flutter gen-l10n`을 실행했다. 최종 `flutter analyze`는 앱과 사본 모두 진단 0건이었다. `flutter test`는 앱 330개 통과·4개 제외, re_editor 사본 90개 통과였다. 앞선 두 Rust 실행에서 데몬 시작, CLI, holder, 브라우저, 오케스트레이션 시험 중 일부가 실패했다. Flutter 검사와 Profile을 마친 뒤 실행한 `CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=1 scripts/check-rust.sh`는 Rust 시험 1,284개를 통과했고 6개를 제외했다. `CARGO_BUILD_JOBS=4 cargo build --release --locked`도 성공했다.

수정 후 컴파일러가 관측되지 않은 두 Profile 실행의 A 연산/Build/Raster p95는 15.420/16.523/4.762 ms와 7.065/11.134/2.896 ms였다. B는 4.386/30.826/1.601 ms와 4.373/61.325/2.281 ms였다. 두 실행 모두 각 250회 편집과 250프레임을 수집했다. A·B 연산과 Build는 기준을 초과했다. A·B Raster, 전체 일치 100개 선택·입력, Undo·Redo는 기준을 충족했다. Profile 실행과 별개로 Rust 통합 시험은 진행 중이었다. [두 실행의 전체 수치와 추가 최적화 범위](../../app/third_party/re_editor/PATCHES.md#수정-후-profile-두-번)

2026-12-10 사용자 결정: 기능과 시험이 모두 통과해 성능 기준 미달인 채로 main에 병합했다. 두 측정은 다른 빌드가 함께 도는 Mac mini에서 잰 값이라 서로 두 배씩 차이가 났다. 한가한 기기에서 다시 측정하는 일과, 줄바꿈 없는 문단 배치·세그먼트 복사·강조 FFI 최적화는 후속 작업으로 남긴다. 합격선은 바꾸지 않았다.

macOS 두벌식 실기 확인은 대기 중이다. Alt-클릭으로 커서 두 개를 놓고 받침이 다음 음절로 이동할 때 확정된 음절은 두 곳에 들어가고 새 조합은 주 커서에만 표시되는지 확인한다. Backspace로 조합을 취소한 뒤 자모가 남는지와 후보 창이 주 커서를 따라가는지도 확인한다.

### 여러 커서 편집 성능 후속

`dev-inho/krill-ed-multi-perf`에서 같은 원문의 기본·강조 문단을 함께 캐시하고, 가로 스크롤 너비를 필요한 시점에 한 번만 읽도록 했다. 줄 수를 유지하는 편집에서는 변경한 세그먼트만 한 번씩 복사하고, 이미 문서 순서에 있는 편집과 선택은 정렬을 생략한다. 네이티브 강조기는 기존 줄 시작점을 바이트 차이만큼 이동하며, 같은 문서 버전과 범위에 대한 강조 조회를 공유한다. 동일한 문자열을 적용하는 여러 단일 줄 변경은 그 문자열을 FFI로 한 번만 보낸다.

Flutter Rust Bridge가 생성한 `frb_generated.rs`의 `Highlighter_edit_same_line` 바인딩은 FFI 메시지 버퍼를 읽기 위해 `unsafe` 블록을 사용한다.

디버그 Stopwatch 중앙값은 문단의 강조 갱신이 823→437 µs, 흩어진 커서 100개의 입력·Backspace가 343→231 µs와 551→443 µs였다. 모인 커서 100개의 네이티브 강조 삽입은 195→48–72 µs, 삭제는 189→42–70 µs였다. Profile 합격 여부는 다른 빌드와 시험이 끝난 macOS 기기에서 두 번 측정해 판단한다. [측정 절차](../../app/third_party/re_editor/PATCHES.md#후속-최적화-profile-재측정)

2026-12-11에 맥북(Apple M3 Pro, macOS 27.2.1, Flutter 3.50.1)에서 `6e9324c8`과 릴리스 브리지로 절차대로 두 번 재측정했다. 각 실행은 1분 평균 부하가 3 미만일 때 시작했다(2.44, 2.79). A·B는 각각 250회 편집과 250프레임을 수집했다.

| 항목 | 기준 | 1회 | 2회 |
| --- | --- | --- | --- |
| A 연산/Build/Raster p95 (ms) | 4 / 8.33 / 8.33 | 0.620 / 2.662 / 1.720 | 0.664 / 2.635 / 1.387 |
| B 연산/Build/Raster p95 (ms) | 4 / 8.33 / 8.33 | 0.514 / 6.938 / 1.118 | 0.403 / 4.283 / 0.993 |
| C 선택 100개 / 입력 (ms) | 16.7 | 1.687 / 0.252 | 1.629 / 0.267 |
| D Undo / Redo (ms) | 16.7 | 0.649 / 0.194 | 1.448 / 0.283 |

두 실행 모두 모든 항목이 합격선을 충족했다. 계획 6의 성능 기준 미달 기록은 이 재측정으로 해소됐다.

앱과 사본의 `flutter analyze`는 진단 0건이었다. 릴리스 브리지를 연결해 실행한 `flutter test`는 앱 336개와 사본 93개가 통과했다. `CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=1 scripts/check-rust.sh`는 Rust 시험 1,285개를 통과했고 6개를 제외했다. `CARGO_BUILD_JOBS=4 cargo build --release --locked`도 통과했다.

## 2026-12-10 편집기 계획 5 재리뷰 후속

- 숨긴 탭을 닫아 문서의 마지막 참조가 해제되면 정규 경로의 진단을 지운다. 단순 화면 전환 중에는 진단을 보존한다. `diagnostics_are_removed_when_the_hidden_document_closes`
- 서버발 편집이 실제 적용을 시작하면 55초 만료 타이머를 해제한다. 마감 직전에 선택한 편집이 진행 중일 때 재실행 안내가 뜨지 않는다. `accepted_server_edit_does_not_expire_during_apply`

`origin/main`의 `8c979f4`를 작업 브랜치에 반영했다. `flutter analyze`는 문제 0건, 릴리스 브리지를 사용한 `flutter test`는 324개 통과였다.

## 2026-12-10 편집기 계획 5 리뷰 후속

[계획 5](../superpowers/plans/2026-12-09-krill-editor-5-desktop-intelligence.md)의 독립 리뷰에서 확인한 다섯 건을 수정했다. 변경 전에 새 회귀 시험의 실패를 확인했다.

| 항목 | 수정과 회귀 시험 |
| --- | --- |
| 지연 LSP 응답 | 브리지의 RPC 소켓 대기를 Tokio의 블로킹 풀로 이동했다. Rust·Dart 바인딩을 재생성했고 새 의존성은 없다. `delayed_lsp_does_not_block_document_updates_or_cancellation`에서 가짜 서버가 LSP 응답을 보류해도 `doc.change`와 `lsp.cancel`이 먼저 끝난다. |
| Enter 완성 | 기존 목록을 거른 뒤 Enter는 현재 캐럿까지 치환하고 Tab은 식별자 끝까지 바꾼다. `enter_replaces_the_typed_prefix_and_keeps_the_suffix` |
| 탭 전환과 진단 | 편집기 숨김 중에도 진단을 보관 상한 안에 유지하고 새 진단을 받는다. 상태 조회는 화면이 숨겨지면 멈춘다. `diagnostics_survive_hidden_editor_and_accept_new_publications` |
| 이름 바꾸기 다시 계산 | 원래 식별자 위치에 문서 변경을 반영한다. 식별자가 바뀌었거나 위치를 확인할 수 없으면 이름을 다시 묻는다. `recompute_follows_the_original_identifier_across_edits`, `recompute_prompts_again_when_the_original_identifier_was_replaced` |
| 서버발 편집 만료 | 앱에서 요청을 받은 뒤 55초에 미리보기를 닫고 적용 실패와 안내를 보낸다. 데몬의 60초 제한 전에 답할 여유를 둔다. `server_edit_expiry_closes_preview_and_prevents_late_apply` |

리뷰 수정 후 격리 macOS Profile 앱에서 시작 시 GC 객체 수를 다시 검사했다. 계획 4의 편집기 클래스와 계획 5의 코드 분석 클래스 등 검사한 16개 클래스가 각각 0개였다.

`752b19c`에서 main을 병합하고 `b0dbaa4`에서 브리지 블로킹 호출을 분리했다. 최종 `CARGO_BUILD_JOBS=4 scripts/check-rust.sh`에서 Rust 1,281개 통과, 실패 0개, 기본 제외 6개를 확인했다. `cargo build --release`가 통과했고 `flutter analyze`는 문제 0건, 릴리스 브리지를 사용한 `flutter test`는 322개 모두 통과했다.

## 2026-12-10 편집기 계획 5와 main 병합

`origin/main`의 `96a71fc`를 편집기 계획 5 브랜치에 병합했다. 파일·변경 열기는 첫 사용자 동작에서 `DesktopEditorSession.openTabs`를 호출한다. 코드 분석 세션과 상태 조회는 연결이 살아 있고 활성 편집기 문서가 붙었을 때 시작한다. 첫 파일을 여는 시험에서 발견한 거터 갱신 오류는 렌더 레이아웃이 끝난 뒤 보이는 줄을 반영하도록 고쳤다.

`flutter analyze` 문제 0건, 릴리스 Rust 브리지를 사용한 앱 시험 317개, 사본의 P13 유휴 캐럿 시험 2개가 통과했다. Rust 전체 검사는 1,280개 통과, 실패 0개, 기본 제외 6개다. 릴리스 빌드를 완료했고 위키와 편집기의 `git.show`, 소스 컨트롤의 `git.show_commit`을 함께 검증했다.

격리한 macOS Profile 앱을 시작하고 VM 서비스에서 GC 후 확인한 편집기 클래스 16개의 인스턴스가 모두 0개였다. `EditorTabs`, `DocRegistry`, `MachineEditorRpc`, `DesktopIntelSession`, `CapabilityRegistry`, `LspStatusModel`과 진단·빠른 열기·실행 캐시를 포함했다.

## 2026-12-10 편집기 계획 5

`origin/main`의 `80fb58b` 위에서 [편집기 계획 5](../superpowers/plans/2026-12-09-krill-editor-5-desktop-intelligence.md)의 작업 1–21을 `dev-inho/krill-ed-intel`에 구현했다. 작업마다 관련 시험이 실패하는 것을 확인한 뒤 구현했고, 커밋 전에 Flutter 분석과 전체 시험을 통과시켰다.

| 작업 | 내용 | 커밋 | Flutter 통과 |
| --- | --- | --- | --- |
| 1 | RPC 오류 데이터 | `68f8e3f` | 181, 제외 2 |
| 2 | LSP 클라이언트와 편집기 어댑터 | `8563e11` | 202, 제외 3 |
| 3 | 진단 저장소와 LSP 이벤트 | `1d09b53` | 216 |
| 4 | 진단 밑줄과 의미 강조 | `e2b91d9` | 222 |
| 5 | 좌표 변환과 팝업 배치 | `8bf9f51` | 228 |
| 6 | 비동기 자동 완성 | `8dae41a` | 237 |
| 7 | 시그니처 도움말 | `6f32f34` | 241 |
| 8 | hover 설명 | `a6c1aff` | 246 |
| 9 | 진단 거터와 문제 목록 | `d65b28a` | 249 |
| 10 | 정의 이동과 사용처 | `6d4d728` | 254 |
| 11 | 호출·타입 계층 | `540899a` | 258 |
| 12 | 여러 파일 편집의 미리보기와 원자 적용 | `5fc4acb` | 266 |
| 13 | 이름 바꾸기 | `adedc8d` | 271 |
| 14 | 코드 액션과 서버발 편집 요청 | `f0d5a7a` | 276 |
| 15 | 문서·작업 공간 심볼 | `0905750` | 280 |
| 16 | 서식과 인레이 힌트 | `14a6cb2` | 284 |
| 17 | 언어 서버 상태와 설치 안내 | `77c395f` | 288 |
| 18 | 저장소 검색·바꾸기 | `2cabfc2` | 295 |
| 19 | 빠른 열기 | `5db1232` | 300 |
| 20 | 테스트·main 거터 실행 | `69e2ee4` | 306 |
| 21 | 단축키·명령 팔레트·문맥 메뉴 | `3a3088e` | 313 |
| 후속 | 닫는 분할 창이 받은 서버발 편집만 취소 | `d5609b9` | 315 |

### 검증

macOS에서 `CARGO_BUILD_JOBS=4 scripts/check-rust.sh`가 통과했다. Rust 시험 1,100개 통과, 실패 0개, 기본 제외 6개다. 저장소 구조 검사, 포맷, Clippy, rustdoc, Cargo 보안·라이선스·출처 검사와 `CARGO_BUILD_JOBS=4 cargo build --release`도 통과했다. `flutter analyze`는 문제 0건이었고, 릴리스 Rust 브리지를 사용하는 `flutter test`는 315개 모두 통과했다. 작업 14의 첫 Rust 전체 검사에서 CLI 시험 네 개가 시간 초과됐으며, 시험 스레드를 두 개로 제한한 재실행과 최종 검사에서 모두 통과했다.

| 검토 항목 | 통과한 시험 |
| --- | --- |
| 서버발 편집 미리보기 닫기와 알 수 없는 토큰 요청에 응답 | `apply_edit_preview_closed_replies_not_applied`, `unknown_server_request_with_token_replies_null`, `closing_a_pane_cancels_only_its_server_edit`, `closing_preview_owner_during_unmount_dismisses_route` |
| 늦은 완성·hover 응답 폐기와 요청 취소 | `stale_completion_for_previous_generation_dropped`, `new_request_cancels_previous`, `hover_response_after_pointer_moved_is_dropped`, `workspace_mode_debounces_150ms_and_cancels_previous` |
| 한글과 이모지가 섞인 줄의 UTF-16 열 | `underline_with_hangul_and_emoji_uses_utf16_columns` |
| 프로젝트 밖 탐색과 편집 차단 | `location_outside_project_shows_message`, `forbidden_file_in_preview_blocks_apply` |
| 검색 뒤 바뀐 파일의 치환 제외 | `file_changed_since_search_is_excluded` |
| 상태 조회와 단축키의 가시성·포커스 | `status_timers_stop_when_not_visible`, `shortcuts_only_when_editor_focused_terminal_gets_keys`, `not_installed_hides_all_lsp_commands_but_keeps_search_and_quick_open` |
| 실행 인자·작업 폴더·새 탭과 충돌 처리 | `launch_calls_run_with_shell_wrapped_command_and_target_cwd_and_adds_tab`, `layout_conflict_keeps_terminal_and_shows_toast` |

### 구현 조정

- `doc.open`이 돌려주는 정규 경로를 문서 레지스트리, 진단과 파일 탐색에 사용한다. 기존 앱의 데스크톱 팝업·편집기·거터와 `appLocalizationsDelegates`를 연결하고 영어·한국어 현지화 코드를 재생성했다.
- 데몬이 최대 30초 뒤에 돌려주는 LSP 결과나 오류를 앱이 받을 수 있도록, Rust 브리지에서 `lsp.request`의 전송 대기 시간을 5초에서 35초로 늘렸다. 데몬 RPC의 요청·응답 형태와 오류 코드는 기존 계약을 따른다.
- 빠른 열기는 루트 하나의 경로 목록과 최대 20개의 최근 파일을 보관한다. 편집기 탭이 화면에서 사라지면 경로 목록과 사용처 캐시를 비우고 LSP 상태 조회를 멈춘다. 진단은 리뷰 후속에서 보관 상한 안에 유지하도록 바꿨다. 실행 대상 위치와 작업 폴더 조회는 같은 문서의 분할 창이 공유한다.

### 실기 확인

2026-12-11에 이 워크트리의 macOS 릴리스 앱으로 시험 파일을 열었다. Orca 백그라운드 자동화와 별도 데몬을 사용했다. 언어 서버 설치 여부는 `app/tool/editor_servers.sh`로 확인했다. 공통 저장소 검색에서 `README.md`와 `nested/notes.txt`를 찾고, 모두 바꾸기 미리보기를 적용한 뒤 두 파일의 내용을 확인했다.

| 언어 | PATH | GUI |
| --- | --- | --- |
| Rust | 기본 환경에서 `missing`, 시험용 도구 체인에서 `ok` | 기본 환경에서는 `rustup component add rust-analyzer` 설치 안내가 표시됐다. 시험용 도구 체인에서는 `rust-analyzer` 실행과 인레이 힌트를 확인했다. `main` 거터에서 `cargo run`을 실행했고 새 터미널에 `KRILL_RUST_RUN_OK editor`가 표시됐다. |
| TypeScript·JavaScript | missing | 두 언어의 설치 안내 띠에 `npm i -g @vtsls/language-server`가 표시됐다. 분석과 실행 시험은 건너뛰었다. |
| Dart | ok | `sample.dart`를 빠른 열기로 열었다. 타입 진단, `greet` 설명, `helper.dart`로 정의 이동, 인레이 힌트가 표시됐다. 거터에서 `dart smoke`를 실행해 테스트 1개를 통과했다. |
| Java·Kotlin·C# | missing | 설치 안내 띠에 각각 `brew install jdtls`, `brew install JetBrains/utils/kotlin-lsp`, `dotnet tool install -g csharp-ls`가 표시됐다. 분석과 실행 시험은 건너뛰었다. |
| C | ok | `main.c`를 빠른 열기로 열었다. 미선언 식별자 진단, `sum` 설명, `helper.h`로 정의 이동과 인레이 힌트를 확인했다. `main` 실행 버튼은 비활성 상태였다. |
| Python | ok | `test_sample.py`를 빠른 열기로 열었고 거터에서 실행한 pytest 테스트 1개가 통과했다. 초기 설정 알림을 보낸 뒤(`84fec490`) 타입 진단, `greet` 설명, `helper.py`로 정의 이동, 사용처 3곳을 확인했다. 두 파일의 이름 바꾸기를 미리 보고 적용한 뒤 열린 두 탭의 이름이 즉시 바뀌는 것을 확인했다. |
| Go | missing | 설치 안내 띠에 `go install golang.org/x/tools/gopls@latest`가 표시됐다. 분석과 실행 시험은 건너뛰었다. |

같은 날, 이름 바꾸기를 요청한 앱에도 데몬이 문서 변경 이벤트를 보내도록 수정했다(`25190d90`). 재연결을 확인하기 위해 같은 기기의 원격 데몬과 연결을 끊고, 기존 탭에서 열려 있던 문서를 별도 클라이언트에서 편집했다. 연결을 복구하자 기존 탭에 최신 텍스트, 미저장 표시, 다시 불러왔다는 안내가 나타났다. `scripts/check-rust.sh`에서 1,492개, `flutter test`에서 517개가 통과했다.

2026-12-11 후속 점검에서 기본 PATH의 `rust-analyzer`가 rustup 프록시임을 확인했다. 저장소의 `rust-toolchain.toml`이 선택한 1.96.1에는 분석기 컴포넌트가 없었다. 기존 데몬의 LSP 로그에는 `Unknown binary 'rust-analyzer' in official toolchain '1.96.1-aarch64-apple-darwin'`이 남았다. 프록시는 초기화 응답을 보내기 전에 종료했고 데몬은 `lsp_unavailable`의 `server_exited`를 반환했다. `ca851528`은 언어 서버와 같은 작업 폴더와 환경에서 `rustup which rust-analyzer`를 실행해 미설치 상태를 확인한다. 이 조회에서는 도구 체인 자동 설치를 끈다. 저장소의 도구 체인에 분석기를 설치하려면 `rustup component add rust-analyzer --toolchain 1.96.1`을 실행한다. 실기 시험에서는 임시 `RUSTUP_HOME`의 도구 체인 사본에 `rust-analyzer`와 `rust-src`를 추가했다.

| 후속 실기 항목 | 판정 | 근거 |
| --- | --- | --- |
| 완성·시그니처 도움말 | 미통과 | Rust에서 두 팔레트 명령을 실행해 `textDocument/completion`과 `textDocument/signatureHelp` 요청을 확인했다. 백그라운드 조작 중 두 팝업은 표시되지 않았다. 별도 RPC로는 `fn greet(name: &str) -> String` 시그니처와 완성 후보를 받았다. |
| Python 이외의 사용처·이름 바꾸기 | 통과 | Rust `greet`의 사용처 두 곳을 확인하고, 모듈 `helper`를 `greeting`으로 바꿔 선언과 가져오기 경로가 갱신되는 것을 확인했다. |
| 빠른 수정·문서 심볼·서식·의미 강조 | 통과 | Rust 코드 액션의 미리보기를 적용해 `absent.rs`를 만들었다. 문서 심볼 목록에 `greeting`과 `main`이 표시됐다. C 서식 명령은 `n*2`를 `n * 2`로 바꿨다. Rust 서버 초기화 전후에 같은 `helper` 토큰이 회색에서 노란색으로 바뀌었고, 앱이 `textDocument/semanticTokens/full`을 요청했다. |
| 호출 계층 | 통과 | Rust `greet`의 호출 계층을 열고 펼쳤을 때 호출자 `main`이 표시됐다. |
| 네 번째 서버가 가장 오래된 서버를 종료 | 통과 | Rust, C, Dart 탭을 차례로 열고 Python 탭을 열었다. Rust 서버가 상태 목록에서 빠지고 해당 프로세스가 종료됐다. C, Dart, Python 서버는 실행 상태였다. |
| 상태줄에서 서버 종료 | 통과 | Python 탭의 상태줄에서 정지 버튼을 눌렀다. ‘언어 서버 꺼짐’ 표시와 pyright 프로세스 종료를 확인했다. |
| 파일 이동 리팩터링 미리보기·적용 | 통과 | Rust 모듈 이름 바꾸기의 미리보기에 `main.rs`의 수정 두 곳과 파일 이름 변경이 표시됐다. 적용 후 디스크에서 `helper.rs`가 `greeting.rs`로 바뀌었고, `main.rs`를 저장한 뒤 선언과 가져오기 경로도 확인했다. |
| 사용처를 다시 요청하면 앞 요청을 취소 | 통과 | 격리 소켓 중계에서 첫 응답의 앱 전달을 지연했다. 두 번째 사용처 요청 직전에 앱이 첫 요청의 ID로 `lsp.cancel`을 보냈다. 데몬이 처리 중인 요청을 취소하는 경로는 `lsp::cancel_from_same_connection_while_pending`에서 통과했다. |
| 편집기 탭을 모두 닫으면 조회 중단 | 통과 | 마지막 탭을 닫기 전 30초 간격의 `lsp.status` 호출을 확인했다. GUI에서 탭을 닫고 `doc.close`를 확인한 뒤 33초 동안 같은 앱 연결에서 상태 조회와 언어 서버 요청이 없었다. |

편집기 계획 5의 전체 실기 판정은 미확인이다. 완성과 시그니처 도움말의 팝업, 지원 서버의 타입 계층 표시를 확인해야 한다.

`8d608325`는 봇 실행과 Unix 완료 검증에서 스냅샷에 빠진 `HOME`, `USER`, `LOGNAME`, `SHELL`, `PATH`, `TMPDIR`를 데몬 환경으로 채운다. 기존 스냅샷과 명시적으로 추가한 값을 우선한다. 봇 실행의 PATH 맨 앞에는 데몬의 실행 파일 디렉터리를 둔다. 회귀 시험은 봇과 완료 검증에서 각각 통과했다. `scripts/check-rust.sh`에서 1,495개가 통과하고 6개가 제외됐다. `flutter test`는 517개가 통과했다.

## 2026-12-10 Git 소스 컨트롤

[설계](../superpowers/specs/2026-12-10-krill-git-source-control-design.md)·[계획](../superpowers/plans/2026-12-10-krill-git-source-control.md)대로 데몬 RPC와 `krill git` CLI를 추가했다. GitHub만 지원하고 GUI 연동은 이후 GUI 작업에서 한다.

- RPC: `git.log`, `git.show_commit`, `git.branches`, `git.stage`, `git.unstage`, `git.commit`, `git.push`, `git.checkout`, `git.cherry_pick`, `git.revert`, `git.sequence`, `git.pr`, `git.pr_create`, `git.job`. 이벤트는 `git_changed`, `git_job`.
- `git.status`에 진행 중인 작업(`operation`)과 충돌 파일(`conflicts`)을 추가했다.
- 쓰기는 저장소마다 하나씩 실행하고(`git_busy`), 같은 `request_id`로 다시 보내면 첫 결과를 돌려준다. commit·push·PR 생성은 백그라운드 작업이다.
- 편집기의 `git.show`(커밋 시점 파일 내용)와 이름이 겹쳐 커밋 상세 RPC는 `git.show_commit`으로 정했다. CLI 명령은 `krill git show`다.

미룬 작은 문제: 작업 패닉 시 잠금이 남음, 30초 시간 초과가 `git_failed`로 보고됨, 끊긴 checkout의 `index.lock` 안내 없음, 이미 적용된 커밋의 cherry-pick이 파일 없는 충돌로 보고됨, `--path`를 준 stage 경로가 현재 디렉터리 기준임, `gh auth status`의 모든 실패를 로그인 문제로 안내함.

검증: 편집기 계획 1–4·LSP·위키가 들어간 `origin/main`(`8057d85`)과 병합한 뒤 `scripts/check-rust.sh` 통과(테스트 1287개 통과, 실패 0, ignored 6), `cargo build --release --locked` 통과. 병합 충돌은 데몬의 모듈 선언·이벤트 변환·RPC 분기(위키와 git 양쪽 유지)와 이 문서였다. 앱(`app/`)은 바꾸지 않았다.

Windows 확인: 이벤트 `root` 표기를 검증하던 `stage_commit_job_and_events`는 `tests/rpc.rs`의 `#![cfg(unix)]` 아래에 있어 Windows CI에서 돌지 않았다. 그래서 플랫폼 조건 없는 단위 시험 `git_ops::tests::target_root_matches_status_root`를 추가해 이벤트에 쓰는 root와 `git.status`의 root가 같은지 Windows CI에서도 확인한다. 위키 병합(`d866625`) 뒤 main의 Windows CI가 `bots::home::tests::instructions_include_wiki_rules`에서 실패했다. 원인은 Windows 체크아웃(`core.autocrlf=true`)이 `include_str!`로 넣는 `assets/bots/*.md`를 CRLF로 바꾼 것이다. macOS에서 `core.autocrlf=true`로 클론해 같은 실패를 재현했다. `.gitattributes`에서 이 파일들을 `eol=lf`로 고정해, 같은 클론에서 시험이 통과하는 것을 확인했다. 위키 문구와 동작은 바꾸지 않았다.

## 2026-12-10 편집기 계획 4 시작 메모리 통과 판정

사용자가 시작 메모리 기준을 승인했다. 시작 시 GC 후 편집기 인스턴스가 0개이고, 이전 앱과 현재 앱의 교차 쌍별 footprint 차이 중앙값이 ±5 MiB 이내면 시작 메모리를 통과한 것으로 본다. 지연 초기화 후에도 AOT 코드 관련 객체와 상주 코드·상수 페이지가 약 2 MiB 늘었고, 실행 간 footprint도 달랐다. macOS용 Flutter는 Dart 코드 지연 로드를 지원하지 않아 인스턴스 수와 footprint 기준을 함께 적용한다. [계획 4](../superpowers/plans/2026-12-09-krill-editor-4-desktop-editor.md)

아래의 기존 교차 footprint 6쌍과 편집기 시나리오 3회의 원본 JSON에 새 판정식을 적용했다. GC 후 객체 수는 같은 최종 빌드를 대상으로 이전에 따로 저장한 시작 상태 VM 서비스 스냅샷에서 확인했다. 새 스크립트는 이후 측정에서 각 현재 앱의 footprint 표본을 먼저 채취하고 VM 서비스에 GC와 객체 수를 요청한다.

```json
{
  "median": {
    "baseline_delta_mib": 3.359375,
    "diff10k_mib": 186.00121307373047,
    "closed_mib": 137.54808807373047,
    "open50k": {
      "first_frame_ms": 306.348,
      "build_p95_ms": 4.235,
      "raster_p95_ms": 1.556,
      "editable": true
    }
  },
  "startup_editor_objects": {
    "EditorTabs": 0,
    "DocRegistry": 0,
    "MachineEditorRpc": 0,
    "EditorDocument": 0,
    "EditorTab": 0,
    "SpanCache": 0
  },
  "pass": true
}
```

시작 footprint 차이는 +3.36 MiB로 새 기준을 통과했다. 1만 줄 diff는 시작 상태보다 56.14 MiB, 탭을 닫은 뒤에는 7.69 MiB 늘었다. 5만 줄 파일의 편집 가능 여부와 두 프레임 p95도 기존 기준을 통과했다. `flutter analyze`는 문제 0건, 릴리스 브리지를 사용한 앱 `flutter test`는 181개가 통과했다.

## 2026-12-10 편집기 시작 메모리 지연 초기화와 교차 측정

정규 경로와 탭 수정이 포함된 `origin/main`(`80fb58b`)을 병합했다. 파일·변경·터미널 링크로 편집기를 처음 열 때 `EditorTabs`, `DocRegistry`, 문서 RPC 연결 객체와 콜백을 만든다. 문서 이벤트와 재연결 스트림은 구독을 요청할 때 만든다. 기기를 바꿔도 탭이 남아 있는 기기의 편집 상태는 유지한다. 편집기를 열지 않는 Profile 측정에서는 편집기 자동화도 시작하지 않는다.

EditorConfig 탐색과 문법 강조 파서·span 캐시는 이미 문서를 처음 열 때 생성하므로 시작 경로에서 추가로 줄일 할당이 없었다. 편집기 문구는 공용 현지화 클래스의 문자열 접근자이며 독립적인 시작 초기화가 없다. Rust 브리지는 앱 시작 때 기기 목록과 세션 연결에 쓰이며, 생성된 브리지에 편집기 전용 초기화 호출은 없다. 문법 강조 브리지 호출은 문서를 열 때 실행한다.

포인터 움직임은 진행 중인 캐럿 깜박임 타이머를 다시 만들지 않고 유휴 시점만 늦춘다. 이미 유휴 상태면 깜박임을 재개한다. 포인터 움직임 뒤에는 500 ms 깜박임 주기의 다음 틱부터 5초를 세어, 입력 후 최소 5초가 지난 뒤 캐럿을 고정한다. 편집기 준비 대기 두 번과 유휴 대기를 포함하도록 측정 마커 대기 상한을 40초에서 60초로 늘렸다.

### 공식 Profile 측정

M3 Pro, macOS 27.2.1, Flutter 3.50.1에서 기존 이전 Profile 앱을 다시 빌드하지 않고 사용했다. 두 앱의 arm64 Flutter 엔진은 같은 UUID였다. 같은 릴리스 데몬으로 시작 시나리오를 여섯 쌍 실행했으며, 쌍마다 먼저 실행하는 앱을 바꿨다. diff·닫기·5만 줄 파일은 각각 세 번 실행했다.

| 쌍 | 실행 순서 | 이전 (MiB) | 현재 (MiB) | 현재 − 이전 (MiB) |
| --- | --- | ---: | ---: | ---: |
| 1 | 이전 → 현재 | 126.89 | 129.44 | +2.55 |
| 2 | 현재 → 이전 | 126.14 | 130.19 | +4.05 |
| 3 | 이전 → 현재 | 121.66 | 130.13 | +8.47 |
| 4 | 현재 → 이전 | 127.03 | 124.63 | −2.41 |
| 5 | 이전 → 현재 | 121.56 | 129.80 | +8.23 |
| 6 | 현재 → 이전 | 127.25 | 129.92 | +2.67 |
| 중앙값 | | 126.52 | 129.86 | **+3.36** |

쌍별 시작 차이의 중앙값이 당시 ±3 MiB 한도를 0.36 MiB 넘어 최초 판정은 `pass: false`였다. 이전 앱부터 실행한 세 쌍의 차이 중앙값은 +8.23 MiB, 현재 앱부터 실행한 세 쌍은 +2.67 MiB였다. 이전 앱의 시작 footprint 중앙값은 먼저 실행했을 때 121.66 MiB, 두 번째로 실행했을 때 127.03 MiB였다. 실행 순서별 표본은 세 개씩이므로 순서와 실행 간 변동의 효과를 분리할 수 없다.

| 시나리오 | 중앙값 | 기준 대비 |
| --- | --- | --- |
| 1만 줄 나란히 diff | 186.00 MiB | +56.14 MiB로 100 MiB 이하 |
| 탭을 닫고 5초 뒤 | 137.55 MiB | +7.69 MiB로 10 MiB 이하 |
| 5만 줄 파일 | 첫 프레임 306.348 ms, build p95 4.235 ms, raster p95 1.556 ms | 세 번 모두 편집 가능, 두 p95 모두 8.33 ms 이하 |

### 시작 메모리 구성과 남은 선택지

병합 직후 빌드, 탭·레지스트리만 지연한 중간 빌드, 스트림도 지연한 최종 빌드의 시작 상태를 같은 장비에서 비교했다. VM 서비스에서 GC 후 병합 직후 빌드의 `EditorTabs`, `DocRegistry`, `MachineEditorRpc`는 각각 하나였고 중간·최종 빌드는 모두 0개였다. 세 객체 자체의 크기는 합계 256 B였고 주 isolate의 라이브 힙은 중간 빌드에서 약 15.8 KiB 작았다. 마지막 단계에서는 `_AsyncBroadcastStreamController` 두 개(객체 자체 160 B)가 0개가 됐다. 이 단계의 전체 라이브 힙 차이는 1 KiB 미만이었다.

세 빌드의 실행 순서 여섯 가지를 각각 한 번씩 시험했다. 같은 회차의 footprint 차이를 구한 뒤 중앙값을 냈다. 탭·레지스트리 지연 단계는 −0.38 MiB(범위 −5.64~−0.14 MiB), 스트림 지연 단계는 +0.30 MiB(범위 −5.69~+5.03 MiB), 최종 빌드와 병합 직후 빌드의 차이는 −0.32 MiB였다. 스트림의 할당 제거는 확인했으며, 이 단계의 전체 footprint 절감량은 실행 간 편차에서 분리할 수 없었다.

별도로 이전 앱과 최종 앱에서 `footprint`, `vmmap`, VM 서비스와 `heap`을 비교했다. 진단 한 쌍의 footprint는 이전 127.06 MiB, 최종 124.72 MiB였다. 이 표본에서는 화면 버퍼가 각각 31.25 MiB 하나였으나 최종 앱의 미매핑 그래픽 부과분이 4.83 MiB 작았다. 공식 측정에서도 현재 앱이 더 작았던 쌍이 하나 있었다.

| 항목 | 이전 → 최종 |
| --- | --- |
| GC 후 Dart 라이브 힙 | 12.41→13.51 MiB. `InstructionsSection`, `Code`, `CodeSourceMap` 등 코드 관련 객체가 늘었다. |
| 앱 AOT 코드·상수 페이지 | `App.framework`의 상주 `__TEXT` 약 9.16→10.3 MiB. 이 매핑의 dirty는 양쪽 모두 0 KiB였다. |
| Rust 브리지 코드 페이지 | `libkrill_bridge.dylib`의 상주 `__TEXT` 1,232→1,216 KiB. 두 빌드는 같은 릴리스 데몬을 쓰지만 각 앱에 들어 있는 브리지를 로드했다. |
| 파일 태그가 없는 dirty 메모리 | `Untagged` +1.89 MiB. |
| malloc | `Malloc Small` dirty +0.38 MiB, malloc 메타데이터 dirty +0.17 MiB. `heap`의 네이티브 라이브 할당 전체는 약 +0.25 MiB였다. |

편집기를 열기 전에도 Dart AOT 코드·데이터와 런타임 메타데이터가 늘어 있다. 시작 화면에서 참조하는 편집기 코드를 줄여 이 비용을 더 낮출 수 있는지 확인할 수 있다. 실행 순서별 편차를 확인하려면 같은 기준과 대기 시간을 유지한 채 더 많은 교차 쌍을 측정하고 각 쌍의 그래픽 부과분도 함께 기록할 수 있다.

`scripts/check-rust.sh`와 `cargo build --release`가 통과했다. `flutter analyze`는 문제 0건, 릴리스 브리지를 사용한 앱 테스트는 181개, `re_editor` 테스트는 17개가 통과했다. 터미널의 첫 파일 열기에서 탭 관리자 생성, 줄·열 전달, 문서 임대 획득을 검사했다. 포인터 움직임 앞뒤로 캐럿 깜박임 위상과 유휴 진입을 검사했다.

## 2026-12-10 편집기 계획 4 유휴 캐럿과 재측정

`re_editor`의 캐럿은 키·포인터·IME 조합·선택 변경이 5초 동안 없으면 켜진 채로 깜박임을 멈춘다. 입력이 다시 들어오면 깜박임을 재개한다. 시험에서 5초 유휴 진입, 네 종류의 입력에 따른 재개, 유휴 중 IME 조합 밑줄 표시, 포커스를 잃은 뒤 캐럿이 숨는 동작을 확인했다. [사본 패치 P13](../../app/third_party/re_editor/PATCHES.md)

M3 Pro, macOS 27.2.1, Flutter 3.50.1에서 릴리스 브리지와 `--dart-define=KRILL_MEASURE_OPEN=env`로 빌드한 Profile 앱을 기본 3회 측정했다. 이전 Profile 앱은 기존 바이너리를 사용했다. 나란히 diff는 편집기 표시와 첫 문법 강조 이후 6.5초 동안 입력 없이 기다렸다. 탭을 닫는 시나리오는 같은 시간을 기다린 뒤 닫고 5초 후에 측정했다. JSON의 `runs`는 회차별 값이며, `median`은 판정에 쓴 각 지표의 중앙값이다.

| 회차 | 기준 (MiB) | 이전 기준 (MiB) | 1만 줄 diff (MiB) | 닫고 5초 뒤 (MiB) | 5만 줄 첫 프레임 (ms) | Build p95 (ms) | Raster p95 (ms) | 편집 가능 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 1 | 128.81 | 124.11 | 185.78 | 138.88 | 314.220 | 4.797 | 1.704 | 예 |
| 2 | 130.09 | 121.47 | 185.13 | 137.67 | 296.502 | 2.824 | 1.319 | 예 |
| 3 | 129.78 | 127.02 | 184.52 | 140.25 | 290.899 | 2.283 | 1.293 | 예 |
| 중앙값 | 129.78 | 124.11 | 185.13 | 138.88 | 296.502 | 2.824 | 1.319 | 예 |

중앙값 기준 diff 증가분은 55.34 MiB로 100 MiB 한도를 통과했다. 탭을 닫은 뒤 증가분은 9.09 MiB로 10 MiB 한도를 통과했다. 5만 줄 파일은 세 번 모두 편집 가능했고 build·raster p95도 각각 8.33 ms 이하였다. 편집기를 열기 전 기준이 이전 앱보다 5.67 MiB 높아 ±3 MiB 한도를 벗어났고, 종합 판정은 `pass: false`다. 회차별 기준 차이는 +4.70, +8.62, +2.77 MiB였다.

별도 진단에서 같은 앱으로 diff를 띄웠을 때 footprint는 실행 2.5~4.5초 구간 중앙값 357.34 MiB에서 7.5~8.4초 구간 중앙값 179.75 MiB로 줄었다. 유휴 diff의 31.25 MiB Flutter 화면 버퍼는 하나였고 미매핑 그래픽 부과분은 13.78 MiB였다. 아래 수정 전 진단에서 화면 버퍼 세 개와 121.78 MiB의 미매핑 그래픽 부과분이 관찰됐다. 입력 직후 깜박일 때의 메모리는 여전히 높다. 활성 상태에서도 줄이려면 캐럿의 별도 합성이나 Flutter 엔진의 백 버퍼 재사용을 검토할 수 있다. 탭을 닫은 별도 진단의 GC 후 `EditorDocument`와 `SpanCache`는 각각 0개였지만, Dart 힙 용량은 22.44 MiB로 편집기 미사용 상태보다 6.50 MiB 컸다.

시작 상태를 별도로 비교한 한 쌍에서 footprint는 이전 126.89 MiB, 현재 129.91 MiB였다. 양쪽 모두 31.25 MiB 화면 버퍼 하나와 같은 양의 그래픽 메모리를 사용했다. 현재 앱은 `Untagged` dirty 메모리가 2.31 MiB, `Malloc Small`이 0.41 MiB 더 컸다. GC 후 Dart 라이브 힙은 12.41→13.50 MiB로 늘어 이전 조사와 같았다. 공식 측정에서 이전 앱의 시작 footprint 범위가 5.55 MiB여서 실행 간 변동도 3 MiB 허용 폭을 넘었다. 시작 메모리를 더 줄이려면 편집기를 열기 전 `EditorTabs`·문서 레지스트리의 초기화와 편집기 기능이 추가한 코드·데이터 페이지의 비용을 따로 재고, 첫 사용까지 미룰 수 있는 부분을 찾아야 한다. 두 빌드의 실행 순서를 교차해 더 많은 표본을 확보하면 시작 메모리 차이의 반복 여부를 확인할 수 있다.

`scripts/check-rust.sh`, `cargo build --release`, `flutter analyze`를 통과했다. 릴리스 브리지로 앱의 Flutter 테스트 165개와 `re_editor` 사본 테스트 16개를 통과했다.

## 2026-12-10 편집기 계획 4 메모리 조사

M3 Pro, macOS 27.2.1, Flutter 3.50.1에서 `origin/main`의 `d28530f`를 Profile로 빌드했다. `app/tool/editor_measure.py`를 네 번 실행했다. 매 시나리오에서 앱과 데몬을 새로 시작했고 이전 Profile 앱은 이미 빌드된 파일을 사용했다.

| 회차 | 기준 (MiB) | 이전 기준 (MiB) | 1만 줄 diff (MiB) | 닫고 5초 뒤 (MiB) | diff 증가 (MiB) | 닫은 뒤 증가 (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 130.50 | 119.67 | 363.20 | 137.38 | 232.70 | 6.88 |
| 2 | 125.13 | 124.13 | 364.56 | 136.55 | 239.44 | 11.42 |
| 3 | 130.61 | 124.41 | 351.77 | 136.24 | 221.16 | 5.63 |
| 4 | 124.99 | 127.58 | 355.80 | 136.20 | 230.81 | 11.22 |

diff 증가분의 중앙값은 231.76 MiB이고, 기준 100 MiB를 네 번 모두 넘었다. 닫은 뒤 증가분은 5.63~11.42 MiB이고, 중앙값은 9.05 MiB다. 닫은 앱의 편차가 1.17 MiB였고, 열기 전 기준의 편차가 5.63 MiB여서 기준 선택에 따라 10 MiB 통과 여부가 바뀌었다. 이전 앱 대비 기준 차이는 −2.59~+10.83 MiB였고 네 번 중 두 번 ±3 MiB를 벗어났다. 별도 프로필에서 GC 후 Dart 힙은 이전 12.41 MiB, 현재 13.50 MiB였다. 초기 Dart 힙이 1.09 MiB 늘었고, 전체 footprint 차이의 크기와 방향은 실행마다 달랐다. 5만 줄 파일은 네 번 모두 편집 가능했고 build p95는 2.38~3.06 ms, raster p95는 1.33~1.43 ms였다.

### 열린 diff의 메모리 구성

같은 Profile 바이너리의 `footprint`와 `vmmap`을 비교한 한 쌍에서 앱이 130.84 MiB에서 358.22 MiB로 늘었다. `IOSurface`가 31.25→93.75 MiB, `Owned physical footprint (unmapped) (graphics)`의 부과분이 13.78→121.78 MiB, `IOAccelerator (graphics)`가 8.45→10.98 MiB였다. 이 세 항목이 증가분 중 173.03 MiB(76%)다. `vmmap`에서 Flutter가 만든 2560×1600 `w40a` 화면 버퍼는 하나당 31.25 MiB였고, 기준에서 하나, 열린 diff에서 세 개를 확인했다. 다른 열린 diff 표본에는 네 개가 있었다. `malloc_history` 스택은 이 버퍼를 `FlutterCompositor::CreateBackingStore`에서 만들었음을 보여 준다. 나머지 그래픽 부과분은 `vmmap`에서 개별 텍스처까지 식별할 수 없었다.

진단용 빌드에서 같은 diff를 유지하면서 입력 포커스만 해제했다가 복구했다. 50 ms 간격으로 찍은 두 번의 실험에서 안정 구간 중앙값이 399.91→187.19→329.78 MiB, 330.23→182.45→325.38 MiB였다. 포커스를 해제한 뒤에는 화면 버퍼 하나만 남았고, 미매핑 그래픽 부과분은 두 번 모두 121.78→13.78 MiB로 줄었다. `re_editor` 캐럿은 포커스가 있을 때 500 ms마다 다시 그려지고 Flutter macOS의 백 버퍼 캐시는 프레임이 1초 동안 없으면 비워진다. 이 동작과 포커스 실험 결과를 함께 보면 캐럿이 유휴 화면에서도 그래픽 자원을 활성 상태로 유지하는 것으로 판단된다.

| 항목 | 측정 결과 |
| --- | --- |
| Dart 힙과 양쪽 문서 | GC 후 앱의 주 isolate는 13.50→19.22 MiB로 5.72 MiB 늘었다. 한 바이트 문자열이 3.42 MiB, `CodeLine`이 20,193개(0.62 MiB) 늘었다. 문자열 집계에는 문서 원문, 줄 사본, RPC와 UI 문자열이 함께 들어 있다. |
| Myers 계산과 diff 데이터 | 같은 fixture를 독립 실행하면 310 hunks, 편집 거리 687이었다. 해당 경로의 `Int32List` 추적 버퍼는 0.90 MiB, frontier는 0.016 MiB이며 계산 isolate가 종료되면 수거할 수 있다. 추적 버퍼의 상한은 약 8 MiB다. |
| Dart 문단·span 캐시 | `_ParagraphImpl` 76개(본문 양쪽 약 38줄), `TextSpan` 증가분 787개(0.072 MiB), `SyntaxSpan` 1,054개(0.032 MiB)를 확인했다. `SpanCache`는 뷰포트 앞뒤 50줄을 요청하고 한 응답만 보관한다. |
| Skia 텍스트 레이아웃 | `malloc_history`에서 문단 생성·셰이핑·캐시 스택의 라이브 할당은 1.37→8.04 MiB로 6.68 MiB 늘었다. 비교 대상의 관련 VM 매핑은 각각 7.11 MiB였다. |
| Rust 문법 강조 | 왼쪽은 일반 텍스트이며 오른쪽에만 파서가 있다. tree-sitter 라이브 할당이 19.01 MiB이고 나머지 강조 경로가 약 0.85 MiB다. 같은 버퍼 수의 표본에서 강조만 끈 진단은 전체 footprint를 358.22→333.44 MiB로, 네이티브 라이브 malloc을 39.48→16.89 MiB로 줄였다. 뷰포트 소수 줄의 span을 만들기 전에도 Rust가 오른쪽 문서 전체를 파싱한다. |

### 수정과 남은 선택지

탭을 닫은 뒤 VM 서비스에서 양쪽 `EditorDocument`가 `TextInput._lastConnection → TextInputConnection._client → _CodeInputController` 경로를 따라 남아 있었다. Flutter는 마지막 입력 연결을 보관한다. 해제된 `re_editor` 입력 컨트롤러가 편집기 참조를 놓도록 수정했다. 재측정에서 GC 후 닫힌 앱 힙이 18.15→13.52 MiB로 4.63 MiB 줄었고, `EditorDocument`는 2→0개, `CodeLine`은 20,194→1개로 줄었다. 회귀 시험에서 닫힌 입력 클라이언트가 이전 텍스트를 반환하던 동작을 확인하고 수정 후 기존 한글 입력 시험과 함께 검증했다.

수정 후 공식 시나리오 세 번의 diff 증가분은 263.80, 225.23, 225.56 MiB였고, 닫은 뒤 증가분은 6.36, 16.23, 13.64 MiB였다. 추가로 수정 전후 빌드를 번갈아 실행해 닫고 5초 뒤의 증가분을 비교했다. 세 쌍에서 각각 13.61→7.78 MiB, 7.69→7.63 MiB, 10.58→6.41 MiB였다. 교차 측정에서는 수정 후 세 번 모두 닫기 기준을 지켰으나, 공식 측정에서는 세 번 중 두 번 초과했다. 닫은 앱의 GC 후 Dart 힙 용량은 21.94 MiB로 기준보다 6 MiB 컸다. `malloc_history`에서 닫은 앱의 tree-sitter 할당 스택은 사라졌지만 Skia 문단 관련 라이브 할당은 5.96 MiB로 기준 1.37 MiB보다 컸다. 5만 줄 파일은 공식 측정 세 번 모두 편집 가능했고 build p95는 2.71~3.50 ms, raster p95는 1.35~1.45 ms였다.

- 캐럿만 바뀌는 프레임에서 전체 Flutter 화면을 다시 제출하지 않게 하는 것이 가장 큰 절감 후보다. 두 번의 포커스 실험에서 약 143~213 MiB가 줄었다. 같은 절감이 가능한지는 캐럿을 별도 합성하는 구현이나 엔진의 버퍼 재사용 개선 후 검증해야 한다.
- Impeller를 끈 Skia 진단은 8비트 버퍼를 사용했다. 한 쌍에서 열린 diff가 358.22→285.94 MiB, 각 렌더러의 기준 대비 증가분은 227.38→198.31 MiB였다. 렌더러 변경과 색역 변경이 함께 적용된 결과이며, 두 효과를 독립적으로 측정하지 않았다.
- 오른쪽 강조 엔진의 원문·줄 인덱스 사본 공유는 약 0.6 MiB, 트리 자체를 줄이거나 파싱을 생략하는 방법은 최대 약 20~25 MiB를 절감할 수 있다. 파싱을 생략한 실험은 문법 강조가 빠지므로 제품 변경으로 적용하지 않았다.
- diff 계산에 편집기의 기존 줄 문자열을 전달하면 이 fixture에서 중복 원문과 문자열·목록을 약 0.5~2 MiB 줄일 여지가 있다. 문단 캐시는 초기 화면에서 이미 76개 수준이어서 크기 제한은 스크롤로 많은 줄을 방문하는 경우에 효과가 있다. 강조 span을 줄여도 이 fixture에서 절감할 수 있는 양은 0.1 MiB 미만이다.

`scripts/check-rust.sh`와 `cargo build --release`를 통과했다. `flutter analyze` 결과는 0건이었고, 릴리스 브리지로 앱 테스트 165개, `re_editor` 사본 테스트 15개를 통과했다.

## 2026-12-10 편집기 정규 경로 계약 3차 리뷰 후속 수정

`1684480`의 리뷰 후속 수정을 `dev-inho/krill-ed-desktop`에 반영했다.

- 수정한 탭의 닫기 확인 중 같은 문서를 원래 경로나 별칭으로 열고 닫기를 취소하면 먼저 만든 탭으로 합친다. 가장 최근 줄·열 이동 요청과 미저장 편집을 유지한다. 두 경로의 회귀 시험에서 남은 탭, 활성 상태, 문서 해제를 확인했다.
- `doc.open`에 실패한 경로를 다시 열면 기존 탭에서 문서 열기를 재시도한다. 같은 경로의 동시 재열기 요청은 한 번의 재시도를 공유하며, 성공하면 기존 탭에서 문서와 요청한 줄·열을 표시한다.

macOS에서 `flutter analyze`는 문제 0건이었고, 기존 릴리스 Rust 브리지를 사용한 `flutter test`는 새 회귀 시험 3개를 포함해 179개 모두 통과했다.

## 2026-12-10 편집기 정규 경로 계약 2차 리뷰 후속 수정

`4551017`의 독립 리뷰에서 발견한 탭과 문서 열기 문제를 `dev-inho/krill-ed-desktop`에서 수정했다.

- 같은 문서를 동시에 열 때 EditorConfig 읽기 순서와 관계없이 목록에서 앞선 탭을 남긴다. 사용자가 선택한 다른 탭은 활성 상태를 유지하며, 닫히는 중복 탭이 활성 상태였다면 남은 탭이 활성화된다. 중복 탭의 줄·열 이동 요청은 가장 최근 요청을 적용한다. 회귀 시험은 별칭을 먼저 로드한 뒤 남은 탭 ID와 순서, 활성 탭을 검사한다.
- 닫기 확인 중인 탭에는 새 열기 요청을 합치지 않는다. 확인 중 별칭을 열고 기존 탭을 버려도 새 탭과 요청한 줄·열이 유지되는지 확인했다.
- `doc.open`이 실패한 문서는 경로 공유 대상에서 제외한다. 후속 별칭 열기가 성공하면 성공한 문서를 공유하며, 최종 참조를 반환할 때 정규 경로로 `doc.close`를 한 번 보낸다. 실패 화면은 원래 탭에 남고, 이후 경로 열기는 성공한 탭을 우선한다.
- `openGate`로 별칭의 `doc.open`과 기존 문서의 해제 순서를 고정했다. 별칭이 먼저 열리면 참조 수가 2에서 1이 되어 데몬 연결이 유지되고, 해제가 앞서면 `doc.close` 뒤 별칭을 새 문서로 여는지 확인했다.

macOS에서 `flutter analyze`는 문제 0건, 기존 릴리스 Rust 브리지를 사용한 `flutter test`는 176개 모두 통과했다. Rust 소스 변경은 없다.

## 2026-12-10 편집기 정규 경로 계약 리뷰 후속 수정

`dev-inho/krill-ed-desktop`에 LSP 계획 2가 포함된 `origin/main`(`d28530f`)을 병합하고, `5995ba0`의 독립 리뷰 후속 수정을 반영했다.

- 같은 공간에서 동일한 문서를 별칭으로 열면 기존 탭을 재사용한다. 중복 탭을 닫으면서 문서 참조를 반환하고, 중복 탭이 활성 상태였다면 기존 탭으로 전환한다. 순차 열기와 동시 열기 시험이 수정 전에는 탭 두 개를 재현했고 수정 후에는 통과했다.
- 레지스트리는 정규 문서를 등록할 때 `doc.open` 응답과 참조 확보를 최종 `doc.close`와 직렬화한다. EditorConfig 읽기, 임대 획득, 문법 강조 초기화는 직렬화 구간 밖에서 수행한다. 동시 별칭 공유와 초기화 중 다른 문서의 열기·닫기 시험이 통과했다.
- 개요 계약 2와 계획 1에 Windows 확장 경로 접두사를 제거할 때 마침표·공백으로 끝나는 이름과 예약 이름에서 원래 파일에 다시 접근하지 못할 수 있음을 기록했다.

macOS에서 `scripts/check-rust.sh`를 통과했다. Rust 시험 1,098개 통과, 실패 0개, 기본 제외 6개를 확인했다. `cargo build --release`를 완료했고 `app`에서 `flutter analyze`는 문제 0건, 빌드한 Rust 브리지를 사용한 `flutter test`는 168개 모두 통과했다.

## 2026-12-10 편집기 계획 4 독립 리뷰 후속 수정

`dev-inho/krill-ed-desktop`에서 `origin/main`(`e507acc`)을 병합 확인한 뒤 아래 회귀 시험이 먼저 실패하는 것을 재현하고 수정했다. 경로 항목은 Files와 Changes에서 쓰는 앱의 경로 조합만 통일했다. 데몬과 앱 사이의 경로 식별 계약은 별도로 결정한다.

| 수정 | 커밋 | 회귀 시험 |
| --- | --- | --- |
| 재연결 시 확인된 텍스트 기준 재전송, 로컬 충돌 보존, 빈 임대 다시 획득 | `5bfd69d` | `reconnect_replays_on_matching_text_after_version_reset`, `reconnect_preserves_local_text_when_remote_text_differs`, `reconnect_skips_edit_already_present_on_daemon`, `reconnect_auto_leases_free_document_after_remote_update`, `released_remote_lease_keeps_take_lease_available` |
| 전송 불가·파일 크기·일반 오류 처리와 연결이 끊긴 문서 닫기 | `48805d2`, `1217b36` | `too_large_edit_resyncs_and_marks_document_read_only`, `non_transport_edit_rejections_resync_and_notify`, `close_attempts_rpc_while_offline`, `closing_after_daemon_forgot_document_succeeds`, `reconnect_arriving_during_resync_reacquires_lease`, `failed_resync_blocks_edits_until_snapshot_recovers` |
| Files와 DiffTab의 경로 조합 통일 및 Windows 공유 루트 유지 | `5ed8c65`, `c376a8f` | `files_path_matches_diff_path_for_windows_root`, `editor_path_join_preserves_network_share_root` |
| 내 임대의 미저장 문서는 마지막 탭에서만 닫기 확인, 데몬 dirty 반영 | `9810963` | `closing_file_view_preserves_shared_diff_document`, `simultaneous_closes_only_confirm_the_last_shared_view`, `dirty_document_with_remote_lease_closes_without_prompt`, `changed_event_uses_explicit_clean_state`, `legacy_changed_event_uses_snapshot_dirty_state`, `second_device_sees_live_changes` |
| 버전 불일치로 편집을 버릴 때 알림, 스냅샷으로 디스크 상태 복구 | `2a28ad1` | `version_mismatch_reports_discarded_local_edit`, `resync_recalculates_deleted_changed_and_clean_disk_state` |
| 같은 컨트롤러에서 스냅샷 교체, 겹치지 않는 실행 취소·접기와 스크롤 유지 | `7d5ad60` | `full_snapshot_keeps_controller_undo_fold_and_scroll` |
| 현재 코드 줄로 계산한 Git hunk만 되돌리기 | `6791c47` | `revert_rejects_hunk_from_before_latest_edit` |
| 접기 뒤 diff 간격과 히트 테스트에 문서 줄 좌표 사용 | `5c62b45`, `8ce3a75` | `folded_diff_gaps_follow_document_lines` |
| 공유 문서의 편집기마다 문법 강조 갱신 | `27312bf` | `syntax_update_repaints_both_views_of_shared_document` |
| 한글 조합 중 저장 안내, 조합 글자가 있는 탭 닫기 확인 | `406b91b` | `cmd_s_explains_why_composing_text_is_not_saved`, `cmd_w_confirms_when_only_marked_text_is_unsaved` |

macOS에서 `CARGO_BUILD_JOBS=4 scripts/check-rust.sh`를 통과했다. Rust 시험 1,000개 통과, 실패 0개, 기본 제외 5개를 확인했다. 아키텍처·주석 검사, Rust 포맷·Clippy·rustdoc, `cargo deny check`도 통과했다. `CARGO_BUILD_JOBS=4 cargo build --release --locked`의 빌드 경고는 0건이다. `flutter analyze --no-pub` 결과는 0건이다. 릴리스 브리지로 실행한 앱의 `flutter test --no-pub`는 164개, `re_editor` 사본의 같은 검사는 15개가 통과했다.

## 2026-12-10 편집기 계획 4

[데스크톱 편집기 계획](../superpowers/plans/2026-12-09-krill-editor-4-desktop-editor.md)의 작업 1–13을 `dev-inho/krill-ed-desktop`에 구현했다. Files·Changes·터미널 경로에서 로컬 편집기 탭을 열고 문서를 공유할 수 있다. 편집 임대, 명시적 저장과 충돌 비교, 문법 강조, 줄 메모의 에이전트 전송과 Git hunk 작업·blame·이력을 연결했다.

| 작업 | 변경 | 커밋 |
| --- | --- | --- |
| 1 | 승인한 토큰·문구·단축키 | `b80251a` |
| 2 | `re_editor` 원본 사본과 P1–P5 | `d1156c7`, `1d9b1b2` |
| 3 | 사본 좌표·가상 행·편집 묶음·단축키 P6–P11 | `8879ded` |
| 4 | 문서 동기화, 연결 복구, 임대 | `dc891df` |
| 5 | 브리지와 뷰포트 문법 강조 | `faae3a5` |
| 6 | 편집기 위젯, 찾기·접기·줄 편집과 EditorConfig | `b52fc28` |
| 7 | 탭과 Files·Changes·터미널 열기 | `1736012` |
| 8 | 줄 비교와 나란히·한 줄 diff | `340856e` |
| 9 | 저장, 충돌 비교와 닫기 확인 | `42cdc8b` |
| 10 | 줄 메모와 터미널 전송 | `0e4caa0` |
| 11 | Git 거터, hunk 되돌리기·스테이징 | `193fb67` |
| 12 | blame과 파일 이력 | `e7b0238` |
| 13 | 한글 회귀 시험과 profile 측정 도구 | `d3c172d` |

### 검증

macOS에서 `CARGO_BUILD_JOBS=4 scripts/check-rust.sh`를 통과했다. Rust 테스트 1,000개가 통과했고 기본 제외 5개는 잠금 시험 보조 함수 하나와 릴리스 전용 측정 네 개다. 아키텍처 검사, 포맷, Clippy, rustdoc, `cargo deny check`, `CARGO_BUILD_JOBS=4 cargo build --release --locked`를 통과했다. 기존 데몬 런타임 시험이 한 번 실패했으나 전체 재실행에서 통과했다. `flutter analyze` 결과는 0건이며 브리지 라이브러리를 포함한 앱 테스트 142개와 사본의 Flutter 테스트 14개가 통과했다. Cargo 의존성과 Rust `unsafe` 사용처는 추가하지 않았다. Dart 앱은 승인된 `re_editor` MIT 사본과 기존 `material_ui 1.12.0`을 쓴다.

| 검토 항목 | 통과한 테스트 |
| --- | --- |
| 다시 붙을 때 확인된 텍스트를 기준으로 미전송 편집 재전송 | `reconnect_replays_on_matching_text_after_version_reset` |
| 임대 상실·원격 변경 때 미확정 한글 폐기 | `lease_lost_while_composing_drops_marked_text` |
| 외부 변경 배너가 미저장 텍스트 보존 | `disk_change_when_dirty_shows_banner_keeps_text`, `dirty_document_displays_disk_change_banner` |
| 가상 행을 편집·저장 텍스트에서 제외하고 오른쪽 diff 편집 후 재정렬 | `gaps_are_not_text_and_not_caret_targets`, `editing_right_side_keeps_alignment_and_text` |
| 받는 창 종료·질문 대기·한도 초과 때 메모 보존 | `failed_send_keeps_drafts` |
| Git hunk 되돌리기 실행 취소와 개별 스테이징 | `revert_is_undoable_editor_edit`, `stage_sends_overlapping_hunk_only` |
| 실제 Rust 소스의 `fn` 강조 | `real_highlighter_colors_rust_fn` |

실제 편집기 위젯과 모의 macOS 입력 델타를 사용한 한글 조합 시험 7개가 통과했다. 격리된 데몬의 에이전트로 표시된 PTY는 줄 메모 두 개의 브래킷 붙여넣기 바이트를 그대로 받았다. 설치된 한글 입력기와 Claude 화면에서의 실기 확인은 별도로 남아 있다. [실기 체크리스트](install.md#실제-한글-입력-확인)

### 측정과 계획 대비 변경

Graphite 문법색 12개의 `surface.sheet` 대비는 keyword 7.56, string 8.64, comment 4.88, type 9.75, function 8.08, variable 15.46, number 8.96, operator 8.53, punctuation 11.87, constant 11.93, property 10.59, attribute 9.60이다. 모두 4.5:1 이상이라 승인 색을 유지했다. 작업 1 커밋 본문의 variable 값 15.41은 오기다.

M1에서 1만 줄 합성 diff를 7회 계산한 중앙값은 4.039 ms, 최댓값은 18.978 ms였다. macOS 26.5.2의 같은 M1에서 profile 앱을 세 번 비교했다. 이전 앱 `e507acc`와 편집기 앱은 같은 Rust 브리지와 데몬을 사용했고, 각각 임시 셸 한 개를 열었다. 5만 줄 파일은 세 번 모두 편집 가능했다.

```json
{"baseline_mib":115.893,"previous_baseline_mib":98.815,"diff10k_mib":168.159,"closed_mib":110.706,"open50k":{"first_frame_ms":686.735,"build_p95_ms":8.976,"raster_p95_ms":2.532,"editable":true},"pass":false}
{"baseline_mib":116.362,"previous_baseline_mib":99.893,"diff10k_mib":188.644,"closed_mib":110.268,"open50k":{"first_frame_ms":585.022,"build_p95_ms":14.999,"raster_p95_ms":2.767,"editable":true},"pass":false}
{"baseline_mib":101.190,"previous_baseline_mib":114.378,"diff10k_mib":187.690,"closed_mib":103.831,"open50k":{"first_frame_ms":397.781,"build_p95_ms":7.279,"raster_p95_ms":2.144,"editable":true},"pass":false}
```

1만 줄 diff에서 기준 대비 최대 86.50 MiB, 닫고 5초 뒤 최대 2.64 MiB가 늘어 각 한도 100 MiB와 10 MiB를 지켰다. 탭을 열기 전 footprint 차이는 −13.19~+17.08 MiB로 ±3 MiB 범위를 벗어났고 차이의 방향도 바뀌었다. 5만 줄 스크롤은 세 번 중 두 번 build p95 예산 8.33 ms를 초과했다. Raster p95는 세 번 모두 예산 이하였다. 계획의 MacBook M3 Pro 재측정이 남았다.

동일한 5만 줄을 `.rs`와 `.txt`로 열어 강조 경로를 두 번 비교했다. Build p95는 Rust 문법 강조를 켠 경우 7.752/8.406 ms, 일반 텍스트에서 5.084/5.522 ms였다. Dart span 캐시는 화면과 위아래 50줄만 보관하지만, 응답마다 사본의 문단 캐시 전체를 지우고 보이는 문단을 다시 배치한다. 비교 결과는 강조와 문단 재배치 경로가 프레임 비용에 관여함을 보여 준다. 파싱·span 변환·문단 재배치 각각의 비용은 분리 측정하지 않았다. 편집 가능 한도 5만 줄은 유지했다.

- OmD 컴파일러 경로를 찾을 수 없어 `DESIGN.md`와 `tokens.dart`를 직접 맞췄다. 원격 시험 브랜치 `origin/spike/editor-re-editor`가 없어 계획의 시나리오로 IME 시뮬레이터, diff와 측정 도구를 구현하고 실기 항목을 정리했다.
- 사본의 표시 줄 매핑에 상류의 구간별 줄 인덱스를 썼다. 강조 의존성을 제거하면서 사본의 찾기·접기 연산은 Flutter `compute`로 옮겼다. Myers 추적이 편집 거리 2,048을 넘으면 해당 구간을 한 번에 바뀐 것으로 표시해 메모리 사용을 제한한다. [사본 패치](../../app/third_party/re_editor/PATCHES.md)
- 삭제된 파일을 다시 만들 때 계획 1의 `doc.save`에 있는 `expect_missing`으로 다른 프로세스가 복원한 파일을 보호한다. 기존 `git.show`가 이력 비교에 쓰는 16진수 커밋의 첫 부모 표기를 처리하도록 코어 검사를 확장했다. 두 RPC의 이름과 요청 형태는 기존 계약을 사용한다.

## 2026-12-10 편집기 계획 2

[편집기 계획 2](../superpowers/plans/2026-12-09-krill-editor-2-lsp.md)의 작업 1–11을 `dev-inho/krill-ed-lsp`에 구현했다. 데몬은 사용자가 설치한 언어 서버를 작업 폴더와 언어별로 실행한다. 여러 연결의 요청과 문서 동기화를 한 LSP 세션으로 보내며, `lsp.status`에서 서버 이름, PID, 기능과 메모리 사용량을 조회할 수 있다. JavaScript와 TypeScript는 서버 인스턴스를 공유한다.

| 작업 | 변경 | 커밋 |
| --- | --- | --- |
| 1 | 프로토콜, 이벤트, 오류 코드와 세션 경로 | `45d2af3` |
| 2 | LSP 메시지 프레이밍과 URI 계약 시험 | `86f726d` |
| 3 | 서버 표, 설정과 PATH·도구 체인 탐색 | `a667f79` |
| 4 | 언어별 작업 폴더와 초기화·문서 동기화 | `5060916` |
| 5 | 연결 범위의 지연 응답 | `489ed68` |
| 6 | 프로세스 실행, 로그 제한과 그룹 메모리 조회 | `992623f` |
| 7 | 요청 ID 다중화, 제한 시간과 취소 | `5de600a` |
| 8 | 서버발 편집 요청, 설정, 진행률과 진단 경로 | `abb4a0a` |
| 9 | 유휴 종료, LRU 상한, 재시작 | `51fd411` |
| 10 | LSP RPC와 문서 관찰자 종단 연결 | `2430840` |
| 11 | 셸 환경 스냅샷과 CLI 명령 | `aef843d` |
| 후속 | 서버 종료 직전 버퍼에 남은 stderr 보존 | `03ae723` |

### 독립 리뷰 후속

서버 리더가 종료돼도 프로세스 그룹에 SIGTERM을 보내고 최대 2초간 기다린 뒤 SIGKILL을 보낸다. 두 신호를 보낸 뒤 리더를 수거하고 `lsp.status`의 PID를 즉시 지운다. 평상시 전송은 파이프가 빌 때까지 기다리며 세션 종료, 연결 끊김과 서버 종료를 확인한다. 전송 마감은 `shutdown`과 `exit`에 적용한다.

`workspace/applyEdit`는 진행 중인 `executeCommand` 또는 `codeAction/resolve`를 보낸 연결을 우선한다. 문서 변경 범위는 각 편집 직전의 텍스트를 기준으로 UTF-16 경계를 보정해 LSP에 보낸다. 작업 폴더를 찾을 때 홈과 그 상위의 Git·언어별 표식을 건너뛴다.

LRU는 열린 문서와 대기 요청이 모두 없는 슬롯을 우선 축출한다. 서버가 내려가면 문서를 연 연결마다 빈 `publishDiagnostics`를 보낸다. 축출된 서버의 문서가 바뀌면 재기동하고 최신 버전의 전체 문서를 보낸다. 열린 문서가 없어도 비정상 종료를 기록하며, 정상 실행이 5분 이어지면 재시작 시도 횟수를 초기화한다.

프레임 상한은 64 MiB로 유지한다. 읽을 때는 실제 도착한 바이트만 버퍼에 넣고, 상한을 초과한 프레임은 작은 버퍼로 소비한다. 초과 프레임에서 인코딩된 크기 4 KiB 이하의 스칼라 ID를 복구하면 해당 요청에만 오류를 보낸다. 편집기에서 열 수 있는 8 MiB 문서는 JSON 이스케이프 후 최대 48 MiB가 될 수 있어 32 MiB 상한은 유효한 전체 문서 동기화를 막을 수 있다.

아홉 항목 모두 구현 전에 회귀 시험의 실패를 확인했다.

| 커밋 | 회귀 시험 |
| --- | --- |
| `69b6cf6` | `kills_stubborn_child_after_leader_exits`, `normal_write_survives_more_than_five_seconds_of_backpressure`, `pid_clears_before_reader_finishes` |
| `5184601` | `apply_edit_prefers_execute_command_over_newer_request` |
| `8ea129b` | `oversized_response_fails_only_its_request`, `oversized_write_fails_only_its_request`, `oversized_envelope_skips_long_keys_and_nested_ids`, `eof_mid_oversized_body_is_unexpected` |
| `d6f5bbc` | `did_change_uses_normalized_sequential_utf16_ranges` |
| `815b5eb` | `ignores_git_at_home_and_markers_above_it` |
| `3abc6b7` | `eviction_prefers_slot_without_documents_or_pending_requests`, `edit_relaunches_evicted_server_with_latest_full_text`, `crashed_server_clears_published_diagnostics`, `stopping_server_clears_diagnostics_for_each_opener`, `workspace_crash_without_open_documents_keeps_history`, `sustained_running_resets_restart_attempts` |

수정 전 병합을 실행했으며 `origin/main`은 이미 브랜치에 포함돼 있었다. macOS arm64에서 `CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=1 scripts/check-rust.sh`를 실행했다. 아키텍처, 주석, 포맷, Clippy, rustdoc, `cargo deny check`를 통과했고 Rust 테스트는 1,106개 통과, 실패 0개, 기본 제외 6개였다. `CARGO_BUILD_JOBS=4 cargo build --release --locked`는 경고 0건으로 통과했다. 앱 파일 변경이 없어 `flutter analyze`와 `flutter test`는 생략했다.

### 검증

각 작업의 구현 전 실패를 확인했다. 최종 macOS arm64 실행에서 `CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=1 scripts/check-rust.sh`는 테스트 1,091개 통과, 실패 0개, 기본 제외 6개였고 아키텍처, 포맷, Clippy, rustdoc, `cargo deny check`도 통과했다. `CARGO_BUILD_JOBS=4 cargo build --release --locked`는 컴파일 경고 없이 통과했다. 병렬 실행에서 기존 에이전트 CLI 시험의 간헐적인 타임아웃을 확인해 최종 실행은 직렬로 했다. Windows 런타임 확인에는 Windows CI 환경이 필요하다.

- `crash_loop_gives_up_after_three`, `restart_reopens_open_documents`를 통과했다.
- `fourth_server_evicts_least_recently_used`, `idle_stop_waits_for_close_and_ten_minutes`, `no_threads_without_servers`와 `stop_reaps_server_and_allows_respawn`을 통과했다.
- `deferred_reply_does_not_block_next_request`에서 10초 요청이 진행 중일 때 같은 연결의 `ls`와 임대를 가진 문서의 `doc.change`가 1초 안에 끝났다. `cancel_from_same_connection_while_pending`에서 원 요청이 `lsp_cancelled`를 받고 취소 알림이 서버에 전달됐다.
- `apply_edit_owner_disconnect_rejects`, `apply_edit_token_expires`와 `reply_with_foreign_token_is_not_found`를 통과했다.
- `uri_round_trips_non_ascii`, `diagnostics_match_differently_encoded_uri`와 `late_opener_gets_last_diagnostics`를 통과했다.
- `finds_server_in_toolchain_dir_without_path`, `snapshot_path_wins`와 `missing_server_is_reported_with_install_command`를 통과했다.
- 릴리스 `krill editor env --json`으로 허용 목록, 파일 권한 `0600`, 새 디렉터리 권한 `0700`과 동일 환경 재저장 시 수정 시각 유지를 확인했다.

설치돼 있던 Apple clangd 21.0.0으로 `clangd_hover_round_trips`를 별도로 실행했다. hover 응답과 종료를 확인했고, `lsp.status`가 보고한 서버 footprint는 12,469,248바이트였다.

`measure --quick`을 사용해 LSP 런타임 연결 전후의 디버그 데몬을 비교했다. 두 터미널을 사용했고 각 단계의 세 표본에서 중앙값을 취했다.

| LSP 미사용 footprint | 연결 전 | 연결 후 |
| --- | --- | --- |
| 유휴 코어 | 2,545 KiB | 2,529 KiB |
| 유휴 코어와 holder | 4,802 KiB | 4,802 KiB |
| tail 적재 시 코어와 holder | 9,330 KiB | 10,850 KiB |

### 구현에서 조정한 점

- 동시 프로세스 상한은 3개이고 마지막 열린 문서와 진행 중 요청이 사라진 서버는 10분 안에 종료한다. 설정으로 두 상한을 낮출 수 있다. 새 프로세스는 LRU로 내린 서버가 종료된 뒤 시작한다.
- macOS의 `platform/macos.rs`에서 `libc::proc_listpids`를 호출하는 두 `unsafe` 블록을 추가했다. 버퍼 크기를 조회한 뒤 정렬된 쓰기 버퍼를 넘겨 서버 프로세스 그룹의 PID를 수집한다.
- 문서 관찰자로 등록된 관리자가 문서 저장소를 간접 참조할 때 약한 참조를 사용했다. 계획 1에서 준비한 네 문서 저장소 메서드는 그대로 호출하며, 해당 메서드의 미사용 lint 예외를 Windows에만 적용했다.
- CLI와 코어가 같은 환경 변수 목록을 쓰도록 `krill-protocol`에 두었다. CLI 시험에서 데몬과 같은 파서로 스냅샷을 읽기 위해 기존 워크스페이스 크레이트 `krill-core`를 개발 의존성으로 추가했다. 언어 서버 설치와 새 외부 의존성 추가는 없었다.

## 2026-12-10 macOS 27 브리지 로딩

수정 전 release 빌드에서 Cargo 1.96.1은 rustc에 `-C strip=debuginfo`를 전달했다. 이때 Rust에 포함된 LLVM 22.1.2가 Mach-O의 `__LINKEDIT`를 다시 쓰면서 홀수 개의 간접 심볼 뒤에 오는 문자열 표를 8바이트 경계에 맞추지 않았다. macOS 27.2.1의 dyld는 macOS 27.2 SDK로 빌드한 dylib의 해당 배치를 거부했다. [Rust 이슈 #157750](https://github.com/rust-lang/rust/issues/157750), [LLVM 수정 #203680](https://github.com/llvm/llvm-project/pull/203680)

`krill-bridge`의 release 프로필에서 strip을 끄고 Apple 링커가 만든 배치를 유지한다. `app/tool/build.sh`는 원본을 검사하고 Xcode는 복사와 서명이 끝난 번들 사본을 검사한다. 검사는 각 Mach-O 아키텍처의 `LC_SYMTAB`과 `LC_DYSYMTAB` 오프셋이 8의 배수가 아니면 빌드를 실패시킨다. macOS 앱 CI는 두 검사를 실행하고, 릴리스 워크플로는 arm64와 x86_64 브리지를 각각 빌드해 검사한다.

M3 Pro와 Apple ld 27106.1에서 `cargo build --locked --release -p krill-bridge`로 빌드한 arm64 브리지의 `stroff`는 25,042,668에서 25,097,312로 바뀌었다. 간접 심볼은 수정 전후 모두 303개였으며, 수정 후 간접 심볼 표와 문자열 표 사이에 4바이트 패딩이 생겼다. 수정 전에는 정렬 검사와 `ctypes.CDLL`이 실패했고 수정 후에는 모두 통과했다. `LC_DYSYMTAB.indirectsymoff`를 4바이트 옮긴 파일과 정렬이 어긋난 슬라이스를 포함한 유니버설 dylib도 정렬 검사가 거부했다.

워크스페이스 전체를 release 빌드하고 `flutter build macos --profile`로 번들에 넣은 브리지는 `stroff`가 25,300,104였으며, 서명 검증과 정렬 검사, `ctypes.CDLL`을 통과했다. 로컬 데몬과 분리한 환경에서 앱 창이 열리고 해당 PID가 번들 dylib를 로드했으며 앱 로그에 브리지 초기화 오류가 없었다. 확인 뒤 해당 PID만 `SIGTERM`으로 종료했다. arm64와 x86_64 교차 빌드 및 두 아키텍처를 합친 dylib의 정렬 검사도 통과했다.

`CARGO_BUILD_JOBS=6 scripts/check-rust.sh`는 테스트 988개를 통과했고 5개는 기존 설정에 따라 제외했다. `cargo build --release`는 경고 없이 통과했다. Flutter 3.50.1에서 `flutter analyze`는 진단 0건이었으며, Profile 번들의 dylib를 지정한 `flutter test`는 네이티브 브리지 테스트를 포함해 91개를 통과했다. `app/tool/build.sh`로 만든 Release 번들도 서명 검증, 정렬 검사, `ctypes.CDLL`을 통과했다. Xcode는 두 앱 빌드에서 플러그인의 지원 중단 예정 API와 툴체인 검색 경로에 관한 경고를 출력했다.

## 2026-12-10 편집기 계획 1

### 독립 리뷰 후속

대형 응답이 전송 중이면 연결의 요청 처리가 응답 대기열이 줄어들 때까지 기다린다. 리소스 편집은 마지막 경로의 심볼릭 링크 자체를 처리하며 대소문자만 바뀌는 이름과 열린 문서 경로도 갱신한다. `fs.project_dir`는 등록 루트 안에서 정규화한 프로젝트 폴더를 반환한다.

Git hunk 되돌리기는 실행 전에 미저장 여부를 확인하고 실행 뒤 열린 문서에 디스크 변경을 알린다. 복구 만료 검사는 데몬 시작 시와 5분마다 파일 수정 시각으로 처리한다. 복구한 문서는 저장하거나 되돌릴 때까지 복구 기록을 보관하고, 연결 종료 때 기록하지 못한 버퍼는 정리 주기에 저장을 다시 시도한다.

Windows Rust CI에 실제 파일 감시를 사용하는 상위 폴더 이름 변경 시험을 추가했다. [검증용 초안 PR](https://github.com/inho-team/krill/pull/1)

`doc.save { expect_missing: true }`는 디스크에서 삭제된 파일을 미저장 버퍼의 내용으로 다시 만든다. 경로에 파일이 생기면 충돌을 반환한다. 복구 기록으로 다시 연 문서에도 동일하게 적용한다.

### 작업 3–14

[편집기 계획 1](../superpowers/plans/2026-12-09-krill-editor-1-daemon-files.md)의 작업 3–14를 `dev-inho/krill-ed-daemon`에 구현했다. 클라이언트는 데몬의 파일·설정 RPC, 공유 문서 버퍼와 편집 임대, 24시간 복구, 여러 파일 편집, 열린 문서 감시, 검색 스트리밍과 Git 파일 단위 RPC를 사용할 수 있다.

| 작업 | 변경 | 커밋 |
| --- | --- | --- |
| 3 | 코어 파일 읽기·쓰기, 프로젝트 폴더, 실행 템플릿 | `b4d227c` |
| 4 | 코어 Git blame, 파일 이력, blob 조회, hunk | `4311b70` |
| 5 | 연결 ID, 이벤트 우편함, 큰 응답 | `1e9b7bf` |
| 6 | 프로젝트 경로 검증과 파일·설정 RPC | `c1fc8c5` |
| 7 | 열린 문서 버퍼와 편집 임대 | `45be175` |
| 8 | 미저장 문서 24시간 복구 | `23c6829` |
| 9 | 여러 파일의 텍스트 묶음과 되돌리기 | `94c7249` |
| 10 | 파일 생성·이동·삭제와 열린 문서 이동 | `c249faa` |
| 11 라이선스 | 승인된 CC0-1.0 허용 변경 | `9d17426` |
| 11 | 열린 문서 감시와 외부 변경 반영 | `8894db8` |
| 12 | gitignore 기반 코어 검색 | `c8bf1f6` |
| 13 | 검색 스트리밍, 취소, 파일 목록 RPC | `be37658` |
| 14 | Git blame·파일 이력·blob·hunk RPC | `b406634` |

### 검증

각 작업의 구현 전 새 테스트가 실패하는 것을 확인했다. 각 커밋 전 `CARGO_BUILD_JOBS=4 scripts/check-rust.sh`를 통과했고 최종 실행에서 테스트 841개 통과, 실패 0개, 기존 잠금 테스트 보조 함수 1개 제외를 확인했다. 아키텍처, 포맷, Clippy, rustdoc, `cargo deny check`와 `CARGO_BUILD_JOBS=4 cargo build --release --locked`도 통과했다. macOS에서 실행했으며 Windows 검증은 CI에서 수행해야 한다.

| 검토 항목 | 통과한 테스트 |
| --- | --- |
| 한글과 이모지의 UTF-16 위치 및 서러게이트 보정 | `applies_utf16_ranges_with_hangul_and_emoji`, `position_inside_surrogate_pair_snaps_before` |
| 프로젝트 밖 경로 접근 차단 | `symlink_escape_is_forbidden` |
| 큰 응답과 3 MiB 파일 읽기 | `text_reply_above_one_mib_is_admitted`, `fs_read_three_megabytes` |
| 연결 종료 후 임대 해제와 미저장 버퍼 유지 | `disconnect_keeps_buffer_and_frees_lease` |
| 원자 저장 추적과 자체 저장 이벤트 억제 | `atomic_rename_by_agent_is_seen`, `own_save_does_not_raise_disk_event` |
| 열린 문서 이동과 묶음 적용 실패 시 원상 복구 | `rename_moves_open_doc_buffer_and_lease`, `failed_step_leaves_everything` |
| 마지막 경로 해제 후 감시 스레드 종료 | `watch_thread_exits_when_last_path_is_unwatched` |
| 데몬 전체 검색 한도와 연결 종료 후 취소 | `fifth_search_is_too_many`, `disconnect_cancels_searches` |
| 20,000개 경로의 파일 목록을 1 MiB 응답 예산에서 절단 | `search_files_truncates_by_budget` |
| hunk 복원 시 미저장 문서 보호와 깨끗한 버퍼 갱신 | `revert_hunk_on_dirty_open_doc_is_edit_conflict`, `revert_hunk_reloads_clean_open_doc` |

검색 상한 10,000개와 배치 상한 200개를 테스트했다. macOS 릴리스 빌드에서 50,000줄, 1,299,988바이트짜리 UTF-8 파일의 코어 로드를 21회 반복 측정했다. 편집 가능 상태로 열린 21회의 중앙값은 2.22 ms, 최댓값은 6.97 ms였다.

### 계획 대비 변경

- 승인된 CC0-1.0 허용 변경은 `deny.toml` 단독 커밋으로 반영했다. `notify 9.0.0`의 필수 전이 의존성 `xxhash-rust`가 BSL-1.0이라 승인된 `notify =8.2.2`를 고정했다.
- macOS 26.5.2에서 `notify`의 FSEvents 백엔드가 교체와 후속 쓰기를 누락하는 현상을 재현했다. `notify`의 kqueue 백엔드는 비재귀 감시를 요청해도 주변 경로를 재귀 등록할 수 있어 승인된 `kqueue =1.2.1`의 안전 API로 열린 파일과 바로 위 부모를 감시한다. 그 외 플랫폼의 감시는 `notify`로 동작한다. [notify #937](https://github.com/notify-rs/notify/issues/937), [notify #993](https://github.com/notify-rs/notify/issues/993)
- 모듈 등록과 소켓 작성 경로를 추가해 대형 응답이 실제 전송될 수 있게 했다. 파일 적용은 쓰기 준비와 복구 기록을 사용하며, 문서 감시는 교체된 심볼릭 링크의 범위를 다시 검증한 뒤 읽는다. 큰 `doc.lease`·`doc.revert` 응답을 재요청하면 현재 문서를 읽어 응답하며 변경을 다시 적용하지 않는다. 검색 시작 응답은 첫 검색 이벤트보다 먼저 대기열에 넣는다.

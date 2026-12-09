# Krill Flutter 코드 에디터 spike

Flutter 앱 안의 코드 에디터를 `re_editor` 위에 네이티브로 만들 수 있는지 확인하는 일회성 spike다. macOS만 대상으로 하며, Rust·FRB·데몬은 쓰지 않는다. 결과는 [RESULTS.md](RESULTS.md)에 있다.

- 의존성: `re_editor` 0.10.0(MIT), `re_highlight` 0.0.3(MIT). 버전은 `pubspec.yaml`에 정확히 고정했다.
- 창: 1280×800, Menlo 13px, 한글 대체 글꼴 Apple SD Gothic Neo, 줄 바꿈 없음.
- 픽스처: `tool/gen_fixture.py`가 만든 10,000줄 Rust 형태 파일(`.build/fixtures/gen10k.rs`, 시드 고정)과 저장소의 `crates/krill-daemon/tests/rpc.rs`(1,289줄).

## 빌드와 실행

Flutter stable(3.50.1에서 확인), Xcode, Python 3이 필요하다. Homebrew Flutter는 보통 `/opt/homebrew/bin`에 있다. 이 프로젝트는 `pubspec.yaml`에서 Swift Package Manager를 켜 두어 CocoaPods 없이 빌드된다.

```sh
cd spikes/flutter-editor
tool/spike.sh build profile      # flutter pub get, 픽스처 생성, flutter build macos --profile
tool/spike.sh test               # 위젯 테스트(한글 조합 모의, 거터, 호버, 범위 스타일)
tool/spike.sh run ui             # rpc.rs에 진단 밑줄·거터·호버·자동 완성 데모
tool/spike.sh run diff           # 10k 파일의 나란히 보기 diff
tool/spike.sh run open           # 10k 파일 단일 에디터
tool/spike.sh run ime            # 짧은 Rust 스니펫, 실제 IME 수동 확인용
```

`run`은 수동 확인용이라 창이 앞으로 나온다. 앱 인자는 `--scenario=empty|open|diff|ui|ime`, `--file=<경로>`, `--automation=<디렉터리>`다.

## 측정 재현

```sh
tool/spike.sh measure                    # 성능 3회씩, 메모리, diff, UI, IME 전체(약 7분)
tool/spike.sh measure --only perf --repetitions 1
tool/spike.sh measure --only memory
```

`tool/measure.py`는 앱을 `open -g -n`으로 띄워 포커스를 가져가지 않는다. 앱은 `--automation` 디렉터리의 `command.json`을 읽어 동작하고 결과를 `events.jsonl`에 쓴다. 키보드·마우스 이벤트를 앱 밖에서 보내지 않으며, 호버와 거터 클릭은 앱 안에서 `GestureBinding.handlePointerEvent`로 합성한다. 메모리는 앞선 터미널 spike와 같은 `proc_pid_rusage(RUSAGE_INFO_V0)`의 `phys_footprint`를 1.5초 안정화 후 0.4초 간격으로 세 번 읽어 중앙값을 쓴다. 측정이 끝나면 앱은 `close` 명령으로 스스로 종료하고, 남아 있으면 기록된 PID에만 `SIGTERM`을 보낸다. 원시 결과는 `.build/results-*.json`, 스크린샷은 `screenshots/`에 쓴다. 스크린샷은 Flutter의 `RenderRepaintBoundary.toImage`로 찍는다.

한글 조합은 실제 입력기를 쓰지 않는다. `TextInput.setInputControl`로 붙인 `CapturingInputControl`이 에디터의 `TextInputClient`를 받고, `MacImeSimulator`가 macOS 엔진(`FlutterTextInputPlugin.mm`의 `setMarkedText`·`insertText`·`unmarkText`, `text_input_model.cc`)과 같은 규칙으로 델타를 만들어 보낸다. 두벌식이 각 키에서 부르는 호출 순서는 `lib/src/ime.dart`의 `koreanSentenceScript()`에 적었다.

## 실제 한글 입력 수동 확인

자동 검사는 엔진과 입력기 사이 구간을 모의했으므로, 아래 항목은 사람이 실제 키보드로 확인해야 한다. 앱은 `tool/spike.sh run ime`(조합 밑줄 켬)로 띄운다. 각 단계 뒤 줄 내용을 적고, 이상하면 스크린샷을 남긴다.

1. 2번 줄 끝을 클릭하고 macOS 입력 소스를 두벌식으로 바꾼다.
2. `gks`를 천천히 친다. `ㅎ → 하 → 한`이 커서 자리에 바로 보이는지, 밑줄이 보이는지 본다. 입력기 후보·조합 창이 뜨면 위치가 커서 근처인지 본다(`setComposingRect` 좌표 확인).
3. Space로 확정한다. `한 `만 남고 자모가 남지 않는지 본다.
4. `한글 입력 테스트`를 빠르게 연속 입력하고 Space로 확정한다. 음절이 빠지거나 `ㅡ`, `ㅕ` 같은 자모가 따로 들어가지 않는지 본다.
5. `rk`(가)를 조합하는 중에 Backspace를 두 번 누른다. 줄에 `가`, `ㄱ`이 남지 않고 원래 텍스트로 돌아오는지 본다. 한 번 눌렀을 때 `ㄱ`으로 바뀌는지도 본다.
6. 조합 중(`가` 상태)에 방향키 왼쪽, Cmd-Z, Enter, Tab, Esc를 각각 눌러 본다. 조합이 확정 또는 취소되는지, 에디터 단축키(줄 이동, 들여쓰기, 실행 취소)가 조합 중 텍스트를 망가뜨리지 않는지 본다.
7. 조합을 끝내고 ABC로 전환한 직후 `abc`를 친다. 첫 글자부터 `abc`로 들어가는지 본다.
8. `let s = "";`의 따옴표 사이에 `한글`을 입력한다. 따옴표 자동 닫기와 겹치지 않고 `"한글"`이 되는지 본다. `(`를 입력해 괄호 자동 닫기 뒤에 한글을 이어 쳐 본다.
9. 조합 중에 다른 줄을 마우스로 클릭한다. 조합이 원래 줄에 확정되고 클릭한 줄에 자모가 들어가지 않는지 본다.
10. 한자 키(Option-Return)로 `한` → `韓` 변환이 되는지, 후보 창이 커서 근처에 뜨는지 본다.
11. 앱 창을 다른 앱 뒤로 보냈다가 돌아와서 다시 조합한다. 입력이 계속 에디터로 들어가는지 본다.

## 구성

- `lib/main.dart`: 시나리오, 자동화 명령, 성능·메모리 측정, 스크린샷.
- `lib/src/ime.dart`: `CapturingInputControl`, `MacImeSimulator`, 두벌식 호출 스크립트.
- `lib/src/decorations.dart`: 임의 문자 범위에 스타일을 얹는 `applyRangeStyles`, 진단 물결 밑줄과 조합 밑줄을 그리는 `spanBuilder`.
- `lib/src/blocks.dart`: 거터(git 표시·중단점), 줄 배경, 동기 스크롤, 호버 좌표 변환.
- `lib/src/diff.dart`: 합성 diff와 빈 줄 맞춤.
- `test/`: 한글 조합 모의 5개, 블록 3개 위젯 테스트. 위젯 테스트는 모두 macOS 대상으로 돈다.

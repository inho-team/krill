# krill 자체 업데이트 설계

2026-12-09 사용자 승인.

## 목적

GitHub에 릴리스를 올리면 사용자가 `krill update` 한 번으로 CLI, 데몬, computer use 앱을 새 버전으로 바꾼다. orca가 GitHub 릴리스로 앱을 갱신하는 흐름을 krill의 데몬·CLI에 맞게 옮긴다.

orca의 "cli update" 기능(에이전트 CLI 업데이트)과는 다른 작업이다. 그 기능은 따로 진행한다.

## 목표와 비목표

- 목표: 태그 푸시로 릴리스를 만들고, `krill update`로 확인·설치·데몬 재시작까지 끝낸다.
- 비목표: 백그라운드 자동 확인(메모리 원칙), 데스크톱·모바일 앱 업데이트(앱이 아직 없음), Linux 배포, 서명 검증(Developer ID 이후).
- 실패로 보는 경우: 업데이트 뒤 이전 바이너리가 남는 것, 코드가 바뀌지 않았는데 computer use 권한이 풀리는 것, 터미널이 끊기는 것.

## 접근

| 방식 | 장단점 | 선택 |
| --- | --- | --- |
| 시스템 `curl`·`tar` 호출 | 새 의존성 없음. macOS와 Windows 10 이상에 기본 설치 | 선택 |
| `ureq`+`rustls` 내장 | 외부 도구 의존 없음. CLI 바이너리와 의존성 검토 범위가 커짐 | 버림 |
| Sparkle·velopack | 앱 번들용. 데몬·CLI에는 과함 | GUI 단계에서 검토 |

## 설계

### 릴리스

- `vX.Y.Z` 태그 푸시가 `.github/workflows/release.yml`을 실행한다. 태그가 `krill` 크레이트 버전과 다르면 실패한다.
- macOS(Apple Silicon·Intel 공용): `scripts/install.sh --universal --stage-to <dir>`로 유니버설 바이너리와 ad-hoc 서명된 `krill`, `krill-daemon`, `Krill Computer Use.app`, `.computer-use.hash`를 만든 뒤 `krill-vX.Y.Z-universal-apple-darwin.tar.gz`로 묶는다. 2026-12-09 사용자 요청으로 Intel Mac을 포함했다.
- Windows x64: `krill.exe`, `krill-daemon.exe`를 `krill-vX.Y.Z-x86_64-pc-windows-msvc.zip`으로 묶는다.
- 모든 빌드가 성공하면 `SHA256SUMS`와 함께 릴리스를 공개한다.

### `krill update`

- `--check`: GitHub API `releases/latest`를 조회해 현재 버전, 최신 버전, 업데이트 여부를 보여 준다.
- 기본: 새 버전이 있으면 자기 플랫폼 압축 파일과 `SHA256SUMS`를 받아 SHA-256을 확인하고, 실행 중인 CLI가 있는 디렉터리에서 압축을 푼다. 그 뒤 `krill`, `krill-daemon`을 교체한다.
- computer use 앱은 압축 파일의 `.computer-use.hash`가 설치된 값과 다를 때만 교체한다. 해시 파일이 없으면 교체한다.
- 데몬이 실행 중이었으면 새 CLI로 `krill daemon restart`를 실행한다. 터미널은 holder에 있어 유지된다.
- 이전 바이너리는 남기지 않는다. Windows는 실행 중인 파일을 지울 수 없어 `.old`로 옮기고 다음 업데이트 때 지운다.
- `KRILL_UPDATE_API`로 조회 URL을 바꿀 수 있다(테스트용). 이때만 `file://`을 허용한다.

## 빌더에게 맡기는 것

- 출력 문구와 JSON 필드 이름.
- 버전 비교는 `X.Y.Z` 숫자 세 개만 지원한다. 그 밖의 태그는 무시한다.

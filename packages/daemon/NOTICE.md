# 출처 고지

터미널 호스트는 orca의 `native/orca-terminal-host`를 고치지 않고 쓴다.

- 저장소: https://github.com/stablyai/orca
- 고정 커밋: `2bff2a6317e7cfbd7edc011fe96d4649975b696e`
- 라이선스: MIT, Copyright (c) 2026 Lovecast Inc.

시험은 고정 커밋을 빌드해 쓴다(`scripts/build-host.mjs`). 스마트 앱 컨트롤이 켜진 Windows에서는 공식 릴리스 v1.4.314에 든 서명본(SHA-256 `7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3`)을 쓴다. 실행 파일은 저장소에 커밋하지 않는다.

Windows 시험에는 npm `node-pty` 1.2.0-beta.19에 든 Microsoft ConPTY(`conpty.dll`, `OpenConsole.exe`, MIT)를 쓴다.

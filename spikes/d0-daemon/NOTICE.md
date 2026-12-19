# 출처 고지

이 시험은 orca의 `native/orca-terminal-host`를 고치지 않고 쓴다. macOS에서는 고정 커밋을 빌드하고, Windows에서는 공식 릴리스 v1.4.314 설치 파일에 든 서명본을 꺼내 쓴다. 실행 파일은 저장소에 커밋하지 않는다.

- 저장소: https://github.com/stablyai/orca
- 고정 커밋: `2bff2a6317e7cfbd7edc011fe96d4649975b696e`
- 라이선스: MIT, Copyright (c) 2026 Lovecast Inc.

Windows 묶음에는 Node.js(MIT 등, 묶음 안의 `LICENSE` 참고)와 npm `node-pty`에 든 Microsoft ConPTY(`conpty.dll`, `OpenConsole.exe`, MIT)를 넣는다. 묶음은 저장소에 커밋하지 않는다.

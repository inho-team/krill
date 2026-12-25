# 출처 고지

터미널 호스트는 orca의 `native/orca-terminal-host`를 고치지 않고 쓴다.

- 저장소: https://github.com/stablyai/orca
- 고정 커밋: `2bff2a6317e7cfbd7edc011fe96d4649975b696e`
- 라이선스: MIT, Copyright (c) 2026 Lovecast Inc.

시험은 고정 커밋을 빌드해 쓴다(`scripts/build-host.mjs`). 스마트 앱 컨트롤이 켜진 Windows에서는 공식 릴리스 v1.4.314에 든 서명본(SHA-256 `7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3`)을 쓴다. 실행 파일은 저장소에 커밋하지 않는다.

Windows 시험에는 npm `node-pty` 1.2.0-beta.19에 든 Microsoft ConPTY(`conpty.dll`, `OpenConsole.exe`, MIT)를 쓴다.

에이전트 상태 신호(OSC 7501)의 해석(`packages/protocol/src/program-status.ts`와 `src/program-status.ts`)은 orca의 같은 고정 커밋에 있는 `src/shared/program-status/protocol.ts`와 `records.ts`를 바탕으로 썼다. 하위 에이전트의 진행 상태와 진행률은 뺐다.

로그인할 때 켜는 예약 작업(`src/install/task-xml.ts`)은 t3code(https://github.com/pingdotgg/t3code, 커밋 `c567c1a`, MIT, Copyright (c) 2026 T3 Tools Inc.)의 구성을 참고했다.

설치 묶음(`scripts/pack-install.mjs`)에는 orca 호스트, 공식 Node.js, Microsoft ConPTY와 `daemon.mjs`에 묶인 npm 패키지의 라이선스를 `THIRD-PARTY.txt`와 `NODE-LICENSE.txt`로 함께 넣는다.

맥 설치 묶음(`scripts/pack-mac.mjs`)에는 공식 Node.js와 `daemon.mjs`에 묶인 npm 패키지의 라이선스를 같은 파일로 넣는다. orca 호스트와 ConPTY는 들어 있지 않다.

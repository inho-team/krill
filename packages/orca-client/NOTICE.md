# 출처 고지

웹 작성창은 Orca 커밋 `791edad3a279877609a19a0681a81b624ac031ad`의 `src/shared/native-chat/input/composer/native-chat-markdown-{lines,list-items,line-edits}.ts`와 편집 시험을 `apps/web/src/agent`와 `apps/web/test`에 옮겼다. 아래 MIT 라이선스가 적용된다.

`@pitter/orca-client`는 orca(https://github.com/stablyai/orca)의 클라이언트 코드를 고정 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`의 클론(`docs/references/orca`, 커밋하지 않음)에서 직접 import해 esbuild로 묶는다(`src/orca.ts`, `scripts/bundle.mjs`). 코드는 저장소에 복사하지 않았다. 묶을 때 클론이 고정 커밋인지 확인하고, 다르면 멈춘다.

클론 준비: `git clone https://github.com/stablyai/orca docs/references/orca && git -C docs/references/orca checkout 2bff2a6317e7cfbd7edc011fe96d4649975b696e` orca의 라이선스는 아래와 같다.

```
MIT License

Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 새 채팅 권한

고정 버전의 `agent-chat-permission-mode`, `tui-agent-permission-choice`, `agent-session-permission-modes-capability`에서 기기 지원 여부를 구분하는 값과 에이전트 목록, 새 채팅 권한 판정 함수를 가져온다.

## 대화 활동 요약

`src/orca.ts`에서 고정 버전의 `structured-agent-session-item-blocks`, `native-chat-edit-cards`, `native-chat-companion-diff`, `native-chat-opened-pull-requests`를 묶는다. 대화 항목에서 변경 파일의 줄 수와 도구가 만든 GitHub PR 및 GitLab MR을 판별한다.

## 터널 클라이언트로 묶는 orca 파일(`src/orca.ts`의 터널 export)

- `src/main/browser/network/tunnels/browser-network-tunnel-client.ts`와 그것이 끌어오는 터널 프레임·스트림·흐름 제어 파일들
- `src/main/browser/network/tunnels/browser-network-tunnel-stream-state.ts`(흐름 제어 값)
- `src/main/browser/network/tunnels/remote-browser-socks-upstream.ts`(`pipeUpstreamToClient`)
- `src/shared/browser/runtime/browser-runtime-capabilities.ts`
- `src/shared/remote-runtime/protocol/workspace-ports-runtime-capabilities.ts`
- `src/shared/browser/client-hosting/browser-client-host-protocol.ts`(`BrowserNetworkTunnelEvent`)

모두 위 MIT 라이선스 아래 같은 고정 커밋에서 가져온다.

`packages/server/src/browser/browser-route.ts`(브라우저 탭의 localhost를 다른 기기에서 여는 프록시)는 같은 폴더의 `remote-browser-socks-server.ts`와 `src/main/browser/routing/sessions/browser-route-session-policy.ts`의 구성과 우회 규칙을 따라 새로 썼다. SOCKS 대신 인증하는 HTTP 프록시를 쓴다.

## Android 화면(scrcpy) 관련 orca 파일(`src/orca.ts`의 scrcpy export)

- `src/main/emulator/android/scrcpy-video-frame-parser.ts`, `scrcpy-control-protocol.ts`, `h264-sps-picture-size.ts`
- `src/shared/remote-runtime/relay/relay-frame-buffer.ts`

모두 위 MIT 라이선스 아래 같은 고정 커밋에서 가져온다. 서버 시작 인자와 소켓 여는 순서는 같은 클론의 `scrcpy-server-deploy.ts`, `scrcpy-stream-session.ts`를 따랐다(코드는 가져오지 않고 `src/scrcpy.ts`에 새로 썼다).

## 채팅 그림 관련 orca 파일(`src/orca.ts`의 채팅 그림 export)

- `src/shared/native-chat/visuals/native-chat-visual-directive.ts`, `native-chat-visual-images.ts`, `native-chat-visual-image-loading.ts`와 그것이 끌어오는 파일들

- `dictation-text-pipeline.ts`와 하위 모듈의 사전 적용과 군더더기 표현 제거 함수(`src/dictation.orca.ts`). 영단어 필터의 SCOWL 고지는 `dictation-english-words.ts`에서 묶음에 포함한다.
- 단축키 구문 분석과 에이전트 이름(`shared/keybindings/parser.ts`, `tui-agent-display-names.ts`, `src/agent-names.orca.ts`, `out/agent-names.mjs`)
- `model-catalog.ts`와 하위 모듈의 음성 모델 정보, `dictation-language.ts`의 언어 목록, `speech-model-quality.ts`의 언어별 평가 함수(`src/dictation.orca.ts`, `out/dictation.mjs`)
- `voice-microphone-test-wav.ts`의 마이크 시험 녹음용 WAV 변환 함수(`src/dictation.orca.ts`, `out/dictation.mjs`)
- `dictation-audio-meter.ts`와 `dictation-silence-stop.ts`의 무음 감지 함수(`src/dictation.orca.ts`, `out/dictation.mjs`)
- `plugin-catalog.ts`, `plugin-marketplace.ts`, `plugin-kill-list.ts`, `plugin-file-type.ts`의 카탈로그 판독, 지원 범주 확인, 차단 목록 검증과 파일 형식 추천 설정 함수 및 하위 모듈(`src/plugin-catalog.orca.ts`, `out/plugin-catalog.mjs`)
- `mcp-server-catalog.ts`와 `bot-mcp-apps.ts`의 추천 서버 목록과 주소 처리 함수(`src/mcp-catalog.orca.ts`, `out/mcp-catalog.mjs`)
- `native-chat-visual-shell.ts`, `native-chat-visual-csp.ts`, `native-chat-visual-theme.ts`, `native-chat-visual-height-governor.ts`와 그것이 끌어오는 파일들(`src/visual-frame.orca.ts`, 브라우저용 묶음 `out/visual-frame.mjs`)

모두 위 MIT 라이선스 아래 같은 고정 커밋에서 가져온다. `src/answer-parts.ts`의 코드 블록 정규식 둘은 `native-chat-visual-directive.ts`의 식을 옮긴 것이다.

## 입력창 관련 orca 파일

- `src/shared/source-control/ai/`: Git 작업별 에이전트의 지원 모델과 추론 강도, 실행 기기 식별자 및 모델 선택 규칙(`src/project-action-models.ts`)
- `src/shared/agent-launch/permissions/agent-chat-permission-support.ts`: 도구마다 고를 수 있는 권한 표(`src/agent-permissions.ts`)
- `src/shared/native-chat/input/composer/agent-image-paste.ts`, `agent-inline-image-types.ts`: 파일 참조 표기와 그림 형식(`src/agent-files.ts`, `packages/protocol/src/composer.ts`)
- `src/shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers.ts`에서 보낸 그림의 번호 표기를 걷어 내는 코드를 그대로 쓴다(`src/orca.ts`의 `stripSentImagePromptMarkers`).
- `src/shared/agent-session/requests/structured-agent-session-send-mutation.ts`: 대기 중인 메시지의 내용 지문. 코드를 그대로 쓴다(`src/orca.ts`의 `agentSessionSendBodyFingerprint`)
- orca의 `queuedMessageEditableText`: 대기 중인 메시지를 고칠 수 있는 조건(`src/agent-queue.ts`)

코드를 그대로 쓴다고 적은 것 말고는 위 MIT 라이선스 아래 같은 고정 커밋의 내용을 Pitter 코드로 옮겨 적은 것이다.

## 파일 저장과 찾기 관련 orca 파일(`src/orca.ts`의 서명·찾기 export)

- `src/shared/file-write/disk-baseline-signature.ts`
- `src/shared/file-search/search-match-line-parts.ts`

위 MIT 라이선스 아래 같은 고정 커밋에서 가져온다.

## 브라우저 칸 관련 orca 파일(`@pitter/protocol`, `@pitter/desktop`, `@pitter/web`)

- `src/shared/browser/guest-lifecycle/browser-viewport-presets.ts`: 화면 크기 목록 7개를 `packages/protocol/src/browser.ts`의 `BROWSER_VIEWS`에 옮겨 적었다.
- 우클릭 메뉴의 항목 구성은 orca 브라우저 칸을 따라 `apps/desktop/src/browser-menu.ts`에 다시 썼다.
- `src/main/browser/site-settings/display/browser-page-fit-width-script.ts`: 너비 맞춤 스크립트를 `apps/desktop/src/browser-fit.ts`에 옮겨 줄여 썼다.
- `src/main/browser/guest-lifecycle/devtools/browser-guest-devtools-dock.ts`: 붙인 개발자 도구를 `apps/desktop/src/browser-devtools.ts`에 옮겨 줄여 썼다. 칸을 나누는 화면은 `browser-pane/devtools-dock`의 값과 동작을 따랐다.
- `src/main/memory/system-memory-pressure.ts`의 기준값과 Memory Saver(`guest-lifecycle/browser-page-idle-discard.ts`, `browser-page-urgent-discard.ts`)의 동작을 `apps/desktop/src/browser-rest.ts`에 다시 썼다.
- `src/renderer/src/components/browser-pane/annotate/drawing`과 `capture/markup-screenshot-compose.ts`: 화면에 그리기를 `apps/web/src/browser/draw`에 옮겨 줄여 썼다. 메모를 모아 보내는 흐름과 ⌘C·⌘⇧C는 `annotate`의 동작을 따랐다.
- `src/shared/history-swipe/history-swipe-gesture.ts`(시험 포함), `src/preload/history-swipe/history-swipe-wheel.ts`, `src/main/browser/guest-lifecycle/input/history-swipe-tracking.ts`, `native/macos-history-swipe/history-swipe-lift.m`: 두 손가락으로 밀어 뒤로·앞으로 가는 동작을 `apps/desktop/src/swipe`와 `apps/desktop/native/trackpad.m`에 옮겼다. 화살표의 움직임은 `HistorySwipeIndicator.tsx`를 따랐다.
- `browser-pane/assemble-chrome/address-bar`: 적던 주소를 채우는 규칙(`browser-address-bar-suggestions.ts`)을 `packages/protocol/src/browser-address.ts`에, 읽는 동안 흐르는 줄(`browser-load-progress.tsx`)을 `apps/web/src/browser/LoadProgress.tsx`에 옮겨 줄여 썼다.
- 브라우저 프로필: 프로필마다 저장 공간을 나누고 공유·프로젝트·워크트리 단위로 새 탭의 프로필을 정하는 동작을 따라 `packages/server/src/browser/browser.ts`와 `apps/desktop/src/browser-host.ts`에 다시 썼다.
- `src/main/browser/cookies/{sources,chromium,imports,policy}`, `src/main/foreign-sqlite-readers/readers/browser-history*.ts`, `src/main/daemon/sessions/checkpoint-lz4-block.ts`: 다른 브라우저의 쿠키와 방문 기록을 읽는 코드를 `packages/server/src/browser/browser-import`에 옮겨 줄여 썼다. 가져오기 창은 `browser-pane/import`의 동작을 따랐다.
- `src/main/browser-passwords`, `src/preload/browser/passwords`: 비밀번호를 저장하고 채우는 코드를 `apps/desktop/src/passwords`에, 크로미엄의 비밀번호를 읽는 코드를 `packages/server/src/browser/browser-import/passwords.ts`에 옮겨 줄여 썼다. 화면은 `browser-pane/passwords`와 `settings/browser/passwords`의 동작을 따랐다.
- `src/main/browser/identity`, `src/shared/browser/identity`: 사이트에 알리는 브라우저 정보와 사이트 목록을 `apps/desktop/src/browser-identity.ts`에 줄여 옮겼다. 권한과 다른 앱 열기를 페이지에서 묻는 동작은 `browser-pane/page-prompts`를, 새 탭의 연결된 작업은 `browser-pane/new-tab`을 따랐다.
- `src/main/browser/document-preview`, `src/renderer/src/components/browser-pane/workspace-doc`: 워크트리의 파일을 밖과 끊어 미리 보는 규칙(읽는 범위, CSP, 웹 링크 확인)을 `packages/server/src/browser/browser-docs.ts`와 `apps/desktop/src/browser-host.ts`에 다시 썼다.
- `src/renderer/src/components/browser-pane/agent-cursor`: 에이전트 커서의 경로·움직임·모양을 `apps/web/src/browser/agent-cursor`에 옮겨 줄였다. 커서가 닿은 뒤에 누르는 순서는 `src/main/browser/guest-lifecycle/page-activity`를 따랐다.
- `src/main/browser/dictation`, `src/shared/speech/dictation/dictation-transcript-spacing.ts`: 받아쓴 글을 페이지의 칸에 넣는 코드를 `apps/desktop/src/browser-dictation.ts`에, 빈칸 규칙을 `packages/protocol/src/dictation.ts`에 옮겨 줄였다.
- 다음은 코드를 옮기지 않고 동작과 값을 따라 다시 썼다: 휠 확대와 옆 단추(`guest-lifecycle/input`), 페이지의 창과 HTTP 인증(`guest-lifecycle/prompts`), 권한 종류와 기억(`site-settings/permissions`), 새 탭 화면과 열린 탭으로 이동(`browser-pane/new-tab`, `address-bar`).

위 MIT 라이선스 아래 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`의 내용을 옮긴 것이다.

## 브라우저의 메모 관련 orca 파일

- `src/renderer/src/components/browser-pane/describe-page/browser-annotation-geometry.ts`: 카드를 둘 쪽을 고르는 규칙을 `apps/web/src/browser/note-place.ts`에 옮겨 적었다.
- `src/shared/browser/element-grab/browser-dom-navigation.ts`, `src/shared/browser/annotations/browser-annotation-viewport-bridge.ts`: 바깥·안쪽 요소로 옮기는 규칙과 번호의 자리·모양을 `packages/browser/src/pick.ts`에 옮겨 적었다.

위 MIT 라이선스 아래 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`의 내용이다.

## 브라우저의 확장 프로그램 관련 orca 파일

- `src/main/browser/extensions/`와 이 폴더가 부르는 파일: `apps/desktop/scripts/extensions.mjs`가 묶어 데스크톱 앱에 그대로 싣는다. 확장의 워커와 콘텐츠 스크립트에 넣는 코드도 같은 폴더의 것이다. 묶을 때 고치는 곳은 그 스크립트에 수와 함께 적혀 있고, 앱의 다른 부분(탭, 창, 설정)을 부르는 모듈은 `apps/desktop/src/extensions/orca-shims.ts`가 대신한다.
- `src/shared/browser/extensions/*-types.ts`: 화면과 주고받는 모양을 `packages/protocol/src/extensions.ts`에 옮겨 적었다.
- `src/main/browser/import/browser-extensions-discovery.ts`, `browser-extensions-import.ts`와 `src/main/browser/cookies/sources/`: 다른 브라우저의 확장 프로그램을 가져오는 데 같은 묶음에 넣어 그대로 쓴다.
- `browser-extension-permission-warnings.ts`: 권한을 말로 묶는 분류를 `apps/web/src/browser/extensions/access.ts`에 옮겨 적었다.

위 MIT 라이선스 아래 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`의 내용이다. 묶음에는 `fflate`(MIT)와 `tldts`(MIT)도 들어간다.

## 기기 칸의 입력 관련 orca 파일

- `src/main/emulator/android/scrcpy-input-queue.ts`, `scrcpy-device-clipboard.ts`와 이들이 부르는 파일: `src/orca.ts`에서 묶어 그대로 쓴다.
- `src/shared/emulator/emulator-keyboard-frame.ts`: `isUSKeyboardText`, `usKeyboardUsageForKey`를 그대로 쓴다.
- `src/main/emulator/avcc-frame-parser.ts`: iOS 화면의 H.264 조각을 나누는 데 그대로 쓴다.
- `src/main/emulator/android/scrcpy-stream-session.ts`: 자판(UHID)을 붙여도 되는 기기인지 보는 명령을 `src/scrcpy.ts`에 옮겨 적었다.
- `src/renderer/src/components/emulator-pane/input/use-emulator-wheel-gesture.ts`, `emulator-screen-gesture.ts`, `frame/emulator-device-frame-layout.ts`, `frame/emulator-phone-hardware-buttons.tsx`: 휠 움직임, 홈 막대 가장자리, 가로 화면의 좌표 변환, 테두리와 옆 단추의 치수를 `apps/web/src/device/`에 옮겨 적었다.

위 MIT 라이선스 아래 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`의 내용이다.

## 터미널 입력 관련 orca 파일

- `src/shared/terminal/appearance/terminal-unicode-provider.ts`: 글자 폭(유니코드 11과 ZWJ 이모지)(`packages/protocol/src/terminal-width.ts`)
- `src/renderer/src/components/terminal-pane/titles/TerminalRecentImages.tsx`: 최근에 붙인 그림을 칸 머리에 보이는 방법(`apps/web/src/terminal/TerminalImages.tsx`)
- `src/shared/terminal/protocol/input-modes/terminal-mode-reset-profiles.ts`: 터미널 초기화에 쓰는 제어 문자열(`apps/web/src/terminal/terminal-tools.ts`의 `RESET`)
- `src/shared/file-import/drop-staging-ignore.ts`, `src/renderer/src/runtime/files/imports/runtime-file-import-client.ts`: 끌어 놓은 파일을 두는 자리와 git에서 빼는 방법(`src/terminal-files.ts`)
- `src/shared/terminal/pty/lifecycle/pty-running-work-probe.ts`: 도는 프로그램이 있는지 가리는 기준(`src/terminal-files.ts`의 `running`)
- `src/shared/keybindings/`: 탭 단축키의 기본값(`apps/web/src/chrome/tab-keys.ts`)
- `src/renderer/src/components/terminal-pane/input/`의 키보드·붙여 넣기 처리: 단축키가 보내는 바이트(`apps/web/src/terminal/terminal-keys.ts`)

코드를 묶지 않고 위 MIT 라이선스 아래 같은 고정 커밋의 내용을 Pitter 코드로 옮겨 적은 것이다.

## scrcpy-server v2.4 (`vendor/scrcpy-server-v2.4`)

Genymobile/scrcpy의 공식 릴리스 v2.4 `scrcpy-server-v2.4`(https://github.com/Genymobile/scrcpy/releases/tag/v2.4)를 고치지 않고 그대로 넣었다. 파일의 sha256은 `93c272b7438605c055e127f7444064ed78fa9ca49f81156777fd201e79ce7ba3`이고 `src/scrcpy.ts`의 `SCRCPY_JAR_SHA256`에 고정해 읽을 때마다 확인한다. 라이선스는 Apache License 2.0이다. 데스크톱 설치본은 이 파일과 이 고지(`NOTICE.md`)를 고치지 않고 앱 자원 폴더 `scrcpy/`에 싣는다(`apps/desktop/electron-builder.yml`의 extraResources).

```
Copyright (C) 2018 Genymobile
Copyright (C) 2018-2024 Romain Vimont

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

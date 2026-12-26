# Attribution notice

The web composer is ported from `src/shared/native-chat/input/composer/native-chat-markdown-{lines,list-items,line-edits}.ts` and the editing tests at Orca commit `791edad3a279877609a19a0681a81b624ac031ad` into `apps/web/src/agent` and `apps/web/test`. The MIT license below applies.

`@pitter/orca-client` imports the client code of orca (https://github.com/stablyai/orca) directly from a clone at the pinned commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e` (`docs/references/orca`, not committed) and bundles it with esbuild (`src/orca.ts`, `scripts/bundle.mjs`). The code is not copied into this repository. Bundling checks that the clone is at the pinned commit and stops if it is not.

Preparing the clone: `git clone https://github.com/stablyai/orca docs/references/orca && git -C docs/references/orca checkout 2bff2a6317e7cfbd7edc011fe96d4649975b696e` The orca license is as follows.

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

## New chat permissions

From `agent-chat-permission-mode`, `tui-agent-permission-choice` and `agent-session-permission-modes-capability` of the pinned version, we take the values that tell whether a device supports it, the agent list, and the function that decides the permission of a new chat.

## Conversation activity summary

`src/orca.ts` bundles `structured-agent-session-item-blocks`, `native-chat-edit-cards`, `native-chat-companion-diff` and `native-chat-opened-pull-requests` of the pinned version. They determine, from conversation items, the line counts of changed files and the GitHub PRs and GitLab MRs created by tools.

## orca files bundled as the tunnel client (tunnel exports of `src/orca.ts`)

- `src/main/browser/network/tunnels/browser-network-tunnel-client.ts` and the tunnel frame, stream and flow control files it pulls in
- `src/main/browser/network/tunnels/browser-network-tunnel-stream-state.ts` (flow control values)
- `src/main/browser/network/tunnels/remote-browser-socks-upstream.ts`(`pipeUpstreamToClient`)
- `src/shared/browser/runtime/browser-runtime-capabilities.ts`
- `src/shared/remote-runtime/protocol/workspace-ports-runtime-capabilities.ts`
- `src/shared/browser/client-hosting/browser-client-host-protocol.ts`(`BrowserNetworkTunnelEvent`)

All are taken from the same pinned commit under the MIT license above.

`packages/server/src/browser/browser-route.ts` (the proxy that opens a browser tab's localhost on another device) was newly written following the structure and bypass rules of `remote-browser-socks-server.ts` in the same folder and `src/main/browser/routing/sessions/browser-route-session-policy.ts`. It uses an authenticating HTTP proxy instead of SOCKS.

## orca files for the Android screen (scrcpy) (scrcpy exports of `src/orca.ts`)

- `src/main/emulator/android/scrcpy-video-frame-parser.ts`, `scrcpy-control-protocol.ts`, `h264-sps-picture-size.ts`
- `src/shared/remote-runtime/relay/relay-frame-buffer.ts`

All are taken from the same pinned commit under the MIT license above. The server start arguments and the order of opening sockets follow `scrcpy-server-deploy.ts` and `scrcpy-stream-session.ts` of the same clone (the code was not taken but newly written in `src/scrcpy.ts`).

## orca files for chat visuals (chat visual exports of `src/orca.ts`)

- `src/shared/native-chat/visuals/native-chat-visual-directive.ts`, `native-chat-visual-images.ts`, `native-chat-visual-image-loading.ts` and the files they pull in

- The functions of `dictation-text-pipeline.ts` and its submodules that apply the dictionary and remove filler words (`src/dictation.orca.ts`). The SCOWL notice for the English word filter is included in the bundle from `dictation-english-words.ts`.
- Keyboard shortcut parsing and agent names (`shared/keybindings/parser.ts`, `tui-agent-display-names.ts`, `src/agent-names.orca.ts`, `out/agent-names.mjs`)
- Speech model info from `model-catalog.ts` and its submodules, the language list of `dictation-language.ts`, and the per-language rating function of `speech-model-quality.ts` (`src/dictation.orca.ts`, `out/dictation.mjs`)
- The WAV conversion function for microphone test recordings from `voice-microphone-test-wav.ts` (`src/dictation.orca.ts`, `out/dictation.mjs`)
- The silence detection functions of `dictation-audio-meter.ts` and `dictation-silence-stop.ts` (`src/dictation.orca.ts`, `out/dictation.mjs`)
- The functions of `plugin-catalog.ts`, `plugin-marketplace.ts`, `plugin-kill-list.ts` and `plugin-file-type.ts` that read the catalog, check supported categories, validate the block list and set file type recommendations, and their submodules (`src/plugin-catalog.orca.ts`, `out/plugin-catalog.mjs`)
- The recommended server list and address handling functions of `mcp-server-catalog.ts` and `bot-mcp-apps.ts` (`src/mcp-catalog.orca.ts`, `out/mcp-catalog.mjs`)
- `native-chat-visual-shell.ts`, `native-chat-visual-csp.ts`, `native-chat-visual-theme.ts`, `native-chat-visual-height-governor.ts` and the files they pull in (`src/visual-frame.orca.ts`, browser bundle `out/visual-frame.mjs`)

All are taken from the same pinned commit under the MIT license above. The two code block regular expressions in `src/answer-parts.ts` are ported from the expressions in `native-chat-visual-directive.ts`.

## orca files for the composer

- `src/shared/source-control/ai/`: supported models and reasoning efforts of the agents per Git action, run device identifiers and model selection rules (`src/project-action-models.ts`)
- `src/shared/agent-launch/permissions/agent-chat-permission-support.ts`: the table of permissions that can be chosen per tool (`src/agent-permissions.ts`)
- `src/shared/native-chat/input/composer/agent-image-paste.ts`, `agent-inline-image-types.ts`: file reference notation and image formats (`src/agent-files.ts`, `packages/protocol/src/composer.ts`)
- From `src/shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers.ts`, the code that strips the number markers of sent images is used as is (`stripSentImagePromptMarkers` in `src/orca.ts`).
- `src/shared/agent-session/requests/structured-agent-session-send-mutation.ts`: the content fingerprint of a queued message. The code is used as is (`agentSessionSendBodyFingerprint` in `src/orca.ts`)
- orca's `queuedMessageEditableText`: the condition for a queued message to be editable (`src/agent-queue.ts`)

Except where the code is said to be used as is, these are ported into Pitter code from the content of the same pinned commit under the MIT license above.

## orca files for saving and searching files (signature and search exports of `src/orca.ts`)

- `src/shared/file-write/disk-baseline-signature.ts`
- `src/shared/file-search/search-match-line-parts.ts`

Taken from the same pinned commit under the MIT license above.

## orca files for the browser pane (`@pitter/protocol`, `@pitter/desktop`, `@pitter/web`)

- `src/shared/browser/guest-lifecycle/browser-viewport-presets.ts`: the list of 7 screen sizes is ported to `BROWSER_VIEWS` in `packages/protocol/src/browser.ts`.
- The entries of the right-click menu were rewritten in `apps/desktop/src/browser-menu.ts` following the orca browser pane.
- `src/main/browser/site-settings/display/browser-page-fit-width-script.ts`: the fit-width script is ported to `apps/desktop/src/browser-fit.ts` in shortened form.
- `src/main/browser/guest-lifecycle/devtools/browser-guest-devtools-dock.ts`: docked developer tools are ported to `apps/desktop/src/browser-devtools.ts` in shortened form. The screen that splits the pane follows the values and behavior of `browser-pane/devtools-dock`.
- The thresholds of `src/main/memory/system-memory-pressure.ts` and the behavior of Memory Saver (`guest-lifecycle/browser-page-idle-discard.ts`, `browser-page-urgent-discard.ts`) were rewritten in `apps/desktop/src/browser-rest.ts`.
- `src/renderer/src/components/browser-pane/annotate/drawing` and `capture/markup-screenshot-compose.ts`: drawing on the screen is ported to `apps/web/src/browser/draw` in shortened form. The flow of collecting and sending notes and ⌘C and ⌘⇧C follow the behavior of `annotate`.
- `src/shared/history-swipe/history-swipe-gesture.ts` (including tests), `src/preload/history-swipe/history-swipe-wheel.ts`, `src/main/browser/guest-lifecycle/input/history-swipe-tracking.ts`, `native/macos-history-swipe/history-swipe-lift.m`: swiping with two fingers to go back and forward is ported to `apps/desktop/src/swipe` and `apps/desktop/native/trackpad.m`. The movement of the arrow follows `HistorySwipeIndicator.tsx`.
- `browser-pane/assemble-chrome/address-bar`: the rules for completing a typed address (`browser-address-bar-suggestions.ts`) are ported to `packages/protocol/src/browser-address.ts`, and the line that moves while loading (`browser-load-progress.tsx`) to `apps/web/src/browser/LoadProgress.tsx`, in shortened form.
- Browser profiles: following the behavior of separating storage per profile and choosing the profile of a new tab per share, project or worktree, rewritten in `packages/server/src/browser/browser.ts` and `apps/desktop/src/browser-host.ts`.
- `src/main/browser/cookies/{sources,chromium,imports,policy}`, `src/main/foreign-sqlite-readers/readers/browser-history*.ts`, `src/main/daemon/sessions/checkpoint-lz4-block.ts`: the code that reads cookies and history of other browsers is ported to `packages/server/src/browser/browser-import` in shortened form. The import window follows the behavior of `browser-pane/import`.
- `src/main/browser-passwords`, `src/preload/browser/passwords`: the code that saves and fills passwords is ported to `apps/desktop/src/passwords`, and the code that reads Chromium passwords to `packages/server/src/browser/browser-import/passwords.ts`, in shortened form. The screen follows the behavior of `browser-pane/passwords` and `settings/browser/passwords`.
- `src/main/browser/identity`, `src/shared/browser/identity`: the browser info given to sites and the site list are ported to `apps/desktop/src/browser-identity.ts` in shortened form. Asking in the page about permissions and opening other apps follows `browser-pane/page-prompts`, and the linked task of a new tab follows `browser-pane/new-tab`.
- `src/main/browser/document-preview`, `src/renderer/src/components/browser-pane/workspace-doc`: the rules for previewing worktree files cut off from the outside (read scope, CSP, web link confirmation) were rewritten in `packages/server/src/browser/browser-docs.ts` and `apps/desktop/src/browser-host.ts`.
- `src/renderer/src/components/browser-pane/agent-cursor`: the path, movement and shape of the agent cursor are ported to `apps/web/src/browser/agent-cursor` in shortened form. Clicking after the cursor arrives follows `src/main/browser/guest-lifecycle/page-activity`.
- `src/main/browser/dictation`, `src/shared/speech/dictation/dictation-transcript-spacing.ts`: the code that puts dictated text into a page field is ported to `apps/desktop/src/browser-dictation.ts`, and the spacing rules to `packages/protocol/src/dictation.ts`, in shortened form.
- The following were rewritten following the behavior and values, without porting code: wheel zoom and side buttons (`guest-lifecycle/input`), page dialogs and HTTP authentication (`guest-lifecycle/prompts`), permission kinds and remembering them (`site-settings/permissions`), the new tab screen and switching to an open tab (`browser-pane/new-tab`, `address-bar`).

These are ported from the content of commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e` under the MIT license above.

## orca files for browser notes

- `src/renderer/src/components/browser-pane/describe-page/browser-annotation-geometry.ts`: the rule for choosing the side to place a card is ported to `apps/web/src/browser/note-place.ts`.
- `src/shared/browser/element-grab/browser-dom-navigation.ts`, `src/shared/browser/annotations/browser-annotation-viewport-bridge.ts`: the rules for moving to outer and inner elements and the position and shape of the numbers are ported to `packages/browser/src/pick.ts`.

This is the content of commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e` under the MIT license above.

## orca files for browser extensions

- `src/main/browser/extensions/` and the files this folder calls: `apps/desktop/scripts/extensions.mjs` bundles them and ships them in the desktop app as is. The code injected into extension workers and content scripts is also from this folder. The places changed while bundling are listed in that script with their counts, and modules that call other parts of the app (tabs, windows, settings) are replaced by `apps/desktop/src/extensions/orca-shims.ts`.
- `src/shared/browser/extensions/*-types.ts`: the shapes exchanged with the screen are ported to `packages/protocol/src/extensions.ts`.
- `src/main/browser/import/browser-extensions-discovery.ts`, `browser-extensions-import.ts` and `src/main/browser/cookies/sources/`: put in the same bundle and used as is to import extensions from other browsers.
- `browser-extension-permission-warnings.ts`: the grouping of permissions into words is ported to `apps/web/src/browser/extensions/access.ts`.

This is the content of commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e` under the MIT license above. The bundle also contains `fflate` (MIT) and `tldts` (MIT).

## orca files for input in the device pane

- `src/main/emulator/android/scrcpy-input-queue.ts`, `scrcpy-device-clipboard.ts` and the files they call: bundled in `src/orca.ts` and used as is.
- `src/shared/emulator/emulator-keyboard-frame.ts`: `isUSKeyboardText` and `usKeyboardUsageForKey` are used as is.
- `src/main/emulator/avcc-frame-parser.ts`: used as is to split the H.264 chunks of the iOS screen.
- `src/main/emulator/android/scrcpy-stream-session.ts`: the command that checks whether a keyboard (UHID) may be attached to a device is ported to `src/scrcpy.ts`.
- `src/renderer/src/components/emulator-pane/input/use-emulator-wheel-gesture.ts`, `emulator-screen-gesture.ts`, `frame/emulator-device-frame-layout.ts`, `frame/emulator-phone-hardware-buttons.tsx`: wheel movement, the home bar edge, coordinate conversion in landscape, and the dimensions of the frame and side buttons are ported to `apps/web/src/device/`.

This is the content of commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e` under the MIT license above.

## orca files for terminal input

- `src/shared/terminal/appearance/terminal-unicode-provider.ts`: character widths (Unicode 11 and ZWJ emoji) (`packages/protocol/src/terminal-width.ts`)
- `src/renderer/src/components/terminal-pane/titles/TerminalRecentImages.tsx`: how recently pasted images are shown in the pane header (`apps/web/src/terminal/TerminalImages.tsx`)
- `src/shared/terminal/protocol/input-modes/terminal-mode-reset-profiles.ts`: the control string used to reset a terminal (`RESET` in `apps/web/src/terminal/terminal-tools.ts`)
- `src/shared/file-import/drop-staging-ignore.ts`, `src/renderer/src/runtime/files/imports/runtime-file-import-client.ts`: where dropped files are put and how they are kept out of git (`src/terminal-files.ts`)
- `src/shared/terminal/pty/lifecycle/pty-running-work-probe.ts`: the criteria for telling whether a program is running (`running` in `src/terminal-files.ts`)
- `src/shared/keybindings/`: default tab shortcuts (`apps/web/src/chrome/tab-keys.ts`)
- Keyboard and paste handling in `src/renderer/src/components/terminal-pane/input/`: the bytes shortcuts send (`apps/web/src/terminal/terminal-keys.ts`)

The code is not bundled; the content of the same pinned commit under the MIT license above is ported into Pitter code.

## scrcpy-server v2.4 (`vendor/scrcpy-server-v2.4`)

`scrcpy-server-v2.4` of the official Genymobile/scrcpy release v2.4 (https://github.com/Genymobile/scrcpy/releases/tag/v2.4) is included unmodified. The sha256 of the file is `93c272b7438605c055e127f7444064ed78fa9ca49f81156777fd201e79ce7ba3`; it is pinned as `SCRCPY_JAR_SHA256` in `src/scrcpy.ts` and checked on every read. The license is Apache License 2.0. The desktop build ships this file and this notice (`NOTICE.md`) unmodified in the app resources folder `scrcpy/` (extraResources in `apps/desktop/electron-builder.yml`).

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

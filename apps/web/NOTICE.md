# 출처 고지

엔진 로고(Claude, OpenAI, Antigravity, Gemini)는 lobe-icons(https://github.com/lobehub/lobe-icons)의 `@lobehub/icons-static-svg` 1.107.0에서 가져왔다. Claude와 OpenAI 로고는 `src/agent/EngineMark.tsx`에 경로로, 나머지는 `src/agent/engine-icons/`에 파일로 들어 있다.

로고는 각 회사의 상표다. 어느 엔진인지 알리는 데만 쓴다. lobe-icons의 라이선스는 아래와 같다.

```
MIT License

Copyright (c) 2023 LobeHub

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

## Orca 터미널과 채팅 탐색

Orca(https://github.com/stablyai/orca) 커밋 `791edad3a279877609a19a0681a81b624ac031ad`의 `src/shared/terminal-themes/defaults.ts`에서 두 기본 팔레트를 가져왔다. 터미널 설정과 채팅의 최신 메시지 이동 동작은 같은 커밋의 `pane-terminal-options.ts`, `native-chat-autoscroll.ts`, `NativeChatJumpToLatest.tsx`를 참고해 구현했다. 같은 커밋의 `terminal-pane/search/terminal-search-safe-find.ts`, `terminal-search-options.ts`, `src/shared/text/regex-escaping.ts`를 `src/terminal/terminal-search.ts`로 옮겼다. 아래 Orca MIT 라이선스를 적용한다.

## orca 채팅 화면

채팅 본문의 글자 크기·간격·색 비율·표·코드 모양(`src/agent/markdown.css`)과 도구를 한 줄로 묶어 접는 방식(`src/agent/ToolLines.tsx`)은 orca(https://github.com/stablyai/orca) 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`의 `src/renderer/src/components/native-chat`과 `comment-markdown`을 보고 krill에 맞게 다시 썼다. orca의 라이선스는 아래와 같다.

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

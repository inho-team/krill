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

Orca 커밋 `791edad3a279877609a19a0681a81b624ac031ad`의 `native-chat/composer/tray/NativeChatComposerTrayStack.tsx`, `native-chat/appearance/native-chat-appearance.css`와 `native-chat/queue/NativeChatQueuedMessageRowTools.tsx`를 참고해 대기열의 틀과 행별 단추 배치를 맞췄다. 같은 커밋의 `shared/agent-session/view/structured-agent-session-queued-cards.ts`를 참고해 첫 글의 전송 단축키와 행별 전송 단추의 조건을 맞췄다.

Orca 커밋 `791edad3a279877609a19a0681a81b624ac031ad`의 `native-chat/markdown/code/NativeChatCodeBlock.tsx`와 `native-chat/messages/actions/NativeChatCopyButton.tsx`를 참고해 코드별 줄바꿈과 복사 단추를 만들었다. 구문 강조에는 Pitter 편집기와 같은 CodeMirror와 Lezer를 사용한다.

Orca 커밋 `791edad3a279877609a19a0681a81b624ac031ad`의 `native-chat/markdown/native-chat-markdown.css`와 `comment-markdown/comment-markdown-element-renderers.tsx`를 참고해 `src/agent/markdown.css`의 제목과 표, 문장 안 코드 스타일을 맞췄다. 아래 MIT 라이선스가 적용된다.

Orca 커밋 `791edad3a279877609a19a0681a81b624ac031ad`의 `src/renderer/src/components/terminal-pane/terminal-xterm-overrides.css`를 Pitter 터미널에 맞게 `src/terminal/terminal-xterm.css`로 옮겼다. 기본 대체 글꼴 순서는 같은 커밋의 `src/shared/styles/monospace-font-family.ts`를 참고했다. 아래 MIT 라이선스가 적용된다.

웹 작성창은 Orca 커밋 `791edad3a279877609a19a0681a81b624ac031ad`의 `src/shared/native-chat/input/composer/native-chat-markdown-{lines,list-items,line-edits}.ts`와 편집 시험을 `apps/web/src/agent`와 `apps/web/test`에 옮겼다. 아래 MIT 라이선스가 적용된다.

Orca(https://github.com/stablyai/orca) 커밋 `791edad3a279877609a19a0681a81b624ac031ad`의 `src/shared/terminal-themes/defaults.ts`에서 두 기본 팔레트를 가져왔다. 터미널 설정과 채팅의 최신 메시지 이동 동작은 같은 커밋의 `pane-terminal-options.ts`, `native-chat-autoscroll.ts`, `NativeChatJumpToLatest.tsx`를 참고해 구현했다. 같은 커밋의 `terminal-pane/search/terminal-search-safe-find.ts`, `terminal-search-options.ts`, `src/shared/text/regex-escaping.ts`를 `src/terminal/terminal-search.ts`로 옮겼다. 같은 커밋의 `media/notes/native-chat-media-notes.ts`와 `native-chat-media-notes-draw.ts`에서 주석 좌표 계산과 PNG 생성 코드를 `src/agent/image-notes.ts`로 옮겼다. 같은 커밋의 `native-chat-reply-quote.ts`와 `native-chat-markdown-lines.ts`에서 답장 인용 처리를 `src/agent/reply.ts`와 `src/agent/markdown-lines.ts`로 옮겼다. 같은 커밋의 `native-chat/viewport/rail`에서 질문 눈금과 검색 결과 배치, 일치 범위 표시와 상대 시각 계산을 참고해 `src/agent/MessageRail.tsx`와 `src/agent/RailPreview.tsx`에 구현했다. 터미널 메뉴에서 인용한 본문은 같은 커밋의 `src/shared/text/prompt-hidden-characters.ts`, `native-chat-quote-selection.ts`와 `selection-copy.ts`를 바탕으로 `src/agent/prompt-hidden-characters.ts`와 `src/terminal/terminal-quote.ts`에서 처리한다. 입력 모드 초기화는 같은 커밋의 `src/shared/terminal/protocol/input-modes/terminal-mode-reset-profiles.ts`에서 `buildProcessBoundaryGround`를 `src/terminal/input-modes.ts`로 옮겼다. 같은 커밋의 `terminal-context-text.ts`, `terminal-line-applied-columns.ts`, `agent-session-context-budget.ts`와 `agent-session-fork-context.ts`를 바탕으로 터미널 문맥 복사와 분기 초안을 `src/terminal/session-context.ts`에 구현했다. 같은 커밋의 `lib/pane-manager/pane-layout/pane-drag-pointer.ts`, `pane-drag-reorder.ts`와 `assets/terminal.css`를 참고해 분할 칸 이동과 미리보기를 구현했다. 아래 Orca MIT 라이선스를 적용한다.

## orca 채팅 화면

채팅 본문의 글자 크기·간격·색 비율·표·코드 모양(`src/agent/markdown.css`)과 도구를 한 줄로 묶어 접는 방식(`src/agent/ToolLines.tsx`)은 orca(https://github.com/stablyai/orca) 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`의 `src/renderer/src/components/native-chat`과 `comment-markdown`을 보고 Pitter에 맞게 다시 썼다. orca의 라이선스는 아래와 같다.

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

## Geist

승인 카드에 쓰는 Geist 1.802는 Orca 791edad3a27의 `src/renderer/src/assets/fonts/Geist-Variable.woff2`에서 수정 없이 가져왔다.

```
Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.

```

## 터미널 검색창 글꼴

Orca `791edad3a27`의 `src/renderer/src/assets/fonts/Geist-Variable.woff2`를 수정 없이 사용한다. 저작권과 SIL Open Font License 1.1 전문은 [Geist-OFL.txt](src/terminal/fonts/Geist-OFL.txt)에 있다.

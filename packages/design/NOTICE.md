# Attribution notice

Some methods of the UI check were newly written for Pitter after reading the npm package `oh-my-design-cli` 2.0.6 of oh-my-design (https://github.com/kwakseongjae/oh-my-design). No code was copied as is.

| Borrowed method | Original file |
| --- | --- |
| The criteria for whether the page scrolls sideways and whether text is cut by more than 6px | `test-v2/tools/render-integrity.mjs` |
| The rule that reports line breaks in the middle of a Korean word | `skills/hangul/scripts/render-check.mjs` |

Brand material (`web/references`), skill texts, agent roles and hooks were not taken. The criteria for contrast and target size come from WCAG 2.2.

```
MIT License

Copyright (c) 2026 oh-my-design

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

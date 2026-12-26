# 출처 고지

UI 검사의 일부 방식은 oh-my-design(https://github.com/kwakseongjae/oh-my-design)의 npm 패키지 `oh-my-design-cli` 2.0.6을 읽고 Pitter에 맞춰 새로 썼다. 코드를 그대로 옮기지 않았다.

| 가져온 방식 | 원본 파일 |
| --- | --- |
| 화면이 옆으로 밀리는지, 글자가 6px 넘게 잘렸는지 보는 기준 | `test-v2/tools/render-integrity.mjs` |
| 한글 낱말 가운데에서 바뀐 줄을 알리는 규칙 | `skills/hangul/scripts/render-check.mjs` |

브랜드 자료(`web/references`), 스킬 본문, 에이전트 역할, 훅은 가져오지 않았다. 대비와 누르는 자리의 기준은 WCAG 2.2에서 왔다.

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

# 지식 K1의 버리는 시험

[K1 계획](../../docs/superpowers/plans/2026-12-25-pitter-wiki-k1.md)의 값을 낸 스크립트다. 제품 코드가 아니다. 받은 자료와 결과는 커밋하지 않는다.

`/tmp/pitter-k1-spike`에 복사해 그 폴더에서 실행한다(`print.cjs`에 이 경로가 적혀 있다). `pdf`, `pub`, `web`, `out` 폴더를 먼저 만든다. Node 자리에는 Electron 45.8.2를 `ELECTRON_RUN_AS_NODE=1`로 띄워 쓴다.

패키지: `pdfjs-dist@6.5.438 unpdf@3.1.0 mupdf@1.28.6 @hyzyla/pdfium@3.0.1 @mozilla/readability@0.6.0 linkedom@0.18.15 defuddle@0.19.13 turndown@7.2.5 esbuild@0.28.2`

| 파일 | 하는 일 |
| --- | --- |
| `page.html`, `print.cjs`, `gen.py` | 한국어 시험 PDF를 만든다(Electron 인쇄, reportlab) |
| `pdf-compare.mjs <라이브러리> <PDF> <결과 파일>` | 네 라이브러리의 글, 시간, 메모리 |
| `pdf-bundle.mjs` | esbuild로 묶어 돌릴 PDFium 읽기 |
| `web-extract.mjs <HTML> readability <주소>` | 본문을 마크다운으로 |
| `guard.mjs`, `guard-test.mjs` | 내부망 주소 차단 |
| `fetch-corpus.mjs` | 한국어 위키백과의 긴 글 100개를 받는다 |
| `fts.mjs <bigram·trigram·bigram-stored>`, `fts-query.mjs`, `fts-rebuild.mjs` | 색인 크기와 시간, 질의 방식, 다시 만들기. 뒤의 둘은 `fts.mjs bigram`이 만든 DB를 쓴다 |
| `questions.json`, `questions.mts [corpus.json]` | 시험 질문 30개와 재는 스크립트. 이것만 저장소에서 바로 돌리고 제품 코드를 쓴다: `npx tsx spikes/knowledge-k1/questions.mts` |
| `ask.mts` | 실제 Claude에 묻는다. 실행 다섯 번에서 멈춘다. `questions.mts`를 먼저 돌리고, 저장소에서 바로 돌린다 |
| `retry.mts [--claude]` | 자료가 많을 때 놓친 질문을 다시 만든 찾을 말로 찾는다(Claude 10번까지). `questions.mts <corpus.json>`을 먼저 돌린다 |
| `serve.mts` | 서버를 임시 폴더로 띄워 API로 묻고 인용을 원문과 견준다(Claude 5번까지) |
| `screen.mts [캡처 폴더] [파일…]` | 서버를 임시 폴더로 띄우고 빌드한 화면에서 넣기, 찾기, 묻기, 원문 열기를 한다(Claude 1번). 파일을 주면 Claude를 부르지 않고 원문 화면만 본다 |

# Throwaway tests for Knowledge K1

These are the scripts that gave the values in the [K1 plan](../../docs/superpowers/plans/2026-12-25-pitter-wiki-k1.md). They are not product code. Downloaded sources and results are not committed.

Copy them to `/tmp/pitter-k1-spike` and run them in that folder (`print.cjs` has this path in it). Make the folders `pdf`, `pub`, `web` and `out` first. In place of Node, use Electron 45.8.2 started with `ELECTRON_RUN_AS_NODE=1`.

Packages: `pdfjs-dist@6.5.438 unpdf@3.1.0 mupdf@1.28.6 @hyzyla/pdfium@3.0.1 @mozilla/readability@0.6.0 linkedom@0.18.15 defuddle@0.19.13 turndown@7.2.5 esbuild@0.28.2`

| File | What it does |
| --- | --- |
| `page.html`, `print.cjs`, `gen.py` | Make Korean test PDFs (Electron printing, reportlab) |
| `pdf-compare.mjs <library> <PDF> <result file>` | Text, time and memory of the four libraries |
| `pdf-bundle.mjs` | PDFium reading to bundle with esbuild and run |
| `web-extract.mjs <HTML> readability <address>` | Body to Markdown |
| `guard.mjs`, `guard-test.mjs` | Blocking internal network addresses |
| `fetch-corpus.mjs` | Downloads 100 long articles of Korean Wikipedia |
| `fts.mjs <bigram·trigram·bigram-stored>`, `fts-query.mjs`, `fts-rebuild.mjs` | Index size and time, query methods, rebuilding. The last two use the DB made by `fts.mjs bigram` |
| `questions.json`, `questions.mts [corpus.json]` | 30 test questions and the script that measures them. Only this one runs directly in the repository and uses product code: `npx tsx spikes/knowledge-k1/questions.mts` |
| `ask.mts` | Asks real Claude. Stops at five runs. Run `questions.mts` first, and run it directly in the repository |
| `retry.mts [--claude]` | With many sources, searches missed questions with newly made search terms (up to 10 Claude runs). Run `questions.mts <corpus.json>` first |
| `serve.mts` | Starts the server with a temporary folder, asks through the API and compares quotations with the originals (up to 5 Claude runs) |
| `screen.mts [capture folder] [file…]` | Starts the server with a temporary folder and adds, searches, asks and opens the original on the built screen (1 Claude run). If files are given, it does not call Claude and looks only at the original screen |

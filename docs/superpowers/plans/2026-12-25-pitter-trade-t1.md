# Pitter 매매 엔진 T1(엔진 뼈대, 시세, 지표, 차트) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 맥 창과 폰에서 업비트와 바이낸스의 종목을 바꿔 가며 과거와 실시간 캔들, 엔진이 계산한 지표 세 개를 본다. 키 없이 된다.

**Architecture:** `engine/`에 Rust 워크스페이스 `pitter-trade`를 만든다. 엔진이 두 거래소의 공개 시세를 받아 저장하고 지표를 계산한다. Pitter 서버가 엔진을 자식 프로세스로 띄워 줄 단위 JSON으로 말하고, 엔진 형식을 Pitter 형식으로 바꿔 화면에 준다. 화면은 KLineChart로 그리기만 한다.

**Tech Stack:** Rust(엔진), TypeScript, Hono, zod, React, KLineChart 10, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-25-pitter-trading-engine-design.md`

**근거:** `docs/analysis/49-t0-trading-probe.md`, 시험 코드 `spikes/trading-probe/`

**Branch:** `feat/trade-t1`. 본 체크아웃은 다른 세션이 쓰므로 별도 워크트리에서 작업한다. 워크트리끼리 `CARGO_TARGET_DIR`을 함께 쓰지 않는다.

**이 묶음에서 하지 않는 것:** 키 등록, 주문, 모의 매매, 전략 언어, 백테스트, 알림, 다른 기기에서 돌리기, 그리기 도구의 저장.

## 시작하기 전에 정할 것

계획을 쓰면서 정하지 못한 것이다. 작업 1을 시작하기 전에 사용자가 정한다.

- [x] **차트가 들어갈 자리.** 왼쪽 레일에 새 항목으로 둔다(사용자 결정). 모바일 앱에서의 자리는 정하지 않았다. 작업 13 전에 정한다.
- [x] **T1의 지표 세 개.** 이동평균(SMA), RSI, MACD(사용자 결정).
- [ ] **Rust의 외부 crate.** 작업 2에서 비동기 실행기, HTTP와 WebSocket, JSON, SQLite crate를 고른다. 고른 것과 라이선스를 사용자에게 보인 뒤 `engine/THIRD-PARTY.md`에 적는다.

## 작업 1: 엔진 값을 KLineChart의 지표로 넘기기(버리는 시험)

설계 9절이 T1의 첫 일로 둔 것이다. 안 되면 여기서 멈추고 Lightweight Charts로 바꾸는 것을 사용자에게 묻는다.

- [x] `spikes/trading-probe/chart/page-kline-engine.html`. `page-kline.html`을 바탕으로, 화면에서 계산하지 않고 밖에서 받은 값 배열을 그리는 지표를 등록한다(`registerIndicator`). 가격 창에 겹치는 선 하나(이동평균)와 별도 창의 선 하나(RSI)를 그린다.
- [x] 값이 캔들보다 늦게 도착해도 그려지는지, 마지막 캔들의 값이 실시간으로 바뀔 때 다시 그려지는지 본다.
- [x] 과거로 옮겨 캔들을 더 받을 때(`getBars`의 과거 쪽 요청) 지표 값도 같은 구간을 더 받아 이어 붙는지 본다.
- [x] T0에서 이동평균이 가격 창이 아니라 별도 창에 그려진 호출을 10판의 타입 정의에 맞게 고친다.
- [x] 결과를 `docs/analysis/49-t0-trading-probe.md`의 1절에 더한다.

## 작업 2: 엔진 워크스페이스와 검사

- [x] `engine/Cargo.toml`(워크스페이스), `engine/crates/`에 `pitter-trade-error`, `pitter-trade-core`, `pitter-trade-cli`를 만든다. 실행 파일은 `pitter-trade`다.
- [x] `engine/ARCHITECTURE.md`에 crate 표와 층 규칙(설계 5.1절)을 적는다.
- [x] `engine/rust-toolchain.toml`로 Rust 버전을 고정한다(1.88.0).
- [x] 층 규칙을 검사로 지킨다. `engine/ops/check.mjs`가 `cargo metadata`로 확인한다. `error`는 다른 crate를 쓰지 않고 `core`는 `error`만 쓴다. 규칙을 일부러 어겨 검사가 실패하는 것을 확인했다.
- [x] 루트 `package.json`에 `check:engine`(형식 `cargo fmt --check`, lint `cargo clippy -D warnings`, 시험 `cargo test`, 층 규칙)을 더하고 `check`에서 부른다.
- [x] `.github/workflows/ci.yml`의 macOS와 Windows 작업에 Rust 빌드 캐시(`Swatinem/rust-cache`)와 엔진 검사를 더한다.
- [x] `.gitignore`, `.prettierignore`, `.oxlintrc.json`에 `engine/target/`을 더한다.
- [x] 루트 `CLAUDE.md`의 저장소 구성 표에 `engine/`을 더한다.
- [ ] 확인: `pnpm check`가 통과한다. 푸시한 뒤 `gh run list`로 두 운영체제의 CI를 확인한다.

## 작업 3: 핵심 타입

`pitter-trade-core`. 외부 형식을 모른다.

- [x] 금액과 수량의 십진수 타입(`Decimal`). 부동소수점을 쓰지 않는다. 문자열로 읽고 쓴다(업비트는 숫자로, 바이낸스는 문자열로 준다). 업비트가 작은 값을 지수 표기로 줄 수 있어 `1.23E-6` 꼴도 읽는다.
- [x] 통화가 붙은 금액(`Money`). 통화를 정해진 목록이 아니라 자산 기호(`Asset`)로 둔다. 업비트에는 BTC와 USDT로 값을 매기는 종목도 있기 때문이다. 통화가 다른 금액은 더하지 않는다.
- [x] 종목: 거래소, 기준 자산, 값을 매기는 통화. 거래소의 표기(`KRW-BTC`, `BTCUSDT`)는 연결기가 바꾼다.
- [x] 캔들: 종목, 간격, 시작 시각(UTC 밀리초), 시가, 고가, 저가, 종가, 거래량, 닫혔는지.
- [x] 간격: 1분, 3분, 5분, 15분, 30분, 1시간, 4시간, 1일. 두 거래소가 모두 주는 것만 둔다(업비트의 10분, 바이낸스의 1초는 뺀다).
- [x] 시험: 십진수의 읽기와 쓰기가 값을 바꾸지 않는다. 자릿수가 다른 값의 비교와 덧셈.

## 작업 4: 시세 저장

`pitter-trade-store`.

- [ ] 엔진의 데이터 폴더에 캔들을 저장하고 구간으로 읽는다. 형식은 빌더가 정한다(설계 14절).
- [ ] 받은 구간의 기록을 캔들과 따로 둔다. 캔들이 없는 시각이 "받지 못함"인지 "거래 없음"인지 가린다. 업비트는 체결이 없던 구간의 캔들을 주지 않는다.
- [ ] 같은 캔들을 다시 쓰면 덮는다. 닫힌 캔들이 다른 값으로 다시 오면 덮고 기록에 남긴다.
- [ ] 시험: 겹치는 구간을 두 번 써도 결과가 같다. 빈 구간의 두 종류를 가린다. 데이터 폴더는 임시 폴더를 쓴다.

## 작업 5: 연결기의 틀과 가짜 서버

`pitter-trade-venue`(틀), `pitter-trade-venue-upbit`, `pitter-trade-venue-binance`. T1에서는 공개 시세만 다룬다.

- [ ] 연결기가 하는 일을 trait으로 둔다: 종목 목록과 거래 규칙, 과거 캔들, 실시간 캔들, capability.
- [ ] capability에 캔들 한 번의 개수, 주는 간격, 모의 환경의 모양을 담는다.
- [ ] 요청 제한기를 틀에 둔다. 업비트는 응답 머리의 `Remaining-Req`, 바이낸스는 `X-MBX-USED-WEIGHT-*`를 읽어 맞춘다. 429를 받으면 알려 준 시간만큼 멈추고, 멈춘 사실을 이벤트로 알린다.
- [ ] 모르는 응답은 연결기 이름, 요청, 받은 값을 담은 오류로 올린다.
- [ ] 가짜 서버: 시험이 띄우는 로컬 HTTP와 WebSocket 서버. 두 거래소의 응답을 저장해 둔 표본으로 돌려준다. 표본은 공개 응답을 한 번 받아 `engine/crates/*/tests/fixtures/`에 둔다.
- [ ] 자동 시험은 실제 거래소에 붙지 않는다. 실제 거래소에 붙는 확인은 환경 변수를 켠 때만 도는 별도 시험으로 둔다.

## 작업 6: 업비트 시세

- [ ] 종목 목록(`/v1/market/all`), 분·일 캔들(한 번에 200개, `to`로 과거로 넘김), 호가 단위(`/v1/orderbook/instruments`).
- [ ] 실시간: Public WebSocket의 캔들 구독. 구독 메시지는 연결마다 초당 5회, 분당 100회를 넘기지 않는다. 120초 동안 오가는 것이 없으면 끊기므로 PING을 보낸다.
- [ ] 끊기면 다시 붙고, 끊긴 동안의 캔들을 REST로 메운다.
- [ ] 캔들의 시각을 UTC로 맞춘다(응답에 UTC와 KST가 함께 온다).
- [ ] 시험: 가짜 서버로 200개씩 넘겨 받기, 빈 구간, 끊긴 뒤 메우기, 429 뒤 멈추기.

## 작업 7: 바이낸스 시세

- [ ] 종목과 거래 규칙(`/api/v3/exchangeInfo`의 필터와 `rateLimits`), 캔들(`/api/v3/klines`, 한 번에 1,000개). 시세 전용 주소를 쓴다.
- [ ] 실시간: 캔들 스트림. 수신 메시지는 초당 5개를 넘기지 않는다. 서버의 ping에 pong으로 답한다. 연결은 24시간 뒤 끊기므로 그 전에 새 연결로 넘긴다.
- [ ] 끊기면 다시 붙고, 끊긴 동안의 캔들을 REST로 메운다.
- [ ] 418(IP 차단)을 받으면 모든 요청을 멈추고 알린다. 스스로 다시 시도하지 않는다.
- [ ] 테스트넷 주소는 T1에서 쓰지 않는다. 테스트넷의 시세는 실전과 별개다(설계 7.2절).
- [ ] 시험: 가짜 서버로 1,000개씩 넘겨 받기, 끊긴 뒤 메우기, 429와 418.

## 작업 8: 지표

`pitter-trade-indicator`.

- [ ] 캔들 하나가 올 때마다 이어서 계산하는 틀. 마지막 캔들이 닫히기 전에 값이 바뀌면 그 캔들의 지표 값만 다시 계산한다.
- [ ] 이동평균(SMA), RSI, MACD.
- [ ] 값이 아직 없는 앞 구간은 "없음"으로 낸다. 0으로 채우지 않는다.
- [ ] 시험: 손으로 계산한 기준 값과 대조한다. 한 번에 계산한 결과와 하나씩 이어 계산한 결과가 같다.

## 작업 9: 엔진 API

`pitter-trade-api`와 `pitter-trade-cli`. 설계 5.4절을 따른다.

- [ ] `pitter-trade serve`: `127.0.0.1`에만 연다. 토큰은 환경 변수로 받는다. 포트는 0으로 열고 실제 포트를 표준 출력의 첫 줄로 알린다.
- [ ] 첫 인사에 API 버전과 **엔진 실행 번호**를 담는다.
- [ ] 요청: 거래소와 종목 목록, 캔들 구간, 지표 구간, 실시간 구독과 해지.
- [ ] 이벤트: 캔들, 지표 값, 연결기 상태(붙음, 끊김, 제한에 걸려 멈춤). 번호를 붙이고, 끊겼다 붙은 상대가 마지막 번호부터 이어 받는다. 이어 줄 수 없으면 범위를 알린다.
- [ ] 화면이 구간을 요청했는데 저장된 것이 없으면 엔진이 거래소에서 받아 저장한 뒤 준다. 받는 중임을 알린다.
- [ ] 한 번 돌고 끝나는 명령: `pitter-trade candles --venue … --symbol … --interval … --from … --to …`(JSON으로 낸다).
- [ ] 시험: T0의 `spikes/trading-probe/engine/client.mjs`가 본 것(틀린 토큰, 이어 받기, 모르는 요청, 다시 켠 뒤 실행 번호가 바뀜)을 엔진의 시험으로 옮긴다.

## 작업 10: Pitter 서버

- [ ] `packages/protocol/src/trading.ts`: 거래소, 종목, 캔들, 지표 값, 연결 상태의 타입(zod). 엔진 형식이 아니라 Pitter 형식이다.
- [ ] `packages/server/src/trading-engine.ts`: 엔진을 자식 프로세스로 띄우고 붙는다. 죽으면 다시 띄운다. 실행 번호가 바뀌면 구독을 처음부터 다시 건다.
- [ ] `packages/server/src/trading.ts`: 엔진 응답을 Pitter 형식으로 바꾼다. 엔진 형식을 다루는 코드는 이 파일에만 둔다. 모르는 응답은 요청 이름과 받은 값을 담은 오류로 올린다.
- [ ] `packages/server/src/trading-routes.ts`: 목록과 구간은 HTTP, 실시간은 WebSocket. 지금의 인증(외부 접속만)을 그대로 따른다.
- [ ] 엔진 실행 파일이 없으면 서버가 죽지 않고 "매매 엔진 없음"을 capability로 알린다.
- [ ] 서버를 끌 때 자기가 띄운 엔진의 PID에만 SIGTERM을 보낸다.
- [ ] `apps/web/test/fake-client.ts`와 `apps/web/src/api/mock.ts`에 매매 쪽 가짜를 더한다.
- [ ] 시험: 가짜 엔진으로 번역, 다시 띄우기, 실행 번호가 바뀐 뒤 다시 구독하기.

## 작업 11: 데스크톱 묶음

- [ ] `apps/desktop`의 빌드가 `engine`을 릴리스로 빌드해 `Resources/trade/pitter-trade`에 넣는다(`electron-builder.yml`의 `extraResources`). macOS는 adhoc으로 서명한다.
- [ ] 개발 중에는 `engine/target/`의 실행 파일을 쓴다. 없으면 빌드하라고 알린다.
- [ ] Windows 설치본에는 T1에서 넣지 않는다. 서명을 정하지 않았다(설계 5.3절). Windows 창은 맥북의 서버에 붙는 원격 창이므로 차트는 보인다.
- [ ] `apps/desktop/NOTICE` 또는 `engine/THIRD-PARTY.md`에 엔진에 묶인 crate의 라이선스를 넣는다.

## 작업 12: 차트 화면(웹)

- [ ] `apps/web`에 `klinecharts`를 더한다. `apps/web/NOTICE.md`에 KLineChart와 Lightweight Charts의 저작권 고지를 옮긴다(설계 9절).
- [ ] `apps/web/src/trading/`: 거래소와 종목 고르기, 간격 고르기, 차트.
- [ ] 캔들은 보이는 구간만 요청한다. 과거로 옮기면 더 받는다. 넘기는 배열은 저장소가 쥔 것의 복사본이다.
- [ ] 지표는 작업 1에서 확인한 방식으로 등록하고 엔진 값을 넘긴다. KLineChart의 내장 지표를 쓰지 않는다.
- [ ] 실시간 캔들과 지표 값을 받아 마지막 캔들을 고친다.
- [ ] 연결기 상태(끊김, 제한에 걸려 멈춤, 받는 중)를 차트 위에 보인다. 값이 오래됐으면 오래됐다고 보인다.
- [ ] 내장 그리기 도구를 켠다. 그린 것은 T1에서 저장하지 않는다.
- [ ] 기준 통화에 맞춰 가격을 적는다(원화는 소수점 없이, USDT는 거래소가 준 자릿수로).
- [ ] 어두움과 밝음, 한국어와 영어(`ko.ts`, `en.ts`).
- [ ] 시험: 가짜 클라이언트로 종목 바꾸기, 과거로 옮겨 더 받기, 끊김 표시. e2e는 모의 API로 390px과 820px, Chromium과 WebKit.

## 작업 13: 차트 화면(모바일 앱)

- [ ] `apps/mobile`에 WebView로 차트를 넣는다. 차트 페이지는 웹과 같은 코드를 쓴다.
- [ ] 한 손가락 끌기, 두 손가락 벌리기, 길게 눌러 값 보기가 페이지 스크롤과 부딪히지 않는지 본다.
- [ ] iOS 시뮬레이터와 Android 에뮬레이터에서 캔들 5만 개를 올려 옮길 때 끊기는지 본다. 기준은 T0의 브라우저 측정값이다.
- [ ] 글자 크기 200%에서 종목과 간격 고르기가 잘리지 않는지 본다.
- [ ] WebView로 안 되는 것이 있으면 뺄지 사용자에게 묻는다.

## 작업 14: 설치해 확인

- [ ] 맥북 설치본에서 업비트 `KRW-BTC`와 바이낸스 `BTCUSDT`의 1분, 1시간, 1일 차트를 연다.
- [ ] 지표 세 개의 값을 거래소 화면의 같은 지표와 몇 군데 대조한다.
- [ ] 와이파이를 껐다 켜서 끊김 표시와 메우기를 본다.
- [ ] 앱을 끄고 엔진 프로세스가 남지 않는지 본다.
- [ ] 한 시간 켜 두고 엔진과 서버의 메모리를 적는다.
- [ ] 결과를 `docs/analysis/`에 적고 사용자 피드백을 받는다. T2 계획은 그 뒤에 확정한다.

## 순서와 나누기

```text
1 ─┐
2 ─► 3 ─► 4 ─┬─► 6 ─┐
             ├─► 7 ─┼─► 9 ─► 10 ─► 11 ─► 12 ─► 13 ─► 14
        5 ───┘  8 ──┘
```

작업 1은 엔진과 무관하므로 먼저 한다. 6, 7, 8은 서로 기다리지 않는다. 같은 파일을 여러 에이전트가 함께 고치지 않게, 6과 7은 crate가 다르고 5의 틀이 병합된 뒤에 시작한다.

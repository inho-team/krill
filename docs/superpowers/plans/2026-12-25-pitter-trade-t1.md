# Pitter trading engine T1 (engine skeleton, market data, indicators, chart) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the Mac window and on the phone, switch between symbols of Upbit and Binance and see past and live candles and three indicators calculated by the engine. It works without keys.

**Architecture:** Make the Rust workspace `pitter-trade` in `engine/`. The engine receives and stores public market data of the two exchanges and calculates indicators. The Pitter server starts the engine as a child process, talks to it in line-delimited JSON, changes engine formats into Pitter formats and gives them to the screen. The screen only draws, with KLineChart.

**Tech Stack:** Rust (engine), TypeScript, Hono, zod, React, KLineChart 10, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-25-pitter-trading-engine-design.md`

**Basis:** `docs/analysis/49-t0-trading-probe.md`, test code `spikes/trading-probe/`

**Branch:** `feat/trade-t1`. Another session uses the main checkout, so work in a separate worktree. Worktrees do not share `CARGO_TARGET_DIR`.

**Not done in this bundle:** key registration, orders, paper trading, the strategy language, backtests, alerts, running on other devices, saving drawings.

## To decide before starting

These could not be decided while writing the plan. The user decides them before task 1 starts.

- [x] **Where the chart goes.** A new entry in the left rail (user decision). Its place in the mobile app was not decided. Decided before task 13.
- [x] **The three indicators of T1.** Moving average (SMA), RSI, MACD (user decision).
- [ ] **External Rust crates.** Task 2 picks crates for the async runtime, HTTP and WebSocket, JSON and SQLite. The choices and licenses are shown to the user and then written in `engine/THIRD-PARTY.md`.

## Task 1: Passing engine values as KLineChart indicators (throwaway test)

This is what design section 9 set as the first work of T1. If it does not work, stop here and ask the user about changing to Lightweight Charts.

- [x] `spikes/trading-probe/chart/page-kline-engine.html`. Based on `page-kline.html`, register an indicator (`registerIndicator`) that does not calculate on screen but draws an array of values received from outside. Draw one line over the price pane (moving average) and one line in a separate pane (RSI).
- [x] See whether it is drawn when values arrive later than candles, and drawn again when the value of the last candle changes live.
- [x] See whether, when moving to the past and receiving more candles (the request of `getBars` toward the past), indicator values are also received for the same range and joined.
- [x] Fix the call that in T0 drew the moving average in a separate pane instead of the price pane, to match the type definitions of version 10.
- [x] Add the results to section 1 of `docs/analysis/49-t0-trading-probe.md`.

## Task 2: Engine workspace and checks

- [x] Make `engine/Cargo.toml` (workspace) and `pitter-trade-error`, `pitter-trade-core` and `pitter-trade-cli` in `engine/crates/`. The executable is `pitter-trade`.
- [x] Write the crate table and the layer rules (design section 5.1) in `engine/ARCHITECTURE.md`.
- [x] Pin the Rust version with `engine/rust-toolchain.toml` (1.88.0).
- [x] Keep the layer rules with a check. `engine/ops/check.mjs` checks with `cargo metadata`. `error` uses no other crate and `core` uses only `error`. It was confirmed that the check fails by breaking the rule on purpose.
- [x] Add `check:engine` (format `cargo fmt --check`, lint `cargo clippy -D warnings`, tests `cargo test`, layer rules) to the root `package.json` and call it from `check`.
- [x] Add the Rust build cache (`Swatinem/rust-cache`) and the engine check to the macOS and Windows jobs of `.github/workflows/ci.yml`.
- [x] Add `engine/target/` to `.gitignore`, `.prettierignore` and `.oxlintrc.json`.
- [x] Add `engine/` to the repository layout table of the root `CLAUDE.md`.
- [ ] Check: `pnpm check` passes. After pushing, check the CI of both operating systems with `gh run list`.

## Task 3: Core types

`pitter-trade-core`. It does not know external formats.

- [x] Decimal type for amounts and quantities (`Decimal`). No floating point. Read and written as strings (Upbit gives numbers, Binance strings). Upbit may give small values in exponent notation, so the `1.23E-6` form is read too.
- [x] Amount with a currency (`Money`). The currency is not a fixed list but an asset symbol (`Asset`), because Upbit also has symbols priced in BTC and USDT. Amounts in different currencies are not added.
- [x] Symbol: exchange, base asset, pricing currency. The connector converts exchange notation (`KRW-BTC`, `BTCUSDT`).
- [x] Candle: symbol, interval, start time (UTC milliseconds), open, high, low, close, volume, whether closed.
- [x] Intervals: 1, 3, 5, 15 and 30 minutes, 1 hour, 4 hours, 1 day. Only those both exchanges give (Upbit's 10 minutes and Binance's 1 second are left out).
- [x] Tests: reading and writing decimals does not change the value. Comparing and adding values with different numbers of digits.

## Task 4: Storing market data

`pitter-trade-store`.

- [ ] Store candles in the engine's data folder and read them by range. The builder decides the format (design section 14).
- [ ] Keep the record of received ranges separately from candles. Tell whether a time without a candle is "not received" or "no trades". Upbit does not give candles for ranges without trades.
- [ ] Writing the same candle again overwrites it. If a closed candle comes again with a different value, overwrite it and leave a record.
- [ ] Tests: writing overlapping ranges twice gives the same result. The two kinds of empty range are told apart. The data folder is a temporary folder.

## Task 5: Connector frame and fake server

`pitter-trade-venue` (frame), `pitter-trade-venue-upbit`, `pitter-trade-venue-binance`. T1 handles only public market data.

- [ ] What a connector does is a trait: symbol list and trading rules, past candles, live candles, capability.
- [ ] The capability holds the number of candles per request, the intervals given and the shape of the paper environment.
- [ ] The rate limiter is in the frame. It reads `Remaining-Req` in Upbit's response headers and `X-MBX-USED-WEIGHT-*` for Binance and adjusts. On 429 it stops for the time given and reports the stop as an event.
- [ ] Unknown responses are raised as errors holding the connector name, the request and the value received.
- [ ] Fake server: a local HTTP and WebSocket server started by the tests. It returns saved samples of both exchanges' responses. Samples are taken once from public responses and kept in `engine/crates/*/tests/fixtures/`.
- [ ] Automatic tests do not connect to real exchanges. Checks against real exchanges are separate tests that run only when an environment variable is on.

## Task 6: Upbit market data

- [ ] Symbol list (`/v1/market/all`), minute and day candles (200 at a time, going to the past with `to`), tick sizes (`/v1/orderbook/instruments`).
- [ ] Live: candle subscription over the Public WebSocket. Subscription messages do not exceed 5 per second and 100 per minute per connection. It is cut after 120 seconds without traffic, so send PING.
- [ ] Reattach on a drop and fill the candles of the gap over REST.
- [ ] Candle times are aligned to UTC (responses have both UTC and KST).
- [ ] Tests: paging 200 at a time from the fake server, empty ranges, filling after a drop, stopping after 429.

## Task 7: Binance market data

- [ ] Symbols and trading rules (filters and `rateLimits` of `/api/v3/exchangeInfo`), candles (`/api/v3/klines`, 1,000 at a time). Uses the market-data-only address.
- [ ] Live: candle stream. Messages sent to the server do not exceed 5 per second. Answers the server's ping with pong. A connection is cut after 24 hours, so move to a new one before that.
- [ ] Reattach on a drop and fill the candles of the gap over REST.
- [ ] On 418 (IP ban), stop all requests and report it. Do not retry by itself.
- [ ] The testnet address is not used in T1. Testnet market data is separate from the real one (design section 7.2).
- [ ] Tests: paging 1,000 at a time from the fake server, filling after a drop, 429 and 418.

## Task 8: Indicators

`pitter-trade-indicator`.

- [ ] A frame that keeps calculating each time a candle arrives. If the value changes before the last candle closes, only that candle's indicator values are calculated again.
- [ ] Moving average (SMA), RSI, MACD.
- [ ] The leading range that has no value yet is given as "none". It is not filled with 0.
- [ ] Tests: compare with reference values calculated by hand. The result calculated at once equals the result calculated one by one.

## Task 9: Engine API

`pitter-trade-api` and `pitter-trade-cli`. Follows design section 5.4.

- [ ] `pitter-trade serve`: opens only on `127.0.0.1`. The token is received through an environment variable. It opens on port 0 and tells the real port on the first line of standard output.
- [ ] The first greeting holds the API version and the **engine run number**.
- [ ] Requests: exchange and symbol lists, candle ranges, indicator ranges, live subscribe and unsubscribe.
- [ ] Events: candles, indicator values, connector state (attached, dropped, stopped by a limit). They are numbered, and a counterpart that dropped and reattached continues from its last number. If continuing is not possible, the range is told.
- [ ] If the screen asks for a range that is not stored, the engine gets it from the exchange, stores it and gives it. It tells that it is receiving.
- [ ] A command that runs once and ends: `pitter-trade candles --venue … --symbol … --interval … --from … --to …` (prints JSON).
- [ ] Tests: move what T0's `spikes/trading-probe/engine/client.mjs` looked at (wrong token, continuing, unknown request, run number changing after a restart) into the engine's tests.

## Task 10: Pitter server

- [ ] `packages/protocol/src/trading.ts`: types (zod) of exchanges, symbols, candles, indicator values and connection state. Pitter formats, not engine formats.
- [ ] `packages/server/src/trading-engine.ts`: starts the engine as a child process and attaches. Starts it again if it dies. If the run number changes, subscribes again from the start.
- [ ] `packages/server/src/trading.ts`: changes engine responses into Pitter formats. Code that handles engine formats lives only in this file. Unknown responses are raised as errors holding the request name and the value received.
- [ ] `packages/server/src/trading-routes.ts`: lists and ranges over HTTP, live over WebSocket. Follows the current authentication (external access only) as is.
- [ ] Without the engine executable, the server does not die but tells "no trading engine" through the capability.
- [ ] When the server quits, it sends SIGTERM only to the PID of the engine it started.
- [ ] Add trading fakes to `apps/web/test/fake-client.ts` and `apps/web/src/api/mock.ts`.
- [ ] Tests: with a fake engine, translation, starting again and subscribing again after the run number changes.

## Task 11: Desktop bundle

- [ ] The build of `apps/desktop` builds `engine` in release mode and puts it in `Resources/trade/pitter-trade` (`extraResources` of `electron-builder.yml`). On macOS it is signed adhoc.
- [ ] During development, the executable in `engine/target/` is used. If missing, it says to build it.
- [ ] It is not in the Windows installer in T1. Signing is not decided (design section 5.3). The Windows window is a remote window attached to the server on the local Mac, so the chart shows.
- [ ] Put the licenses of the crates bundled in the engine in `apps/desktop/NOTICE` or `engine/THIRD-PARTY.md`.

## Task 12: Chart screen (web)

- [ ] Add `klinecharts` to `apps/web`. Move the copyright notices of KLineChart and Lightweight Charts to `apps/web/NOTICE.md` (design section 9).
- [ ] `apps/web/src/trading/`: choosing the exchange and symbol, choosing the interval, the chart.
- [ ] Candles are requested only for the visible range. Moving to the past receives more. The array passed is a copy of what the store holds.
- [ ] Indicators are registered the way confirmed in task 1 and given engine values. KLineChart's built-in indicators are not used.
- [ ] Receive live candles and indicator values and update the last candle.
- [ ] Show the connector state (dropped, stopped by a limit, receiving) above the chart. If values are old, show that they are old.
- [ ] Turn on the built-in drawing tools. Drawings are not saved in T1.
- [ ] Write prices to match the quote currency (won without decimals, USDT with the digits the exchange gives).
- [ ] Dark and light, Korean and English (`ko.ts`, `en.ts`).
- [ ] Tests: with a fake client, switching symbols, moving to the past and receiving more, showing drops. e2e with the mock API at 390px and 820px, Chromium and WebKit.

## Task 13: Chart screen (mobile app)

- [ ] Put the chart in `apps/mobile` with a WebView. The chart page uses the same code as the web.
- [ ] See whether one-finger dragging, two-finger spreading and long press to read values collide with page scrolling.
- [ ] In the iOS simulator and the Android emulator, see whether it stutters when moving with 50,000 candles loaded. The basis is T0's browser measurement.
- [ ] See that choosing symbols and intervals is not cut off at 200% text size.
- [ ] If something does not work in the WebView, ask the user whether to leave it out.

## Task 14: Install and check

- [ ] In the installed app on the local Mac, open 1-minute, 1-hour and 1-day charts of Upbit `KRW-BTC` and Binance `BTCUSDT`.
- [ ] Compare the values of the three indicators with the same indicators on the exchange screens in a few places.
- [ ] Turn Wi-Fi off and on and look at the drop display and the filling.
- [ ] Quit the app and see that no engine process remains.
- [ ] Leave it on for an hour and write down the memory of the engine and the server.
- [ ] Write the results in `docs/analysis/` and get the user's feedback. The T2 plan is settled after that.

## Order and splitting

```text
1 ─┐
2 ─► 3 ─► 4 ─┬─► 6 ─┐
             ├─► 7 ─┼─► 9 ─► 10 ─► 11 ─► 12 ─► 13 ─► 14
        5 ───┘  8 ──┘
```

Task 1 has nothing to do with the engine, so it is done first. 6, 7 and 8 do not wait for each other. So that several agents do not change the same files, 6 and 7 are different crates and start after the frame of 5 is merged.

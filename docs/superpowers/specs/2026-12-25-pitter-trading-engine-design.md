# Pitter trading engine design (charts, strategies, alerts, automated trading)

- Date: 2026-12-25
- Status: draft (before user approval). Only the decisions in section 2 were made by the user; the rest are proposals. T0 results were added on 2026-12-25
- Parent design: [krill design](2026-12-18-krill-design.md)
- Test results: [T0 throwaway tests](../../analysis/49-t0-trading-probe.md)
- Implementation plan: [T1](../plans/2026-12-25-pitter-trade-t1.md)
- Related designs: [mobile app design](2026-12-23-pitter-mobile-app-design.md), [long-term roadmap](2026-12-23-krill-roadmap.md)
- Name: the engine is called `pitter-trade`. The crates are `pitter-trade-*` and the executable is `pitter-trade`. This document also calls it the `trading engine`

## 1. Intent

Inside Pitter, the user watches prices, writes strategies as text and runs them on past prices, gets alerts when conditions are met, and runs verified strategies automatically in their own account. It works in the Mac window, on the phone and on the tablet.

The engine is built the same way as the video engine vengine. It is a Rust workspace separate from Pitter, each feature has its own crate, and one executable takes commands. Pitter calls that engine.

## 2. Decisions

Decided by the user on 2026-12-25. The last two rows were decided after seeing the T0 results.

| Item | Decision |
| --- | --- |
| Engine form | An independent Rust engine like vengine (split crates and a CLI). Pitter calls it |
| Scope | Chart screens, strategy language and backtests, real-time alerts and automated trading with real orders are all included |
| Markets | Korean stocks, overseas stocks, crypto assets |
| Crypto exchanges | Upbit, Bithumb, Binance, Bitget, Bybit, OKX |
| Spot and futures | Spot only at first. Futures are designed in a separate bundle after spot is finished through T4 |
| First connectors | Upbit and Binance are built together from T1 |
| Engine name and location | `pitter-trade`. The `engine/` folder of this repository (Rust workspace, `engine/crates/pitter-trade-*`) |
| Chart library | KLineChart (Apache-2.0). Its built-in indicators are not used; values computed by the engine are passed in (section 9) |

**What is not decided yet** is gathered in section 12.

## 3. Goals, non-goals, anti-goals

**Goals**
- One strategy file runs with the same code in backtests, paper trading and real orders.
- Running a backtest again with the same prices and the same strategy gives a result that does not differ by a single character.
- Charts, indicators and drawing tools are used in the Mac window and on the phone.
- An agent writes a strategy, runs a backtest and reports the result.
- Real orders go out only within limits set by the user.
- Adding a market does not change other parts of the engine. One connector is added.

**Non-goals**
- A service offered to other people. It handles only the user's own accounts (confirmed in section 12).
- High-frequency trading. No work is done to cut order latency by milliseconds.
- Futures, margin and leverage. The limit and balance rules in this design cover only spot. Futures have short selling, forced liquidation and funding fees, so they are designed separately.
- Arbitrage between exchanges and moving assets. The engine does not make withdrawal or transfer requests.
- Compatibility with Pine Script (reasons are in section 6; the user can change this).
- Stock picks, guaranteed returns, tax filing.

**Anti-goals**
- The same order goes out twice.
- An order whose outcome is unknown is sent again automatically.
- A strategy the user did not turn on places real orders.
- An agent places real orders or raises limits without user approval.
- API keys or account numbers remain in commits, logs, screenshots or agent conversations.
- A backtest uses values that could not be known at that point (lookahead).
- After the engine goes off and on, it trusts values that differ from the broker's actual balance and places orders.
- Tests place orders in a real account.
- An order meant for the paper environment goes to a real account through a configuration mistake.

## 4. Constraints

- The Pitter server runs inside Electron on the local Mac. That Mac sleeps and gets closed. Automated trading has to stay on while the market is open, and 24 hours a day for crypto. So the device that runs the engine has to be chosen separately (section 5.3).
- The web UI does not know broker and exchange formats. This is the same rule as Pitter keeping orca formats only in `packages/orca-client`.
- Unknown responses are not passed over silently. They are raised as errors that say what was received from which request of which connector.
- Candle data is large. It does not go in `pitter.db`.
- Mobile is being built with Expo and React Native. Charts are not put only on the Mac with the rest postponed.
- This repository has no Rust code now. The engine goes in `engine/`, so a Rust step has to be added to the checks (`pnpm check`) and CI. CI runs on macOS and Windows.

## 5. Structure

```text
                    ┌───────── Trading engine (Rust, on an always-on device) ──────┐
 Brokers, exchanges ◄──►│ connector ─► price store ─► indicators ─► strategy run ─► risk check ─► order │
                    └──────────────────────────┬───────────────────────────────┘
                                               │ engine API (versioned JSON)
                                    Pitter server (translation, permissions, alerts)
                                               │ Pitter API
                               Web UI · mobile app · `pitter trade` command
```

### 5.1 Crates of the engine (proposal)

Names are prefixed with `pitter-trade-` (`pitter-trade-core`). The table shortens them.

| crate | What it does |
| --- | --- |
| `core` | Types for symbols, candles, fills, orders, positions, amounts and quantities. Amounts and quantities do not use floating point. Amounts carry a currency (KRW, USDT) |
| `error` | Common error types |
| `calendar` | Trading hours, holidays and time zones per market |
| `store` | Storing and reading candles and fills, checking gaps |
| `indicator` | Indicators such as moving average, RSI and MACD. Computed incrementally as each candle arrives |
| `script` | Parsing and running the strategy language (section 6) |
| `backtest` | Running strategies on past prices, simulated fills, performance calculation |
| `exec` | Order state machine, risk checks, reconciling with actual balances (section 8) |
| `paper` | Paper account that simulates fills with real-time prices |
| `venue-*` | Broker and exchange connectors, one venue each (section 7) |
| `alert` | Watching conditions and sending alerts |
| `api` | Engine API that Pitter calls. Requests, responses, event stream |
| `cli` | The executable. Takes commands and passes them to the crates above |

Layer rules follow vengine. `error` uses no other crate, and `core` uses only `error`. `engine/ops/check.mjs` checks the rules. `venue-*` crates do not use each other. `script` and `backtest` do not use `venue-*`. This keeps backtests from reaching the real order path by mistake.

### 5.2 The Pitter side

| Path | What is added |
| --- | --- |
| `packages/protocol/src/trading.ts` | Types shared by the screens and the server (zod) |
| `packages/server/src/trading*.ts` | Engine connection, translating engine responses, permission checks, alert connection |
| `apps/web/src/trading/` | Chart, strategy editing, backtest results, order and balance screens |
| `packages/cli` | The `pitter trade` command and the `pitter-trading` skill |
| Mobile app | The same screens. The user is asked about anything to leave out |

Code that handles engine responses lives in only one place in the server. Screens know only Pitter formats.

### 5.3 Where the engine runs

There are three ways.

- **A. Pitter on the local Mac starts it as a child process.** Easy to build. When the Mac sleeps, trading stops.
- **B. It runs separately on an always-on device and Pitter connects to it.** Trading continues even when the local Mac is off. The engine has to be installed and the keys kept on that device.
- **C. Both.** Charts and backtests run on the local Mac, and paper trading and real orders on the always-on device.

**Proposal: C.** The engine is the same executable. Started with `serve`, it keeps running, and it also takes commands that run once and end, like `backtest`. The T1 and T2 bundles, which use only charts and backtests, start with A, and T3, which adds paper trading, adds B.

Confirmed in T0.

- Starting it as a child process on the same device (A) has no obstacles. Request and response latency had a median of 0.1ms.
- Running it on another device (B) could not be tested. It can follow the way Pitter connects to the daemon (open only on `127.0.0.1` and exposed only through the tailnet, registering with a one-time code, a token per device). Another way is for the daemon to start the engine as a child and pass the connection through. The T3 plan picks one of the two.
- On Windows, signing of executables we build has to be decided first. Section 6 of the [daemon design](2026-12-19-krill-daemon-design.md) did not get a new signature on the premise that only `.mjs`, which needs no signing, is distributed. The Mac works with the current method (adhoc).
- Upbit requires registering allowed IPs for each key and recommends a static IP. If the public IP of the device running the engine changes, orders are refused.
- Logging out or rebooting ends the engine along with the daemon. Upbit is open 24 hours, so the T3 plan decides how to treat open orders and holdings while the engine is off.

### 5.4 Connection rules of the engine API

Decided in T0.

- The first line is used to check the token. If it differs, only the reason is given and the connection closes.
- Each event has a number. A counterpart that reconnects gives the last number it received and continues from the next.
- **Each time the engine starts, it picks a new run number and puts it in the first greeting.** If the run number changes, the counterpart drops the continuation and reads the state again from the beginning. Event numbers restart when the engine restarts, so without a run number a counterpart would try to continue from an old number and receive wrong events.
- If asked for a number older than the range the engine holds, it reports the range that was skipped. It does not skip silently.
- Unknown requests are returned as an error that contains the kind received.

### 5.5 Storage

- Candles and fills: the engine's data folder. The builder decides the format.
- Strategy files: text files in a folder the user picks. They can be managed with git.
- Order, fill and position records: the engine's data folder. The engine is the source and Pitter reads and shows them.
- Chart layouts, drawn lines, watchlists: `pitter.db`. Follow the migration rules in the [storage guide](../../../packages/server/src/storage/README.md).
- API keys: section 8.4.

## 6. Strategy language

There are four ways.

| Way | Pros | Cons |
| --- | --- | --- |
| A. Our own language | The grammar can prevent lookahead. Runs are deterministic. It is small | We build the language, error messages and editor support ourselves |
| B. Pine Script compatible | Published strategies can be used | The language is large and keeps changing. It is TradingView's language, so the terms for a compatible implementation have to be checked first |
| C. TypeScript | A language the user already knows | A runtime has to go inside the engine. Time, random numbers and network have to be blocked to be deterministic |
| D. Rust code | Fastest, and type safe | Needs a build each time a strategy changes. Hard to edit on a phone |

**Proposal: A.** It runs once from top to bottom for each candle, and values are treated as series ordered by time. Past values are read like `close[1]`, and there is no syntax for reading future values. There are no functions that reach time, random numbers, files or the network. A strategy outputs only order intents (buy, sell, how much) and alerts, and `exec` turns them into actual orders.

Agents will probably write strategies more than people. So the grammar is kept small, and errors include the line number and how to fix them. The grammar and the list of built-in functions are set in a separate document.

## 7. Market connectors

A connector converts one venue's format into the engine format. It gets past candles, receives real-time prices, places and cancels orders, and reads order status and balances.

- What is possible differs by venue. The connector reports it as capabilities (whether there is a paper account, whether fractional quantities work, whether only limit orders work, whether after-hours trading works). Screens disable buttons that do not work and show the reason.
- Tick sizes, minimum order quantities, fees, taxes and trading hours differ by market. `calendar` and the connectors hold them, and the engine checks them before placing an order.
- The connector keeps to request rate limits. When it hits a limit, it waits and reports that it waited.
- Connector tests run only on paper accounts or test networks. Automated tests do not read keys of real accounts. Venues without a paper account are tested with a fake server (section 7.1).
- Fill notices are assumed to go missing at times. Even without a notice, querying the order has to lead to the same state. When the connection is restored, open orders are read again by query.
- Request limits, tick sizes and minimum order amounts are not put in code. The values reported by the exchange are read.

Not all venues are built at once. **Upbit and Binance are built together from T1 (user decision).** Building two differently shaped venues together keeps the connector framework from hardening around one. The other exchanges and stocks are added in T5. The next candidate for stocks is Korea Investment & Securities. Each venue's paper account, request limits and terms of use are in section 3 of the [T0 results](../../analysis/49-t0-trading-probe.md) with sources.

### 7.1 Upbit connector

- Past candles and real-time prices are received without a key. T1 and T2 go ahead without keys.
- Up to 200 candles come at a time. Candles for periods without fills are missing from the response. `store` records gaps separately as "not received" and "no trades".
- Price requests are 10 per second for each kind, and orders 12 per second. It reads the remaining count in the response header (`Remaining-Req`) and adjusts.
- The unique number of an order is sent as `identifier`. A value used once cannot be used again, and sending the same value again is refused. This fits the rule in section 8.3.
- Fills are received through `myOrder` on the Private WebSocket.
- Tick sizes are read without a key, and minimum order amounts with a key. The values are not put in code.
- Only keys with the "view orders" and "place orders" permissions are accepted. Keys with withdrawal permission are not accepted (section 8.4). However, Upbit does not let a key read its own list of permissions. At registration the user is guided to check the permissions, and the engine does not make withdrawal requests.
- The terms of use forbid giving or selling keys and programs to others. This fits the non-goal in section 3 (own accounts only).

**Upbit has no paper account.** The order validation API on the production server creates no order, and there is no fill or balance change. So the Upbit connector is tested in three ways.

1. Response formats and errors are tested with a fake server that imitates Upbit's responses.
2. The format of order requests is checked with the order validation API on the production server. It needs a real key, so it is not in the automated tests and runs only when the user turns it on.
3. The fill flow is checked with the engine's paper trading (`paper`). Real fills are checked by the user in T4 with the smallest amount (KRW 5,000 in the KRW market).

### 7.2 Binance connector

- Past candles, real-time prices and trading rules (`exchangeInfo`) are received without a key. There is a separate address only for market data.
- Up to 1,000 candles come at a time.
- Request limits are counted by weight. The actual value differed from the example in the documentation, so it is read from `exchangeInfo`, and the used weight in the response header is watched to adjust. Continuing to send after exceeding the limit gets the IP blocked, so on a 429 it stops for the time given.
- The unique number of an order is sent as `newClientOrderId`. It is accepted as long as it does not overlap among open orders, so as in section 8.3 the number is used only for queries.
- A 5XX response or a timeout is not treated as a failure but left as **unknown**. The Binance documentation says so.
- Fills are received through `executionReport` on the User Data Stream. The old `listenKey` method ended on 2026-02-20, so it is not used.
- Tick size, quantity step and minimum order amount are read from the filters in `exchangeInfo`.
- **The paper environment is the testnet.** Its address differs from production and it needs separate keys. It goes as far as fills with virtual assets. Testnet prices and candles are separate from production and are reset without notice about once a month. So charts and backtests use production public prices, and the testnet is used only to test the order flow.
- Key permissions can be read by API only in production. When a production key is registered, it is refused if withdrawal permission is on.

### 7.3 Differences between crypto exchanges

Checked against official documentation in T0. The sources and what could not be confirmed are in section 3 of the [T0 results](../../analysis/49-t0-trading-probe.md).

| | Upbit | Bithumb | Binance | Bitget | Bybit | OKX |
| --- | --- | --- | --- | --- | --- | --- |
| Base currency | KRW | KRW | USDT | USDT | USDT | USDT |
| Paper environment | None | None | Separate address | By header | Separate address | By header |
| Order validation API | Yes | No | Yes | Not confirmed | Not confirmed | Not confirmed |
| Order number used once | Cannot be used again | Not confirmed | Accepted again once the order ends | Accepted again once the order ends | No period in the documentation | Accepted again once the order ends |
| Query by number | Yes | Yes | Yes | Yes | Yes | Yes |
| Reading key permissions by API | No | No | Yes (production only) | Yes | Yes | Yes |
| Passphrase | No | No | No | Yes | No | Yes |
| IP registration | Required | Required | Required only for withdrawals | Recommended | Without it, expires after 90 days | Without it, keys unused for 14 days expire |

Rules that follow from this.

- **Paper and production are handled as different accounts of a connector.** Each account is marked "paper" or "production", which is set when the key is registered and cannot be changed. Where a single header separates them (Bitget, OKX), the connector checks each time it makes a request that the account kind and the header match, and does not send if they do not. Screens always show production accounts distinctly.
- **Venues without a paper environment (Upbit, Bithumb) are tested as in section 7.1.** Bithumb has no order validation API either, so it is tested only with a fake server and the engine's paper trading. "Place a real order at a price that will not fill and cancel it", as the Bithumb documentation suggests, does not go in the automated tests.
- **Key expiry is reported.** If the connector can read the expiry time, it sends an alert in advance. Where it cannot, it calculates from the registration date.
- **The passphrase is kept together with the key** (section 8.4).
- **Where permissions can be read, keys with withdrawal permission are refused at registration.** Where they cannot (Upbit, Bithumb), the user is guided to check.
- **Bitget is built for the unified account (V3).** The documentation says the old V2 is only maintained. The account has to be switched to a unified account, so this is checked and explained when connecting.
- **Bithumb does not reuse the Upbit connector as is.** Paths and fields look alike, but the signing method and names differ. Only the common parts are shared.

### 7.4 What differs in stock connectors

Designed again in T5. Only what T0 confirmed is written here.

- Neither Korea Investment & Securities nor Kiwoom allows attaching a unique number to an order. This is the "venues without this feature" case in section 8.3, and for stocks it is the default path.
- The paper environment of Korea Investment & Securities allows 1 request per second and gives no past minute candles. Minute candles are fetched with a production key and go back at most 1 year.
- The number of real-time registrations is capped (41 for Korea Investment & Securities, 200 symbols for Kiwoom). This sets the upper limit on symbols to watch.

## 8. Safety of real orders

### 8.1 Moving up stages

A strategy only moves up in the order **backtest → paper trading → real orders**. Only the user moves it up.

- Turning on real orders requires releasing Pitter's admin lock (PIN). The same applies on the phone.
- If the strategy file changes, real orders are turned off. The user looks at the change and turns them on again.
- A strategy placing real orders carries a mark visible anywhere on screen.

### 8.2 Limits

Each strategy has limits on the amount per order, orders per day, loss per day and maximum holdings. The whole account has the same limits. Limits are written in the account's base currency (KRW or USDT). Amounts of accounts in different currencies are not combined by exchange rate into one limit. Real orders cannot be turned on for a strategy without limits. Orders over the limit are not placed and are reported. When the daily loss limit is reached, that strategy stops.

There is a **Stop everything** button. Pressing it blocks new orders and cancels open ones. It does not sell holdings. The user decides whether to sell.

### 8.3 Rules for one order

- The engine attaches a unique number to each order it sends. The engine never reuses a number.
- **It does not trust the exchange to block a repeated number.** Only Upbit documents that a number used once is never accepted again. Binance, Bitget and OKX accept the same number again once the earlier order has ended. Resending an order that filled immediately with the same number would buy twice. So the number is not used for resending but **for querying**. An order without a response is queried by that number to tell whether it was accepted. All six exchanges support querying by number.
- Even if the query says "none", it does not resend right away. In some places acceptance appears late (Bithumb has a separate error for an order still being accepted). It keeps querying for a time set by the connector, and if there is still none and the balance matches the engine's records, it clears **unknown** and the strategy decides again at the next candle. If the balance differs, it does not clear it and stops the strategies of that account. The engine never places the same order again by itself.
- In some places ended orders can be queried by number only for a short time (the last 2 hours for Bitget spot; 2 hours on OKX for orders canceled without a fill). When the engine confirms that an order has ended, it keeps the result in its own records and does not ask the exchange again later.
- Where a number cannot be attached (Korea Investment & Securities, Kiwoom), follow this order.
  1. Before sending, record the order intent with time, account, symbol, side, quantity and price.
  2. Attach the order number received in the response to that record.
  3. If there is no response, query that day's order list for orders with the same symbol, side, quantity and price as the record, accepted after the sending time.
  4. If exactly one matches, link it to that order. If none, leave it as **unknown** and query again. If two or more match, the engine does not choose; it stops that symbol and shows them to the user.
  5. Do not place an order with the same side, quantity and price on the same symbol until the state of the earlier order is settled, because step 3 could no longer tell them apart.
- If there is no response after sending, the state is set to **unknown**. It does not resend. Until a query confirms it, new orders on that symbol are blocked and the user is told.
- When the engine starts, it reads balances and open orders from the broker or exchange and reconciles them with its records. If they differ, it stops that account's strategies and shows the difference.
- If prices are cut off or stale, it does not order.
- It does not order while the market is closed or on halted symbols.
- Every order intent, risk check result, request sent and response received is recorded with the time. Keys and account numbers are masked in the records.

### 8.4 Keeping keys

- API keys are kept in the operating system's store on the device running the engine (macOS Keychain, Windows Credential Manager). They are not kept in files in plain text. The same goes for secrets and passphrases.
- Paper environment keys and production keys are registered separately. The two are not mixed in one account (section 7.3).
- Keys cannot be read back through the Pitter API. Screens see only whether one is registered and its last few characters.
- Keys with withdrawal permission are not accepted. If the connector can check permissions, it refuses them at registration.
- There is no command that hands keys to agents.

### 8.5 Agents' rights

With the `pitter trade` command, agents read prices, write strategy files, run backtests and read paper trading results. Turning on real orders, changing limits, registering keys and placing orders directly are not in the command. Whether to add a way for an agent's request to ask the user with an approval card is decided after real use.

## 9. Charts

- The engine computes and sends candles and indicator values. The screen only draws. Indicators shown on the chart and indicators used by strategies come from the same code.
- The screen requests only the visible range. Real-time candles arrive through the event stream.
- Entries and exits from backtest results are shown on the chart.
- Coordinates of drawing tools (trend line, horizontal line, Fibonacci) are stored as time and price. They appear in the same place even when the screen size changes.

**Drawing uses KLineChart (user decision).** In T0 no frames were dropped even with 200,000 candles, and the built-in trend line stayed attached to the same time and price after moving. The compared values are in section 1 of the [T0 results](../../analysis/49-t0-trading-probe.md).

- **Built-in indicators are not used.** KLineChart's built-in indicators are computed on the screen. Using them as is would break the first item (indicators from the same code). Indicators are registered by us, and the values sent by the engine are passed in.
- **This path was checked as the first task of T1 and works.** It drew correctly when values arrived later than candles, when they changed in real time, and when more of the past was loaded. When values arrive, the indicator's `calcParams` is changed to make it compute again. Watch the direction name for loading more (`forward` is the older side). [Result](../../analysis/49-t0-trading-probe.md)
- Drawing tools start with the 16 built-in kinds. The coordinates of drawings are stored as the time and price KLineChart gives.
- KLineChart holds the array it is given without copying it. Do not pass the array held by the screen's store directly.
- The mobile app has no React Native component for it, so it goes in a WebView. Speed and touch in the WebView are checked in T1 on the simulator and emulator.
- `NOTICE.md` is placed in `apps/web` with KLineChart's copyright notice and license. KLineChart's NOTICE also contains the notice for Lightweight Charts, so both are carried over.
- TradingView Advanced Charts is not licensed for personal use, so it is not used.

The list of features meant by "TradingView level" is set with the user in the T1 plan. This document does not guess at the list.

## 10. Where it connects with Pitter

- **Alerts.** Trading signal, fill, limit reached and engine stopped are added to the current alert kinds. Each kind is turned on and off in settings. Engine stopped and orders in the **unknown** state cannot be turned off.
- **Workflows.** Adding a node that uses a signal as a starting point (`trigger.signal`) makes flows possible such as "when a signal arrives, an agent checks the news and asks the user". There is no node that places orders. Only the engine's strategies place orders.
- **Schedules.** Checks before the market opens and daily reports after it closes are set with the existing schedule feature.
- **Teams and Bots.** There can be a Bot that writes strategies and runs backtests. It follows the rights in section 8.5.

## 11. Bundles

Each bundle is installed and used, and the plan for the next one is settled after user feedback.

| Bundle | Content | Done when (in the installed app) |
| --- | --- | --- |
| **T0** | Throwaway tests. Connecting to paper accounts of the first connector candidates, chart library, the way Pitter connects to an engine running on another device | **Finished (2026-12-25).** Paper account access and the other-device test could not be done. [Result](../../analysis/49-t0-trading-probe.md) |
| **T1** | Engine skeleton, receiving and storing Upbit and Binance prices, indicators, KLineChart chart screen. The first task is passing engine values as a registered indicator | In the Mac window and on the phone, switch between symbols of the two exchanges and see past and real-time candles and three indicators computed by the engine. Works without keys |
| **T2** | Strategy language, backtests, result screens, `pitter trade` | Backtest a strategy written by an agent and see entries and exits on the chart. Running it again gives the same result |
| **T3** | Alerts, paper trading, running on an always-on device. Binance also places orders on the testnet | With the local Mac closed, paper trading runs for a day and signal alerts reach the phone. On the Binance testnet, an order whose response was cut off does not go out twice |
| **T4** | Real orders on Upbit and Binance, limits, stop everything, balance reconciliation | Buy and sell the smallest amount on each exchange, and confirm that an order whose response was cut off does not go out twice |
| **T5** | Connectors for the other exchanges (Bithumb, Bitget, Bybit, OKX) and stocks. Stocks start with Korea Investment & Securities. The order is decided after T4 | Each venue passes the T4 conditions again. Stocks first pass the check for orders without a number in section 8.3 on a paper account |
| **T6** | Drawing tools, multi-window layouts, workflow nodes | The order is set again after using T1 |
| **T7** | Futures. A separate design document is written first | Set in that design |

Real orders (T4) start only after the user has used paper trading (T3).

## 12. For the user to decide

1. ~~Name and location of the engine.~~ Decided as `pitter-trade`, in `engine/` of this repository (2026-12-25).
2. ~~One overseas venue to build with Upbit.~~ Decided as Binance (2026-12-25). The terms for residents of Korea could not be confirmed from documentation. The user checks before T4, which uses production keys.
3. **The device to run the engine.** A, B or C in section 5.3 and the actual device. IP registration for Upbit and Bithumb and signing on Windows are considered together.
4. **Strategy language.** A–D in section 6. Whether Pine Script compatibility is needed.
5. ~~How to draw charts.~~ Decided as KLineChart (2026-12-25).
6. **Who uses it.** Whether it is right that it handles only the user's own accounts. Offering it to others requires checking laws and terms separately.
7. **Order in the roadmap.** Where to put it between M0–M6 of the [long-term roadmap](2026-12-23-krill-roadmap.md) and the mobile app work.
8. **Agents' scope.** Whether to keep real orders and limits completely away from agents, as in section 8.5.

## 13. Verification

- **Indicators**: compare with reference values computed by hand.
- **Backtests**: save results to a file with fixed price files and strategies, run again and compare. Confirm that strategies attempting lookahead are refused.
- **Order state machine**: test no response, late fills, partial fills and overlapping cancel and fill with a fake connector.
- **Connectors**: run conformance tests on paper accounts or test networks. Do not connect to real accounts. Upbit and Bithumb, which have no paper accounts, are tested as in sections 7.1 and 7.3.
- **Separating paper and production**: use a fake server to confirm that requests made with a paper account do not go to a production address or go out without the header, and that on a mismatch it stops without sending.
- **Order numbers**: have a fake server accept the number of an ended order again, and confirm that the engine does not resend an order whose response was cut off but settles it by query.
- **Engine API**: confirm that when the engine restarts, the counterpart notices the changed run number and reads the state again.
- **Restart**: turn the engine off and on right after sending an order and confirm that balance reconciliation catches the difference.
- **Screens**: check chart controls and stop everything in the Mac window, on the phone and on the tablet. This is done with the simulator and emulator.
- Rust formatting, lint and tests are added to the check commands and run in CI too.

## 14. Left to the builder

- Detailed boundaries and names of crates.
- Candle storage format and the transport of the engine API.
- Number types for amounts and quantities.
- Order of building indicators.
- Splitting the screen into components.

# T0 results of the throwaway test for the trading engine

Checked on the local Mac on 2026-12-25. The design is the [trading engine design](../superpowers/specs/2026-12-25-pitter-trading-engine-design.md), and the test code is in `spikes/trading-probe/`.

T0 set out to look at three things: connecting to a paper account of the first connector candidates, chart libraries, and running the engine separately with Pitter attached to it.

## Summary

| Item | Result |
| --- | --- |
| Chart library | Lightweight Charts and KLineChart both dropped no frames with 200,000 candles. TradingView Advanced Charts is not licensed for personal use |
| Running the engine separately | One Rust executable handles token checking and resuming by number. Cross-building for Windows works too. The design lacks a way for the other side to know that the engine was restarted |
| Public market data | Past candles of Upbit and Binance can be fetched without a key |
| Connecting to a paper account | **Could not be done.** It needs a key, which the user has to issue. Only documents were researched |
| Running on another device | **Could not be done.** It means putting an executable on a device in use, so the user is asked first |

## 1. Charts

### Research (official documents and license texts)

| | Lightweight Charts 5.4.0 | Advanced Charts | KLineChart 10.1.1 |
| --- | --- | --- | --- |
| License | Apache-2.0 | Signed agreement. Only public services of a registered company | Apache-2.0 |
| Personal use | Yes | **No** | Yes |
| Drawing tools | None. Made yourself with plugins | Over 80 | 16 (trend line, Fibonacci and so on) |
| Indicators | None. Computed values are passed as lines | Over 100 | 27. Computed on the screen |
| Several panes | Yes | Yes | Yes |
| Touch | Yes | Yes | Yes |
| React Native | No official way | WebView | WebView |
| Latest release | 2026-12-09 | 2026-12-23 | 2026-11-16 |

- The FAQ of Advanced Charts says it is not offered for "personal use, hobbies, studies, or testing", and section 2.4 of the agreement says "not for private, personal or internal uses". They do not sign with individuals or sole proprietors. It is dropped from the candidates.
  - https://www.tradingview.com/free-charting-libraries/
  - https://s3.amazonaws.com/tradingview/charting_library_license_agreement.pdf
- Lightweight Charts requires the NOTICE text and a link to tradingview.com on a screen users see. Leaving the logo in the chart (`attributionLogo`, on by default) satisfies the link condition. The text does not say whether this applies to an app used only by oneself. Keeping the logo on avoids the problem.
  - https://github.com/tradingview/lightweight-charts/blob/master/README.md
  - https://github.com/tradingview/lightweight-charts/blob/master/NOTICE
- The NOTICE of KLineChart has the copyright notices of both KLineChart and Lightweight Charts. There is no obligation for a logo or link.
  - https://github.com/klinecharts/KLineChart/blob/main/NOTICE
- None of the three libraries has an official component for React Native. In the mobile app it has to go in a WebView.

### Measurements

`spikes/trading-probe/chart/`. Fake 1-minute candles were made and three panes were shown: price, volume and RSI. They were measured with Chromium and WebKit of Playwright 1.66.1 in the repository (headless). This is not a real phone.

| | Lightweight Charts | KLineChart |
| --- | --- | --- |
| Loading 50,000 | 56ms | 194ms on the main thread until the first draw (see below) |
| Loading 200,000 | 238ms | 507ms on the main thread until the first draw |
| Main thread time per frame while moving (200,000) | 2.5ms | 2.4ms |
| Candles visible when fully zoomed out | 2,723 | 1,255 |
| Per frame while moving fully zoomed out | 4.9ms | 6.8ms |
| Frame interval (240 frames, 200,000) | median 16.7ms, max 16.8ms | median 16.7ms, max 16.8ms |
| WebKit at iPhone 15 size (50,000) | median 17ms, max 23ms | median 17ms, max 24ms |
| Memory (JS heap, 200,000) | 309MB | 98MB |
| Updating the last candle 1,000 times (200,000) | 1,588ms | 5.9ms |
| Drag and pinch by touch (Chromium) | Yes | Yes |
| Trend line | A self-made one is drawn | The built-in `segment` is drawn |
| Is the trend line at the same time and price after moving | Yes | Yes |
| Script size (gzip) | 63KB | 61KB |

Points to note when reading.

- The "loading" times of the two libraries do not measure the same thing. The loading call of KLineChart ends in 1ms and puts off the computation until drawing. For KLineChart, the main thread time over 1.5 seconds after opening the page is therefore given. The Lightweight Charts page includes time that imitates computing indicators on the screen.
- The memory and "updating" time of Lightweight Charts are large because this test loaded 200,000 at once. The design requests only the visible range (section 9). The values would change with fewer loaded at once, and that condition was not measured.
- The frame interval is tied to the refresh rate and does not go below 16.7ms. It shows only that no frame was dropped.
- KLineChart keeps the array it is given without copying it. In the test the last value of the original array changed.
- `subscribeClick` of Lightweight Charts takes a second click within 0.5 seconds as a double click and does not report it. Drawing tools have to be built on pointer events directly, not on this event.
- In the KLineChart test, the moving average was drawn in a separate pane, not the price pane. The call in the test code did not match the arguments of version 10, and it was not checked whether this is a limit of the library.

### Judgment

Both perform well enough. The difference is in structure.

- **Lightweight Charts** only draws. It takes indicator values from outside, so it matches section 9 of the design, "the engine computes and the screen only draws". All drawing tools have to be made.
- **KLineChart** contains drawing tools and indicators, so it can be used quickly. Built-in indicators are computed on the screen, so using them as they are means that chart indicators and strategy indicators come from different code. Using engine values requires registering indicators yourself and passing the values.

**Proposal: use KLineChart, but not its built-in indicators; pass values computed by the engine through registered indicators.** This gives 16 drawing tools and keeps section 9 of the design. Passing engine values through registered indicators was checked as the first task of T1, and it works (section below).

### Passing engine values as KLineChart indicators (T1 task 1)

Checked as the first task of T1. `spikes/trading-probe/chart/page-kline-engine.html`. A fake engine gives indicator values 0.3 seconds later than the candles. The screen computes nothing; the `calc` of the registered indicator only looks up the received values by time and puts them in.

| Check | Result |
| --- | --- |
| Are values drawn even if they come later than the candles | Yes. 0 of 2,000 before the values arrive, and all 2,000 after |
| A line over the price pane and a line in a separate pane | The moving average was drawn in the price pane (`paneId: 'candle_pane'`) and RSI in a new pane |
| Does the value of the last candle change live | Yes. It changed to the value given 0.1 seconds after updating the candle |
| Does it join up when moving to the past and loading more | Yes. Loading 2,000 more six times gave 14,000, and there were 14,000 indicator values too |
| Errors | None |

**KLineChart is used as is.** What to know when implementing:

- **To make it recompute when values arrive, change `calcParams`.** Changing only `extendData` does not recompute. The library recomputes only when `calcParams`, `figures` or `calc` changes (the default `shouldUpdate` of 10.1.1). `overrideIndicator` returned `false` in this case, but it did recompute. Do not rely on the returned value.
- **`calcParams` appears next to the indicator name** ("SMA(엔진)(1)", where 엔진 means "engine"). Either define how the name is shown or provide `shouldUpdate` yourself, so the number used for recomputing does not appear on screen.
- **The direction names for loading more read as the opposite of their meaning.** In version 10, `forward` means older candles (added to the front of the list) and `backward` means newer candles (added to the end). Mixing them up puts old candles at the end, breaks the order, and adds live candles as new ones. This actually happened in the test.
- In T0 the moving average was drawn in a separate pane because the arguments of `createIndicator` were given in the version 9 style. Version 10 is `createIndicator({ name, paneId }, isStack)`.

## 2. Running the engine separately

`spikes/trading-probe/engine/`. A Rust executable that uses only std without dependencies (`serve`, `once`), and a Node script in the place of the Pitter server. The engine opens only on `127.0.0.1` and speaks line-delimited JSON. It sends numbered fake candles every 5ms.

| Check | Result |
| --- | --- |
| Wrong token | Received `unauthorized` and was closed |
| Request and response delay (200 times) | median 0.10ms, 99% 0.88ms |
| Disconnecting for 0.5 seconds and resuming from the last number | Received 364, with 0 missing numbers and 0 duplicate numbers |
| Unknown request | An error containing the received kind came back |
| When the engine is stopped | The other side knew right away that the connection was closed |
| When the engine is started again | **Numbers started from 1 again, and the other side had no way to know this** |
| Start time of a command that runs once and ends (20 times) | median 4.4ms, max 264ms (first run) |
| Executable size | macOS arm64 337KB, Windows x64 318KB |
| Memory (RSS) | 2.1MB |
| Cross-build for Windows | Built on the local Mac as `x86_64-pc-windows-gnu`. It was not run |

### To reflect in the design

1. **Engine run number.** Each time the engine starts, it chooses a new number and puts it in the first greeting. When the number changes, the other side drops resuming and reads the state again from the beginning. The current design does not have this.
2. **Saying when it cannot resume.** If asked for a number older than the range the engine holds, it reports the range skipped. It is in the test code and will be written into `api` in the design.
3. **On the same device a child process is enough.** Judging by delay and start time, nothing stands in the way of running charts and backtests on the local Mac (A in section 5.3 of the design).

### Obstacles to running on another device

This was not tested. Only what was confirmed in code and documents is given.

- Pitter already attaches to daemons on other devices. A daemon opens only on `127.0.0.1`, is exposed only to the tailnet with `tailscale serve`, and uses a token per device after registering with a one-time code ([daemon design](../superpowers/specs/2026-12-19-krill-daemon-design.md), section 7). The engine can be opened the same way, or the daemon can start the engine as a child and pass the connection on. The daemon on the Mac already starts `krill Screen` that way.
- **On Windows, signing is an obstacle.** Section 6 of the daemon design decided not to get a new signature, which was possible only because what Pitter makes is `.mjs`, which needs no signature. An engine executable we build ourselves breaks this premise. The same section says "decide again if we come to build and distribute the host ourselves".
- On the Mac, the executable can be started the current way (adhoc signing).
- Logging out or rebooting ends the engine together with the daemon. For crypto trading that runs 24 hours, what happens to orders and positions in the meantime has to be decided.

## 3. Market connections

### Confirmed without a key

| Request | Result |
| --- | --- |
| Upbit, 200 1-minute candles | 200, 0.08 seconds. The response header has the remaining count (`Remaining-Req`) |
| Binance, 1,000 1-minute candles | 200, 0.11 seconds. The response header has the weight used |
| Binance address for market data only | 200, 0.31 seconds |

### Crypto (research in official documents)

In the evidence, `U-` is a path after `https://docs.upbit.com/kr/`, and `B-` a path after `https://github.com/binance/binance-spot-api-docs/blob/master/`.

| | Upbit | Binance Spot |
| --- | --- | --- |
| Paper environment | **None.** Only an order validation API on the live server, with no fills or balance changes | Two: the testnet and Demo Mode. Orders are filled with virtual assets |
| Splitting key permissions | Viewing, ordering and withdrawing are given separately | Trading and withdrawing are turned on separately |
| IP registration | Required. Up to 10 per key, fixed IP recommended | Required for the withdrawal permission |
| Candles at once | 200 | 1,000 |
| Market data request limit | 10 per second for each kind | By weight. The value is read from `exchangeInfo` |
| Order request limit | 12 per second | Counted by the number of unfilled orders |
| Attaching an order number | `identifier`. A value used once cannot be used again | `newClientOrderId`. It only has to be unique among open orders |
| Fill notifications | Private WebSocket `myOrder` | User Data Stream `executionReport` |
| When no response arrives | No guidance was found | It says to look it up and not treat it as a failure |
| Tick size and minimum amount | Tick size without a key, minimum amount with a key | All read from `exchangeInfo` without a key |
| Terms on automated trading | No clause forbids it. Keys and programs cannot be given or sold to others | Could not be confirmed |

Evidence: U-`reference/order-test`, U-`reference/auth`, U-`docs/api-key`, U-`reference/rate-limits`, U-`reference/new-order`, U-`reference/websocket-myorder`, `https://www.upbit.com/open_api_agreement`, B-`testnet/general-info.md`, B-`demo-mode/general-info.md`, B-`rest-api.md`, B-`filters.md`, B-`user-data-stream.md`, B-`errors.md`

What affects the design.

- **Upbit's order number matches section 8.3 of the design.** Sending the same number again is rejected with `duplicated_identifier`. Binance accepts the same number again after the earlier order is filled, so the engine has to prevent it with its own records.
- **Upbit has no paper account.** Sections 7 and 13 of the design say that connector tests run only on paper accounts. The Upbit connector has to be tested with the order validation API and a fake server, and the fill flow has to be looked at with the engine's paper trading (`paper`).
- **Upbit requires a fixed IP.** If the public IP of the device running the engine changes, orders are rejected. This is considered together with choosing the device that runs the engine.
- **Binance's limit values differ between the documents and reality.** They are read from `exchangeInfo`, and no numbers are put in the code.
- Binance's old `listenKey` method ended on 2026-02-20. Examples that use it should not be followed.

### Further research on crypto exchanges (Bithumb, Bitget, Bybit, OKX)

The user added four exchanges to connect to, so more official documents were researched on the same day. Only spot was looked at. "Measured" in the table means a value that is not in the documents and came from calling a public address once without a key.

| | Bithumb | Bitget | Bybit | OKX |
| --- | --- | --- | --- | --- |
| Default generation in the documents | 2.0 (documents v2.1.5). `/v1` and `/v2` are mixed in the paths | Recommends the unified account (V3). The old V2 is only maintained | V5 | v5 |
| Paper environment | **None.** No order validation API either | Demo trading. The header `paptrading: 1` on the same address | Testnet and demo. They have separate addresses | Demo trading. The header `x-simulated-trading: 1` on the same address |
| Spot in the paper environment | Not applicable | Market data responded (measured). Whether orders work could not be confirmed | The documents cover spot on the testnet. For the demo it is not stated | No sentence stating it was found |
| What a key consists of | Key, secret | Key, secret, passphrase | Key, secret | Key, secret, passphrase |
| Leaving out the withdrawal permission | Yes | Yes in the old V2. Could not be confirmed for V3 | Yes | Yes |
| Reading a key's permissions through the API | No | Yes | Yes | Yes |
| IP registration | Required. Up to 5 | Recommended. Up to 60 | Without it the key expires after 90 days | Recommended. Without it a trading key unused for 14 days expires |
| Key lifetime | 1 year. Cannot be extended | Could not be confirmed | As above | As above |
| Candles at once | 200 | 1,000. 100 at a time for those older than 90 days | 1,000 | 300 for recent ones, and 300 at a time before that |
| Candles without a key | Yes | Yes | Yes (measured) | Yes |
| How far back 1-minute candles go (measured) | Could not be confirmed | Could not be confirmed | BTCUSDT from 2022 | BTC-USDT from 2018 |
| Market data request limit | 150 per second for each kind | 20 per second | 600 per 5 seconds | 20–40 per 2 seconds |
| Order request limit | 140 per second | 10 per second | 20 per second | 60 per 2 seconds |
| Attaching an order number | `client_order_id` | `clientOid` | `orderLinkId` | `clOrdId` |
| Sending the same number again | Documented only for sending several at once. Could not be confirmed for a single order | **Rejected only if it overlaps with an open order.** The number of a finished order is accepted again | There is an error that rejects it. The documents do not say for how long | **Rejected only if it overlaps with an open order.** The number of a finished order is accepted again |
| Looking up and cancelling by that number | Yes | Yes | Yes | Yes. If several have the same number, only the most recent is returned |
| Fill notifications | Private WebSocket `myOrder`. The initial state is not sent | `order`, `fill`. The initial state is not sent | `order`, `execution` | `orders`. `fills` only for VIP4 and above |
| When no response arrives | No guidance was found | It says to look it up by that number | No guidance was found | It says it is neither success nor failure and to check |
| Reading trading rules | Minimum amount with a key. The number of quantity digits was not found | All without a key | All without a key (measured) | Without a key. No minimum amount field was found |
| Residents of Korea | Domestic operator | Korea is not on the list of prohibited regions (2026-12-18). No guidance that covers it directly was found | **Could not be confirmed.** The main site did not respond | Korea is among the regions where derivatives and P2P may be restricted. There is no text restricting spot |
| Terms on automated trading | The dedicated terms could not be read. The service terms forbid trading on behalf of others | No clause forbids it. Reselling data and use for measuring performance are forbidden | Could not be confirmed | Operating other people's accounts is forbidden. Market data may be used only for one's own trading |

Evidence.

- Bithumb: [API reference](https://apidocs.bithumb.com/reference/api-레퍼런스.md), [authentication](https://apidocs.bithumb.com/docs/인증-토큰-생성하기.md), [request limits](https://apidocs.bithumb.com/docs/api-요청-수-제한-안내.md), [placing orders](https://apidocs.bithumb.com/reference/주문-요청.md), [client_order_id notice](https://apidocs.bithumb.com/changelog/client-order-id.md), [myOrder](https://apidocs.bithumb.com/reference/내-주문-및-체결-myorder.md), [trying a call](https://apidocs.bithumb.com/docs/api-호출해-보기.md)
- Bitget (paths after `https://www.bitget.com/docs`): `/uta/Introduction`, `/classic/Introduction`, `/uta/demo-trading/rest-api`, `/uta/quick-start`, `/uta/changelog/2025-10`, `/uta/best-practices-guide`, `/catalog/trading/order-management`, `/catalog/market/market-data`, [prohibited regions](https://www.bitget.com/terms/legal/12560603875153), [API terms](https://www.bitget.com/support/articles/12560603797947)
- Bybit (paths after `https://bybit-exchange.github.io/docs`): `/v5/guide`, `/v5/demo`, `/faq`, `/v5/rate-limit`, `/v5/market/kline`, `/v5/order/create-order`, `/v5/error`, `/v5/market/instrument`
- OKX: [API documents](https://www.okx.com/docs-v5/en/), [API Agreement](https://www.okx.com/en-us/help/okx-api-agreement), [Risk & Compliance Disclosure](https://www.okx.com/en-us/help/risk-compliance-disclosure)

What affects the design.

- **How far order numbers prevent duplicates differs by exchange.** So far only Upbit never accepts a used number again. Binance, Bitget and OKX accept the same number again once the earlier order is finished. Sending an order that fills right away again with the same number buys twice. The engine must not rely on the exchange to prevent this and has to look up by that number before sending again. All six allow lookup by number.
- **Paper environments come in three shapes**: a separate address (Binance, Bybit), a header on the same address (Bitget, OKX), and none (Upbit, Bithumb). Where one header separates live from paper, a mistake in settings becomes a real order.
- **Keys differ in shape and lifetime.** Bitget and OKX have an extra passphrase. Keys of Bybit, OKX and Bithumb expire under certain conditions.
- **Some fill notifications cannot be relied on.** The documents of Bithumb and Bitget say that messages can be lost. Neither sends the current orders right after subscribing. Lookups have to fill the gap.
- **Bithumb is of the same family as Upbit but cannot be reused as is.** The signing method, field names and path versions differ, and names are mixed even within one version. It has neither a paper environment nor an order validation API, and the documents advise to "place a real order at a price that will not fill and cancel it".
- **Bitget needs the account changed to a unified account to use V3.** Whether an account that has not been changed can use V3 orders could not be confirmed.
- **The quote currency differs.** Upbit and Bithumb use KRW, the rest USDT. Limits and profit and loss have to be kept per currency.

### The overseas exchange to build together with Upbit

The user decided to build Upbit and one overseas exchange together from T1. Which one has not been decided.

| | Binance | Bitget | Bybit | OKX |
| --- | --- | --- | --- | --- |
| Spot orders and fills in the paper environment | Documented (testnet, Demo Mode) | Could not be confirmed | The documents cover it on the testnet | Could not be confirmed |
| How far back 1-minute candles go (measured) | From 2017 | Could not be confirmed | From 2022 | From 2018 |
| Trading rules without a key | All | All | All | No minimum amount field was found |
| Use by residents of Korea | Could not be confirmed | Not on the prohibited list | Could not be confirmed | No text restricting spot |

**Proposal: Binance.** Its documents say spot orders are filled in the paper environment, its minute candles go back the furthest, and its documents state most clearly what to do when no response arrives. It also differs the most from Upbit (USDT, weight limits, order numbers checked only among open orders), which serves the aim of not tilting the connector structure toward one exchange. The conditions for residents of Korea could not be confirmed in documents, though. The user decides, depending on whether they already use an account.

### Domestic and overseas stocks (research in official documents)

| | Korea Investment & Securities | Kiwoom Securities REST API |
| --- | --- | --- |
| Paper trading | Yes. It has separate keys and addresses for paper trading | Yes. You apply for paper trading separately and get keys for it |
| Operating system | No limit. The official examples cover both macOS and Linux | The official repository says it supports macOS, Linux and Windows |
| IP registration | Not needed | **Needed.** Up to 10 |
| Token | 24 hours. Issued only once per minute | 24 hours |
| Request limit | 18 per second live, **1 per second in paper**. A new live key has 3 per second for the first 3 days | Differs by TR. 5 orders per second, 3 domestic market data requests per second |
| Past minute candles | 120 at once, up to 1 year, 1-minute candles only. **Not available in paper** | From 1 to 60 minutes. The number at once and how far back could not be confirmed |
| Daily candles | 100 at once | The number and range could not be confirmed |
| Live market data | WebSocket (only `ws`). One connection per key, up to 41 registrations | WebSocket (`wss`). Up to 200 symbols |
| Domestic orders | Limit, market, conditional, IOC and FOK, after hours and so on | About the same |
| US orders | Yes. No market buy orders. Only limit orders in paper | Yes. Market buy orders are available |
| Attaching an order number | **Not for personal use** | **None** |
| Fill notifications | WebSocket fill notice (encrypted) | WebSocket order fills |
| Live US market data | Free and live without applying | Free and live without applying |
| Not available in paper | Past minute candles, overseas minute candles and live market data, NXT | NXT trading. The rest of the list could not be confirmed |
| Terms on automated trading | No clause forbids it. Keys cannot be lent, nor market data given to others | No clause forbids it. The same limits apply |

Evidence.

- Korea Investment & Securities: [official repository](https://github.com/koreainvestment/open-trading-api), [API documents](https://apiportal.koreainvestment.com/apiservice-apiservice), [guide to call rates](https://apiportal.koreainvestment.com/community/10000000-0000-0011-0000-000000000001/post/d0d1a83f-6f8d-4437-9700-6d26702fd989), [call limits for new customers](https://apiportal.koreainvestment.com/community/10000000-0000-0011-0000-000000000001/post/c1113824-17c7-47a7-b7b8-8880506a847c), [IP policy](https://apiportal.koreainvestment.com/community/10000000-0000-0011-0000-000000000002/post/691e2917-3eb9-486b-b94c-9630a5c186c6), [terms of use](https://apiportal.koreainvestment.com/api/terms/public?termsType=MARKET)
- Kiwoom Securities: [service guide](https://openapi.kiwoom.com/intro/serviceInfo), [paper trading guide](https://openapi.kiwoom.com/intro/mockInvestInfo), [API guide](https://openapi.kiwoom.com/guide/apiguide), [official repository](https://github.com/Kiwoom-Securities/Kiwoom-REST-API), [terms of use](https://download.kiwoom.com/deploy/AG001/pdf/AG001_110.pdf)
- For Kiwoom's notices and FAQ, only the titles were read because the site blocks automated access. That is why many Kiwoom items could not be confirmed.

What affects the design.

- **Neither broker lets you attach a unique number to an order.** Section 8.3 of the design says that in this case the engine will "record before sending, and confirm by lookup after sending". For stocks this becomes the normal path, not an exception. How to identify an order with no response by lookup (matching time, symbol, quantity and price) has to be designed separately before T4.
- **Paper trading at Korea Investment & Securities allows 1 request per second and gives no past minute candles.** Only the order flow can be tested with a paper account. Minute candles for backtests have to be fetched with a live key, and even those go back at most 1 year. Longer minute data has to be found elsewhere.
- **Live registration is capped at 41 (Korea Investment & Securities) or 200 symbols (Kiwoom).** This sets the upper limit on the number of symbols to watch.
- **The live connection of Korea Investment & Securities is unencrypted `ws`.** Fill notices arrive separately encrypted. The network of the device that runs the engine has to be trustworthy.
- **Kiwoom requires a fixed IP, and Korea Investment & Securities does not.**

### Proposal for the first connectors

The choice is based only on documents. No actual connection was made.

| Market | Proposal | Reason |
| --- | --- | --- |
| Crypto | Upbit | Order numbers cannot be reused, so the exchange prevents duplicate orders. The terms have no clause forbidding it. The lack of a paper account is a weakness |
| Domestic and overseas stocks | Korea Investment & Securities | No IP registration is needed, all documents and notices could be read, and the documents state what is not available in paper trading |

**Of the three markets, crypto (Upbit) is proposed as the first.** Past minute candles back to 2017 can be fetched without a key, so T1 (charts) and T2 (backtests) can start without a key. It is open 24 hours, so tests need not wait for market hours. For stocks, past minute candles are capped at 1 year and a live key is needed.

Binance has a testnet and is the best for testing. It was left out of the proposal at this point because the conditions for residents of Korea could not be confirmed. The user then decided to build Upbit and one overseas exchange together, so they were compared again in the section above.

## 4. Not confirmed

- Connecting to a paper account, placing orders and receiving fills. A key is needed.
- Actually running the engine on the remote Mac or the Windows host.
- Whether an executable we build ourselves runs on Windows with Smart App Control on.
- Speed and touch when the chart is in a WebView of the mobile app. This time it was viewed only in a browser at phone size.
- The conditions for residents of Korea at Binance, and the clause on automated trading in its terms. No official guidance was found.
- Bybit's terms and restricted countries. The main site did not respond.
- Whether spot orders work in the demos of Bitget and OKX. How long an order number has to stay unique at Bybit. The response at Bithumb when the number of a single order is sent again.
- Bithumb's dedicated Open API terms. They are on the screen for issuing keys, which needs a sign-in.
- Kiwoom's number and range of minute and daily candles, the difference in request limits between live and paper, and how the 200 live symbols are counted.
- The limit on issuing tokens at Korea Investment & Securities. One notice says once per minute, and another says one per second.
- How far back minute candles are provided. Neither exchange documents it. Requests for one symbol each returned data back to 2017-09-25 for KRW-BTC at Upbit and 2017-08-17 for BTCUSDT at Binance.

## 5. How to run the tests again

```sh
# engine connection
cd spikes/trading-probe/engine && cargo build --release && node client.mjs

# charts (uses the Playwright in the repository; starts no server)
cd spikes/trading-probe/chart && npm install && node measure.mjs && node measure-kline.mjs && node cost.mjs && node measure-kline-engine.mjs
```

The engine test uses port 47930. The script ends the engine it started.

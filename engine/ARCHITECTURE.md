# 엔진 구조(pitter-trade)

AI가 큰 파일을 읽지 않고 고칠 곳을 찾기 위한 지도다. 작업 폴더는 `engine/`(Rust 워크스페이스, `crates/*`). 설계는 [매매 엔진 설계](../docs/superpowers/specs/2026-12-25-pitter-trading-engine-design.md)에 있다.

## crate

지금 있는 것만 적는다. crate를 더하면 이 표와 `ops/check.mjs`의 층 규칙을 함께 고친다.

| crate | 하는 일 |
| --- | --- |
| `pitter-trade-error` | 공통 오류 타입(`TradeError`) |
| `pitter-trade-core` | 종목, 캔들, 금액과 수량의 타입. 외부 형식을 모른다 |
| `pitter-trade-cli` | 실행 파일 `pitter-trade`. 명령을 받아 다른 crate로 넘긴다 |

## 층 규칙

`ops/check.mjs`가 `cargo metadata`로 확인한다. 어기면 `pnpm check:engine`이 실패한다.

- `error`는 다른 crate를 쓰지 않는다.
- `core`는 `error`만 쓴다.
- `venue-*`(거래소와 증권사 연결기)는 서로를 쓰지 않는다. 함께 쓰는 것은 `venue`에 둔다.
- `script`와 `backtest`는 `venue*`를 쓰지 않는다. 백테스트가 실제 주문 길에 닿지 않게 하려는 것이다.
- `cli`는 무엇이든 쓴다. 아무도 `cli`를 쓰지 않는다.

## 코드 규칙

- 금액과 수량에 부동소수점을 쓰지 않는다(`clippy::float_arithmetic`을 막아 두었다). 지표처럼 부동소수점이 필요한 crate는 그 crate에서만 풀고 이유를 적는다.
- `unwrap`과 `expect`는 시험에서만 쓴다. 나머지는 오류로 올린다.
- `unsafe`를 쓰지 않는다.
- 모르는 응답은 조용히 넘기지 않는다. 어느 연결기의 어느 요청에서 무엇을 받았는지 담은 오류로 올린다.
- 주석은 한국어로 쓴다.
- 외부 crate를 더할 때는 라이선스를 확인하고 `THIRD-PARTY.md`에 적는다. 지금은 외부 crate가 없다.

## 검사

```sh
pnpm check:engine   # 형식, lint, 시험, 층 규칙
```

워크트리끼리 `CARGO_TARGET_DIR`을 함께 쓰지 않는다. 다른 워크트리의 산출물이 섞여 거짓으로 실패하거나 통과한다.

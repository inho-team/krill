# Engine structure (pitter-trade)

A map that lets an AI find the place to change without reading large files. The working folder is `engine/` (Rust workspace, `crates/*`). The design is in the [trading engine design](../docs/superpowers/specs/2026-12-25-pitter-trading-engine-design.md).

## Crates

This lists only what exists now. When you add a crate, update this table and the layer rules in `ops/check.mjs` together.

| Crate | Role |
| --- | --- |
| `pitter-trade-error` | Shared error type (`TradeError`) |
| `pitter-trade-core` | Types for instruments, candles, amounts, and quantities. Knows no external formats |
| `pitter-trade-cli` | The `pitter-trade` executable. Takes commands and passes them to other crates |

## Layer rules

`ops/check.mjs` checks these with `cargo metadata`. Breaking one makes `pnpm check:engine` fail.

- `error` uses no other crate.
- `core` uses only `error`.
- `venue-*` (exchange and broker connectors) do not use each other. Put what they share in `venue`.
- `script` and `backtest` do not use `venue*`. This keeps backtests away from the real order path.
- `cli` may use anything. Nothing uses `cli`.

## Code rules

- Do not use floating point for amounts and quantities (`clippy::float_arithmetic` is denied). A crate that needs floating point, such as indicators, allows it only in that crate and states the reason.
- Use `unwrap` and `expect` only in tests. Everywhere else, return an error.
- Do not use `unsafe`.
- Do not silently ignore an unknown response. Return an error that says which connector and which request received what, with any secrets removed.
- Write comments in English.
- Before adding an external crate, check its license and record it in `THIRD-PARTY.md`. There are no external crates now.

## Checks

```sh
pnpm check:engine   # format, lint, tests, layer rules
```

Do not share `CARGO_TARGET_DIR` between worktrees. Artifacts from another worktree get mixed in and cause false failures or passes.

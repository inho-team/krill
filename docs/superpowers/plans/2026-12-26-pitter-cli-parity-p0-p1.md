# Plan: command table (P0) and screen capture (P1)

**Goal:** `pnpm check` fails when a screen feature has no matching command. Agents take pictures of Pitter with `pitter capture` without covering the user's screen.

**Spec:** [pitter-cli-parity](../specs/2026-12-26-pitter-cli-parity-design.md). **Result:** [56-cli-parity-capture](../../analysis/56-cli-parity-capture.md). Both parts are on `feat/cli-parity`.

## Rules

- Pull requests, merging and replacing the installed app need the user's permission each time.
- Tests never use the running Pitter or orca sessions in real use. Tests that start the app set `PITTER_USER_DATA` to a temporary folder and `PITTER_TEST_HIDDEN=1`.
- `index.ts`, `main.ts` and `mock.ts` get only the code that connects the parts.

## P0: the table

- [x] The server reports its assembled routes through `onRoutes`: the local app before it listens, the phone app each time it is built.
- [x] A test collects the routes with every optional feature on, and adds the types of `ClientMessage`.
- [x] `scripts/cli-parity.json` gives each entry exactly one of `command`, `user`, `screen` or `todo`. `todo` may carry `grade` (`confirm` or `ask`).
- [x] `compare(calls, table)` names what is missing, what is gone, and a wrong `todo` count.
- [x] The CLI test checks that each `command` is in the usage text.
- [x] Separate sockets and desktop menus are in `manual`, written by hand.
- [x] `CLAUDE.md` tells contributors to add the command and the table entry with the feature.

## P1: screen capture

- [x] Types: `packages/protocol/src/capture.ts`. Steps refuse `goto`, `upload` and `evaluate`. At most 12 pictures.
- [x] Screens: `apps/web/public/demo-screens.json`. The buttons on the left bar have `data-screen`, so opening a screen does not depend on the language. `skin` and `theme` in the address set the sample settings.
- [x] Temporary server: `packages/server/src/capture/demo-site.ts`. Only files inside the web folder, only its own `Host`, a CSP that blocks outside requests.
- [x] Capture: `captures.ts` runs one at a time, stops when the connection closes, and always removes the space and the server.
- [x] Menus: `apps/desktop/src/menu-list.ts` builds the same templates with sample values and turns them into text. Nothing is shown.
- [x] Command: `packages/cli/src/capture.ts`. Wrong steps are refused before anything is sent. Existing files are never overwritten.
- [x] Skill: `pitter-capture`, local only.
- [x] Built app: `apps/desktop/test/capture-cli.test.ts` takes every screen and counts calls that show or raise a window.
- [ ] Installed app, after the user allows replacing it: take ten screens in a row while another app is in use and record the front app every 0.1 seconds. Any change is a failure.
- [ ] Make one manual scene again with commands only. The user decides when the recording continues.

## Not in this plan

- Photographing the running window (`capture live`): P5
- Joining pictures into a video: use `ffmpeg`
- Help per area, hints for user-only features, and the confirm value for deletion: P2, with the first commands that need them

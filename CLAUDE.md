# Pitter project rules

Pitter (formerly krill) is an ADE that brings the orca apps running on each of your devices into one screen and opens them in a phone browser too. The design is in `docs/superpowers/specs/2026-12-18-krill-design.md`, analysis is in `docs/analysis/`, and plans are in `docs/superpowers/plans/`.

## Language

- Write everything in the repository in English: code, comments, tests, error messages, docs, commit messages, and pull requests.
- Korean is allowed only in the Korean locale tables (such as `apps/web/src/i18n/ko.ts`) and in code, data, or tests that must handle Korean input. Keep those strings as small as the case needs.
- A message that the server words for the screen also needs its Korean line in `packages/protocol/src/i18n`. The web and phone apps look it up when their language is Korean. The CLI and logs stay in English.
- Older files still contain Korean and are being translated package by package. Do not add more. When you change a Korean comment or message, translate it.

## Secrets and personal data

This repository is public. Treat every pushed commit as permanently published.

- Never commit API keys, tokens, passwords, pairing codes, private keys, signing files, `.env` files, or user databases.
- Never put real names, emails, usernames, home directory paths, device names, private hosts, or private IP addresses in code, tests, docs, logs, screenshots, commit messages, or pull requests. Do not commit original screenshots.
- Use obvious placeholders: `me@example.com`, `/Users/me`, `192.0.2.1`, `example.ts.net`.
- Read secrets from environment variables, the OS keychain, or the user data folder. Never log them or include them in error messages.
- Before you commit, review the staged diff and run `gitleaks git --staged --redact`. CI scans the whole history. Add an exception to `.gitleaks.toml` only for a value you have confirmed is not a secret.
- If a secret is exposed, tell the maintainer at once so it can be revoked. Deleting it in a later commit is not enough. Do not repeat the value in an issue, a pull request, or a chat.

## Names

- Use `Pitter` in UI text, the app name, and icons.
- Names in code (`@pitter/*` packages, types, functions) are `pitter` too. On a branch that split off before this change, run `node scripts/rename-internal.mjs`, commit, and then merge main.
- The command is `pitter`, skills are `pitter-*`, environment variables are `PITTER_*`, and the message marker is `[pitter]`. Keep accepting the `krill` command, `KRILL_*`, `krill: 끝냄`, and the old cookies so that existing installations keep working. Do not rename `krill.mjs` inside the bundle sent to other devices.
- The app identifier is `dev.pitter.desktop`, the data folder is `Pitter`, the keychain name is `Pitter 2` (never shown on screen), and the database is `pitter.db`. The first launch copies the `krill` folder. Files locked with the keys of the old names (`Pitter`, `krill`) are resealed with the new key, and then the old keychain items are deleted. Do not delete the old folder.
- The daemon (`dev.krill.daemon`), `krill Screen`, the folders of both daemons, and the command folders on other devices (`krill-cli`, `krill\cli`) are still `krill`. Installations and permissions depend on these names, so change them only by following the stages in the [internal rename design](docs/superpowers/specs/2026-12-24-pitter-internal-rename-design.md).

## Repository layout

| Path | Role |
| --- | --- |
| `packages/protocol` | krill API types (shared by server and UI, zod) |
| `packages/orca-client` | orca connector (orca MIT code plus conformance tests, attribution in `NOTICE.md`) |
| `packages/cli` | `pitter` command, agent skill bodies, and installable stubs |
| `packages/daemon` | Windows terminal daemon and macOS screen module (orca Rust host plus sessions and history, attribution in `NOTICE.md`) |
| `packages/screen-mac` | `krill Screen` Mac app (Swift, screen capture and input, started by the daemon) |
| `packages/video-engine` | `vengine` video engine (Rust, makes an MP4 from scene JSON and sentence WAVs, attribution in `NOTICE.md`) |
| `packages/scene` | 3D scene kit (Three.js, documents and messages for the isolated frame, built-in places) |
| `packages/server` | krill server (web server, translation, SQLite) |
| `apps/desktop` | Electron app (runs the server in main, tray) |
| `apps/web` | React web UI (Vite) |
| `engine/` | `pitter-trade` trading engine (Rust workspace, structure in `engine/ARCHITECTURE.md`) |
| `spikes/` | Throwaway experiment records (not checked) |
| `docs/references/` | Reference source clones (not committed) |

## Code

- TypeScript `strict`. Lint with oxlint, format with prettier, test with vitest.
- `pnpm check` (type check, lint, format, tests) must pass before you commit.
- The web UI does not know orca formats. Keep code that handles orca responses in `packages/orca-client` only.
- Do not silently ignore an unknown orca response. Raise an error that names the method and describes the received value, with any secrets removed.
- When you add a screen feature, add its command and skill too, and record it in `scripts/cli-parity.json`. Without a command, give the reason under `user` (only the user may do it) or `screen` (it has no meaning outside the screen), or list it under `todo` if it is not built yet.

## Commits

- Commit format: `type(scope): summary`, in English.

## orca

- orca code is MIT. Keep the pinned commit and license notice for imported code in `packages/orca-client/NOTICE.md`.
- Do not start an `orca serve` just for krill. Attach to the running orca app by pairing.
- Tests must not touch orca sessions in real use. Conformance tests create only test repositories, worktrees, and terminals, and delete them when they finish.
- Cleanup scripts print their targets before deleting. Delete only when the id ends with the test path and it is not the main worktree.

## Processes

- To stop a local server or process, check the listening port, PID, and command, then send SIGTERM to that PID only. Do not use `pkill -f`, `killall`, or `lsof -ti:<port> | xargs kill`.
- Build the app you install on a Mac with `pnpm --filter @pitter/desktop dist`. It must be signed with a Developer ID so that reinstalling does not bring back the keychain prompt. Do not re-sign it ad hoc.

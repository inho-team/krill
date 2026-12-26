# Attribution notices

The terminal host is orca's `native/orca-terminal-host`, used unmodified.

- Repository: https://github.com/stablyai/orca
- Pinned commit: `2bff2a6317e7cfbd7edc011fe96d4649975b696e`
- License: MIT, Copyright (c) 2026 Lovecast Inc.

The tests build and use the pinned commit (`scripts/build-host.mjs`). On Windows with Smart App Control turned on, the signed binary from the official v1.4.314 release (SHA-256 `7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3`) is used. Executables are not committed to the repository.

The Windows tests use Microsoft ConPTY (`conpty.dll`, `OpenConsole.exe`, MIT) from npm `node-pty` 1.2.0-beta.19.

The parsing of the agent status signal (OSC 7501) (`packages/protocol/src/program-status.ts` and `src/program-status.ts`) is based on `src/shared/program-status/protocol.ts` and `records.ts` from the same pinned orca commit. Subagent progress states and progress percentages were left out.

The scheduled task that starts at login (`src/install/task-xml.ts`) follows the setup of t3code (https://github.com/pingdotgg/t3code, commit `c567c1a`, MIT, Copyright (c) 2026 T3 Tools Inc.).

The install bundle (`scripts/pack-install.mjs`) includes the licenses of the orca host, official Node.js, Microsoft ConPTY and the npm packages bundled into `daemon.mjs`, as `THIRD-PARTY.txt` and `NODE-LICENSE.txt`.

The Mac install bundle (`scripts/pack-mac.mjs`) includes the licenses of official Node.js and the npm packages bundled into `daemon.mjs`, in the same files. It does not contain the orca host or ConPTY.

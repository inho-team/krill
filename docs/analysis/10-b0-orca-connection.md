# B0 orca connection results

- Date: 2026-12-19
- Plan: [2026-12-18-krill-b0-orca-connection.md](../superpowers/plans/2026-12-18-krill-b0-orca-connection.md)
- Probe code: `spikes/b0-orca/` (throwaway trial; observed samples are in `spikes/b0-orca/observed/`)

## Targets

| Device | orca app | Runtime protocol | Connection |
| --- | --- | --- | --- |
| Local Mac (this computer) | 1.4.310 | 3 | `ws://127.0.0.1:6768`, paired with an access link |
| Remote Mac | 1.4.295 | 3 | `ws://<tailnet address>:6768`, paired with an access link |

- orca client code: the clone at pinned commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e` was imported directly and bundled with esbuild. It pulled in 154 files from the clone and 3 external packages: `tweetnacl`, `ws` and `zod`. Some orca sources use `__dirname` at the top level of a module, so bundling as ESM needed a banner with the CommonJS globals (`spikes/b0-orca/scripts/esm-banner.mjs`).
- The two devices run different app versions, and both differ from the clone commit. The same probes still passed on both (15 on the local Mac, 14 on the remote Mac; the unix socket test applies only to the local Mac). After review the stream code was fixed and all 15 passed again on the local Mac.

## Probe results

| Probe | Local Mac | Remote Mac |
| --- | --- | --- |
| `status.get` after pairing | Passed | Passed |
| unix socket answers `status.get`, rejects `terminal.subscribe` | Passed | Not applicable |
| First frame of a terminal subscription | Passed | Passed |
| Input → marker in the output | Passed | Passed |
| Replaying the first-frame snapshot in `@xterm/headless` | Passed | Passed |
| Setting the PTY size through the subscription viewport (`stty size` = `30 100`) | Passed | Passed |
| Stream reports that the terminal closed | Passed (`type: end`) | Passed |
| Phone subscription: rejected without the binary capability | Passed | Passed |
| Phone subscription: `subscribed` response | Passed | Passed |
| Phone subscription: binary output received (observation) | Received (SnapshotStart, SnapshotChunk, SnapshotEnd, Output) | Received (SnapshotStart, SnapshotEnd, Output, Metadata) |
| `mobile-fit` 40×20 | Passed | Passed |
| `restore` returns to the previous size | Passed | Passed |
| Automatic restore after the phone leaves without restoring (observation, 75 s) | None | None |
| Input accepted while at phone size (observation) | Varies by run (see below) | Accepted from the phone and with no client, rejected from the desktop |
| Create a native chat + first message → assistant answer | Passed (14 events) | Passed (16 events) |

## What was settled

### 1. The local Mac also connects by pairing (design 5.1)

The unix socket accepts only one-shot requests such as `status.get` and rejects streaming methods with `method_not_supported: Method terminal.subscribe requires a streaming transport`. Terminals and agent sessions are all streams, so krill also connects to orca on the local Mac with WebSocket + pairing (`orca pair --address 127.0.0.1`), the same as for a remote device. This is the fallback that design section 5.1 prepared: "if that does not work, pair as with a remote device". The connector needs only one path regardless of the kind of device.

### 2. A terminal snapshot is an xterm serialization (design 5.3)

A desktop subscription (`client.type: 'desktop'`) is a stream of JSON responses.

- First frame: `{ type: 'scrollback', serialized, lines, truncated, oscLinks, cwd, cols, rows, displayMode: 'auto' }`. For a terminal that already had output, `seq` came too. Writing `serialized` to xterm as is restores the screen (confirmed with `@xterm/headless`).
- After that: `{ type: 'data', chunk }`
- Size change notice: `{ type: 'fit-override-changed', mode, cols, rows }` (`mobile-fit`, `remote-desktop-fit`)
- End: `{ type: 'end' }`
- The `viewport` passed when subscribing sets the PTY size.

### 3. Phone size can use the orca feature, but krill looks like "one device" (design 6.4)

- `mode: 'mobile-fit'` of `terminal.resizeForClient` shrinks the PTY to phone size and returns `previousCols/previousRows` in the response. `mode: 'restore'` returns to the previous size and answers `mode: 'desktop-fit'`. Desktop subscriptions receive `fit-override-changed`.
- When the phone left without restoring, the phone size stayed for 75 seconds. For "restore after N minutes" in the design, the krill server will most likely have to call `restore` itself (the condition for automatic restore in orca was not found).
- orca tracks the phone size state and the input floor **per paired device** (`resizeForClient` uses `pairedDeviceId ?? clientId` as the key). The krill server relays both desktop and phone screens over a single pairing, so to orca one device is both the desktop and the phone.
- `terminal.send` results while at phone size (no client / desktop client / phone client):
  - Last run on the local Mac and the run on the remote Mac: accepted / `accepted: false` / accepted. This matches the orca rule that the phone holds the input.
  - 2 runs on the local Mac during Task 4 (one after isolating the test): `mobile_input_floor_unavailable` / accepted / `mobile_input_floor_unavailable`. The opposite result. The cause was not confirmed (assumption: phone state left over from just before). The samples from these runs were overwritten and not committed; only the work ledger records them.
- Binary output for a phone subscription (`client.type: 'mobile'`, `terminalBinaryStream: 1`) arrived on both devices in the test runs. In the first exploratory run (local Mac), which opened only a phone subscription on a new terminal with no desktop subscription, nothing except `subscribed` arrived for 15 seconds. The cause was not confirmed (assumption: orca builds the first phone screen from renderer or headless state, and that state did not exist yet).

Conclusion: the phone binary stream can be empty depending on conditions. The most stable path confirmed so far is for krill to relay the output of the desktop subscription (JSON) to phone screens too, and to ask orca only for the phone size through `resizeForClient`.

### 4. native chat

- `agentSession.create` carried `firstMessage` (host capability `agentSession.create.message.v1`), so creating the session and sending the first message took one call. The parameters are built with `structuredAgentSessionCreateParams` from orca (including the operation fingerprint).
- The client capabilities `agent-session.structured.v1`, `agent-session.structured.claude.v1` and `agent-session.structured.registered-agents.v1` must be declared.
- `agentSession.subscribe`: the first event is `{ type: 'snapshot', page: { items, submissions, fence, liveCursor, latestTurn, ... }, working }`, followed by `{ type: 'batch', batch: { cursor, items, removedItemIds, submissions }, latestTurn, working }`. An item has `body: { kind: 'message', role: 'user' | 'assistant', blocks }` and `turnScope`.
- With access link pairing, `status.get` includes `agentSessionsHidden: true`, but creating a session, subscribing and receiving answers worked (it seems to be hidden only from the tab list; assumption).
- Sending a follow-up (`agentSession.send`) needs the runtime fence of the session and fingerprint handling, so B0 did not do it.

## Risks handed to B1

1. **Phone input floor:** krill looks like one device to orca. Input may be rejected when a phone and a desktop view the same terminal. Options: a separate pairing for phones, `terminal.openInputSession` (input lease), or not using phone size and showing the desktop size scaled down on the phone (`setDisplayMode: 'desktop'`).
2. **Phone binary stream:** it did not arrive on a new terminal that had no desktop subscription. krill avoids this risk by using only the JSON stream.
3. **Flow control not verified:** `capabilities.outputAck` (credit) was not turned on. B1 measures memory and latency on terminals with heavy output.
4. **`agentSession.send` and approval not verified:** sending follow-ups, approving tool calls (`respondToApproval`) and stopping (`cancel`) are first connected in B1.
5. **Version differences:** the local Mac runs 1.4.310, the remote Mac 1.4.295, and the clone is at a newer commit than both. Everything matched this time, but B1 will run the conformance tests from design section 6.3 regularly.
6. **Personal data:** `machineName` in `status.get` and the terminal prompt contain the user name and computer name. Do not leave them in logs, samples or screenshots.

## Cleanup record

- Deleted the test worktrees, terminals and agent sessions on both devices, revoked 2 paired devices and deleted `~/.krill-b0`.
- The orca registration of the test repository `krill-b0-scratch` stays hidden because the CLI has no command to delete it (both devices).
- The target filter in the cleanup script was too broad at first, so it tried `worktree rm` on the main worktree of this repository (twice). orca refused because it was the main worktree, so nothing was lost. The filter was changed to "the id ends with `/krill-b0-scratch/krill-b0` and it is not the main worktree".

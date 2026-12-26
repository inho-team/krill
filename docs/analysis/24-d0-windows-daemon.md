# D0 Windows daemon trial results

- Date: 2026-12-19
- Design: [Windows terminal daemon design](../superpowers/specs/2026-12-19-krill-daemon-design.md), plan: [D0 plan](../superpowers/plans/2026-12-19-krill-daemon-d0.md)
- Trial code: `spikes/d0-daemon/`, raw results: `spikes/d0-daemon/observed/windows-gates.jsonl`
- Environment: Windows 11 build 26300.10251 (x64, 16GB memory), Windows PowerShell 5.1, no administrator rights, Smart App Control on

## Verdict

**We go with option A (TypeScript daemon + orca Rust host).** All 6 gates in design section 8 passed with the signed host from orca 1.4.314. There are two conditions.

1. **A signed host is required.** Smart App Control blocked a host we built ourselves.
2. **The daemon must not be started inside an orca terminal.** Closing that terminal ended the daemon, the host and the shell together.

## Gate results

| Design gate | Test | Result |
| --- | --- | --- |
| 1. Reattach after the daemon is killed | `reattach` | Passed. Same PID, output from the disconnected period arrives exactly once, input works |
| 2. Survives the end of the program that started it | `launcher-exit` | Passed. For closing an orca terminal, see below |
| 3. Reattach after switching to a new version folder | `swap-version` | Passed. Same PID |
| 4. First prompt within 2 seconds | `first-prompt` | Passed. 1,582ms at most in 10 runs |
| 5. Korean and Ctrl+C | `korean`, `ctrl-c` | Passed. Direct output, pipe, Korean folder. Ctrl+C 412ms (`Start-Sleep`), 365ms (external program) |
| 6. Nothing left after opening and closing 200 times | `leak` | Passed. 0 processes left, host memory 5→7MB |

Two things not in the design were also confirmed. Closing a terminal ends its child processes too (`close-tree`), and while the first daemon is attached a second daemon is rejected (`second-daemon`).

`leak` is 180 runs of `cmd` and 20 of PowerShell. Leaks with PowerShell alone were checked only up to 20 runs.

### When the orca terminal is closed

| How the daemon was started | After closing the terminal |
| --- | --- |
| Run inside an orca terminal | **Failed.** The daemon, host and shell all ended |
| WMI `Win32_Process.Create` | All survived. Reattached to the same PID and input works |

We assume this is because orca uses a Job Object for each terminal. Job membership was not queried directly. Starting from Task Scheduler, as in the design, also starts outside an orca terminal, but D0 did not try registering it.

## Host executable

| Host | Result |
| --- | --- |
| Pinned commit built by us (cross-built on macOS, unmodified) | The build succeeded. It is unsigned, so Smart App Control blocked it from running |
| Signed copy from orca 1.4.295 | Runs. Lacks `meta`, `getReplayBuffer` and the Ctrl+C fix, so 4 gates failed |
| Signed copy from orca 1.4.314 | Runs. All gates passed |

Hosts with different features can report the same `--version`, 0.2.0 (1.4.295 is also 0.2.0). They must therefore be told apart by file hash, not version number.

The signed copies were taken by unpacking the official release installers without running them. The installers matched the hashes on GitHub, and the Authenticode signature of the host (SignPath Foundation) was valid. The orca app and the security settings on the Windows host were not changed.

The SHA-256 of the files checked:

| File | SHA-256 |
| --- | --- |
| `orca-terminal-host.exe`(orca 1.4.314) | `7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3` |
| `conpty.dll`(1.25.260303002) | `3319b484b80bb53d1f4d0a9eb0ea60fd0f61da69db7280ca43b84215f19245ff` |
| `OpenConsole.exe`(1.25.260303002) | `7f68c840226505004215c0b82d4e502c24b5bc3f4b93c4baaaa19bd679c0def8` |

## ConPTY comparison

| | Bundled (1.25.260303002) | Built into Windows |
| --- | --- | --- |
| Slowest first prompt | 1,582ms | 1,442ms |
| Korean, reattach, Ctrl+C, leaks | Passed | Passed |

There was no difference on this PC. Older versions of Windows may differ, so we keep the design of using the bundled one first with the built-in one as a fallback. The host automatically picks the DLL next to it, so using the built-in one requires `preferSystemConpty`.

## Memory

Working set, with private memory in parentheses. Measured once; the raw output was not kept in the repository.

| Process | Size |
| --- | --- |
| Daemon (`node.exe`) | 43MB (29MB) |
| Host | 6MB (2MB) |
| `OpenConsole` (per terminal) | 11MB (2MB) |

## Problems found in the trial

- **The replay buffer hides losses.** On `getReplayBuffer`, the host cuts its queued output down to the latest 512KiB and also reduces the count of dropped bytes (`native/orca-terminal-host/src/server.rs:735-752`). The daemon therefore compares its own record with the replay buffer and, if they do not join up, marks a missing section. With the D0 code, output beyond 512KiB during a disconnect is lost even when it is within the 4MiB limit. The cause is the call order, not the host limit. Calling `resumeStream` first returns all queued output and the count of dropped bytes (`flush_and_resume`, `server.rs:584-606`). This order was confirmed only in the source, not by running it.
- **The DA1 query does not arrive in the first chunk.** Looking at output chunks one at a time missed the query, and the first prompt took 5.7–6.9 seconds. Reading across chunks brought it to 1.3–1.6 seconds.
- **`rmSync` in Node 24.11.0 kills the process.** With Korean in the path it ends with 0xC0000409. `unlinkSync` and `rm` from `fs/promises` work.
- **On Windows, rejection of the second daemon shows only as EPIPE.** It is now reported as a separate error (`HostRefused`).

## Not confirmed

- **Output beyond the limit on Windows, and the exit code of a shell that ended while there was no daemon.** Both were confirmed only with macOS tests
- Spaces or Korean in the path of the host executable or data folder (only a Korean starting folder was checked)
- Leaks when repeating the path where the user closes the terminal (`leak` covers shells that end with `exit`)
- First prompt time when the PowerShell profile is loaded (measured with `-NoProfile`)
- Autostart from Task Scheduler, and behavior after logout, reboot and sleep
- Windows 10, ARM64, `pwsh`, WSL, Git Bash
- Actual use from the krill screen or a phone (the remote link is D2)
- Memory after running for several days
- From which version between 1.4.295 and 1.4.314 the host meets the conditions
- The host itself dying (we expect the shells to end with it)

## Handed to the next bundles

- **D1:** test the order of calling `resumeStream` first and using the replay buffer only for comparison. If it works, up to 4MiB is joined without changing the host. Output that reached the old daemon but was not recorded does not come back this way either. If more than 512KiB of output follows, the comparison is impossible, so a missing section is marked.
- **D1:** check output beyond the limit, exit codes of ended shells and leaks when closing terminals on Windows. Do not use `rmSync`.
- **D3:** check that a daemon started from Task Scheduler survives closing an orca terminal and quitting the app.
- **D3:** decide how to sign the host for distribution. Applying for free open source signing such as SignPath Foundation requires an OSI license in the krill repository. There is no license now.

## Survey of other ADEs

Only the sources were read; nothing was run. Versions are as of 2026-12-19.

| Product (commit) | License | Survives closing the app | What krill can take from it |
| --- | --- | --- | --- |
| orca (`2bff2a6`) | MIT | Yes | Use the Rust host as is. Handling of ConPTY exceptions |
| herdr-core (`8789776`) | Apache-2.0 | Yes | Option B. Separation of the holder that owns terminals from the core, pipe access restriction (`platform/windows.rs:260-288`) |
| openwong2kim/wmux (`29dd0de`) | MIT | Yes | Copies the executable outside the install folder, `@xterm/headless` snapshots, cuts off slow screens at 4MB |
| swe-mux (`d6747b7`) | Apache-2.0 | Yes | Two levels: a supervisor that rarely changes and a daemon that changes often; leaving the Job (`subprocess_flags.py:62-85`) |
| t3code (`c567c1a`) | MIT | No | Task Scheduler registration XML, node-pty patches |

VS Code, Pane, Paradev (formerly Superset), Emdash and Nimbalyst were also looked at. They do not survive closing the app, do not support Windows, are for remote use only, or could not be confirmed. Option C, using node-pty directly, was not chosen because its leak on shell exit ([#965](https://github.com/microsoft/node-pty/issues/965)) remains.

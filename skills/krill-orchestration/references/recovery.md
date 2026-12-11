# Recovery

## Resolve an uncertain request

Use `--request-id <id>` on mutations you may need to retry, especially `worker-start`, `send`, `reply`, and consuming `check`. IDs are scoped to the caller terminal. Choose a fresh ID for each logical operation and reuse it only with the same caller, command, and arguments. `request_conflict` means the ID was already used with a different payload.

On a lost response or `request_unconfirmed`, inspect the receipt with the original caller and request ID. Use the request details in `error.next` when provided.

```sh
krill --json orchestration request-result --request search-investigation-1 --terminal 6
```

Read `result.receipt` for ordinary mutations and `result.worker_prepare` and `result.worker_spawn` for `worker-start`. Each has a `status` of `absent`, `pending`, or `completed`. A completed receipt contains its recorded `result`. Use `--retry-request <id>` with the same caller and arguments to replay the result. A replay with no receipt returns `request_receipt_missing` without executing the command. A pending receipt leaves the outcome uncertain. Do not start a duplicate with a new ID. If preparation completed, use its recorded `result.dispatch_id` to inspect the dispatch and look for a bound terminal before deciding what to do next.

```sh
krill --json orchestration worker-show --dispatch 7
krill --json orchestration worker-read --dispatch 7 --limit 50
```

## Stop or retry a dispatch

Check `worker-show` for `running`, `exited`, or `unknown` liveness, and inspect recent output before replacing a worker. To cancel an active dispatch from its coordinator terminal, use `krill orchestration worker-stop --dispatch <id>`. A successful stop records `result.dispatch.status` as `stopped` and fails the task. Verify the terminal's state in `worker-show` before starting a replacement.

`worker-stop` also accepts a dispatch in `verifying`. The verifier discards results that arrive after the stop. Stopping a takeover leaves the coordinator terminal open.

If a stop or completion report returns `worker_identity_changed`, Krill could not match the worker terminal or its holder to the dispatch. Inspect the recorded dispatch and the terminal identity. Do not try another terminal ID to force the operation through.

After confirming that the previous attempt has ended and deciding a retry is warranted, start a new attempt using `--retry-of` with the latest failed or stopped Dispatch ID and a fresh request ID. This uses the same task. Pass a revised `--spec` or `--spec-file` when needed.

```sh
krill --json orchestration worker-start --agent codex --retry-of 7 --worktree current --request-id search-investigation-2
```

Krill opens the circuit after three failures in the retry chain, including recorded launch failures. The last dispatch has status `circuit_broken`, the task stays failed, and further retries are refused with `invalid_params`. Report the failures and get a decision about how to proceed.

Fenced or slotted tasks can require handover before the circuit opens. For `handover_required`, follow [Handover and takeover](handover.md).

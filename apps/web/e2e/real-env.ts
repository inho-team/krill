// Terminal e2e server settings. The token is a fixed value for tests only, and it listens only on 127.0.0.1.
/** If another worktree is running the same tests, choose a free port with PITTER_E2E_PORT (the next number is for the phone). */
export const E2E_PORT = Number(process.env.PITTER_E2E_PORT ?? 47890)
export const E2E_TOKEN = 'e2e-only-token'
export const E2E_URL = `http://127.0.0.1:${E2E_PORT}/?token=${E2E_TOKEN}&lang=en`
/** Prefix of the test worktree name. With a separate port the name differs too, so cleanup does not delete another session's worktree. */
export const E2E_SCRATCH = process.env.PITTER_E2E_PORT ? `krill-conf-p${E2E_PORT}-` : 'krill-conf-'
/** Phone (external) port. tailscale is a fake runner, so this local port is opened directly. */
export const E2E_EXT_PORT = E2E_PORT + 1
export const E2E_EXT_URL = `http://127.0.0.1:${E2E_EXT_PORT}`
/** Shortens the 1-minute phone size restore delay to 2 seconds (restoreMinutes 1 → 2 seconds). */
export const E2E_PHONE_MINUTE_MS = 2000

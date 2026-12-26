# B10 Cloudflare publishing check

This implements design section 6.2, "when opening through Cloudflare, put Cloudflare Access in front of Cloudflare Tunnel". The plan is `docs/superpowers/plans/2026-12-19-krill-b10-cloudflare.md`.

## What was built

- **Settings**: the phone access dialog (⚙ in the header) has a new Cloudflare section. It has an on/off switch, the public hostname, team name, AUD tag and tunnel token. The tunnel token is not shown again after saving; only "Saved" appears. Below the fields, it tells you to set the tunnel service to `http://localhost:47802`.
- **Dedicated port**: turning on Cloudflare opens `127.0.0.1:47802` separately. Every request and WebSocket upgrade on this port is first checked for an Access JWT (`Cf-Access-Jwt-Assertion`), and then needs the device cookie as on the Tailscale path. A device that passes Access but is not registered can therefore use only the registration screen.
- **JWT verification**: only RS256 signatures are accepted. Keys are fetched only from `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` of the configured team and cached for 10 minutes. An unknown `kid` triggers a new fetch at most once a minute. `iss` must match exactly and `aud` must contain the AUD tag. `exp` and `nbf` are checked with a tolerance of 60 seconds.
- **cloudflared**: started with the saved tunnel token as `cloudflared tunnel --no-autoupdate --metrics 127.0.0.1:<free port> run`. The token is passed only through the `TUNNEL_TOKEN` environment variable so it does not show in the process list. The connection status comes from `/ready`. If the process ends, it is restarted at intervals growing from 5 to 60 seconds, and the last stderr line is shown as the error.
- **Registration code**: without a Tailscale address, the QR code and link use the Cloudflare address. "Add phone" works if either one is on.

## Decisions

Decisions 1–9 in the plan were followed. Those that affect the user most are:

- The Tailscale port (47801) and the Cloudflare port (47802) are separate. Requiring a JWT on a single port would block Tailscale access. Not requiring it would let the Cloudflare path skip Access.
- Only token (remotely managed) tunnels are supported.
- The Windows remote window does not support Cloudflare addresses yet. The Access sign-in page is on another origin (`*.cloudflareaccess.com`), and the remote window blocks navigation to other origins. On Windows, use the Tailscale address.

## Left out

| Item | Reason |
| --- | --- |
| Creating the tunnel and Access application automatically (Cloudflare API) | It would need an API token for the user's account. For now, values created in the dashboard are pasted in |
| Cloudflare sign-in in the Windows remote window | See the decision above |
| Check with a real Cloudflare account | Creating a tunnel in the user's account is visible to the outside |

## Tests

| Test | Result |
| --- | --- |
| `pnpm check` | Passed (protocol 30, orca-client 67, server 165, web 209, desktop 15) |
| Access JWT (7) | Valid token, aud as a string, malformed tokens, wrong iss and aud, expiry and nbf, alg none, HS256, tampered signature and other keys, caching and refetch limit, certs failure |
| cloudflared runner (6, fake executable) | Token only through the environment variable, ok when `/ready` is 200, restart when it ends, SIGTERM to the old process then the new token when the token changes, stop, missing when not found, last stderr line |
| Server (6) | 400 when turning on with missing fields, no token in responses, turning on and off starts and stops the port and cloudflared, HTTP and WS 403 without a JWT, only registration with a JWT alone, WS 403 for other origins, still open after a restart, restart when the token changes |
| Screen (2) | Saving, clearing the token and "Saved", turning on → address, status and adding a phone, server error text |
| Real `cloudflared` 2026.7.3 | Started with the same arguments and `TUNNEL_TOKEN`, it reads the token and ends with "Provided Tunnel token is not valid." (a malformed token, checked without an account) |

## Fixed after measuring

- The real `cloudflared` writes a token error as a single line without an `ERR` mark, so picking out only error lines showed no reason. The last stderr line is now shown.
- The fake cloudflared installed its SIGTERM handler late, so it died without a record if the signal came first. This made the test fail now and then. The handler is now installed at the very start.

## Final review changes

The review found no path that skips Access entirely. It reported 1 blocking defect (Critical) and 5 important ones (Important), all fixed after writing a test first.

| Finding | Action |
| --- | --- |
| If the JWT header is `null`, the verifier throws, and during a WS upgrade the server could die from an unhandled rejection | Fixed. Anything that is not an object is rejected, and any exception during verification becomes a rejection. The upgrade handler catches failures too (HTTP and WS 403 tests) |
| The screen does not read the status again and stays at "Connecting" | Fixed. It reads again every 2 seconds while connecting or in error |
| If the port cannot be opened, a 500 text comes back and the screen shows the wrong error | Fixed. The on state is saved, and the status is returned as JSON with `error` and the reason (EADDRINUSE and so on). It tries again after a restart |
| Overlapping on and off requests can leave the port and tunnel alive while turned off | Fixed. Turning on, turning off, reopening and shutdown now run in one queue. The overlapping request test also passed before the fix (timing dependent), so it is kept to prevent a regression |
| If krill ends abnormally, cloudflared is left as an orphan | Fixed. A pid file is kept in the data folder, and the next start sends SIGTERM only after confirming that the command of that pid is `cloudflared … tunnel` (with a test that other processes are not touched) |
| Filling in the four fields and turning it on without saving gives 400 | Fixed. Turning on also sends the unsaved input |

### Minor items deferred

- If running cloudflared itself fails (ENOENT, EACCES), it is not restarted and the `/ready` check keeps running.
- A `freePort()` failure becomes an unhandled rejection.
- If another process takes the metrics port after it is chosen and before cloudflared binds it, the status stays at `starting`.
- A team name ending with `/` gives 400, and the validation error text does not say which field is wrong.
- The dialog fetches three requests together, so if the Cloudflare status fails, the Tailscale section looks empty too.
- Shutdown can be delayed by up to 5 seconds because of the cloudflared grace period.
- There are no tests for removing a device on the WS of the Cloudflare port, or for changing the team or AUD while it is on (the code handles both).
- The tunnel token is stored in plain text in SQLite in the data folder (the same way as the VAPID private key).

### Decisions

- Installing the PWA through the Cloudflare path: if the manifest request carries no cookie, Access may redirect it to sign-in. This could not be confirmed without a real account. It will be looked at in the next real-use check.
- If the user mistakenly points the tunnel service at the Tailscale port (47801), the JWT check on the server is skipped (Access in front still applies). The screen telling the user to use 47802 is considered enough.

### Follow-up (the deferred minor items)

The following five were fixed. For each, a failing test was written first.

- A failure to run (ENOENT, EACCES) is handled like an exit: the check timer stops and it is restarted.
- A `launch` failure is recorded as an error in the status instead of leaving an unhandled rejection.
- A team name entered as an address ending with `/` is reduced to the name.
- A validation failure response names the wrong field (`field`).
- The dialog fetches the Cloudflare status separately, so the Tailscale section and the device list still appear if that request fails.

The following five remain.

- Another process taking the metrics port first after it is chosen
- Shutdown delayed by up to 5 seconds
- Two missing tests (added later: removing a device on the WS of the Cloudflare port, changing the team or AUD while on)
- The token stored in plain text
- The check with a real account (the user postponed it to the next real-use feedback)

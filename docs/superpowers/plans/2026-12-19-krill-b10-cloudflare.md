# B10 Cloudflare exposure implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Let phones that cannot use Tailscale reach krill through the user's domain (Cloudflare Tunnel + Cloudflare Access).

**Architecture:** The krill server opens a separate external port only for Cloudflare (127.0.0.1:47802). It starts `cloudflared` with the tunnel token given by the user. On this port, every request and WebSocket upgrade first has its Access JWT verified, and then, as before, a device cookie is required. On screen, a Cloudflare section is added to the phone access dialog in settings.

**Tech Stack:** node:crypto (RS256 JWK verification), node:child_process, Hono, React.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` section 6.2 ("When opened through Cloudflare, Cloudflare Access goes in front of Cloudflare Tunnel", "External exposure is turned on and off in settings").

## Global Constraints

- External exposure is turned on and off in settings. When off, the Cloudflare port is not opened and `cloudflared` is not started.
- The tunnel token is not exposed in logs, screens or responses (only whether it is saved is reported). The AUD tag is not a secret (it is in every JWT), so it is shown on screen.
- Device registration (code pairing) and the device cookie are the same as on the Tailscale path.

## Calls (made without asking the user)

1. The Cloudflare port is separate from the Tailscale port (default 47802). Reason: the Tailscale path has no Access JWT, so requiring a JWT on the same port would block Tailscale, and not requiring it would let the Cloudflare path skip Access. If wrong: one more port is used.
2. Only remotely managed tunnels (token method) are accepted. The user sets the service of the public hostname to `http://localhost:47802` in the dashboard. The screen shows this value. If wrong: users of the local config file method have to create a new token.
3. The token is passed in the `TUNNEL_TOKEN` environment variable (not visible in the process list, per the Cloudflare documentation). Connection state is judged by whether `/ready` at `--metrics 127.0.0.1:<free port>` returns 200.
4. Access JWT verification: only the `Cf-Access-Jwt-Assertion` header is looked at (the cookie is not guaranteed by the documentation). Only RS256 is accepted. `iss` must be exactly `https://<team>.cloudflareaccess.com`, `aud` must contain the configured AUD, and `exp` and `nbf` are checked with a tolerance of 60 seconds. Keys are fetched only from the certs address of the configured team. They are cached for 10 minutes, and when an unknown `kid` arrives they are fetched again, at most once per minute.
5. Turning on Cloudflare is separate from turning on Tailscale. Turning it on needs all four of hostname, team name, AUD and tunnel token.
6. If `cloudflared` goes down, it is restarted starting at 5 seconds and doubling, up to 60 second intervals. If `cloudflared` is missing, the state shows `missing` and the port still opens.
7. The registration code address (QR) uses the Tailscale address first, and the Cloudflare address if there is none.
8. The Windows remote window does not support Cloudflare addresses in this bundle. Access sign-in navigates to another origin (`*.cloudflareaccess.com`), and the remote window blocks that navigation. Use the Tailscale address.
9. No check with a real Cloudflare account. Creating a tunnel in the user's account is externally visible work. Tests use a fake `cloudflared` (a node script) and self-signed JWTs.

## Review Focus

- Tokens signed with the iss of another team name, `alg: none` or HS256 tokens, tokens with a different aud and expired tokens must all give 403.
- WebSocket upgrades without a JWT must give 403 too (it is easy to block only HTTP and miss WS).
- Even after passing Access, without a device cookie the API gives 401 and only registration (`/api/v1/pair`) works.
- When the token is changed or turned off, `cloudflared` must restart with the new token or go down, leaving no orphan process.
- The tunnel token must not appear in state responses or logs.

## Tasks

### Task 1: Access JWT verifier
- Create: `packages/server/src/access-jwt.ts`, Test: `packages/server/test/access-jwt.test.ts`
- `createAccessVerifier({ team, aud, fetch, now? }) → { verify(jwt: string | undefined): Promise<boolean> }`
- Tests: a valid token passes; a different iss or aud, expired, nbf in the future, alg none/HS256, a tampered signature and an unknown kid are refused; certs cache (one fetch for two verifications); refetching for an unknown kid limited to once per minute.

### Task 2: cloudflared runner
- Create: `packages/server/src/cloudflared.ts`, Test: `packages/server/test/cloudflared.test.ts` (fake executable)
- `createCloudflared({ bin: string | null, log, spawn?, backoff? }) → { start(token): void; stop(): Promise<void>; state(): 'off'|'missing'|'starting'|'ok'|'error'; error?: string }`
- Tests: the token is passed only as an environment variable and not in arguments, ok when `/ready` gives 200, restarts after it exits, stop ends the process, no bin → missing.

### Task 3: Cloudflare port and settings API
- Create: `packages/protocol/src/cloudflare.ts`, `packages/server/src/cloudflare.ts`; Modify: `external.ts` (sharing listener creation, code address), `index.ts`; Test: `packages/server/test/cloudflare.test.ts`
- `GET/PATCH /api/v1/remote/cloudflare` (local window only). State `{ enabled, hostname?, team?, aud?, tokenSet, state, error?, url?, port? }`.
- Tests: turning on with missing fields gives 400, turning on opens the port and starts cloudflared, HTTP and WS without a JWT give 403, with a JWT but no cookie 401 and registration works, no token in responses, turning off closes the port.

### Task 4: settings screen
- Modify: `apps/web/src/chrome/RemoteDialog.tsx`, `api/client.ts`, `api/mock.ts`, `test/fake-client.ts`, i18n; Test: `apps/web/test/remote-dialog.test.tsx`
- Cloudflare section: turn on, hostname, team name, AUD, tunnel token (password input, "Saved" if stored), state, service address guidance. If Cloudflare is on, "Add phone" works.

### Task 5: check document
- `docs/analysis/22-b10-cloudflare.md`, README line.

# B10 check procedure with a real Cloudflare account

Following the [implementation record in document 22](22-b10-cloudflare.md), this gives the results of checking the installed app and public address with a real account, and a procedure to follow when doing it again.

## Results this time (2026-12-20)

- Cloudflare was turned on in the installed krill with a newly made tunnel, DNS record and Access app. The screen showed "Tunnel connected" and the public address, and the cloudflared metric `/ready` showed 4 connections. Existing resources were not touched.
- A request to the public address without signing in went with a 302 to the sign-in at `<team>.cloudflareaccess.com`. Sending to 47802 without a JWT or with a fake `Cf-Access-Jwt-Assertion` gave 403.
- After signing in with a one-time code for the allowed email, a browser without a device cookie (phone size 390×844) could open only the "Add this phone" screen. Entering the add-phone code from the desktop opened the mobile screen with real data. The `/api/v1/ws` WebSocket on the same origin opened too.
- The same steps were checked on an Android emulator (API 36, Chrome). After the Access sign-in the registration screen opened, and after registering, the Teams and Spaces screens showed real orca data. After removal, reopening returned to the registration screen. The emulator keyboard autocorrected the code typed with `adb shell input text`. Enter the code one character at a time with `input keyevent KEYCODE_<character>`.
- After the test device was removed on the desktop, `GET /api/v1/remote/cloudflare` in the same browser gave 401 and the WebSocket was refused.
- In the installed app (the build before this fix), the manifest request was redirected to the Access sign-in and caused a CORS error. In a new build with the `crossorigin="use-credentials"` fix ([MDN](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest#deploying_a_manifest)), `/manifest.webmanifest` requested by the browser itself gave 200 with the name krill. The console kept only the 401 of `/api/v1/whoami` for an unregistered device.
- Cloudflare MCP (`codex mcp login cloudflare`) ended after approval with "This sign-in has already finished" and could not be used. The procedure below therefore calls the API directly, without MCP.
- During the check it was found that when the orphan cleanup test in `packages/server/test/cloudflared.test.ts` fails or is interrupted, a fake cloudflared is left running (4 were left). The test now ends the fake orphan in `finally`.

## Credentials used

| Purpose | Credential | Kept in |
| --- | --- | --- |
| Creating and configuring the tunnel, DNS records | The API token inside `~/.cloudflared/cert.pem`, created by `cloudflared tunnel login` | File (already exists) |
| Access app and policy | An API token made in the dashboard (permissions: Access: Apps and Policies Edit, Access: Organizations Read, Cloudflare Tunnel Edit, with an expiry) | macOS keychain |

The cert.pem token gets `auth.forbidden` from the Access API. To make an Access service token, the dashboard token also needs Access: Service Tokens Edit. It was not included this time, and the check used a person signing in.

Do not leave token values in conversations, logs or file output. Read them only into shell variables.

```sh
# The ARGO TUNNEL TOKEN block in cert.pem is base64 JSON holding apiToken, accountID and zoneID.
CF_CERT=$(sed -n '/BEGIN ARGO TUNNEL TOKEN/,/END ARGO TUNNEL TOKEN/p' ~/.cloudflared/cert.pem | sed '1d;$d' | tr -d '\n' | base64 -d)
TUN=$(printf %s "$CF_CERT" | python3 -c 'import json,sys;print(json.load(sys.stdin)["apiToken"])')
A=$(printf %s "$CF_CERT" | python3 -c 'import json,sys;print(json.load(sys.stdin)["accountID"])')
Z=$(printf %s "$CF_CERT" | python3 -c 'import json,sys;print(json.load(sys.stdin)["zoneID"])')
# Put the dashboard token in the keychain once (it prompts if nothing follows -w).
security add-generic-password -a krill -s krill-cloudflare-setup-token -w
ACC=$(security find-generic-password -a krill -s krill-cloudflare-setup-token -w)
API=https://api.cloudflare.com/client/v4
```

First check that both tokens are alive. For the dashboard token, see whether `GET $API/user/tokens/verify` succeeds; for the cert.pem token, `GET $API/zones/$Z`.

## Checking for conflicts (read only)

The new names are tunnel `krill-remote`, host `<hostname>` (for example `krill-remote.<zone>`) and Access app `krill-remote`. Before creating them, check these lists for the same name, host or wildcard. Print only counts and whether there is a match.

- `GET $API/accounts/$A/cfd_tunnel?is_deleted=false&name=krill-remote` (cert.pem token)
- `GET $API/zones/$Z/dns_records?name=<hostname>` (cert.pem token)
- `GET $API/accounts/$A/access/apps` (dashboard token), the `domain` and `self_hosted_domains` of each app
- In `GET $API/accounts/$A/access/organizations` (dashboard token), the first part of `auth_domain` is the team name to enter in krill.

If there is a conflict, do not change existing resources; choose another name. The app creation screen in the dashboard has returned `application_already_exists` even when the app was not in the list. In that case, create it with the API below.

## Order of creation

1. Tunnel (cert.pem token). Receive the returned token only into a file with umask 077.

   ```sh
   curl -s -X POST -H "Authorization: Bearer $TUN" -H 'Content-Type: application/json' \
     "$API/accounts/$A/cfd_tunnel" -d '{"name":"krill-remote","config_src":"cloudflare"}'
   ```

   `result.id` in the response is `<tunnel-id>`, and `result.token` is the tunnel token.

2. Tunnel configuration (cert.pem token). Send it only to the new tunnel.

   ```sh
   curl -s -X PUT -H "Authorization: Bearer $TUN" -H 'Content-Type: application/json' \
     "$API/accounts/$A/cfd_tunnel/<tunnel-id>/configurations" \
     -d '{"config":{"ingress":[{"hostname":"<hostname>","service":"http://localhost:47802"},{"service":"http_status:404"}]}}'
   ```

3. DNS (cert.pem token): `POST $API/zones/$Z/dns_records` with `{"type":"CNAME","name":"<hostname>","content":"<tunnel-id>.cfargotunnel.com","proxied":true,"comment":"krill remote access"}`.

4. Access policy and app (dashboard token). If there is already a reusable policy that allows only your own email, use its id. If not, create one with `POST $API/accounts/$A/access/policies` and `{"name":"krill-owner","decision":"allow","include":[{"email":{"email":"<email>"}}]}`. Then create the app.

   ```sh
   curl -s -X POST -H "Authorization: Bearer $ACC" -H 'Content-Type: application/json' \
     "$API/accounts/$A/access/apps" \
     -d '{"name":"krill-remote","type":"self_hosted","domain":"<hostname>","session_duration":"720h","policies":[{"id":"<policy-id>","precedence":1}]}'
   ```

   `result.aud` in the response is the AUD tag to enter in krill, and `result.id` is `<app-id>`.

5. Check that the public address goes to the Access sign-in. `curl -s -o /dev/null -w '%{http_code} %{redirect_url}' https://<hostname>/` must give 302 with an address starting with `https://<team>.cloudflareaccess.com/cdn-cgi/access/login/<hostname>`. Do not turn it on in krill before this check.

## Entering it in krill

In the installed app, go to Settings → Daemons · remote → Show pairing QR → the CLOUDFLARE section, enter the public hostname, team name, AUD tag and tunnel token, save, and turn on "Allow phones over Cloudflare". When entering them with orca computer, send the token with `set-value --value-stdin < <token file>`. Confirm the save by reading only the keys from the app DB.

```sh
sqlite3 -readonly "$HOME/Library/Application Support/krill/krill.db" \
  "select key, case when key like '%token%' then length(value) else value end from settings where key like 'cloudflare%'"
```

The screen must show "Tunnel connected", and `lsof -nP -iTCP:47802 -sTCP:LISTEN` must show krill. The CLI token cannot call `/api/v1/remote/cloudflare` (401).

## Verification

1. `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:47802/` gives 403. It also gives 403 with a fake `Cf-Access-Jwt-Assertion: a.b.c`.
2. Open the public address in a clean browser (Playwright MCP, phone size) and enter the code received at the allowed email. The "Add this phone" screen must appear.
3. Register with the one-time code from adding a phone on the desktop and a test name. The mobile screen must open and `new WebSocket('wss://<hostname>/api/v1/ws')` must be open.
4. Remove the test device on the desktop. API requests from the same browser must give 401 and the WebSocket must be refused. Check that the test device is not left in the `devices` table.
5. In a new build, check that `/manifest.webmanifest` gives 200 without going through sign-in and that the console has no manifest CORS error.

Record only status codes and verdicts. Do not keep Location, cookies, codes, tokens, emails or screenshots. Delete the temporary token file when the check is done.

## Undoing it

Keep the resources that stay in use. Only when undoing it, compare the IDs you created once more and delete in this order.

1. Turn off Cloudflare in krill and check that 47802 is closed.
2. `DELETE $API/zones/$Z/dns_records/<record-id>` (cert.pem token)
3. `DELETE $API/accounts/$A/cfd_tunnel/<tunnel-id>` (cert.pem token)
4. `DELETE $API/accounts/$A/access/apps/<app-id>` (dashboard token). If the policy was newly made this time, also `DELETE $API/accounts/$A/access/policies/<policy-id>`. Do not delete a reusable policy that other apps use.
5. Delete the dashboard API token in the dashboard and run `security delete-generic-password -a krill -s krill-cloudflare-setup-token`.
6. Query each list again to check that nothing remains. Leave existing resources and other settings in `~/.cloudflared` as they are.

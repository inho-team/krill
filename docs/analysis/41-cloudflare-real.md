# B10 Cloudflare 실계정 확인 절차

[22번 구현 기록](22-b10-cloudflare.md)에 이어 설치된 앱과 공개 주소를 실제 계정에서 확인한 결과와, 다시 할 때 그대로 따라 할 절차를 적는다.

## 이번 결과(2026-12-20)

- 새로 만든 터널·DNS·Access 앱으로 설치된 krill에 Cloudflare를 켰다. 화면에 "터널 연결됨"과 공개 주소가 떴고, cloudflared 메트릭 `/ready`는 연결 4개를 보였다. 기존 자원은 건드리지 않았다.
- 로그인하지 않은 공개 주소 요청은 302로 `<team>.cloudflareaccess.com`의 로그인으로 갔다. 47802에 JWT 없이 보내거나 가짜 `Cf-Access-Jwt-Assertion`을 붙이면 403이었다.
- 허용한 이메일의 일회용 코드로 로그인하자, 기기 쿠키가 없는 브라우저(폰 크기 390×844)에는 "이 폰 등록" 화면만 열렸다. 데스크톱의 폰 추가 코드를 넣자 모바일 화면이 실데이터로 열렸다. 같은 출처의 `/api/v1/ws` WebSocket도 열렸다.
- Android 에뮬레이터(API 36, Chrome)에서도 같은 순서로 확인했다. Access 로그인 뒤 등록 화면이 열렸고, 등록하자 팀·스페이스 화면에 실제 orca 데이터가 보였다. 해제한 뒤 다시 열면 등록 화면으로 돌아갔다. 에뮬레이터 키보드는 `adb shell input text`로 넣은 코드를 자동 고침으로 바꿨다. 코드는 `input keyevent KEYCODE_<문자>`로 한 글자씩 넣는다.
- 데스크톱에서 시험 기기를 해제하자 같은 브라우저의 `GET /api/v1/remote/cloudflare`는 401, WebSocket은 거절됐다.
- 설치된 앱(이 수정 전 빌드)에서는 manifest 요청이 Access 로그인으로 리디렉션돼 CORS 오류가 났다. `crossorigin="use-credentials"` 수정([MDN](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest#deploying_a_manifest))이 든 새 설치본에서는 브라우저가 직접 요청한 `/manifest.webmanifest`가 200이고 name이 krill이었다. 콘솔에는 미등록 기기의 `/api/v1/whoami` 401만 남았다.
- Cloudflare MCP(`codex mcp login cloudflare`)는 승인 뒤 "This sign-in has already finished"로 끝나 쓰지 못했다. 그래서 아래 절차는 MCP 없이 API를 직접 부른다.
- 확인 중 `packages/server/test/cloudflared.test.ts`의 고아 정리 시험이 실패·중단되면 가짜 cloudflared가 남는 것을 찾았다(4개 남아 있었다). 시험이 `finally`에서 가짜 고아를 끝내도록 고쳤다.

## 쓰는 자격 증명

| 용도 | 자격 증명 | 보관 |
| --- | --- | --- |
| 터널 만들기·설정, DNS 레코드 | `cloudflared tunnel login`이 만든 `~/.cloudflared/cert.pem` 안의 API 토큰 | 파일(이미 있음) |
| Access 앱·정책 | 대시보드에서 만든 API 토큰(권한: Access: Apps and Policies Edit, Access: Organizations Read, Cloudflare Tunnel Edit, 만료 지정) | macOS 키체인 |

cert.pem 토큰은 Access API에 `auth.forbidden`을 돌려준다. Access 서비스 토큰을 만들려면 대시보드 토큰에 Access: Service Tokens Edit이 더 있어야 한다. 이번에는 넣지 않았고 사람 로그인으로 확인했다.

토큰 값은 대화·로그·파일 출력에 남기지 않는다. 셸 변수로만 읽는다.

```sh
# cert.pem의 ARGO TUNNEL TOKEN 블록은 base64 JSON이고 apiToken·accountID·zoneID를 담는다.
CF_CERT=$(sed -n '/BEGIN ARGO TUNNEL TOKEN/,/END ARGO TUNNEL TOKEN/p' ~/.cloudflared/cert.pem | sed '1d;$d' | tr -d '\n' | base64 -d)
TUN=$(printf %s "$CF_CERT" | python3 -c 'import json,sys;print(json.load(sys.stdin)["apiToken"])')
A=$(printf %s "$CF_CERT" | python3 -c 'import json,sys;print(json.load(sys.stdin)["accountID"])')
Z=$(printf %s "$CF_CERT" | python3 -c 'import json,sys;print(json.load(sys.stdin)["zoneID"])')
# 대시보드 토큰은 한 번 키체인에 넣는다(-w 뒤를 비우면 묻는다).
security add-generic-password -a krill -s krill-cloudflare-setup-token -w
ACC=$(security find-generic-password -a krill -s krill-cloudflare-setup-token -w)
API=https://api.cloudflare.com/client/v4
```

두 토큰이 살아 있는지 먼저 본다. 대시보드 토큰은 `GET $API/user/tokens/verify`, cert.pem 토큰은 `GET $API/zones/$Z`가 success인지로 본다.

## 겹침 확인(읽기만)

새 이름은 터널 `krill-remote`, 호스트 `<hostname>`(예: `krill-remote.<zone>`), Access 앱 `krill-remote`로 둔다. 만들기 전에 다음 목록에서 같은 이름·호스트·와일드카드가 없는지 본다. 출력은 개수와 일치 여부만 남긴다.

- `GET $API/accounts/$A/cfd_tunnel?is_deleted=false&name=krill-remote` (cert.pem 토큰)
- `GET $API/zones/$Z/dns_records?name=<hostname>` (cert.pem 토큰)
- `GET $API/accounts/$A/access/apps` (대시보드 토큰), 각 앱의 `domain`과 `self_hosted_domains`
- `GET $API/accounts/$A/access/organizations` (대시보드 토큰)에서 `auth_domain`의 앞부분이 krill에 넣을 팀 이름이다.

겹치면 기존 자원을 고치지 않고 다른 이름을 고른다. 대시보드의 앱 만들기 화면은 목록에 없어도 `application_already_exists`를 낸 적이 있다. 그때는 아래 API로 만든다.

## 만드는 순서

1. 터널(cert.pem 토큰). 반환된 토큰은 umask 077 파일로만 받는다.

   ```sh
   curl -s -X POST -H "Authorization: Bearer $TUN" -H 'Content-Type: application/json' \
     "$API/accounts/$A/cfd_tunnel" -d '{"name":"krill-remote","config_src":"cloudflare"}'
   ```

   응답의 `result.id`가 `<tunnel-id>`, `result.token`이 터널 토큰이다.

2. 터널 설정(cert.pem 토큰). 새 터널에만 보낸다.

   ```sh
   curl -s -X PUT -H "Authorization: Bearer $TUN" -H 'Content-Type: application/json' \
     "$API/accounts/$A/cfd_tunnel/<tunnel-id>/configurations" \
     -d '{"config":{"ingress":[{"hostname":"<hostname>","service":"http://localhost:47802"},{"service":"http_status:404"}]}}'
   ```

3. DNS(cert.pem 토큰): `POST $API/zones/$Z/dns_records`에 `{"type":"CNAME","name":"<hostname>","content":"<tunnel-id>.cfargotunnel.com","proxied":true,"comment":"krill remote access"}`.

4. Access 정책과 앱(대시보드 토큰). 본인 이메일 하나만 허용하는 재사용 정책이 이미 있으면 그 id를 쓴다. 없으면 `POST $API/accounts/$A/access/policies`에 `{"name":"krill-owner","decision":"allow","include":[{"email":{"email":"<email>"}}]}`로 만든다. 이어 앱을 만든다.

   ```sh
   curl -s -X POST -H "Authorization: Bearer $ACC" -H 'Content-Type: application/json' \
     "$API/accounts/$A/access/apps" \
     -d '{"name":"krill-remote","type":"self_hosted","domain":"<hostname>","session_duration":"720h","policies":[{"id":"<policy-id>","precedence":1}]}'
   ```

   응답의 `result.aud`가 krill에 넣을 AUD 태그, `result.id`가 `<app-id>`다.

5. 공개 주소가 Access 로그인으로 가는지 본다. `curl -s -o /dev/null -w '%{http_code} %{redirect_url}' https://<hostname>/`가 302이고 주소가 `https://<team>.cloudflareaccess.com/cdn-cgi/access/login/<hostname>`로 시작해야 한다. 이 확인 전에는 krill을 켜지 않는다.

## krill에 넣기

설치된 앱의 설정 → 데몬 · 원격 → 페어링 QR 보기 → CLOUDFLARE 칸에 공개 호스트 이름, 팀 이름, AUD 태그, 터널 토큰을 넣고 저장한 뒤 "Cloudflare로 폰 접속 허용"을 켠다. orca computer로 넣을 때 토큰은 `set-value --value-stdin < <토큰 파일>`로 보낸다. 저장은 앱 DB에서 키만 읽어 확인한다.

```sh
sqlite3 -readonly "$HOME/Library/Application Support/krill/krill.db" \
  "select key, case when key like '%token%' then length(value) else value end from settings where key like 'cloudflare%'"
```

화면이 "터널 연결됨"이 되고 `lsof -nP -iTCP:47802 -sTCP:LISTEN`에 krill이 보여야 한다. CLI 토큰으로는 `/api/v1/remote/cloudflare`를 부를 수 없다(401).

## 검증

1. `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:47802/`는 403. 가짜 `Cf-Access-Jwt-Assertion: a.b.c`를 붙여도 403.
2. 깨끗한 브라우저(Playwright MCP, 폰 크기)로 공개 주소를 열고 허용한 이메일로 받은 코드를 넣는다. "이 폰 등록" 화면이 나와야 한다.
3. 데스크톱의 폰 추가에서 받은 일회용 코드와 시험용 이름을 넣어 등록한다. 모바일 화면이 열리고 `new WebSocket('wss://<hostname>/api/v1/ws')`가 open이어야 한다.
4. 데스크톱에서 시험 기기를 해제한다. 같은 브라우저의 API 요청은 401, WebSocket은 거절이어야 한다. `devices` 표에 시험 기기가 남지 않았는지 본다.
5. 새 빌드에서는 `/manifest.webmanifest`가 로그인 경유 없이 200인지, 콘솔에 manifest CORS 오류가 없는지 본다.

기록에는 상태 코드와 판정만 남긴다. Location, 쿠키, 코드, 토큰, 이메일, 화면 캡처는 남기지 않는다. 확인이 끝나면 임시 토큰 파일을 지운다.

## 철회

계속 쓸 자원은 남긴다. 철회할 때만 만든 ID를 다시 대조하고 이 순서로 지운다.

1. krill에서 Cloudflare를 끄고 47802가 닫혔는지 본다.
2. `DELETE $API/zones/$Z/dns_records/<record-id>` (cert.pem 토큰)
3. `DELETE $API/accounts/$A/cfd_tunnel/<tunnel-id>` (cert.pem 토큰)
4. `DELETE $API/accounts/$A/access/apps/<app-id>` (대시보드 토큰). 이번에 새로 만든 정책이면 `DELETE $API/accounts/$A/access/policies/<policy-id>`도 한다. 다른 앱이 쓰는 재사용 정책은 지우지 않는다.
5. 대시보드 API 토큰을 대시보드에서 지우고 `security delete-generic-password -a krill -s krill-cloudflare-setup-token`.
6. 각 목록을 다시 조회해 남은 것이 없는지 본다. 기존 자원과 `~/.cloudflared`의 다른 설정은 그대로 둔다.

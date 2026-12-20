# B10 Cloudflare 실계정 확인 절차

[22번 구현 기록](22-b10-cloudflare.md)에 이어 설치된 앱과 공개 주소를 확인한다.

## 이번 결과

- `cloudflared --version`은 2026.7.3이었다. 설치된 앱의 설정 테이블에서 `cloudflare`와 `cloudflare.token` 키를 읽기 전용으로 세어 보니 0건이었다. 47802에는 연결되지 않았다. 이는 JWT 거절을 확인한 결과가 아니다.
- `codex mcp list`에서 cloudflare는 enabled, Not logged in이었다. `codex mcp login cloudflare`로 브라우저 인증을 시작했지만 승인을 확인하지 못했다. 이 세션에는 MCP 도구도 노출되지 않았다. 계정과 존을 조회하지 못했고 자원을 생성하거나 앱 설정을 바꾸지 않았다. 아래 실계정 검증은 모두 남아 있다.
- [MDN의 manifest 배포 안내](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest#deploying_a_manifest)에 따라 같은 출처에서도 인증 쿠키를 보내도록 manifest 링크에 `crossorigin="use-credentials"`를 추가했다. `pnpm --dir apps/web exec vitest run test/pwa-manifest.test.ts`에서 변경 전 한 건이 실패하고 변경 후 두 건이 통과했다. 설치된 앱에 이 변경을 반영하려면 새 빌드가 필요하다.

## MCP 연결과 대상 확인

1. `codex mcp list`로 cloudflare의 주소가 `https://mcp.cloudflare.com/mcp`인지 확인한다. 미인증이면 `codex mcp login cloudflare`를 실행하고 사용자가 브라우저에서 승인한다. 도구가 보이지 않으면 인증 후 MCP를 연결한 새 세션에서 재개한다.
2. [Cloudflare MCP](https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/)의 `search`로 경로와 요청 스키마를 먼저 찾는다. 예를 들어 `async () => Object.keys(spec.paths).filter(p => p.includes('cfd_tunnel'))`을 쓴다. 실제 요청은 `execute`에서 `cloudflare.request`로 보낸다. 응답 원문을 반환하지 않는다.
3. `GET /user`, `GET /accounts`, `GET /zones`로 본인 이메일과 소유 계정, 활성 존을 대조한다. 여러 계정이면 `execute`의 `account_id`를 지정한다. 후보가 여러 개면 사용자가 선택한다. 다음 예처럼 출력은 개수와 판정만 남긴다.

```js
async () => {
  const r = await cloudflare.request({ method: 'GET', path: '/accounts' })
  return { ok: r.success, count: r.result_info?.total_count }
}
```

이하 A는 `/accounts/<account-id>`, Z는 `/zones/<zone-id>`이다. `GET A/access/organizations`에서 auth_domain의 팀 이름을 확인한다. 조직이 없거나 결제가 필요하면 멈춘다. `GET A/cfd_tunnel`, `GET Z/dns_records`, `GET A/access/apps`, `GET A/access/service_tokens`의 모든 페이지에서 이름과 대상 호스트가 겹치는지 살핀다. 와일드카드도 확인한다. 이전 실행의 전용 자원이 모두 일치하면 검증만 반복한다. 충돌이나 부분 생성이 있으면 기존 자원을 수정하지 않고 새 이름과 빈 호스트를 선택한다.

## 새 경로를 여는 순서

1. `POST A/access/apps`로 전체 `<hostname>`을 보호하는 self_hosted 앱 `krill-web`을 만든다. `POST A/access/apps/<app-id>/policies`로 `krill-owner`를 만든다. decision은 allow이고 include에는 본인 이메일 하나만 넣는다. 로그인 수단이 실제로 사용 가능한지 확인한다. 앱과 정책을 다시 읽어 domain, aud, 허용 대상을 대조한다.
2. 자동 확인이 필요할 때만 `POST A/access/service_tokens`로 `krill-check`를 만들고 별도 정책 `krill-service`에 decision을 non_identity로, include를 해당 service_token의 token_id 하나로 둔다. 비밀값을 안전하게 받을 수 없다면 생성을 생략하고 사람 로그인을 쓴다. 이메일 정책에 우회 규칙을 추가하지 않는다.
3. `POST A/cfd_tunnel`에 `{"name":"krill-tunnel","config_src":"cloudflare"}`를 보낸다. 반환된 토큰은 출력하지 않는다. 새 터널에만 `PUT A/cfd_tunnel/<tunnel-id>/configurations`로 다음 본문을 보낸다.

```json
{
  "config": {
    "ingress": [
      { "hostname": "<hostname>", "service": "http://localhost:47802" },
      { "service": "http_status:404" }
    ]
  }
}
```

4. `POST Z/dns_records`로 name이 `<hostname>`, content가 `<tunnel-id>.cfargotunnel.com`, proxied가 true인 CNAME을 만든다. 로그인하지 않은 요청이 Access 로그인으로 가는지 먼저 확인한다.
5. `GET A/cfd_tunnel/<tunnel-id>/token`의 값을 대화나 로그로 반환하지 않는다. 안전한 전달 수단이 없으면 사용자가 대시보드에서 직접 복사한다. 설치된 krill의 설정 → 폰 접속 → Cloudflare에 호스트, 팀, AUD, 터널 토큰을 입력하고 켠다. 화면의 `PATCH /api/v1/remote/cloudflare`와 이후 GET에서 enabled와 tokenSet이 true이고 state가 ok인지 확인한다. CLI 토큰으로는 화면 API를 호출할 수 없다. 47801은 Tailscale용이다.

## 검증과 복구

- `curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:47802/`는 403이어야 한다. 공개 주소는 비공개 브라우저 창에서 열고 Access 로그인으로 리디렉션되는지 확인한다. Location과 쿠키는 기록하지 않는다.
- 허용한 이메일로 로그인한다. 서비스 방식이면 격리된 클라이언트에서 해당 호스트에만 CF-Access-Client-Id와 CF-Access-Client-Secret 헤더를 보낸다. 기기 쿠키 없이 등록 화면이 열리고 `GET /api/v1/whoami`는 401이어야 한다.
- 에뮬레이터나 시뮬레이터에서 공개 주소로 로그인하고 데스크톱의 폰 추가에서 받은 일회용 코드를 직접 입력한다. 등록 후 whoami가 200인지 확인한다. 시험용 워크트리에서만 새 터미널을 열고 WebSocket 101과 `printf 'krill-ok\\n'`의 출력을 확인한다. 시험 기기는 확인 후 해제한다.
- 캐시를 끄고 새로고침한 뒤 브라우저가 직접 요청한 `/manifest.webmanifest`가 로그인 경유 없이 200이고 JSON의 name이 krill인지 확인한다. 직접 주소를 열어 본 결과와 구분한다. 네트워크 기록과 화면 캡처를 저장하지 않는다.
- 계속 쓸 전용 자원은 남긴다. 철회할 때만 이번에 만든 ID와 대상을 다시 대조한다. 앱에서 Cloudflare를 끄고 47802가 닫힌 뒤 `DELETE Z/dns_records/<record-id>`, `DELETE A/cfd_tunnel/<tunnel-id>` 순으로 지운다. 이어 `DELETE A/access/apps/<app-id>/policies/<policy-id>`로 전용 정책을 각각 지우고 선택적으로 만든 `DELETE A/access/service_tokens/<token-id>`를 실행한 뒤 `DELETE A/access/apps/<app-id>`로 앱을 지운다. 각 목록을 다시 조회한다. 기존 자원과 로컬 cloudflared 설정은 그대로 둔다.

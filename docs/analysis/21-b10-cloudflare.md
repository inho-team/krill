# B10 Cloudflare 공개 점검

설계 6.2절 "Cloudflare로 열 때는 Cloudflare Tunnel 앞에 Cloudflare Access를 둔다"를 구현했다. 계획은 `docs/superpowers/plans/2026-12-19-krill-b10-cloudflare.md`.

## 만든 것

- **설정**: 헤더 ⚙ → 폰 접속 대화상자에 Cloudflare 칸이 생겼다. 칸은 켜기, 공개 호스트 이름, 팀 이름, AUD 태그, 터널 토큰으로 이뤄진다. 터널 토큰은 저장한 뒤 다시 보이지 않고 "저장됨"으로만 표시된다. 칸 아래에서 터널 서비스를 `http://localhost:47802`로 두라고 안내한다.
- **전용 포트**: Cloudflare를 켜면 `127.0.0.1:47802`를 따로 연다. 이 포트의 모든 요청과 WebSocket 업그레이드는 먼저 Access JWT(`Cf-Access-Jwt-Assertion`)를 검사하고, 그다음 Tailscale 경로와 같이 기기 쿠키를 요구한다. 그래서 Access를 통과해도 등록하지 않은 기기는 등록 화면만 쓸 수 있다.
- **JWT 검증**: 서명은 RS256만 받는다. 키는 설정한 팀의 `https://<팀>.cloudflareaccess.com/cdn-cgi/access/certs`에서만 받고 10분 캐시한다. 모르는 `kid`가 오면 1분에 한 번까지만 다시 받는다. `iss`는 정확히 같아야 하고, `aud`에 AUD 태그가 있어야 한다. `exp`·`nbf`는 60초 허용 오차로 확인한다.
- **cloudflared**: 저장한 터널 토큰으로 `cloudflared tunnel --no-autoupdate --metrics 127.0.0.1:<빈 포트> run`을 띄운다. 토큰은 `TUNNEL_TOKEN` 환경 변수로만 넘겨 프로세스 목록에 드러나지 않는다. 연결 상태는 `/ready`로 판단한다. 프로세스가 끝나면 5초에서 60초까지 간격을 늘리며 다시 띄우고, 마지막 stderr 줄을 오류로 보인다.
- **등록 코드**: Tailscale 주소가 없으면 QR·링크는 Cloudflare 주소를 쓴다. "폰 추가"는 둘 중 하나만 켜져 있어도 된다.

## 판단

계획 문서의 판단 1–9를 따랐다. 그중 사용자에게 영향이 큰 것은 다음과 같다.

- Tailscale 포트(47801)와 Cloudflare 포트(47802)를 나눴다. 한 포트에서 JWT를 요구하면 Tailscale 접속이 막힌다. 반대로 요구하지 않으면 Cloudflare 경로가 Access를 건너뛸 수 있다.
- 토큰 방식(원격 관리) 터널만 지원한다.
- Windows 원격 창은 Cloudflare 주소를 아직 지원하지 않는다. Access 로그인 화면이 다른 출처(`*.cloudflareaccess.com`)에 있는데, 원격 창은 다른 출처로 이동하는 것을 막기 때문이다. Windows에서는 Tailscale 주소를 쓴다.

## 넣지 않은 것

| 항목 | 이유 |
| --- | --- |
| 터널·Access 애플리케이션 자동 생성(Cloudflare API) | 사용자 계정 API 토큰을 받아야 한다. 이번에는 대시보드에서 만든 값을 붙여 넣는다 |
| Windows 원격 창의 Cloudflare 로그인 | 위 판단 |
| 실제 Cloudflare 계정 확인 | 사용자 계정에 터널을 만드는 일은 바깥에 드러난다 |

## 시험

| 시험 | 결과 |
| --- | --- |
| `pnpm check` | 통과(protocol 30, orca-client 67, server 165, web 209, desktop 15) |
| Access JWT(7) | 올바른 토큰, aud 문자열, 형식 오류, 다른 iss·aud, 만료·nbf, alg none·HS256·서명 변조·다른 키, 캐시·재조회 제한, certs 실패 |
| cloudflared 실행기(6, 가짜 실행 파일) | 토큰은 환경 변수로만, `/ready` 200이면 ok, 끝나면 다시 띄움, 토큰 바꾸면 앞 프로세스 SIGTERM 후 새 토큰, stop, 없으면 missing, 마지막 stderr 줄 |
| 서버(6) | 필드 모자라면 켜기 400, 응답에 토큰 없음, 켜기·끄기로 포트·cloudflared 올리고 내림, JWT 없으면 HTTP·WS 403, JWT만 있으면 등록만, 다른 출처 WS 403, 다시 시작하면 그대로 열림, 토큰 바꾸면 다시 띄움 |
| 화면(2) | 저장, 토큰 비움·"Saved", 켜기 → 주소·상태·폰 추가, 서버 오류 문구 |
| 실제 `cloudflared` 2026.7.3 | 같은 인자와 `TUNNEL_TOKEN`으로 띄우면 토큰을 읽고 "Provided Tunnel token is not valid."로 끝난다(형식이 틀린 토큰, 계정 없이 확인) |

## 실측으로 고친 것

- 실제 `cloudflared`가 토큰 오류를 `ERR` 표시 없이 한 줄로 쓴다. 그래서 오류 줄만 고르던 방식으로는 이유가 보이지 않았다. 지금은 마지막 stderr 줄을 보인다.
- 가짜 cloudflared가 SIGTERM 처리기를 늦게 달아, 처리기를 달기 전에 신호가 오면 기록 없이 죽었다. 이 때문에 시험이 가끔 실패했다. 처리기를 맨 앞에서 단다.

## 최종 리뷰 반영

리뷰는 Access를 통째로 건너뛰는 경로를 찾지 못했다. 막을 결함(Critical) 1건과 중요(Important) 5건을 냈고, 모두 시험을 먼저 쓰고 고쳤다.

| 지적 | 처리 |
| --- | --- |
| JWT 헤더가 `null`이면 검증기가 예외를 던지고, WS 업그레이드에서는 처리되지 않은 rejection으로 서버가 죽을 수 있다 | 고침. 객체가 아니면 거절하고 검증 전체의 예외를 거절로 바꿨다. 업그레이드 처리기도 실패를 잡는다(HTTP·WS 403 시험) |
| 화면이 상태를 다시 읽지 않아 "연결 중"에 머문다 | 고침. 연결 중·오류인 동안 2초마다 다시 읽는다 |
| 포트를 열지 못하면 500 텍스트가 오고 화면이 엉뚱한 오류를 보인다 | 고침. 켜짐은 저장하되 상태에 `error`와 이유(EADDRINUSE 등)를 담아 JSON으로 돌려준다. 다시 시작하면 다시 연다 |
| 켜기·끄기가 겹치면 꺼진 상태에서도 포트·터널이 살아 있을 수 있다 | 고침. 켜기·끄기·다시 열기·종료를 한 줄로 세웠다. 겹친 요청 시험은 고치기 전에도 통과해(시점 의존) 회귀 방지로 남겼다 |
| krill이 비정상 종료하면 cloudflared가 고아로 남는다 | 고침. 데이터 폴더에 pid 파일을 두고, 다음 실행이 그 pid의 명령이 `cloudflared … tunnel`인지 확인한 뒤에만 SIGTERM을 보낸다(다른 프로세스는 건드리지 않는 시험) |
| 네 칸을 채우고 저장 없이 켜면 400 | 고침. 켜기가 저장하지 않은 입력을 함께 보낸다 |

### 미룬 작은 것

- cloudflared 실행 자체가 실패(ENOENT·EACCES)하면 다시 띄우지 않고 `/ready` 확인이 계속 돈다.
- `freePort()` 실패가 처리되지 않은 rejection이 된다.
- 메트릭 포트를 고른 뒤 cloudflared가 잡기 전에 다른 프로세스가 가져가면 `starting`에 머문다.
- 팀 이름 끝에 `/`가 붙으면 400이고, 검증 실패 문구가 어느 칸인지 알려 주지 않는다.
- 대화상자가 세 요청을 함께 받아 Cloudflare 상태가 실패하면 Tailscale 칸도 비어 보인다.
- 종료가 cloudflared 유예 시간 때문에 최대 5초 늦어질 수 있다.
- Cloudflare 포트 WS의 기기 해제, 켠 채 팀·AUD 변경에 대한 시험이 없다(코드상 처리됨).
- 터널 토큰은 데이터 폴더 SQLite에 평문으로 저장된다(VAPID 비공개 키와 같은 방식).

### 판단

- Cloudflare 경로에서 PWA 설치: manifest 요청에 쿠키가 실리지 않으면 Access가 로그인으로 돌려보낼 수 있다. 실제 계정이 없어 확인하지 못했다. 다음 실사용 확인 때 본다.
- 사용자가 터널 서비스를 Tailscale 포트(47801)로 잘못 두면 서버 쪽 JWT 확인이 빠진다(앞의 Access는 남는다). 화면이 47802를 안내하는 것으로 둔다.

# B10 Cloudflare 공개 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Tailscale을 쓰지 못하는 폰이 사용자 도메인(Cloudflare Tunnel + Cloudflare Access)으로 krill에 들어오게 한다.

**Architecture:** krill 서버가 Cloudflare 전용 외부 포트(127.0.0.1:47802)를 따로 연다. 사용자가 준 터널 토큰으로 `cloudflared`를 띄운다. 이 포트는 모든 요청과 WebSocket 업그레이드에서 Access JWT를 먼저 검증하고, 그다음 기존과 같이 기기 쿠키를 요구한다. 화면은 설정의 폰 접속 대화상자에 Cloudflare 칸을 더한다.

**Tech Stack:** node:crypto(RS256 JWK 검증), node:child_process, Hono, React.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` 6.2절("Cloudflare로 열 때는 Cloudflare Tunnel 앞에 Cloudflare Access를 둔다", "외부 공개는 설정에서 켜고 끈다").

## Global Constraints

- 외부 공개는 설정에서 켜고 끈다. 꺼져 있으면 Cloudflare 포트를 열지 않고 `cloudflared`도 띄우지 않는다.
- 터널 토큰은 로그·화면·응답에 내보내지 않는다(저장했는지만 알린다). AUD 태그는 비밀이 아니라(모든 JWT에 들어 있다) 화면에 보인다.
- 기기 등록(코드 페어링)과 기기 쿠키는 Tailscale 경로와 같다.

## 판단(사용자에게 묻지 않고 정함)

1. Cloudflare 포트를 Tailscale 포트와 나눈다(기본 47802). 이유: Tailscale 경로에는 Access JWT가 없으므로, 같은 포트에서 JWT를 요구하면 Tailscale이 막히고 요구하지 않으면 Cloudflare 경로가 Access를 건너뛸 수 있다. 틀리면: 포트 하나를 더 쓴다.
2. 원격 관리 터널(토큰 방식)만 받는다. 공개 호스트 이름의 서비스는 사용자가 대시보드에서 `http://localhost:47802`로 둔다. 화면이 이 값을 안내한다. 틀리면: 로컬 설정 파일 방식 사용자는 토큰을 새로 만들어야 한다.
3. 토큰은 `TUNNEL_TOKEN` 환경 변수로 넘긴다(프로세스 목록에 드러나지 않음, Cloudflare 문서). 연결 상태는 `--metrics 127.0.0.1:<빈 포트>`의 `/ready`가 200인지로 본다.
4. Access JWT 검증: `Cf-Access-Jwt-Assertion` 헤더만 본다(쿠키는 문서상 보장되지 않음). RS256만 받는다. `iss`는 `https://<팀>.cloudflareaccess.com`과 정확히 같아야 하고, `aud`에 설정한 AUD가 있어야 하며, `exp`·`nbf`는 60초 허용 오차로 확인한다. 키는 설정한 팀의 certs 주소에서만 받는다. 10분 동안 캐시하고, 모르는 `kid`가 오면 다시 받되 1분에 한 번까지만 받는다.
5. Cloudflare 켜기는 Tailscale 켜기와 따로 둔다. 켜려면 호스트 이름, 팀 이름, AUD, 터널 토큰 네 가지가 모두 있어야 한다.
6. `cloudflared`가 꺼지면 5초에서 시작해 두 배씩, 최대 60초 간격으로 다시 띄운다. `cloudflared`가 없으면 `missing` 상태로 보이고 포트는 연다.
7. 등록 코드 주소(QR)는 Tailscale 주소를 먼저 쓰고, 없으면 Cloudflare 주소를 쓴다.
8. Windows 원격 창은 이번 묶음에서 Cloudflare 주소를 지원하지 않는다. Access 로그인이 다른 출처(`*.cloudflareaccess.com`)로 이동하는데, 원격 창은 그 이동을 막는다. Tailscale 주소를 쓴다.
9. 실제 Cloudflare 계정 확인은 하지 않는다. 사용자 계정에 터널을 만드는 것은 바깥에 드러나는 작업이다. 시험은 가짜 `cloudflared`(node 스크립트)와 직접 서명한 JWT로 한다.

## Review Focus

- 다른 팀 이름의 iss로 서명한 토큰, `alg: none`이나 HS256 토큰, aud가 다른 토큰, 만료된 토큰은 모두 403이어야 한다.
- WebSocket 업그레이드도 JWT 없이는 403이어야 한다(HTTP만 막고 WS를 놓치기 쉽다).
- Access를 통과해도 기기 쿠키가 없으면 API는 401이고, 등록(`/api/v1/pair`)만 된다.
- 토큰을 바꾸거나 끄면 `cloudflared`가 새 토큰으로 다시 뜨거나 내려가고, 고아 프로세스가 남지 않아야 한다.
- 상태 응답·로그에 터널 토큰이 나오지 않아야 한다.

## Tasks

### Task 1: Access JWT 검증기
- Create: `packages/server/src/access-jwt.ts`, Test: `packages/server/test/access-jwt.test.ts`
- `createAccessVerifier({ team, aud, fetch, now? }) → { verify(jwt: string | undefined): Promise<boolean> }`
- 시험: 올바른 토큰 통과, 다른 iss·aud·만료·nbf 미래·alg none/HS256·서명 변조·모르는 kid 거절, certs 캐시(두 번 검증에 fetch 한 번), 모르는 kid 재조회 1분 제한.

### Task 2: cloudflared 실행기
- Create: `packages/server/src/cloudflared.ts`, Test: `packages/server/test/cloudflared.test.ts`(가짜 실행 파일)
- `createCloudflared({ bin: string | null, log, spawn?, backoff? }) → { start(token): void; stop(): Promise<void>; state(): 'off'|'missing'|'starting'|'ok'|'error'; error?: string }`
- 시험: 토큰이 환경 변수로만 넘어가고 인자에 없음, `/ready` 200이면 ok, 종료되면 다시 띄움, stop이 프로세스를 끝냄, bin 없음 → missing.

### Task 3: Cloudflare 포트·설정 API
- Create: `packages/protocol/src/cloudflare.ts`, `packages/server/src/cloudflare.ts`; Modify: `external.ts`(리스너 만들기 공용화, 코드 주소), `index.ts`; Test: `packages/server/test/cloudflare.test.ts`
- `GET/PATCH /api/v1/remote/cloudflare`(로컬 창만). 상태 `{ enabled, hostname?, team?, aud?, tokenSet, state, error?, url?, port? }`.
- 시험: 필드가 모자라면 켜기 400, 켜면 포트 열림·cloudflared 시작, JWT 없는 HTTP·WS 403, JWT 있고 쿠키 없으면 401·등록 가능, 응답에 토큰 없음, 끄면 포트 닫힘.

### Task 4: 설정 화면
- Modify: `apps/web/src/chrome/RemoteDialog.tsx`, `api/client.ts`, `api/mock.ts`, `test/fake-client.ts`, i18n; Test: `apps/web/test/remote-dialog.test.tsx`
- Cloudflare 칸: 켜기, 호스트 이름, 팀 이름, AUD, 터널 토큰(비밀번호 입력, 저장했으면 "저장됨"), 상태, 서비스 주소 안내. Cloudflare가 켜져 있으면 "폰 추가"가 된다.

### Task 5: 점검 문서
- `docs/analysis/21-b10-cloudflare.md`, README 줄.

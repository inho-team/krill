# Android 푸시 게이트웨이

게이트웨이는 Android 앱의 FCM 토큰을 데몬 공개키에 묶어 보관한다. 발송 요청이 해당 키로 서명됐는지 확인한 뒤 Android 앱에 FCM data 메시지를 보낸다. 앱은 `kind`를 보고 알림 문구를 정한다.

## 로컬 테스트

```sh
cd gateway/push
npm ci
npm test
npx tsc --noEmit
```

테스트는 로컬 D1에 마이그레이션을 적용하고 IP 한도 바인딩, OAuth, FCM 응답을 모의한다.

## 배포

1. Firebase 프로젝트를 만들고 Android 패키지 `dev.krill.app`을 등록한다. FCM HTTP v1 API를 사용 설정하고 발송 권한이 있는 서비스 계정 JSON을 발급한다.
2. `gateway/push`에서 `npm ci`, `npx wrangler login`, `npx wrangler d1 create krill-push`를 차례로 실행한다.
3. 생성된 D1 데이터베이스 ID로 로컬 `wrangler.toml`의 `REPLACE_WITH_D1_DATABASE_ID`를 바꾼다.
4. 다음 순서로 마이그레이션을 적용하고 Worker secret을 채운 뒤 배포한다.

```sh
npx wrangler d1 migrations apply krill-push --remote
npx wrangler secret put FCM_SERVICE_ACCOUNT < "$FCM_SERVICE_ACCOUNT_FILE"
npx wrangler deploy
```

`FCM_SERVICE_ACCOUNT_FILE`에는 받은 JSON 파일의 경로를 지정한다. 서비스 계정 JSON은 Worker secret에 보관한다.

## HTTP 계약

- `POST /v1/handles`는 `{"platform":"android","token":"…","daemon_key":"…"}`을 받는다. `daemon_key`는 32바이트 Ed25519 공개키를 패딩 없는 base64url로 인코딩한 값이다. 응답은 `201 {"handle":"…"}`이며, handle은 무작위 128비트 값의 패딩 없는 base64url 인코딩이다. 같은 토큰과 공개키는 기존 handle을 돌려준다. 잘못된 등록은 `400`이다.
- `DELETE /v1/handles/:handle`은 handle을 bearer로 사용해 등록을 지우고 `204`를 돌려준다.
- `POST /v1/send`는 `{"handle":"…","kind":"blocked","term":"…"}`을 받는다. `kind`는 `blocked`, `decision`, `done`, `inbox`, `test` 중 하나다. `term`은 1~64자의 영문 대소문자, 숫자, 밑줄, 하이픈으로 구성된다. 결정은 `d<결정 ID>`, 새 Inbox 항목은 `i<Inbox 항목 ID>`를 사용한다.

발송 요청은 이 헤더를 포함한다.

| 헤더 | 값 |
| --- | --- |
| `X-Krill-Key` | 등록에 쓴 데몬 공개키 |
| `X-Krill-Time` | Unix 초 |
| `X-Krill-Nonce` | 무작위 16바이트를 패딩 없는 base64url로 인코딩한 값 |
| `X-Krill-Signature` | Ed25519 서명을 패딩 없는 base64url로 인코딩한 값 |

서명 대상은 UTF-8 문자열 `"krill-push-v1\n" + time + "\n" + nonce + "\n" + sha256_hex(body)`이다. 해시는 전송하는 본문 바이트의 SHA-256을 소문자 16진수로 적는다. 시각 오차는 최대 300초다. nonce는 10분 동안 다시 사용할 수 없다.

출발지 IP마다 1분에 등록 10회와 발송 요청 60회를 허용한다. 이 한도는 Cloudflare 위치마다 적용된다. 매시 정각부터 handle당 30건, 데몬 키당 120건, 게이트웨이 전체에서 5,000건까지 발송한다. 한도를 초과한 요청은 nonce를 사용하지 않는다.

등록에 쓰는 토큰은 1~4,096바이트의 ASCII 영문자, 숫자, 콜론, 밑줄, 하이픈으로 구성된다. 마지막 등록 또는 발송 접수 후 30일이 지난 handle은 다음 요청을 처리할 때 삭제한다. D1 마이그레이션 `0002_handle_last_used.sql`은 기존 handle의 마지막 사용 시각을 생성 시각으로 초기화한다.

| HTTP 상태 | 의미 |
| --- | --- |
| `202` | FCM이 발송을 접수함 |
| `400` | 요청 본문이 유효하지 않음 |
| `401` | 서명 헤더 또는 시각 오류 |
| `403` | 서명한 키가 handle에 등록된 키와 다름 |
| `404` | handle이 없음 |
| `409` | nonce 재사용 |
| `410` | FCM이 토큰에 대해 `UNREGISTERED`, `INVALID_ARGUMENT` 또는 `SENDER_ID_MISMATCH`를 응답해 handle을 삭제함 |
| `429` | 출발지 IP 또는 시간당 발송 상한 초과 |
| `502` | OAuth 또는 FCM 처리 실패 |

FCM 메시지에는 `android.priority: "high"`를 설정한다. `data`에는 `v: "1"`, `kind`, `term`, base64url 데몬 공개키의 앞 22자인 `daemon`을 넣는다.

FCM이 `401`을 응답하면 캐시한 OAuth 토큰을 지우고 새 토큰으로 한 번 재시도한다.

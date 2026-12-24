// 터미널 e2e 서버 설정. 토큰은 시험 전용 고정값이고 127.0.0.1에만 열린다.
/** 다른 워크트리가 같은 시험을 하고 있으면 PITTER_E2E_PORT로 겹치지 않는 포트를 고른다(그다음 번호는 폰용). */
export const E2E_PORT = Number(process.env.PITTER_E2E_PORT ?? 47890)
export const E2E_TOKEN = 'e2e-only-token'
export const E2E_URL = `http://127.0.0.1:${E2E_PORT}/?token=${E2E_TOKEN}&lang=en`
/** 시험 워크트리 이름의 앞부분. 포트를 따로 고르면 이름도 나눠, 정리할 때 다른 세션의 것을 지우지 않는다. */
export const E2E_SCRATCH = process.env.PITTER_E2E_PORT ? `krill-conf-p${E2E_PORT}-` : 'krill-conf-'
/** 폰(외부) 포트. tailscale은 가짜 실행기라 이 로컬 포트로 바로 연다. */
export const E2E_EXT_PORT = E2E_PORT + 1
export const E2E_EXT_URL = `http://127.0.0.1:${E2E_EXT_PORT}`
/** 폰 크기 복원 지연의 1분을 2초로 줄인다(restoreMinutes 1 → 2초). */
export const E2E_PHONE_MINUTE_MS = 2000

// 터미널 e2e 서버 설정. 토큰은 시험 전용 고정값이고 127.0.0.1에만 열린다.
export const E2E_PORT = 47890
export const E2E_TOKEN = 'e2e-only-token'
export const E2E_URL = `http://127.0.0.1:${E2E_PORT}/?token=${E2E_TOKEN}&lang=en`

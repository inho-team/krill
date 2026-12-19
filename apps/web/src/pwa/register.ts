/**
 * 서비스 워커는 외부(폰)에서 연 빌드에서만 등록한다. 맥 창·Windows 원격 창·가짜 API·개발 서버는 제외.
 * 원격 창은 캐시가 서버 꺼짐을 가리면 연결 화면으로 돌아가지 못한다.
 */
export function shouldRegister(env: {
  token: boolean
  mock: boolean
  dev: boolean
  remote: boolean
  supported: boolean
}): boolean {
  return !env.token && !env.mock && !env.dev && !env.remote && env.supported
}

export function registerServiceWorker(): void {
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((e: unknown) => {
    console.warn('서비스 워커 등록 실패', e)
  })
}

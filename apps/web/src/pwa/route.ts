export type Route = 'bypass' | 'shell' | 'cache'

/**
 * 서비스 워커가 요청을 어떻게 다룰지 정한다. sw.js에 `route.toString()`으로 들어가므로
 * 다른 모듈이나 바깥 변수를 쓰면 안 된다.
 * - 다른 출처·/api: 거치지 않는다(맥의 실제 상태를 숨기지 않는다).
 * - 화면 이동: 네트워크 먼저, 실패하면 캐시한 껍데기.
 * - /assets: 해시가 붙은 파일이라 캐시 먼저.
 */
export function route(url: URL, origin: string, navigate: boolean): Route {
  if (url.origin !== origin || url.pathname.startsWith('/api/')) return 'bypass'
  if (navigate) return 'shell'
  if (url.pathname.startsWith('/assets/')) return 'cache'
  return 'bypass'
}

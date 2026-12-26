export type Route = 'bypass' | 'shell' | 'cache'

/**
 * Decides how the service worker handles a request. It goes into sw.js through `route.toString()`,
 * so it must not use other modules or outer variables.
 * - Other origins and /api: not intercepted (does not hide the Mac's real state).
 * - Navigation: network first, the cached shell on failure.
 * - /assets: files have hashed names, so cache first.
 */
export function route(url: URL, origin: string, navigate: boolean): Route {
  if (url.origin !== origin || url.pathname.startsWith('/api/')) return 'bypass'
  if (navigate) return 'shell'
  if (url.pathname.startsWith('/assets/')) return 'cache'
  return 'bypass'
}

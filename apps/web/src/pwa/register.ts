/**
 * Registers the service worker only in builds opened from outside (phones). Not in the Mac window, Windows remote windows, the fake API or the dev server.
 * In a remote window, the cache could hide that the server is off and block the return to the connection screen.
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
    console.warn('Service worker registration failed', e)
  })
}

/** The browser bridge that the desktop app injects. Records the calls made. */
export function installBridge() {
  const calls: string[] = []
  window.pitter = {
    sessionToken: 't',
    appVersion: '0',
    platform: 'darwin',
    browser: {
      place: (id, b) => void calls.push(b ? `place ${id} ${b.x},${b.y} ${b.width}x${b.height}` : `detach ${id}`),
      capture: async (id) => {
        calls.push(`capture ${id}`)
        return 'data:image/jpeg;base64,AA'
      },
    },
  }
  return calls
}
export const removeBridge = () => {
  delete (window as { pitter?: unknown }).pitter
}

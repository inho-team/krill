/** 데스크톱 앱이 넣어 주는 브라우저 통로. 부른 일을 적는다. */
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

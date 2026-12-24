// orca의 preload/browser/passkeys/browser-passkey-request-watch.ts에서 옮겼다. Windows Hello를 위한 부분은 뺐다.

/**
 * 글로 바뀌어 페이지의 실행 환경에서 돈다. 그래서 바깥의 것을 쓰지 않는다.
 * Electron은 패스키 요청을 main에 알리지 않으므로, 문서가 기다리기 시작하고 끝낸 때를 알린다. 취소하는 함수를 돌려준다.
 */
export function watchPasskeys(report: (pending: boolean) => void): () => void {
  // 크로미엄은 Electron에 화면이 없는 QR과 자동 완성 방식도 된다고 답한다.
  if (typeof PublicKeyCredential !== 'undefined') {
    const pkc = PublicKeyCredential as unknown as {
      isConditionalMediationAvailable?: () => Promise<boolean>
      getClientCapabilities?: () => Promise<Record<string, boolean>>
    }
    if (typeof pkc.isConditionalMediationAvailable === 'function')
      pkc.isConditionalMediationAvailable = () => Promise.resolve(false)
    const original = pkc.getClientCapabilities
    if (typeof original === 'function')
      pkc.getClientCapabilities = async () => {
        const all = await original.call(pkc)
        return {
          ...all,
          hybridTransport: false,
          conditionalGet: false,
          conditionalCreate: false,
          immediateGet: false,
          passkeyPlatformAuthenticator: Boolean(all.userVerifyingPlatformAuthenticator),
        }
      }
  }
  // 안전하지 않은 문서에는 이 기능이 없다.
  if (typeof CredentialsContainer === 'undefined') return () => {}
  const pending = new Set<AbortController>()
  // 사용자가 취소한 것과 같은 오류여야 페이지가 다른 로그인 방법을 보인다.
  const cancelled = () => new DOMException('The passkey request was cancelled.', 'NotAllowedError')
  type Options = { publicKey?: unknown; mediation?: string; signal?: AbortSignal }
  type Ask = (this: CredentialsContainer, options?: Options) => Promise<Credential | null>
  const watch = (original: Ask): Ask =>
    function (options) {
      // 자동 완성으로 기다리는 요청은 아무것도 막지 않는다.
      if (!options?.publicKey || options.mediation === 'conditional') return original.call(this, options)
      const stop = new AbortController()
      let asked: Promise<Credential | null>
      try {
        const signal = options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal
        // signal만 바꾸고 나머지는 페이지의 것을 그대로 읽게 한다.
        const mine = new Proxy(options, {
          get: (target, key) => (key === 'signal' ? signal : (Reflect.get(target, key) as unknown)),
        })
        asked = original.call(this, mine)
      } catch (error) {
        return Promise.reject(error as Error)
      }
      pending.add(stop)
      if (pending.size === 1) report(true)
      return asked.finally(() => {
        if (pending.delete(stop) && pending.size === 0) report(false)
      })
    }
  const all = CredentialsContainer.prototype as unknown as { get: Ask; create: Ask }
  all.get = watch(all.get)
  all.create = watch(all.create)
  // 없앤 iframe의 요청은 끝나지 않을 수 있다.
  addEventListener(
    'pagehide',
    (e) => {
      if (!e.isTrusted || pending.size === 0) return
      const left = [...pending]
      pending.clear()
      report(false)
      for (const c of left) c.abort(cancelled())
    },
    true,
  )
  return () => {
    for (const c of pending) c.abort(cancelled())
  }
}

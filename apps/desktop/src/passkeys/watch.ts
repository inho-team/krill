// Ported from orca's preload/browser/passkeys/browser-passkey-request-watch.ts, without the part for Windows Hello.

/**
 * Turned into text and run in the page's execution world, so it uses nothing from outside.
 * Electron does not tell main about passkey requests, so this reports when the document starts and stops waiting. Returns a function that cancels.
 */
export function watchPasskeys(report: (pending: boolean) => void): () => void {
  // Chromium answers that QR and autofill methods work even though Electron has no screen for them.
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
  // Insecure documents do not have this feature.
  if (typeof CredentialsContainer === 'undefined') return () => {}
  const pending = new Set<AbortController>()
  // The error must match a user cancel, so the page offers another way to log in.
  const cancelled = () => new DOMException('The passkey request was cancelled.', 'NotAllowedError')
  type Options = { publicKey?: unknown; mediation?: string; signal?: AbortSignal }
  type Ask = (this: CredentialsContainer, options?: Options) => Promise<Credential | null>
  const watch = (original: Ask): Ask =>
    function (options) {
      // Requests waiting through autofill do not block anything.
      if (!options?.publicKey || options.mediation === 'conditional') return original.call(this, options)
      const stop = new AbortController()
      let asked: Promise<Credential | null>
      try {
        const signal = options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal
        // Change only signal and let the rest be read from the page's object as is.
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
  // Requests of a removed iframe may never finish.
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

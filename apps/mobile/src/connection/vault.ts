import type { Credentials } from './api'

/** The phone's secure storage (Keychain, Keystore). */
export type SecretStore = {
  get(): Promise<string | null>
  set(value: string): Promise<void>
  remove(): Promise<void>
}
/** A marker that disappears along with the app when it is deleted. */
export type InstallMark = { exists(): boolean; create(): void }

/** Keeps one registration. The token is not written anywhere else. */
export class Vault {
  constructor(
    private readonly secrets: SecretStore,
    private readonly mark: InstallMark,
  ) {}

  async load(): Promise<Credentials | undefined> {
    if (!this.mark.exists()) {
      // iOS can keep Keychain values after the app is deleted. A newly installed app does not use an old registration.
      await this.secrets.remove()
      this.mark.create()
      return undefined
    }
    const text = await this.secrets.get()
    if (!text) return undefined
    try {
      const c = JSON.parse(text) as Partial<Credentials>
      if (typeof c.origin === 'string' && typeof c.token === 'string' && typeof c.deviceName === 'string')
        return { origin: c.origin, token: c.token, deviceName: c.deviceName }
    } catch {
      // A value that cannot be read is deleted below.
    }
    await this.secrets.remove()
    return undefined
  }

  save(c: Credentials): Promise<void> {
    return this.secrets.set(JSON.stringify(c))
  }

  clear(): Promise<void> {
    return this.secrets.remove()
  }
}

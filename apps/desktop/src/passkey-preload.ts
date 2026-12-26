// Preload attached to every frame of my tabs and agent pages. Only tells main whether a passkey is awaited.
import { contextBridge, ipcRenderer } from 'electron'
import { PASSKEY_CANCEL, PASSKEY_PENDING } from './passkeys/channels.js'
import { watchPasskeys } from './passkeys/watch.js'

const cancel: unknown = contextBridge.executeInMainWorld({
  func: watchPasskeys,
  args: [(pending: boolean) => ipcRenderer.send(PASSKEY_PENDING, pending === true)],
})
ipcRenderer.on(PASSKEY_CANCEL, () => typeof cancel === 'function' && (cancel as () => void)())

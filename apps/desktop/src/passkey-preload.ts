// 내 탭과 에이전트 페이지의 모든 프레임에 붙는 프리로드. 패스키를 기다리는지만 main에 알린다.
import { contextBridge, ipcRenderer } from 'electron'
import { PASSKEY_CANCEL, PASSKEY_PENDING } from './passkeys/channels.js'
import { watchPasskeys } from './passkeys/watch.js'

const cancel: unknown = contextBridge.executeInMainWorld({
  func: watchPasskeys,
  args: [(pending: boolean) => ipcRenderer.send(PASSKEY_PENDING, pending === true)],
})
ipcRenderer.on(PASSKEY_CANCEL, () => typeof cancel === 'function' && (cancel as () => void)())

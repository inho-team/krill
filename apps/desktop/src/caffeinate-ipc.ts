import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { readAwake, type createCaffeinate } from './caffeinate.js'
import { CAFFEINATE_GET, CAFFEINATE_SET } from './commands.js'

/** Lets the Pitter window read and change the sleep prevention. */
export function listenCaffeinate(
  ipc: Pick<IpcMain, 'handle'>,
  fromPitter: (e: IpcMainInvokeEvent) => boolean,
  caffeinate: ReturnType<typeof createCaffeinate>,
): void {
  ipc.handle(CAFFEINATE_GET, (e) => (fromPitter(e) ? caffeinate.get() : undefined))
  ipc.handle(CAFFEINATE_SET, (e, raw: unknown) => {
    if (!fromPitter(e)) return undefined
    const s = readAwake(raw)
    return s ? caffeinate.set(s) : caffeinate.get()
  })
}

// 화면에 krill 정보를 넘긴다. contextIsolation·sandbox라 Node 기능은 넘기지 않는다.
import { contextBridge, ipcRenderer } from 'electron'
import { CAFFEINATE_GET, CAFFEINATE_SET, COMMAND_CHANNEL, type DesktopCommand } from './commands.js'

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? ''

contextBridge.exposeInMainWorld('krill', {
  sessionToken: arg('krill-token'),
  appVersion: arg('krill-version'),
  platform: process.platform,
  onCommand(cb: (cmd: DesktopCommand) => void) {
    const listener = (_e: unknown, cmd: DesktopCommand) => cb(cmd)
    ipcRenderer.on(COMMAND_CHANNEL, listener)
    return () => ipcRenderer.removeListener(COMMAND_CHANNEL, listener)
  },
  caffeinate: {
    get: () => ipcRenderer.invoke(CAFFEINATE_GET) as Promise<boolean>,
    set: (on: boolean) => ipcRenderer.invoke(CAFFEINATE_SET, on === true) as Promise<boolean>,
  },
})

// Passes Pitter info to the screen. With contextIsolation and sandbox, no Node features are passed.
import type { ExtensionNews, ExtensionPanel, ExtensionPrompt } from '@pitter/protocol'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  BROWSER_CAPTURE,
  BROWSER_COPY,
  BROWSER_INSERT,
  BROWSER_HOVER,
  BROWSER_FOCUS,
  BROWSER_PLACE,
  EXTENSIONS,
  EXTENSION_SHOW,
  PASSWORDS,
  PASSWORD_OFFERS,
  PASSWORD_UNFILLED,
  NETWORK_GET,
  NETWORK_SET,
  DESKTOP_GET,
  DESKTOP_PATCH,
  UPDATE_NOW,
  UPDATE_NEWS,
  CAFFEINATE_GET,
  CAFFEINATE_SET,
  COMMAND_CHANNEL,
  MAIL_LINK,
  NOTIFY_CHANNEL,
  REMOTE_CONNECT,
  REMOTE_GET,
  TOKEN_GET,
  type DesktopCommand,
} from './commands.js'

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? ''
const remote = arg('pitter-remote') === '1'
const listen = (channel: string, cb: (v: unknown) => void) => {
  const listener = (_e: unknown, v: unknown) => cb(v)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}
const onCommand = (cb: (cmd: DesktopCommand) => void) => {
  const listener = (_e: unknown, cmd: DesktopCommand) => cb(cmd)
  ipcRenderer.on(COMMAND_CHANNEL, listener)
  return () => ipcRenderer.removeListener(COMMAND_CHANNEL, listener)
}

/** Turns notifications sent by orca's extension bundle (channels in shared/browser/extensions/*-types.ts) into Pitter's terms. */
const EXTENSION_NEWS: Record<string, (v: unknown) => ExtensionNews> = {
  'browserExtensions:changed': () => ({ kind: 'list' }),
  'browserExtensions:toolbarChanged': (v) => ({ kind: 'bar', profileId: (v as { profileId: string }).profileId }),
  'browserExtensions:popupRequested': (v) => {
    const { browserPageId, extensionId } = v as { browserPageId: string; extensionId: string }
    return { kind: 'popup', pageId: browserPageId, extensionId }
  },
  'browserExtensions:sidePanelsChanged': (v) => ({ kind: 'panels', panels: v as ExtensionPanel[] }),
  'browserExtensions:installPromptRequested': (v) => ({ kind: 'prompt', prompt: v as ExtensionPrompt }),
  'browserExtensions:installPromptClosed': (v) => ({
    kind: 'promptClosed',
    requestId: (v as { requestId: string }).requestId,
  }),
  [EXTENSION_SHOW]: (v) => ({ kind: 'show', pageId: String(v) }),
}

/**
 * The screen comes from the server on the local Mac, so its version may differ from the remote app. Passed under both names so screens from when it was named krill (up to 0.4.1) can read it.
 */
const expose = (api: Record<string, unknown>) => {
  contextBridge.exposeInMainWorld('pitter', api)
  contextBridge.exposeInMainWorld('krill', api)
}

if (location.protocol === 'file:') {
  // Connection screen of the remote desktop (a file in the app): saves the address of Pitter on the local Mac.
  contextBridge.exposeInMainWorld('pitterConnect', {
    current: () => ipcRenderer.invoke(REMOTE_GET) as Promise<string | undefined>,
    save: (url: string) => ipcRenderer.invoke(REMOTE_CONNECT, String(url)) as Promise<string | undefined>,
  })
} else if (remote) {
  // Remote desktop: the session token and sleep prevention are not passed to the screen of Pitter on the local Mac (it connects with a device cookie).
  expose({
    sessionToken: '',
    appVersion: arg('pitter-version'),
    platform: process.platform,
    remote: true,
    onCommand,
    notify: (title: string, body: string, tag: string) =>
      ipcRenderer.send(NOTIFY_CHANNEL, { title: String(title), body: String(body), tag: String(tag) }),
  })
} else {
  expose({
    // The screen reads this right at startup, so it is received synchronously. main gives it only to the main frame of the Pitter server origin.
    sessionToken: String(ipcRenderer.sendSync(TOKEN_GET) ?? ''),
    appVersion: arg('pitter-version'),
    platform: process.platform,
    onCommand,
    /** Path on this computer of a dropped or copied file. Empty string if it did not come from a file. */
    filePath: (file: File) => webUtils.getPathForFile(file),
    browser: {
      place: (pageId: string, bounds: unknown) => ipcRenderer.send(BROWSER_PLACE, String(pageId), bounds),
      capture: (pageId: string) => ipcRenderer.invoke(BROWSER_CAPTURE, String(pageId)) as Promise<string>,
      copy: (what: { text: string } | { png: string }) => ipcRenderer.invoke(BROWSER_COPY, what) as Promise<boolean>,
      insertText: (pageId: string, text: string) =>
        ipcRenderer.invoke(BROWSER_INSERT, String(pageId), String(text)) as Promise<boolean>,
      onHover: (cb: (pageId: string, url: string) => void) => {
        const listener = (_e: unknown, pageId: string, url: string) => cb(pageId, url)
        ipcRenderer.on(BROWSER_HOVER, listener)
        return () => ipcRenderer.removeListener(BROWSER_HOVER, listener)
      },
      /** Focus entered the placed page. spaceId comes only for a page of an agent space. */
      onFocus: (cb: (pageId: string, spaceId?: string) => void) => {
        const listener = (_e: unknown, pageId: string, spaceId?: string) => cb(pageId, spaceId)
        ipcRenderer.on(BROWSER_FOCUS, listener)
        return () => ipcRenderer.removeListener(BROWSER_FOCUS, listener)
      },
    },
    /** A link pressed in a message. The screen shows the address and asks before opening it. */
    mail: { onLink: (cb: (url: unknown) => void) => listen(MAIL_LINK, cb) },
    passwords: {
      act: (a: unknown) => ipcRenderer.invoke(PASSWORDS, a) as Promise<unknown>,
      onOffers: (cb: (all: unknown) => void) => listen(PASSWORD_OFFERS, cb),
      onUnfilled: (cb: (pageId: unknown) => void) => listen(PASSWORD_UNFILLED, cb),
    },
    extensions: {
      act: (a: unknown) => ipcRenderer.invoke(EXTENSIONS, a) as Promise<unknown>,
      onNews: (cb: (n: ExtensionNews) => void) => {
        const offs = Object.entries(EXTENSION_NEWS).map(([ch, make]) => listen(ch, (v) => cb(make(v))))
        return () => offs.forEach((off) => off())
      },
    },
    network: {
      get: () => ipcRenderer.invoke(NETWORK_GET),
      save: (value: unknown) => ipcRenderer.invoke(NETWORK_SET, value),
    },
    desktopOptions: {
      get: () => ipcRenderer.invoke(DESKTOP_GET),
      patch: (value: unknown) => ipcRenderer.invoke(DESKTOP_PATCH, value),
      check: () => ipcRenderer.invoke(UPDATE_NOW),
      onUpdate: (cb: (news: unknown) => void) => listen(UPDATE_NEWS, cb),
    },
    caffeinate: {
      get: () => ipcRenderer.invoke(CAFFEINATE_GET) as Promise<unknown>,
      set: (s: unknown) => ipcRenderer.invoke(CAFFEINATE_SET, s) as Promise<unknown>,
    },
  })
}

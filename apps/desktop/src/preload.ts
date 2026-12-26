// 화면에 Pitter 정보를 넘긴다. contextIsolation·sandbox라 Node 기능은 넘기지 않는다.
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

/** orca의 확장 묶음이 보내는 알림(shared/browser/extensions/*-types.ts의 채널)을 Pitter의 말로 바꾼다. */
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
 * 화면은 맥북의 서버가 주므로 원격 앱과 버전이 다를 수 있다. 이름이 krill이던 화면(0.4.1까지)도 읽게 두 이름으로 넘긴다.
 */
const expose = (api: Record<string, unknown>) => {
  contextBridge.exposeInMainWorld('pitter', api)
  contextBridge.exposeInMainWorld('krill', api)
}

if (location.protocol === 'file:') {
  // 원격 데스크톱의 연결 화면(앱에 든 파일): 맥북 Pitter 주소를 저장한다.
  contextBridge.exposeInMainWorld('pitterConnect', {
    current: () => ipcRenderer.invoke(REMOTE_GET) as Promise<string | undefined>,
    save: (url: string) => ipcRenderer.invoke(REMOTE_CONNECT, String(url)) as Promise<string | undefined>,
  })
} else if (remote) {
  // 원격 데스크톱: 맥북 Pitter 화면에는 세션 토큰·잠자기 막기를 넘기지 않는다(기기 쿠키로 붙는다).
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
    // 화면이 시작할 때 바로 읽으므로 동기로 받는다. main은 Pitter 서버 출처의 메인 프레임에만 준다.
    sessionToken: String(ipcRenderer.sendSync(TOKEN_GET) ?? ''),
    appVersion: arg('pitter-version'),
    platform: process.platform,
    onCommand,
    /** 끌어 놓거나 복사한 파일의 이 컴퓨터 경로. 파일에서 온 것이 아니면 빈 글이다. */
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
      /** 놓은 페이지에 초점이 들어갔다. spaceId는 에이전트 공간의 페이지일 때만 온다. */
      onFocus: (cb: (pageId: string, spaceId?: string) => void) => {
        const listener = (_e: unknown, pageId: string, spaceId?: string) => cb(pageId, spaceId)
        ipcRenderer.on(BROWSER_FOCUS, listener)
        return () => ipcRenderer.removeListener(BROWSER_FOCUS, listener)
      },
    },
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

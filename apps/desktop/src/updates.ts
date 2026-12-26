import type { DesktopOptions } from '@pitter/protocol'
import { releaseAction, verifiedRelease } from './desktop-options.js'
import { app, dialog, Notification, session, shell, type BrowserWindow, type DownloadItem } from 'electron'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { UPDATE_NEWS } from './commands.js'
import { latest, releases, updateFor, verifyDownload } from './release.js'

// Downloads only in a memory session that does not mix with ordinary browser downloads.
function download(url: string, path: string) {
  const ses = session.fromPartition('pitter-release')
  return new Promise<void>((resolve, reject) => {
    let item: DownloadItem | undefined
    const failed = () => {
      clearTimeout(timer)
      ses.off('will-download', start)
      reject(Error('Download failed'))
    }
    const start = (_e: Electron.Event, d: DownloadItem) => {
      if (d.getURLChain()[0] !== url) {
        d.cancel()
        failed()
        return
      }
      item = d
      d.setSavePath(path)
      d.once('done', (_, state) => {
        clearTimeout(timer)
        if (state === 'completed') resolve()
        else failed()
      })
    }
    const timer = setTimeout(() => {
      item?.cancel()
      failed()
    }, 600000)
    ses.once('will-download', start)
    try {
      ses.downloadURL(url)
    } catch {
      failed()
    }
  })
}

type Update = NonNullable<ReturnType<typeof updateFor>>

/** A new version not installed yet. ready means the installer has been downloaded. */
export type UpdateNews = { version: string; ready: boolean }

export type UpdateDeps = {
  ko: boolean
  options: () => DesktopOptions
  /** Brings up a window to ask in. Creates one if there is none. */
  window: () => BrowserWindow | undefined
  /** The current window. Does not show it or bring it forward. */
  current: () => BrowserWindow | undefined
  /** Shows an OS notification. */
  tell: (title: string, body: string, onClick: () => void) => void
  /** A new version was found or downloaded. undefined if up to date. Shown in the app's status bar even with OS notifications off. */
  changed: (news: UpdateNews | undefined) => void
}

/** Creates the function that checks for updates. A check the user started asks in a window; an automatic check only uses OS notifications. */
export function createUpdates({ ko, options, window, current, tell, changed }: UpdateDeps) {
  const t = (a: string, b: string) => (ko ? a : b)
  const verified = verifiedRelease(join(app.getPath('userData'), 'verified-release.txt'))
  let busy = false
  const failed = t('업데이트 확인 또는 파일 검증에 실패했습니다.', 'Update check or verification failed.')
  /** The version already announced in this run. */
  let told = ''
  /**
   * Returns the number of the chosen button. On macOS, without a parent window even the async function blocks the main thread until answered,
   * stopping the server in the same process too. So always attach it to a window; if there is none or it disappears while asking, treat it as cancelled.
   */
  async function ask(o: Electron.MessageBoxOptions, w = window()): Promise<number> {
    const cancel = o.cancelId ?? 0
    if (!w) return cancel
    let closed = () => {}
    // If the window is destroyed, the dialog never answers. Just waiting would block all later checks.
    const gone = new Promise<number>((done) => (closed = () => done(cancel)))
    w.once('closed', closed)
    try {
      return await Promise.race([dialog.showMessageBox(w, o).then((r) => r.response), gone])
    } finally {
      if (!w.isDestroyed()) w.off('closed', closed)
    }
  }
  /**
   * A question long after the press, such as when a download finishes. If a window is visible, attach to it without bringing it forward;
   * if not, use a notification instead of showing a window. Clicking the notification then opens the window.
   */
  async function askLater(title: string, body: string, go: (w?: BrowserWindow) => Promise<void>) {
    const w = current()
    if (w?.isVisible() && !w.isMinimized()) await go(w)
    else tell(title, body, () => void go())
  }
  async function offerInstaller(file: string, w?: BrowserWindow) {
    const o = {
      message: t('다운로드 파일을 검증했습니다.', 'Download verified'),
      detail:
        process.platform === 'darwin'
          ? t(
              '디스크 이미지를 열고 Pitter를 종료한 뒤 Pitter를 응용 프로그램 폴더로 옮기세요. 이전 krill 앱이 있으면 지우세요.',
              'Open the disk image, quit Pitter, then move Pitter to Applications. Delete the old krill app if you have one.',
            )
          : t(
              '작업을 저장하고 Pitter를 종료한 뒤 설치를 진행하세요.',
              'Save your work and quit Pitter before installing.',
            ),
      buttons: [t('설치 파일 열기', 'Open installer'), t('폴더에서 보기', 'Show in folder')],
      cancelId: 1,
    }
    const open = await ask(o, w)
    if (open !== 0 || (await shell.openPath(file))) shell.showItemInFolder(file)
  }
  /** The new version to download. off if an automatic check has nothing to do, and no update if already up to date. */
  async function find(manual: boolean) {
    const response = await fetch(latest, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': 'pitter-desktop' },
    })
    if (!response.ok) throw Error('Release unavailable')
    const release = await response.json()
    const action = releaseAction(options(), release.published_at, manual)
    if (action === 'off') return { action }
    const update = updateFor(release, app.getVersion(), process.platform, process.arch)
    changed(update ? { version: update.next, ready: !!verified.saved(update.digest) } : undefined)
    const done = !manual && !!update && (told === update.next || (action === 'auto' && verified.matches(update.digest)))
    return done ? { action: 'off' as const } : { action, update }
  }
  async function receive({ next, name, url, digest }: Update) {
    const dir = await mkdtemp(join(app.getPath('downloads'), 'pitter-' + next + '-'))
    const file = join(dir, name)
    try {
      await download(url, file)
      await verifyDownload(file, digest)
    } catch (e) {
      await rm(dir, { recursive: true, force: true })
      throw e
    }
    told = next
    try {
      verified.remember(digest, file)
      changed({ version: next, ready: true })
    } catch {
      /* The installer is already verified. If it could not be written down, it is downloaded again at the next check. */
    }
    return file
  }
  /** The downloaded installer. Not used if it changed in the meantime. */
  async function kept({ digest }: Update) {
    const file = verified.saved(digest)
    if (!file) return undefined
    return verifyDownload(file, digest).then(
      () => file,
      () => undefined,
    )
  }
  async function offerReleases(w?: BrowserWindow) {
    const o = {
      type: 'warning' as const,
      message: failed,
      buttons: [t('GitHub 릴리스 보기', 'View releases'), t('닫기', 'Close')],
      cancelId: 1,
    }
    if ((await ask(o, w)) === 0) await shell.openExternal(releases).catch(() => {})
  }
  const received = [
    t('새 버전을 내려받았습니다.', 'Update downloaded'),
    t('눌러서 설치 파일을 엽니다.', 'Click to open the installer.'),
  ] as const
  /** A check the user started. Asks in a window. */
  async function byHand() {
    let downloading = false
    try {
      const { update } = await find(true)
      const now = 'Pitter ' + app.getVersion()
      if (!update) {
        await ask({ message: t('최신 버전을 사용하고 있습니다.', 'You are up to date.'), detail: now })
        return
      }
      const file = await kept(update)
      if (file) {
        told = update.next
        await offerInstaller(file)
        return
      }
      const choice = await ask({
        message: t('새 버전이 있습니다.', 'Update available'),
        detail: now + ' → ' + update.next + '\n' + update.name,
        buttons: [t('다운로드', 'Download'), t('나중에', 'Later')],
        cancelId: 1,
      })
      told = update.next
      if (choice !== 0) return
      downloading = true
      const fresh = await receive(update)
      await askLater(...received, (w) => offerInstaller(fresh, w))
    } catch {
      if (downloading) await askLater(failed, t('눌러서 자세히 봅니다.', 'Click for details.'), offerReleases)
      else await offerReleases()
    }
  }
  /** Automatic check. Shows only a notification so work is not interrupted, and asks in a window once it is clicked. */
  async function byTimer() {
    const { action, update } = await find(false).catch(() => ({ action: 'off' as const, update: null }))
    if (action === 'off' || !update) return
    if (action === 'notify') {
      told = update.next
      const change = 'Pitter ' + app.getVersion() + ' → ' + update.next
      tell(t('새 버전이 있습니다.', 'Update available'), change, () => void check(true))
      return
    }
    try {
      const file = await receive(update)
      tell(...received, () => void offerInstaller(file))
    } catch {
      tell(failed, t('눌러서 다시 확인합니다.', 'Click to try again.'), () => void check(true))
    }
  }
  async function check(manual: boolean): Promise<void> {
    if (!manual && options().automaticUpdateMode === 'off') return
    if (busy) {
      if (manual)
        await ask({
          message: t('업데이트를 확인하거나 내려받고 있습니다.', 'An update check or download is in progress.'),
        })
      return
    }
    busy = true
    try {
      await (manual ? byHand() : byTimer())
    } finally {
      busy = false
    }
  }
  return check
}

/** show brings the window to the front (creating it if needed) and get returns that window. */
export function startUpdates(ko: boolean, options: UpdateDeps['options'], show: () => void, get: UpdateDeps['window']) {
  const window = () => {
    show()
    return get()
  }
  // Unless a reference is kept, the notification disappears when memory is cleaned up. It may be clicked much later.
  const held: { note?: Notification } = {}
  const tell: UpdateDeps['tell'] = (title, body, onClick) => {
    if (!Notification.isSupported()) return
    held.note = new Notification({ title, body })
    held.note.on('click', onClick)
    held.note.show()
  }
  let news: UpdateNews | undefined
  const changed: UpdateDeps['changed'] = (next) => {
    news = next
    get()?.webContents.send(UPDATE_NEWS, next)
  }
  const check = createUpdates({ ko, options, window, current: get, tell, changed })
  setTimeout(() => void check(false), 15000).unref()
  setInterval(() => void check(false), 6 * 60 * 60 * 1000).unref()
  return Object.assign(() => void check(true), { news: () => news })
}

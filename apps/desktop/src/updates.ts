import type { DesktopOptions } from '@pitter/protocol'
import { releaseAction, verifiedRelease } from './desktop-options.js'
import { app, dialog, Notification, session, shell, type BrowserWindow, type DownloadItem } from 'electron'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { UPDATE_NEWS } from './commands.js'
import { latest, releases, updateFor, verifyDownload } from './release.js'

// 일반 브라우저 다운로드와 섞이지 않는 메모리 세션에서만 받는다.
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

/** 아직 설치하지 않은 새 버전. ready는 설치 파일을 받아 두었다는 뜻이다. */
export type UpdateNews = { version: string; ready: boolean }

export type UpdateDeps = {
  ko: boolean
  options: () => DesktopOptions
  /** 물어볼 창을 앞에 띄워 준다. 없으면 만든다. */
  window: () => BrowserWindow | undefined
  /** 지금 있는 창. 띄우거나 앞으로 가져오지 않는다. */
  current: () => BrowserWindow | undefined
  /** OS 알림을 띄운다. */
  tell: (title: string, body: string, onClick: () => void) => void
  /** 새 버전을 찾았거나 받았다. 최신이면 undefined. OS 알림을 꺼 두어도 앱의 상태 줄에 보인다. */
  changed: (news: UpdateNews | undefined) => void
}

/** 업데이트를 확인하는 함수를 만든다. 사용자가 누른 확인은 창에서 묻고, 자동 확인은 OS 알림으로만 알린다. */
export function createUpdates({ ko, options, window, current, tell, changed }: UpdateDeps) {
  const t = (a: string, b: string) => (ko ? a : b)
  const verified = verifiedRelease(join(app.getPath('userData'), 'verified-release.txt'))
  let busy = false
  const failed = t('업데이트 확인 또는 파일 검증에 실패했습니다.', 'Update check or verification failed.')
  /** 이번 실행에서 이미 알린 버전. */
  let told = ''
  /**
   * 고른 단추의 번호를 준다. macOS에서는 부모 창이 없으면 비동기 함수라도 답할 때까지 메인 스레드를 막아,
   * 같은 프로세스의 서버까지 멈춘다. 그래서 늘 창에 붙이고, 붙일 창이 없거나 묻는 중에 사라지면 취소로 본다.
   */
  async function ask(o: Electron.MessageBoxOptions, w = window()): Promise<number> {
    const cancel = o.cancelId ?? 0
    if (!w) return cancel
    let closed = () => {}
    // 창이 파괴되면 대화 창은 답을 주지 않는다. 기다리기만 하면 다음 확인이 모두 막힌다.
    const gone = new Promise<number>((done) => (closed = () => done(cancel)))
    w.once('closed', closed)
    try {
      return await Promise.race([dialog.showMessageBox(w, o).then((r) => r.response), gone])
    } finally {
      if (!w.isDestroyed()) w.off('closed', closed)
    }
  }
  /**
   * 다운로드가 끝난 뒤처럼 누른 지 한참 지난 물음. 보이는 창이 있으면 앞으로 가져오지 않고 거기에 붙이고,
   * 없으면 창을 띄우지 않고 알림으로 알린다. 알림을 누르면 그때 창을 연다.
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
  /** 받을 새 버전. 자동 확인이 할 일이 없으면 off, 이미 최신이면 update가 없다. */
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
      /* 설치 파일은 이미 검증했다. 적지 못했으면 다음 확인 때 다시 받는다. */
    }
    return file
  }
  /** 받아 둔 설치 파일. 그 사이 바뀌었으면 쓰지 않는다. */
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
  /** 사용자가 누른 확인. 창에서 묻는다. */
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
  /** 자동 확인. 하던 일을 가로막지 않게 알림만 띄우고, 누르면 그때 창에서 묻는다. */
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

/** show는 창을 앞에 띄우고(없으면 만들고), get은 그 창을 준다. */
export function startUpdates(ko: boolean, options: UpdateDeps['options'], show: () => void, get: UpdateDeps['window']) {
  const window = () => {
    show()
    return get()
  }
  // 붙잡아 두지 않으면 메모리가 정리될 때 알림도 사라진다. 알림은 한참 뒤에 누를 수 있다.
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

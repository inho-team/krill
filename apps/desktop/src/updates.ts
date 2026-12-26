import type { DesktopOptions } from '@pitter/protocol'
import { releaseAction, verifiedRelease } from './desktop-options.js'
import { app, dialog, Notification, session, shell, type BrowserWindow, type DownloadItem } from 'electron'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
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

export type UpdateDeps = {
  ko: boolean
  options: () => DesktopOptions
  /** 물어볼 창을 앞에 띄워 준다. 없으면 만든다. */
  window: () => BrowserWindow | undefined
  /** OS 알림을 띄운다. */
  tell: (title: string, body: string, onClick: () => void) => void
}

/** 업데이트를 확인하는 함수를 만든다. 사용자가 누른 확인은 창에서 묻고, 자동 확인은 OS 알림으로만 알린다. */
export function createUpdates({ ko, options, window, tell }: UpdateDeps) {
  const t = (a: string, b: string) => (ko ? a : b)
  const verified = verifiedRelease(join(app.getPath('userData'), 'verified-release.txt'))
  let busy = false
  const failed = t('업데이트 확인 또는 파일 검증에 실패했습니다.', 'Update check or verification failed.')
  /** 이번 실행에서 이미 알린 버전. */
  let told = ''
  /**
   * 고른 단추의 번호를 준다. macOS에서는 부모 창이 없으면 비동기 함수라도 답할 때까지 메인 스레드를 막아,
   * 같은 프로세스의 서버까지 멈춘다. 그래서 늘 창에 붙이고, 붙일 창이 없으면 취소로 본다.
   */
  async function ask(o: Electron.MessageBoxOptions): Promise<number> {
    const w = window()
    return w ? (await dialog.showMessageBox(w, o)).response : (o.cancelId ?? 0)
  }
  async function offerInstaller(file: string) {
    const open = await ask({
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
    })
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
      verified.remember(digest)
    } catch {
      /* 설치 파일은 이미 검증했다. */
    }
    return file
  }
  /** 사용자가 누른 확인. 창에서 묻는다. */
  async function byHand() {
    try {
      const { update } = await find(true)
      const current = 'Pitter ' + app.getVersion()
      if (!update) {
        await ask({ message: t('최신 버전을 사용하고 있습니다.', 'You are up to date.'), detail: current })
        return
      }
      const choice = await ask({
        message: t('새 버전이 있습니다.', 'Update available'),
        detail: current + ' → ' + update.next + '\n' + update.name,
        buttons: [t('다운로드', 'Download'), t('나중에', 'Later')],
        cancelId: 1,
      })
      told = update.next
      if (choice === 0) await offerInstaller(await receive(update))
    } catch {
      const choice = await ask({
        type: 'warning',
        message: failed,
        buttons: [t('GitHub 릴리스 보기', 'View releases'), t('닫기', 'Close')],
        cancelId: 1,
      })
      if (choice === 0) await shell.openExternal(releases).catch(() => {})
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
      tell(
        t('새 버전을 내려받았습니다.', 'Update downloaded'),
        t('눌러서 설치 파일을 엽니다.', 'Click to open the installer.'),
        () => void offerInstaller(file),
      )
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
  const check = createUpdates({ ko, options, window, tell })
  setTimeout(() => void check(false), 15000).unref()
  setInterval(() => void check(false), 6 * 60 * 60 * 1000).unref()
  return () => void check(true)
}

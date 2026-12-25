import type { DesktopOptions } from '@pitter/protocol'
import { releaseAction, verifiedRelease } from './desktop-options.js'
import { app, dialog, session, shell, type DownloadItem } from 'electron'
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

export function startUpdates(ko: boolean, options: () => DesktopOptions) {
  const t = (a: string, b: string) => (ko ? a : b)
  const verified = verifiedRelease(join(app.getPath('userData'), 'verified-release.txt'))
  let busy = false
  let deferred = ''
  async function offerInstaller(file: string) {
    const open = await dialog.showMessageBox({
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
    if (open.response !== 0 || (await shell.openPath(file))) shell.showItemInFolder(file)
  }
  async function check(manual: boolean) {
    if (!manual && options().automaticUpdateMode === 'off') return
    if (busy) {
      if (manual)
        await dialog.showMessageBox({
          message: t('업데이트를 확인하거나 내려받고 있습니다.', 'An update check or download is in progress.'),
        })
      return
    }
    busy = true
    let requested = manual
    try {
      const response = await fetch(latest, {
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { 'User-Agent': 'pitter-desktop' },
      })
      if (!response.ok) throw Error('Release unavailable')
      const current = app.getVersion()
      const release = await response.json()
      const action = releaseAction(options(), release.published_at, manual)
      if (action === 'off') return
      const update = updateFor(release, current, process.platform, process.arch)
      if (!update) {
        if (manual)
          await dialog.showMessageBox({
            message: t('최신 버전을 사용하고 있습니다.', 'You are up to date.'),
            detail: 'Pitter ' + current,
          })
        return
      }
      const { next, name, url, digest } = update
      if (!manual && deferred === next) return
      if (action === 'auto' && verified.matches(digest)) return
      if (action === 'notify') {
        const choice = await dialog.showMessageBox({
          message: t('새 버전이 있습니다.', 'Update available'),
          detail: 'Pitter ' + current + ' → ' + next + '\n' + name,
          buttons: [t('다운로드', 'Download'), t('나중에', 'Later')],
          cancelId: 1,
        })
        if (choice.response !== 0) {
          deferred = next
          return
        }
      }
      requested = true
      const dir = await mkdtemp(join(app.getPath('downloads'), 'pitter-' + next + '-'))
      const file = join(dir, name)
      try {
        await download(url, file)
        await verifyDownload(file, digest)
      } catch (e) {
        await rm(dir, { recursive: true, force: true })
        throw e
      }
      deferred = next
      try {
        verified.remember(digest)
      } catch {
        /* 설치 파일은 이미 검증했다. */
      }
      await offerInstaller(file)
    } catch {
      if (requested) {
        const result = await dialog.showMessageBox({
          type: 'warning',
          message: t('업데이트 확인 또는 파일 검증에 실패했습니다.', 'Update check or verification failed.'),
          buttons: [t('GitHub 릴리스 보기', 'View releases'), t('닫기', 'Close')],
          cancelId: 1,
        })
        if (result.response === 0) await shell.openExternal(releases).catch(() => {})
      }
    } finally {
      busy = false
    }
  }
  setTimeout(() => void check(false), 15000).unref()
  setInterval(() => void check(false), 6 * 60 * 60 * 1000).unref()
  return () => void check(true)
}

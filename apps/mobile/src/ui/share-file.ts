import { Directory, File, Paths, type DownloadOptions } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { useState } from 'react'
import { Alert } from 'react-native'
import type { Files } from '../connection/api'
import { t } from '../i18n'
import { formatSize, nameOf } from '../state/files'
import { fileProblem } from './use-files'

/** Above this size, ask before downloading. */
const ASK_BYTES = 20 * 1024 * 1024

/** Asks if the file is large. false if cancelled. */
export const confirmBig = (size: number) =>
  new Promise<boolean>((done) => {
    if (size <= ASK_BYTES) return done(true)
    Alert.alert(t('file.share'), t('file.shareBig', { size: formatSize(size) }), [
      { text: t('settings.cancel'), style: 'cancel', onPress: () => done(false) },
      { text: t('file.continue'), onPress: () => done(true) },
    ])
  })

/** Downloads to the phone and passes it to another app. Previously downloaded files are deleted. Returns the reason if it could not be passed on. */
export async function shareDownload(
  uri: string,
  name: string,
  headers?: Record<string, string>,
  watch: Pick<DownloadOptions, 'onProgress' | 'signal'> = {},
): Promise<string> {
  if (!(await Sharing.isAvailableAsync())) return t('file.shareNone')
  const dir = new Directory(Paths.cache, 'shared')
  if (dir.exists) dir.delete()
  dir.create()
  const to = new File(dir, name)
  const saved = await File.downloadFileAsync(uri, to, { ...(headers ? { headers } : {}), ...watch }).catch(
    () => undefined,
  )
  if (watch.signal?.aborted) return ''
  if (!saved) return t('file.shareFailed', { detail: '' }).trim()
  await Sharing.shareAsync(saved.uri)
  return ''
}

/** Passes a worktree file to another app. */
export function useShare(source: Files | undefined, path: string) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const share = async () => {
    if (!source || busy) return
    setBusy(true)
    setProblem('')
    try {
      if (!(await Sharing.isAvailableAsync())) return setProblem(t('file.shareNone'))
      const size = await source.size(path)
      if (!(await confirmBig(size))) return
      const { uri, headers } = source.raw(path)
      setProblem(await shareDownload(uri, nameOf(path), headers))
    } catch (e) {
      setProblem(fileProblem(e))
    } finally {
      setBusy(false)
    }
  }
  return { share: () => void share(), busy, problem }
}

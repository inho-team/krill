import { Directory, File, Paths, type DownloadOptions } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { useState } from 'react'
import { Alert } from 'react-native'
import type { Files } from '../connection/api'
import { t } from '../i18n'
import { formatSize, nameOf } from '../state/files'
import { fileProblem } from './use-files'

/** 이보다 크면 내려받기 전에 묻는다. */
const ASK_BYTES = 20 * 1024 * 1024

/** 큰 파일이면 묻는다. 그만두면 false다. */
export const confirmBig = (size: number) =>
  new Promise<boolean>((done) => {
    if (size <= ASK_BYTES) return done(true)
    Alert.alert(t('file.share'), t('file.shareBig', { size: formatSize(size) }), [
      { text: t('settings.cancel'), style: 'cancel', onPress: () => done(false) },
      { text: t('file.continue'), onPress: () => done(true) },
    ])
  })

/** 폰에 내려받아 다른 앱으로 넘긴다. 앞서 내려받은 파일은 지운다. 넘기지 못했으면 까닭을 준다. */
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

/** 워크트리의 파일을 다른 앱으로 넘긴다. */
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

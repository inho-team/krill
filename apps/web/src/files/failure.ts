import { useCallback } from 'react'
import { fileFailureOf } from '../api/remote-files.js'
import { useI18n } from '../i18n/index.js'

/** 파일 일이 안 된 까닭을 화면의 말로 바꾼다. */
export function useFailureText(): (e: unknown) => string {
  const { t } = useI18n()
  return useCallback(
    (e) => {
      const failure = fileFailureOf(e)
      return failure ? t(`rf.fail.${failure}`) : e instanceof Error ? e.message : String(e)
    },
    [t],
  )
}

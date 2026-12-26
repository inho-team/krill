import { useCallback } from 'react'
import { fileFailureOf } from '../api/remote-files.js'
import { useI18n } from '../i18n/index.js'

/** Turns the reason a file task failed into UI text. */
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

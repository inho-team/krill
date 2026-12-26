import type { KnowledgeSpot } from '@pitter/protocol'
import { useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { ApiFailure } from '../api/client.js'
import type { MessageKey } from '../i18n/en.js'
import { useI18n, type Translate } from '../i18n/index.js'

const BY_CODE: Partial<Record<string, MessageKey>> = {
  knowledge_unavailable: 'knowledge.error.unavailable',
  not_found: 'knowledge.error.notFound',
  locked: 'knowledge.error.locked',
  internal: 'knowledge.error.internal',
}

/** conflict means something different per action, so the caller chooses the text. */
export function errorText(t: Translate, e: unknown, conflict?: MessageKey): string {
  if (e instanceof ApiFailure) {
    const key = e.error.code === 'conflict' ? conflict : BY_CODE[e.error.code]
    return key ? t(key) : e.message
  }
  return t('knowledge.error.offline')
}

/** Progress and errors of a pressed action. Cancelling in the unlock dialog is not shown as an error. */
export function useAction(conflict?: MessageKey) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await work()
    } catch (e) {
      if (!isDeclined(e)) setError(errorText(t, e, conflict))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

/** The page or row of a place in a source. Some sources have none. */
export function placeText(t: Translate, spot: Pick<KnowledgeSpot, 'page' | 'row'>): string {
  if (spot.page !== undefined) return t('knowledge.page', { n: spot.page })
  return spot.row === undefined ? '' : t('knowledge.row', { n: spot.row })
}

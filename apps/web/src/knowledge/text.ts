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

/** conflict는 하는 일마다 뜻이 달라 부르는 쪽이 문구를 정한다. */
export function errorText(t: Translate, e: unknown, conflict?: MessageKey): string {
  if (e instanceof ApiFailure) {
    const key = e.error.code === 'conflict' ? conflict : BY_CODE[e.error.code]
    return key ? t(key) : e.message
  }
  return t('knowledge.error.offline')
}

/** 누른 일의 진행과 오류. 사용자가 잠금 창에서 취소한 것은 오류로 보이지 않는다. */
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

/** 원문 자리의 쪽이나 행. 없는 자료도 있다. */
export function placeText(t: Translate, spot: Pick<KnowledgeSpot, 'page' | 'row'>): string {
  if (spot.page !== undefined) return t('knowledge.page', { n: spot.page })
  return spot.row === undefined ? '' : t('knowledge.row', { n: spot.row })
}

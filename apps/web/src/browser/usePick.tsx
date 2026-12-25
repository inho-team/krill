import type { BrowserSpaceView, PickedElement } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { PickIcon } from '../theme/icons.js'
import { BarButton, browserErrorText } from './AddressBar.js'
import { SendElementDialog } from './SendElementDialog.js'

/**
 * 이 칸에 놓인 페이지에서 요소를 골라 채팅에 보낸다. 페이지가 맥의 Pitter 창에 놓여 있을 때만 된다.
 * session: 먼저 고를 채팅(공간을 만든 세션).
 */
export function usePick(
  store: PitterStore,
  pageId: string | undefined,
  on: boolean,
  session?: BrowserSpaceView['session'],
): { button: ReactNode; below: ReactNode } {
  const { t } = useI18n()
  const [picking, setPicking] = useState(false)
  const [element, setElement] = useState<PickedElement>()
  const going = useRef<AbortController>(undefined)
  const can = on && pageId !== undefined && !!window.pitter?.browser
  const cancel = useCallback(() => {
    going.current?.abort()
    going.current = undefined
    setPicking(false)
  }, [])

  // 탭을 떠나거나 페이지가 바뀌면 끝낸다.
  useEffect(() => (can ? cancel : undefined), [can, pageId, cancel])
  // 페이지에 초점이 있으면 페이지 쪽에서, Pitter에 있으면 여기서 Esc를 듣는다.
  useEffect(() => {
    if (!picking) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && cancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picking, cancel])

  const start = () => {
    if (pageId === undefined) return
    const stop = new AbortController()
    going.current = stop
    setPicking(true)
    void store.client.browser
      .pick(pageId, stop.signal)
      .then(
        (e) => {
          if (e && !stop.signal.aborted) setElement(e)
        },
        (e: unknown) => {
          if (!stop.signal.aborted) store.notify(new Error(browserErrorText(e, t)))
        },
      )
      .finally(() => going.current === stop && cancel())
  }

  return {
    button: can && (
      <BarButton label={t('pick.start')} disabled={false} pressed={picking} onClick={picking ? cancel : start}>
        <PickIcon size={15} />
      </BarButton>
    ),
    below: (
      <>
        {picking && (
          <div role="status" style={{ flex: 'none', padding: '6px 10px 0', fontSize: 12, color: 'var(--text4)' }}>
            {t('pick.hint')}
          </div>
        )}
        {element && (
          <SendElementDialog
            store={store}
            element={element}
            {...(session ? { session } : {})}
            onClose={() => setElement(undefined)}
          />
        )}
      </>
    ),
  }
}

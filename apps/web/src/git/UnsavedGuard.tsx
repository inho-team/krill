import { useEffect } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { UI_FONT } from '../theme/fonts.js'
import { Button, Frame } from '../worktree/Frame.js'

/** Protects unsaved text. Asks here when a tab closes; for reload and app quit, the browser (main in the app) asks. */
export function UnsavedGuard({ store }: { store: PitterStore }) {
  const { t } = useI18n()
  const leaving = usePitter(store, (s) => s.leaving)
  const tab = usePitter(store, (s) => s.tabs.find((x) => x.id === leaving?.tabId))
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => store.hasUnsaved() && e.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [store])
  if (!leaving || (tab?.kind !== 'file' && tab?.kind !== 'remote-file')) return null
  const answer = (a: 'stay' | 'discard' | 'save') => () => void store.answerLeaving(a)
  return (
    <div className="kr" style={{ color: 'var(--text)', fontFamily: UI_FONT }}>
      <Frame
        title={t('leave.title')}
        phone={false}
        onClose={answer('stay')}
        footer={
          <>
            <Button phone={false} onClick={answer('discard')}>
              {t('leave.discard')}
            </Button>
            <Button phone={false} onClick={answer('stay')}>
              {t('leave.stay')}
            </Button>
            <Button phone={false} kind="primary" autoFocus onClick={answer('save')}>
              {t('leave.save')}
            </Button>
          </>
        }
      >
        <span style={{ fontSize: 13.5, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
          {t('leave.body', { path: tab.path })}
        </span>
      </Frame>
    </div>
  )
}

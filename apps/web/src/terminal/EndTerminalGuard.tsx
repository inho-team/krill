import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { UI_FONT } from '../theme/fonts.js'
import { Button, Frame } from '../worktree/Frame.js'

/** 프로그램이 도는 터미널을 끝내기 전에 묻는다. */
export function EndTerminalGuard({ store }: { store: PitterStore }) {
  const { t } = useI18n()
  const ending = usePitter(store, (s) => s.ending)
  if (!ending) return null
  const stay = () => store.answerEnding(false)
  return (
    <div className="kr" style={{ color: 'var(--text)', fontFamily: UI_FONT }}>
      <Frame
        title={t('term.endTitle')}
        phone={false}
        onClose={stay}
        footer={
          <>
            <Button phone={false} autoFocus onClick={stay}>
              {t('add.cancel')}
            </Button>
            <Button phone={false} kind="danger" onClick={() => store.answerEnding(true)}>
              {t('tabs.closeTerminal')}
            </Button>
          </>
        }
      >
        <span style={{ fontSize: 13.5, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
          {ending.state === 'unknown'
            ? t('term.endUnknown')
            : ending.program
              ? t('term.endRunning', { program: ending.program })
              : t('term.endBusy')}
        </span>
      </Frame>
    </div>
  )
}

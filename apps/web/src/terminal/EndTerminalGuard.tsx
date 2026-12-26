import { useState } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { setAsksBefore, type ClosePrompt } from '../chrome/close-prompts.js'
import { tabTitle } from '../chrome/TabRow.js'
import { useI18n } from '../i18n/index.js'
import { UI_FONT } from '../theme/fonts.js'
import { Button, Frame } from '../worktree/Frame.js'

function Ask(p: {
  what: ClosePrompt
  title: string
  body: string
  name?: string
  action: string
  never: string
  answer(yes: boolean): void
}) {
  const { t } = useI18n()
  const [never, setNever] = useState(false)
  return (
    <div className="kr" style={{ color: 'var(--text)', fontFamily: UI_FONT }}>
      <Frame
        title={p.title}
        phone={false}
        onClose={() => p.answer(false)}
        footer={
          <>
            <Button phone={false} autoFocus onClick={() => p.answer(false)}>
              {t('add.cancel')}
            </Button>
            <Button
              phone={false}
              kind="danger"
              onClick={() => {
                if (never) setAsksBefore(p.what, false)
                p.answer(true)
              }}
            >
              {p.action}
            </Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 12, fontSize: 13.5, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
          <span>{p.body}</span>
          {p.name && <strong style={{ fontWeight: 600 }}>{p.name}</strong>}
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text3)' }}>
            <input type="checkbox" checked={never} onChange={(e) => setNever(e.currentTarget.checked)} />
            {p.never}
          </label>
        </div>
      </Frame>
    </div>
  )
}

/** Asks before ending a terminal with a running program or closing a pinned tab. */
export function EndTerminalGuard({ store }: { store: PitterStore }) {
  const { t } = useI18n()
  const ending = usePitter(store, (s) => s.ending)
  const closing = usePitter(store, (s) => s.closingPinned)
  const tab = usePitter(store, (s) => (closing ? s.tabs.find((x) => x.id === closing.tabId) : undefined))
  if (closing && tab)
    return (
      <Ask
        key={closing.tabId}
        what="pinned"
        title={t('tabs.pinnedTitle')}
        body={t(closing.end ? 'tabs.pinnedEnd' : 'tabs.pinnedBody')}
        name={tabTitle(tab)}
        action={t(closing.end ? 'tabs.closeTerminal' : 'tabs.closeTab')}
        never={t('tabs.pinnedNever')}
        answer={store.answerPinned}
      />
    )
  if (!ending) return null
  return (
    <Ask
      key={ending.pane.terminalId}
      what="running"
      title={t('term.endTitle')}
      body={
        ending.state === 'unknown'
          ? t('term.endUnknown')
          : ending.program
            ? t('term.endRunning', { program: ending.program })
            : t('term.endBusy')
      }
      action={t('tabs.closeTerminal')}
      never={t('term.endNever')}
      answer={store.answerEnding}
    />
  )
}

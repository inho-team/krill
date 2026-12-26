import type { ComputerAsk } from '@pitter/protocol'
import { useState } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

/** Above the chat input: the card requesting app control, the in-control indicator with Stop, and turning a refusal into permission. */
export function ChatComputer({
  store,
  hostId,
  sessionId,
  mobile,
}: {
  store: PitterStore
  hostId: string
  sessionId: string
  mobile: boolean
}) {
  const { t } = useI18n()
  const allAsks = usePitter(store, (s) => s.computerAsks)
  const allUses = usePitter(store, (s) => s.computerUses)
  /** The answer sent. The card disappears when the server sends a new list. */
  const [busy, setBusy] = useState<string>()
  const mine = (x: { session: { hostId: string; sessionId: string } }) =>
    x.session.hostId === hostId && x.session.sessionId === sessionId
  const asks = allAsks.filter(mine)
  const uses = allUses.filter(mine)
  if (!asks.length && !uses.length) return null

  const run = (id: string, work: Promise<void>) => {
    setBusy(id)
    work.catch((e: unknown) => {
      setBusy(undefined)
      store.notify(e)
    })
  }
  const { computer } = store.client
  const allowed = new Map<string, string[]>()
  for (const u of uses) if (u.state === 'allowed') allowed.set(u.host, [...(allowed.get(u.host) ?? []), u.app.name])
  const button = {
    flex: 'none',
    height: mobile ? 44 : 28,
    padding: '0 12px',
    borderRadius: 8,
    border: '1px solid var(--line2)',
    fontSize: 12.5,
    color: 'var(--text)',
  } as const
  const line = { display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5, color: 'var(--text3)' } as const

  return (
    <div
      style={{
        flex: 'none',
        maxWidth: 768,
        width: '100%',
        margin: '0 auto',
        padding: mobile ? '10px 16px 0' : '10px 24px 0',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      {allowed.size > 0 && (
        <div style={line}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {[...allowed].map(([host, apps]) => (
              <div key={host} style={{ overflowWrap: 'anywhere' }}>
                {t('computer.using', { apps: apps.join(', '), host })}
              </div>
            ))}
          </div>
          <button
            style={{ ...button, color: 'var(--redtext)' }}
            onClick={() => computer.stop({ hostId, sessionId }).catch(store.notify)}
          >
            {t('computer.stop')}
          </button>
        </div>
      )}
      {uses
        .filter((u) => u.state === 'denied')
        .map((u) => (
          <div key={u.id} style={line}>
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              {t('computer.denied', { app: u.app.name, host: u.host })}
            </span>
            <button
              style={button}
              aria-label={`${u.app.name} ${t('computer.permit')}`}
              onClick={() => computer.permit(u.id).catch(store.notify)}
            >
              {t('computer.permit')}
            </button>
          </div>
        ))}
      {asks.map((a) => (
        <Card
          key={a.id}
          ask={a}
          busy={busy === a.id}
          mobile={mobile}
          onAnswer={(allow) => run(a.id, computer.answer(a.id, allow))}
        />
      ))}
    </div>
  )
}

function Card({
  ask,
  busy,
  mobile,
  onAnswer,
}: {
  ask: ComputerAsk
  busy: boolean
  mobile: boolean
  onAnswer(allow: boolean): void
}) {
  const { t } = useI18n()
  const at = { app: ask.app.name, host: ask.host }
  const title = t(ask.kind === 'use' ? 'computer.ask.use' : 'computer.ask.front', at)
  const facts =
    ask.kind === 'use'
      ? [
          ...(ask.running
            ? ask.launch
              ? [t('computer.ask.launch', { launch: ask.launch })]
              : []
            : [t('computer.ask.closed', { launch: ask.launch ?? ask.app.id })]),
          ...(ask.browser ? [t('computer.ask.browser')] : []),
          t('computer.ask.useMeaning'),
        ]
      : [
          [
            `${t(`computer.act.${ask.action}`)}${ask.on ? `: ${ask.on}` : ''}`,
            ...(ask.chars === undefined ? [] : [t('computer.ask.chars', { n: ask.chars })]),
          ].join(' '),
          t('computer.ask.frontMeaning'),
        ]
  const button = {
    flex: mobile ? 1 : 'none',
    height: mobile ? 44 : 32,
    padding: '0 14px',
    borderRadius: 8,
    opacity: busy ? 0.45 : 1,
  } as const
  return (
    <div
      role="group"
      aria-label={title}
      style={{
        padding: '12px 14px',
        border: '1px solid var(--line2)',
        borderRadius: 10,
        background: 'var(--surface)',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        fontSize: 12.5,
        lineHeight: 1.5,
        color: 'var(--text3)',
        overflowWrap: 'anywhere',
      }}
    >
      <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{title}</span>
      <span className="mono" style={{ fontSize: 11.5, color: 'var(--muted)' }}>
        {ask.app.id}
      </span>
      <span style={{ fontSize: 13, color: 'var(--text2)' }}>{t('computer.ask.reason', { reason: ask.reason })}</span>
      {facts.map((f) => (
        <span key={f}>{f}</span>
      ))}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
        <button
          disabled={busy}
          onClick={() => onAnswer(false)}
          style={{ ...button, border: '1px solid var(--line2)', color: 'var(--text)' }}
        >
          {t('computer.ask.deny')}
        </button>
        <button
          disabled={busy}
          onClick={() => onAnswer(true)}
          style={{ ...button, background: 'var(--accent-fill)', color: 'var(--accent-on)', fontWeight: 600 }}
        >
          {t(ask.kind === 'use' ? 'computer.ask.allow' : 'computer.ask.allowOnce')}
        </button>
      </div>
    </div>
  )
}

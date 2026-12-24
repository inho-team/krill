import { elementMessage, type BrowserSpaceView, type PickedElement } from '@pitter/protocol'
import { useState } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame, fieldLabel, ghostBtn, input, primaryBtn } from '../team/DialogFrame.js'
import { browserErrorText } from './AddressBar.js'

const keyOf = (s: { hostId: string; sessionId: string }) => `${s.hostId}/${s.sessionId}`
const box = { borderRadius: 8, border: '1px solid var(--line2)', background: 'var(--bg)' } as const

/** 고른 요소를 채팅에 보낸다. 보낼 글과 그림을 그대로 보여 준다. */
export function SendElementDialog({
  store,
  element,
  session,
  onClose,
}: {
  store: PitterStore
  element: PickedElement
  session?: NonNullable<BrowserSpaceView['session']>
  onClose(): void
}) {
  const { t } = useI18n()
  const hosts = usePitter(store, (s) => s.hosts)
  const agents = usePitter(store, (s) => s.agents)
  const members = usePitter(store, (s) => s.members)
  const first = session && keyOf(session)
  const chats = hosts
    .flatMap((h) =>
      (agents[h.id] ?? []).flatMap((s) => {
        // 터미널에서 도는 에이전트는 채팅이 아니다.
        if (s.terminalId) return []
        const member = members.find((m) => m.session && keyOf(m.session) === keyOf(s))
        const name = member && member.name !== s.title ? `${member.name} · ${s.title}` : s.title
        return { ...s, key: keyOf(s), label: hosts.length > 1 ? `${name} (${h.name})` : name }
      }),
    )
    .toSorted((a, b) => Number(b.key === first) - Number(a.key === first) || b.updatedAt - a.updatedAt)
  const [picked, setPicked] = useState<string>()
  const [say, setSay] = useState('')
  const [withImage, setWithImage] = useState(true)
  const [state, setState] = useState<'edit' | 'busy' | 'sent'>('edit')
  const [failed, setFailed] = useState<string>()

  // 어느 채팅인지 분명할 때만 미리 고른다.
  const only = chats.length === 1 ? chats[0] : undefined
  const to = chats.find((c) => c.key === (picked ?? first)) ?? (picked === undefined ? only : undefined)
  const text = elementMessage(element, say)
  const image = withImage ? element.image : undefined
  const ready = state === 'edit' && !!to && !!say.trim()
  const send = () => {
    if (!to || !ready) return
    setState('busy')
    setFailed(undefined)
    void store.client.browser
      .send({ hostId: to.hostId, sessionId: to.sessionId, text, ...(image ? { image } : {}) })
      .then(
        () => setState('sent'),
        (e: unknown) => {
          setFailed(browserErrorText(e, t))
          setState('edit')
        },
      )
  }

  if (state === 'sent')
    return (
      <DialogFrame
        title={t('pick.title')}
        maxWidth={560}
        zIndex={44}
        onClose={onClose}
        footer={
          <>
            <button onClick={onClose} style={ghostBtn}>
              {t('pick.close')}
            </button>
            <button
              autoFocus
              onClick={() => {
                onClose()
                if (to) store.attachAgent(to.hostId, to.sessionId)
              }}
              style={primaryBtn}
            >
              {t('pick.open')}
            </button>
          </>
        }
      >
        <p role="status" style={{ margin: 0, padding: 20, fontSize: 14 }}>
          {t('pick.sent')}
        </p>
      </DialogFrame>
    )

  return (
    <DialogFrame
      title={t('pick.title')}
      maxWidth={560}
      zIndex={44}
      onClose={onClose}
      footer={
        <>
          {failed && (
            <span role="alert" style={{ flex: 1, fontSize: 12, color: 'var(--redtext)' }}>
              {failed}
            </span>
          )}
          <button onClick={onClose} style={ghostBtn}>
            {t('member.cancel')}
          </button>
          <button disabled={!ready} onClick={send} style={{ ...primaryBtn, opacity: ready ? 1 : 0.5 }}>
            {t('pick.send')}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 20 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={fieldLabel}>{t('pick.say')}</span>
          <textarea
            autoFocus
            rows={3}
            maxLength={8000}
            placeholder={t('pick.sayHint')}
            value={say}
            onChange={(e) => setSay(e.target.value)}
            style={{ ...input, height: 'auto', padding: '8px 12px', lineHeight: 1.5, resize: 'vertical' }}
          />
        </label>
        {chats.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: 'var(--redtext)' }}>{t('pick.none')}</p>
        ) : (
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={fieldLabel}>{t('pick.to')}</span>
            <select value={to?.key ?? ''} onChange={(e) => setPicked(e.target.value)} style={input}>
              {!to && <option value="">{t('pick.choose')}</option>}
              {chats.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {element.image ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={withImage} onChange={(e) => setWithImage(e.target.checked)} />
              {t('pick.withImage')}
            </label>
            <img
              alt=""
              src={`data:image/png;base64,${element.image}`}
              style={{
                ...box,
                alignSelf: 'flex-start',
                maxWidth: '100%',
                maxHeight: 200,
                objectFit: 'contain',
                opacity: withImage ? 1 : 0.35,
              }}
            />
          </div>
        ) : (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text4)' }}>
            {t(element.noImage === 'secret' ? 'pick.secret' : 'pick.noImage')}
          </p>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={fieldLabel}>{t('pick.preview')}</span>
          <pre
            aria-label={t('pick.preview')}
            tabIndex={0}
            className="mono"
            style={{
              ...box,
              margin: 0,
              padding: '8px 12px',
              maxHeight: 180,
              overflow: 'auto',
              fontSize: 12,
              lineHeight: 1.5,
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              color: 'var(--text4)',
            }}
          >
            {say.trim() ? text : text.trimStart()}
          </pre>
        </div>
      </div>
    </DialogFrame>
  )
}

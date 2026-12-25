import {
  notesMessage,
  PAGE_IMAGES_MAX,
  type BrowserSpaceView,
  type PageNote,
  type PickedElement,
} from '@pitter/protocol'
import { useState } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame, fieldLabel, ghostBtn, input, primaryBtn } from '../team/DialogFrame.js'
import { browserErrorText } from './AddressBar.js'
import { PastedImages, pastedImages } from './NoteCard.js'

const keyOf = (s: { hostId: string; sessionId: string }) => `${s.hostId}/${s.sessionId}`
const box = { borderRadius: 8, border: '1px solid var(--line2)', background: 'var(--bg)' } as const

/** images: 사용자가 붙인 그림. withImage를 꺼도 보낸다. */
export type Note = PageNote & { id: number; withImage: boolean; images?: string[] }
type NotePatch = Partial<Pick<Note, 'say' | 'ask' | 'withImage' | 'images'>>
export const elementsOf = (n: PageNote): PickedElement[] => ('element' in n ? [n.element, ...(n.others ?? [])] : [])
const picturesOf = (n: Note): string[] =>
  'element' in n ? elementsOf(n).flatMap((e) => e.image ?? []) : [n.drawing.image]

/** 그림(base64 PNG)을 클립보드에 넣는다. */
export async function copyImage(png: string): Promise<void> {
  const blob = new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: 'image/png' })
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
}

/** 페이지에 남긴 메모를 고치고 채팅에 보낸다. 보낼 글과 그림을 그대로 보여 준다. */
export function NotesDialog({
  store,
  notes,
  session,
  onChange,
  onMore,
  onClose,
}: {
  store: PitterStore
  notes: Note[]
  session?: NonNullable<BrowserSpaceView['session']>
  onChange(notes: Note[]): void
  /** 요소를 하나 더 고른다. 더 담을 수 없으면 없다. */
  onMore?(): void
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
  const [copied, setCopied] = useState<number | 'text'>()
  const [state, setState] = useState<'edit' | 'busy' | 'sent'>('edit')
  const [failed, setFailed] = useState<string>()

  // 어느 채팅인지 분명할 때만 미리 고른다.
  const only = chats.length === 1 ? chats[0] : undefined
  const to = chats.find((c) => c.key === (picked ?? first)) ?? (picked === undefined ? only : undefined)
  const images: string[] = []
  const at = notes.map((n) =>
    [...(n.withImage ? picturesOf(n) : []), ...(n.images ?? [])].map((image) => images.push(image)),
  )
  const tooMany = images.length > PAGE_IMAGES_MAX
  const text = notesMessage(notes, at)
  const ready = state === 'edit' && !!to && !tooMany && notes.every((n) => n.say.trim())
  const patch = (id: number, p: NotePatch) => onChange(notes.map((n) => (n.id === id ? { ...n, ...p } : n)))
  const drop = (id: number) => {
    const rest = notes.filter((n) => n.id !== id)
    onChange(rest)
    if (!rest.length) onClose()
  }
  const copy = (what: number | 'text', work: Promise<void>) => void work.then(() => setCopied(what), store.notify)
  const send = () => {
    if (!to || !ready) return
    setState('busy')
    setFailed(undefined)
    void store.client.browser
      .send({ hostId: to.hostId, sessionId: to.sessionId, text, ...(images.length ? { images } : {}) })
      .then(
        () => setState('sent'),
        (e: unknown) => {
          setFailed(browserErrorText(e, t))
          setState('edit')
        },
      )
  }

  const finish = () => {
    onChange([])
    onClose()
  }
  if (state === 'sent')
    return (
      <DialogFrame
        title={t('pick.title')}
        maxWidth={560}
        zIndex={44}
        onClose={finish}
        footer={
          <>
            <button onClick={finish} style={ghostBtn}>
              {t('pick.close')}
            </button>
            <button
              autoFocus
              onClick={() => {
                finish()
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
          {(failed || tooMany) && (
            <span role="alert" style={{ flex: 1, fontSize: 12, color: 'var(--redtext)' }}>
              {tooMany ? t('pick.tooManyImages', { n: PAGE_IMAGES_MAX }) : failed}
            </span>
          )}
          <button onClick={() => copy('text', navigator.clipboard.writeText(text.trimStart()))} style={ghostBtn}>
            {t(copied === 'text' ? 'pick.copied' : 'pick.copyText')}
          </button>
          {onMore && (
            <button onClick={onMore} style={ghostBtn}>
              {t('pick.more')}
            </button>
          )}
          <button disabled={!ready} onClick={send} style={{ ...primaryBtn, opacity: ready ? 1 : 0.5 }}>
            {t('pick.send')}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 20 }}>
        {notes.map((n, i) => (
          <NoteFields
            key={n.id}
            note={n}
            focus={i === notes.length - 1}
            {...(notes.length > 1 ? { index: i + 1 } : {})}
            copied={copied === n.id}
            onPatch={(p) => patch(n.id, p)}
            onCopy={(png) => copy(n.id, copyImage(png))}
            onDrop={() => drop(n.id)}
            onFail={store.notify}
          />
        ))}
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
            {text.trimStart()}
          </pre>
        </div>
      </div>
    </DialogFrame>
  )
}

function NoteFields(p: {
  note: Note
  /** 여럿일 때의 번호. */
  index?: number
  focus: boolean
  copied: boolean
  onPatch(p: NotePatch): void
  onFail(e: unknown): void
  onCopy(png: string): void
  onDrop(): void
}) {
  const { t } = useI18n()
  const { note } = p
  const pictures = picturesOf(note)
  const elements = elementsOf(note)
  const name =
    elements.length > 1
      ? t('pick.elements', { n: elements.length, first: elements[0]!.selector })
      : (elements[0]?.selector ?? t('pick.drawing'))
  return (
    <div role="group" aria-label={p.index ? `${p.index}. ${name}` : name} className="browser-note">
      {p.index && (
        <header>
          <b>{p.index}</b>
          <span className="browser-clip mono" title={name}>
            {name}
          </span>
        </header>
      )}
      <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={fieldLabel}>{t('pick.say')}</span>
        <textarea
          autoFocus={p.focus}
          rows={3}
          maxLength={8000}
          placeholder={t(note.ask ? 'pick.askHint' : 'pick.sayHint')}
          value={note.say}
          onChange={(e) => p.onPatch({ say: e.target.value })}
          onPaste={(e) => pastedImages(e, (more) => p.onPatch({ images: [...(note.images ?? []), ...more] }), p.onFail)}
          style={{ ...input, height: 'auto', padding: '8px 12px', lineHeight: 1.5, resize: 'vertical' }}
        />
      </label>
      <PastedImages images={note.images ?? []} onChange={(images) => p.onPatch({ images })} />
      <div className="browser-note-row">
        <label>
          <input type="checkbox" checked={note.ask === true} onChange={(e) => p.onPatch({ ask: e.target.checked })} />
          {t('pick.ask')}
        </label>
        {pictures.length > 0 && 'element' in note && (
          <label>
            <input
              type="checkbox"
              checked={note.withImage}
              onChange={(e) => p.onPatch({ withImage: e.target.checked })}
            />
            {t('pick.withImage')}
          </label>
        )}
        <span style={{ flex: 1 }} />
        {pictures[0] && (
          <button type="button" className="text" onClick={() => p.onCopy(pictures[0]!)}>
            {t(p.copied ? 'pick.copied' : 'pick.copyImage')}
          </button>
        )}
        <button type="button" className="text" onClick={p.onDrop}>
          {t('pick.drop')}
        </button>
      </div>
      {pictures.map((image, i) => (
        <img
          key={i}
          alt=""
          src={`data:image/png;base64,${image}`}
          style={{
            ...box,
            alignSelf: 'flex-start',
            maxWidth: '100%',
            maxHeight: elements.length > 1 ? 90 : 200,
            objectFit: 'contain',
            opacity: note.withImage ? 1 : 0.35,
          }}
        />
      ))}
      {elements.some((e) => !e.image) && (
        <p style={{ margin: 0, fontSize: 12, color: 'var(--text4)' }}>
          {t(elements.some((e) => e.noImage === 'secret') ? 'pick.secret' : 'pick.noImage')}
        </p>
      )}
    </div>
  )
}

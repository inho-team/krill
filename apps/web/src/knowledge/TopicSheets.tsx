import { KnowledgeTopicKind, KnowledgeTopicName, type KnowledgeTopic } from '@pitter/protocol'
import { useState } from 'react'
import type { KnowledgeClient } from '../api/knowledge.js'
import { useI18n } from '../i18n/index.js'
import { input } from '../team/DialogFrame.js'
import { CancelButton, MainButton, Problem, Sheet } from './Sheet.js'
import { useAction } from './text.js'

type Common = { client: KnowledgeClient; onClose(): void }

function NameField({ value, onChange }: { value: string; onChange(v: string): void }) {
  const { t } = useI18n()
  const bad = value.trim() !== '' && !KnowledgeTopicName.safeParse(value).success
  return (
    <label className="kn-field">
      <span>{t('knowledge.topic.name')}</span>
      <input
        data-first
        style={input}
        value={value}
        placeholder={t('knowledge.topic.namePlaceholder')}
        aria-invalid={bad || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {bad && <small className="kn-bad">{t('knowledge.topic.badName')}</small>}
    </label>
  )
}

export function NewTopicSheet({ client, onClose, onMade }: Common & { onMade(topic: KnowledgeTopic): void }) {
  const { t } = useI18n()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<KnowledgeTopicKind>('dev')
  const { busy, error, run } = useAction('knowledge.topic.sameName')
  const ok = KnowledgeTopicName.safeParse(name).success && !busy
  const make = () =>
    run(async () => {
      onMade(await client.createTopic({ name, kind }))
    })
  return (
    <Sheet
      title={t('knowledge.topic.new')}
      onClose={onClose}
      footer={
        <>
          <CancelButton onClick={onClose} />
          <MainButton disabled={!ok} onClick={() => void make()}>
            {t('knowledge.topic.make')}
          </MainButton>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (ok) void make()
        }}
      >
        <NameField value={name} onChange={setName} />
        <fieldset className="kn-field kn-kinds">
          <legend>{t('knowledge.topic.kind')}</legend>
          {KnowledgeTopicKind.options.map((k) => (
            <label key={k}>
              <input type="radio" name="kn-kind" checked={kind === k} onChange={() => setKind(k)} />
              <span>
                {t(`knowledge.kind.${k}`)}
                <small>{t(k === 'work' ? 'knowledge.topic.startsOff' : 'knowledge.topic.startsOn')}</small>
              </span>
            </label>
          ))}
        </fieldset>
      </form>
      <Problem>{error}</Problem>
    </Sheet>
  )
}

/** Name, sending to AI, deleting. */
export function TopicSheet(p: Common & { topic: KnowledgeTopic; onDelete(): void }) {
  const { t } = useI18n()
  const { client, topic, onClose } = p
  const [name, setName] = useState(topic.name)
  const [ai, setAi] = useState(topic.ai)
  const [agreed, setAgreed] = useState(false)
  const { busy, error, run } = useAction('knowledge.topic.sameName')
  const turningOn = ai && !topic.ai
  const changed = name.trim() !== topic.name || ai !== topic.ai
  const ok = changed && !busy && KnowledgeTopicName.safeParse(name).success && (!turningOn || agreed)
  const save = () =>
    run(async () => {
      await client.updateTopic(topic.id, {
        ...(name.trim() === topic.name ? {} : { name }),
        ...(ai === topic.ai ? {} : { ai }),
      })
      onClose()
    })
  return (
    <Sheet
      title={t('knowledge.topic.settings')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="kn-delete" onClick={p.onDelete}>
            {t('knowledge.topic.delete')}
          </button>
          <CancelButton onClick={onClose} />
          <MainButton disabled={!ok} onClick={() => void save()}>
            {t('knowledge.save')}
          </MainButton>
        </>
      }
    >
      <NameField value={name} onChange={setName} />
      <label className="kn-check">
        <input type="checkbox" checked={ai} onChange={(e) => setAi(e.target.checked)} />
        <span>
          {t('knowledge.ai.allow')}
          <small>{t('knowledge.ai.allowHint')}</small>
        </span>
      </label>
      {turningOn && (
        <label className="kn-check kn-warn">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>{t(topic.kind === 'work' ? 'knowledge.ai.agreeWork' : 'knowledge.ai.agree')}</span>
        </label>
      )}
      {!ai && topic.ai && <p className="kn-warn">{t('knowledge.ai.already')}</p>}
      <p className="kn-note">{t('knowledge.ai.limit')}</p>
      <Problem>{error}</Problem>
    </Sheet>
  )
}

/** Confirms something irreversible. Shows the target's name. */
export function DeleteSheet(p: {
  title: string
  name: string
  note: string
  work(): Promise<void>
  onClose(): void
  onDone(): void
}) {
  const { t } = useI18n()
  const { busy, error, run } = useAction()
  return (
    <Sheet
      title={p.title}
      onClose={p.onClose}
      footer={
        <>
          <CancelButton onClick={p.onClose} />
          <button
            type="button"
            className="kn-delete-now"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await p.work()
                p.onDone()
              })
            }
          >
            {t('knowledge.delete')}
          </button>
        </>
      }
    >
      <p className="kn-target">{p.name}</p>
      <p className="kn-note">{p.note}</p>
      <Problem>{error}</Problem>
    </Sheet>
  )
}

/** The knowledge folder's location and reindexing. The location comes only in the Mac window. */
export function FolderSheet({ client, dir, onClose }: Common & { dir: string | undefined }) {
  const { t } = useI18n()
  const [path, setPath] = useState(dir ?? '')
  const [done, setDone] = useState(false)
  const { busy, error, run } = useAction()
  const next = path.trim()
  const act = (work: () => Promise<void>) => {
    setDone(false)
    void run(async () => {
      await work()
      setDone(true)
    })
  }
  return (
    <Sheet
      title={t('knowledge.folder')}
      onClose={onClose}
      footer={<CancelButton label={t('add.close')} onClick={onClose} />}
    >
      {dir !== undefined && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (next && next !== dir && !busy) act(() => client.moveFolder(next))
          }}
        >
          <label className="kn-field">
            <span>{t('knowledge.folder.path')}</span>
            <input style={input} value={path} spellCheck={false} onChange={(e) => setPath(e.target.value)} />
            <small>{t('knowledge.folder.moveHint')}</small>
          </label>
          <button className="kn-btn" disabled={busy || !next || next === dir}>
            {t('knowledge.folder.move')}
          </button>
        </form>
      )}
      <div>
        <p className="kn-note">{t('knowledge.folder.reindexHint')}</p>
        <button type="button" className="kn-btn" disabled={busy} onClick={() => act(() => client.reindex())}>
          {t('knowledge.folder.reindex')}
        </button>
      </div>
      <p role="status" className="kn-note">
        {busy ? t('knowledge.working') : done ? t('knowledge.done') : ''}
      </p>
      <Problem>{error}</Problem>
    </Sheet>
  )
}

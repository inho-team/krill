import {
  KNOWLEDGE_QUESTION_MAX,
  type KnowledgeAnswer,
  type KnowledgeSource,
  type KnowledgeSpot,
  type KnowledgeTopicView,
} from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { chatEnter } from '../agent/send-shortcut.js'
import type { PitterClient } from '../api/client.js'
import type { MessageKey } from '../i18n/en.js'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { BackIcon } from '../theme/icons.js'
import { Answer } from './Answer.js'
import { CancelButton, MainButton, Problem, Sheet } from './Sheet.js'
import { errorText, useAction } from './text.js'
import { useLive, useSourceLookup } from './use-knowledge.js'

/** Whether it was explained once what is sent. Once per device. */
const TOLD = 'pitter.knowledge.told'
const told = () => {
  try {
    return localStorage.getItem(TOLD) === '1'
  } catch {
    return false
  }
}
const remember = () => {
  try {
    localStorage.setItem(TOLD, '1')
  } catch {
    // If it cannot be saved, it is explained again next time.
  }
}

/** Why a question cannot be asked now. */
function whyNot(
  available: boolean,
  topic: KnowledgeTopicView,
  sources: KnowledgeSource[] | undefined,
): MessageKey | undefined {
  if (!available) return 'knowledge.error.unavailable'
  if (!topic.ai) return 'knowledge.ask.aiOff'
  if (!sources) return 'knowledge.loading'
  if (!sources.length) return 'knowledge.ask.noSources'
  const ready = sources.filter((s) => s.status === 'ready')
  if (!ready.length)
    return sources.some((s) => s.status === 'reading') ? 'knowledge.ask.reading' : 'knowledge.ask.unreadable'
  return ready.some((s) => s.ai) ? undefined : 'knowledge.ask.allOff'
}

/** The opening text of a topic with no questions yet. */
const START: Partial<Record<string, MessageKey>> = {
  'knowledge.ask.noSources': 'knowledge.start.noSources',
  'knowledge.ask.aiOff': 'knowledge.start.aiOff',
}

type Props = {
  client: PitterClient
  available: boolean
  topic: KnowledgeTopicView
  sources: KnowledgeSource[] | undefined
  draft: string
  onDraft(text: string): void
  /** The conversation being viewed. 'new' starts a new one. Without it, the last conversation. */
  thread: string | undefined
  onThread(id: string): void
  onSpot(sourceId: string, spot?: KnowledgeSpot): void
  onSettings(): void
  onBack(): void
}

/** Questions and answers. */
export function Talk(p: Props) {
  const { t } = useI18n()
  const { client, topic, sources } = p
  const live = useLive(client, topic.id, () => client.knowledge.answers(topic.id))
  /** What was just asked. Visible even before the list is reread. */
  const [fresh, setFresh] = useState<KnowledgeAnswer>()
  const list = live.data ?? []
  const answers = fresh && !list.some((a) => a.id === fresh.id) ? [...list, fresh] : list
  const threads = answers.filter((a) => a.id === a.threadId).reverse()
  const thread = p.thread ?? answers.at(-1)?.threadId ?? 'new'
  const shown = answers.filter((a) => a.threadId === thread)
  const lookup = useSourceLookup(
    client,
    topic.id,
    sources,
    shown.flatMap((a) => a.sent),
  )
  const [asking, setAsking] = useState<{ question: string; retry: boolean }>()
  const { busy, error, run } = useAction('knowledge.ask.busy')
  const running = shown.some((a) => a.status === 'running')
  const why = whyNot(p.available, topic, sources)

  const send = ({ question, retry }: { question: string; retry: boolean }) =>
    run(async () => {
      const answer = await client.knowledge.ask({
        topicId: topic.id,
        question,
        ...(thread === 'new' || !shown.length ? {} : { threadId: thread }),
      })
      setFresh(answer)
      p.onThread(answer.threadId)
      if (!retry) p.onDraft('')
    })
  const ask = (question: string, retry = false) => {
    if (busy || running || why || !question.trim()) return
    if (told()) void send({ question, retry })
    else setAsking({ question, retry })
  }

  const end = useRef<HTMLDivElement>(null)
  const last = shown.at(-1)
  const lastKey = last && `${last.id}:${last.status}`
  useEffect(() => {
    if (lastKey) end.current?.scrollIntoView({ block: 'end' })
  }, [lastKey])

  return (
    <>
      <div inert={!!asking} className="kn-talk-in">
        <TalkHead {...p} threads={threads} thread={thread} />
        <div className="kn-answers" role="log" aria-label={t('knowledge.answers')}>
          {live.error !== undefined && <Problem>{errorText(t, live.error)}</Problem>}
          {!shown.length && (live.data || live.error !== undefined) && (
            <div className="kn-start">
              <strong>{t(START[why ?? ''] ?? 'knowledge.start')}</strong>
              {why !== 'knowledge.ask.aiOff' && <span>{t('knowledge.start.hint')}</span>}
            </div>
          )}
          {shown.map((a) => (
            <Answer
              key={a.id}
              client={client.knowledge}
              answer={a}
              lookup={lookup}
              onSpot={p.onSpot}
              onRetry={a === last && !why && !busy ? () => ask(a.question, true) : undefined}
            />
          ))}
          <div ref={end} />
        </div>
        <Composer
          value={p.draft}
          onChange={p.onDraft}
          why={why}
          busy={busy || running}
          follow={shown.length > 0}
          error={error}
          onSend={() => ask(p.draft)}
        />
      </div>
      {asking && (
        <Sheet
          title={t('knowledge.tell.title')}
          onClose={() => setAsking(undefined)}
          footer={
            <>
              <CancelButton onClick={() => setAsking(undefined)} />
              <MainButton
                onClick={() => {
                  remember()
                  setAsking(undefined)
                  void send(asking)
                }}
              >
                {t('knowledge.tell.go')}
              </MainButton>
            </>
          }
        >
          <p>{t('knowledge.tell.what')}</p>
          <ul className="kn-tell">
            <li>{t('knowledge.tell.pieces')}</li>
            <li>{t('knowledge.tell.titles')}</li>
            <li>{t('knowledge.tell.before')}</li>
          </ul>
          <p className="kn-note">{t('knowledge.tell.off')}</p>
        </Sheet>
      )}
    </>
  )
}

function TalkHead(p: Props & { threads: KnowledgeAnswer[]; thread: string }) {
  const { t } = useI18n()
  const { topic } = p
  return (
    <header className="kn-talk-head">
      <button className="kn-icon kn-narrow" aria-label={t('knowledge.toList')} onClick={p.onBack}>
        <BackIcon size={16} />
      </button>
      <h2>{topic.name}</h2>
      <span className="kn-ai" data-on={topic.ai}>
        {t(topic.ai ? 'knowledge.ai.on' : 'knowledge.ai.off')}
      </span>
      <button className="kn-btn kn-small" onClick={p.onSettings}>
        {t('knowledge.topic.settings')}
      </button>
      {p.threads.length > 0 && (
        <div className="kn-threads">
          <select aria-label={t('knowledge.threads')} value={p.thread} onChange={(e) => p.onThread(e.target.value)}>
            {p.thread === 'new' && <option value="new">{t('knowledge.newThread')}</option>}
            {p.threads.map((a) => (
              <option key={a.id} value={a.id}>
                {a.question.replace(/\s+/g, ' ').slice(0, 60)}
              </option>
            ))}
          </select>
          <button className="kn-btn kn-small" disabled={p.thread === 'new'} onClick={() => p.onThread('new')}>
            {t('knowledge.newThread')}
          </button>
        </div>
      )}
      {!topic.ai && (
        <p className="kn-warn">
          {t('knowledge.ai.offHint')} {t('knowledge.ai.limit')}
        </p>
      )}
    </header>
  )
}

function Composer(p: {
  value: string
  onChange(text: string): void
  why: MessageKey | undefined
  busy: boolean
  follow: boolean
  error: string | undefined
  onSend(): void
}) {
  const { t } = useI18n()
  const {
    settings: { chatSendShortcut },
  } = usePitterSettings()
  const long = p.value.trim().length > KNOWLEDGE_QUESTION_MAX
  const ok = !p.why && !p.busy && !long && !!p.value.trim()
  return (
    <form
      className="kn-composer"
      onSubmit={(e) => {
        e.preventDefault()
        if (ok) p.onSend()
      }}
    >
      <Problem>{p.error}</Problem>
      <div className="kn-ask">
        <textarea
          rows={2}
          aria-label={t('knowledge.ask')}
          placeholder={t(p.follow ? 'knowledge.ask.follow' : 'knowledge.ask.placeholder')}
          value={p.value}
          onChange={(e) => p.onChange(e.target.value)}
          onKeyDown={(e) => {
            // Enter and Esc during Hangul composition are keys that end the composition.
            if (e.nativeEvent.isComposing || e.keyCode === 229) return e.stopPropagation()
            const action = chatEnter(e, chatSendShortcut)
            if (!action || action === 'newline') return
            e.preventDefault()
            if (ok && !e.repeat) p.onSend()
          }}
        />
        <button className="kn-btn kn-primary" disabled={!ok}>
          {t('knowledge.ask.go')}
        </button>
      </div>
      <p className={long ? 'kn-bad' : 'kn-note'} role="status">
        {long ? t('knowledge.ask.long', { n: KNOWLEDGE_QUESTION_MAX }) : t(p.why ?? 'knowledge.ask.hint')}
      </p>
    </form>
  )
}

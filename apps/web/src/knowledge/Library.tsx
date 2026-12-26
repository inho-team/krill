import type { KnowledgeHit, KnowledgeSource, KnowledgeTopicView } from '@pitter/protocol'
import { useState } from 'react'
import type { KnowledgeClient } from '../api/knowledge.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { CloseIcon, PlusIcon } from '../theme/icons.js'
import type { Adding, AddNote } from './AddSheet.js'
import { Problem } from './Sheet.js'
import { snippet, wordIn } from './source-text.js'
import { placeText, useAction } from './text.js'

/** Shows the state with both a shape and text. */
const MARK = { reading: '◐', ready: '✓', unreadable: '✕' } as const
export function statusText(t: Translate, s: KnowledgeSource): string {
  const why = s.status === 'unreadable' && s.reason ? `: ${t(`knowledge.reason.${s.reason}`)}` : ''
  return t(`knowledge.status.${s.status}`) + why
}

function topicMeta(t: Translate, topic: KnowledgeTopicView): string {
  return [
    t('knowledge.count', { n: topic.sources }),
    topic.reading ? t('knowledge.countReading', { n: topic.reading }) : '',
    topic.running ? t('knowledge.countRunning', { n: topic.running }) : '',
    topic.ai ? '' : t('knowledge.ai.off'),
  ]
    .filter(Boolean)
    .join(' · ')
}

export function TopicList(p: {
  topics: KnowledgeTopicView[]
  current: string | undefined
  onPick(id: string): void
  onNew(): void
}) {
  const { t } = useI18n()
  return (
    <nav className="kn-topics" aria-label={t('knowledge.topics')}>
      <div className="kn-list-head">
        <h3>{t('knowledge.topics')}</h3>
        <button
          className="kn-icon"
          aria-label={t('knowledge.topic.new')}
          title={t('knowledge.topic.new')}
          onClick={p.onNew}
        >
          <PlusIcon size={16} />
        </button>
      </div>
      {p.topics.map((topic) => (
        <button
          key={topic.id}
          className="kn-row"
          data-topic={topic.id}
          aria-current={topic.id === p.current ? 'true' : undefined}
          onClick={() => p.onPick(topic.id)}
        >
          <span className="kn-row-title">{topic.name}</span>
          <span className="kn-row-meta">{topicMeta(t, topic)}</span>
        </button>
      ))}
    </nav>
  )
}

export function SourceList(p: {
  sources: KnowledgeSource[] | undefined
  open: string | undefined
  adding: Adding
  notes: AddNote[]
  /** This app cannot add sources. */
  blocked: boolean
  onClearNotes(): void
  onAdd(): void
  onOpen(source: KnowledgeSource): void
}) {
  const { t } = useI18n()
  return (
    <section className="kn-sources" aria-label={t('knowledge.sources')}>
      <div className="kn-list-head">
        <h3>{t('knowledge.sources')}</h3>
        <button className="kn-btn kn-small" disabled={p.blocked || !!p.adding} onClick={p.onAdd}>
          {t('knowledge.add')}
        </button>
      </div>
      <p role="status" className="kn-note">
        {p.adding ? t('knowledge.adding', p.adding) : ''}
      </p>
      {p.notes.length > 0 && (
        <div className="kn-notes" role="alert">
          <button className="kn-icon" aria-label={t('knowledge.dismiss')} onClick={p.onClearNotes}>
            <CloseIcon size={12} />
          </button>
          <ul>
            {p.notes.map((n, i) => (
              <li key={i}>
                <b>{n.name}</b> {n.why}
              </li>
            ))}
          </ul>
        </div>
      )}
      {p.sources?.length === 0 && <p className="kn-empty">{t('knowledge.noSources')}</p>}
      {p.sources?.map((s) => (
        <button
          key={s.id}
          className="kn-row"
          data-source={s.id}
          data-status={s.status}
          aria-current={s.id === p.open ? 'true' : undefined}
          onClick={() => p.onOpen(s)}
        >
          <span className="kn-row-title">{s.title}</span>
          <span className="kn-row-meta">
            <span className="kn-state">
              <span aria-hidden="true">{MARK[s.status]}</span> {statusText(t, s)}
            </span>
            {s.ai ? '' : ` · ${t('knowledge.ai.off')}`}
          </span>
        </button>
      ))}
    </section>
  )
}

/** titles holds the titles of the sources in the results. */
export type SearchState = { text: string; hits: KnowledgeHit[]; titles: Record<string, string> } | undefined

/** Search. Does not use AI. While there are results, they replace the list. */
export function Search(p: {
  client: KnowledgeClient
  topicId: string | undefined
  topics: KnowledgeTopicView[]
  result: SearchState
  onResult(r: SearchState): void
  onOpen(hit: KnowledgeHit, query: string): void
}) {
  const { t } = useI18n()
  const [text, setText] = useState(p.result?.text ?? '')
  const [all, setAll] = useState(false)
  const { busy, error, run } = useAction()
  const clear = () => {
    setText('')
    p.onResult(undefined)
  }
  const search = (everywhere: boolean) => {
    const query = text.trim()
    if (!query) return
    void run(async () => {
      const hits = await p.client.search({
        text: query,
        ...(everywhere || !p.topicId ? {} : { topicId: p.topicId }),
      })
      const found = [...new Set(hits.map((h) => h.topicId))]
      const lists = await Promise.all(found.map((id) => p.client.sources(id)))
      p.onResult({ text: query, hits, titles: Object.fromEntries(lists.flat().map((s) => [s.id, s.title])) })
    })
  }
  return (
    <search className="kn-search">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          search(all)
        }}
      >
        <input
          type="search"
          aria-label={t('knowledge.search')}
          placeholder={t('knowledge.search')}
          value={text}
          maxLength={200}
          onChange={(e) => (e.target.value ? setText(e.target.value) : clear())}
        />
        <button className="kn-btn kn-small" disabled={busy || !text.trim()}>
          {t('knowledge.searchGo')}
        </button>
      </form>
      <Problem>{error}</Problem>
      {p.result && (
        <div className="kn-hits">
          <div className="kn-list-head">
            <h3 role="status">{t('knowledge.hits', { n: p.result.hits.length })}</h3>
            <button className="kn-btn kn-small" onClick={clear}>
              {t('knowledge.searchClear')}
            </button>
          </div>
          <label className="kn-check">
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => {
                setAll(e.target.checked)
                search(e.target.checked)
              }}
            />
            <span>{t('knowledge.searchAll')}</span>
          </label>
          {p.result.hits.length === 0 && <p className="kn-empty">{t('knowledge.noHits')}</p>}
          {p.result.hits.map((h) => (
            <Hit
              key={`${h.sourceId}:${h.start}`}
              hit={h}
              query={p.result!.text}
              title={p.result!.titles[h.sourceId]}
              topicId={p.topicId}
              topics={p.topics}
              onOpen={p.onOpen}
            />
          ))}
        </div>
      )}
    </search>
  )
}

function Hit(p: {
  hit: KnowledgeHit
  query: string
  topicId: string | undefined
  topics: KnowledgeTopicView[]
  title: string | undefined
  onOpen(hit: KnowledgeHit, query: string): void
}) {
  const { t } = useI18n()
  const { hit } = p
  const line = snippet(hit.text, wordIn(hit.text, p.query))
  const topic = hit.topicId === p.topicId ? undefined : p.topics.find((x) => x.id === hit.topicId)?.name
  return (
    <button className="kn-row" data-hit={hit.sourceId} onClick={() => p.onOpen(hit, p.query)}>
      <span className="kn-row-meta">{[topic, p.title, placeText(t, hit)].filter(Boolean).join(' · ')}</span>
      <span className="kn-snippet">
        {line.before}
        {line.word && <mark>{line.word}</mark>}
        {line.after}
      </span>
    </button>
  )
}

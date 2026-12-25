import type { KnowledgeSource, KnowledgeSpot, KnowledgeTopicView } from '@pitter/protocol'
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import type { useAddFiles } from './AddSheet.js'
import { Search, SourceList, TopicList, type SearchState } from './Library.js'
import { Problem } from './Sheet.js'
import { wordIn } from './source-text.js'
import { SourcePane, type OpenSource } from './SourcePane.js'
import { Talk } from './Talk.js'
import { errorText } from './text.js'
import { focusBack } from './use-focus.js'
import { useLive, useSourceLookup } from './use-knowledge.js'

/** 창을 닫았다 열어도 남기는 것. 쓰던 질문을 잃지 않게 한다. */
export type Kept = { topicId?: string; threads: Record<string, string>; drafts: Record<string, string> }
/** 위에 뜬 작은 창. */
export type SheetKind = 'topic-new' | 'topic' | 'topic-delete' | 'add' | 'folder' | { remove: KnowledgeSource }

/** 원문 칸. 열면 그리로 초점을 옮겨 바로 화살표로 읽고, 닫으면 누른 자리로 돌아간다. */
export function useOpenSource() {
  const [open, setOpen] = useState<OpenSource>()
  const box = useRef<HTMLElement>(null)
  const opener = useRef<Element>(null)
  const nonce = open?.nonce
  useEffect(() => {
    if (nonce !== undefined) box.current?.querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true })
  }, [nonce])
  const show = (id: string, spot?: OpenSource['spot'], quoted = true) => {
    if (!box.current?.contains(document.activeElement)) opener.current = document.activeElement
    setOpen((o) => ({ id, nonce: (o?.nonce ?? 0) + 1, quoted, ...(spot ? { spot } : {}) }))
  }
  const hide = () => {
    setOpen(undefined)
    requestAnimationFrame(() => focusBack(opener.current))
  }
  return { open, show, hide, clear: () => setOpen(undefined), box }
}

type Props = {
  client: PitterClient
  topics: KnowledgeTopicView[]
  topic: KnowledgeTopicView
  available: boolean
  kept: Kept
  onKept: Dispatch<SetStateAction<Kept>>
  files: ReturnType<typeof useAddFiles>
  canAdd: boolean
  at: ReturnType<typeof useOpenSource>
  onPick(topicId: string): void
  onSheet(sheet: SheetKind): void
}

/** 주제와 자료, 묻고 답하기, 원문의 세 칸. 좁으면 하나씩 보인다. */
export function Panes(p: Props) {
  const { t } = useI18n()
  const { client, topics, topic } = p
  const { open, show, hide, box } = p.at
  const live = useLive(client, topic.id, () => client.knowledge.sources(topic.id))
  const sources = live.data
  const lookup = useSourceLookup(client, topic.id, sources, open ? [open.id] : [])
  const [result, setResult] = useState<SearchState>()
  /** 좁은 창에서 보이는 칸. 원문은 open이 정한다. */
  const [pane, setPane] = useState<'list' | 'talk'>('list')
  return (
    <div className="kn-body" data-pane={open ? 'source' : pane}>
      <aside className="kn-list">
        <Search
          client={client.knowledge}
          topicId={topic.id}
          topics={topics}
          result={result}
          onResult={setResult}
          onOpen={(h, query) => {
            const word = wordIn(h.text, query)
            p.onPick(h.topicId)
            show(h.sourceId, { ...h, start: h.start + word.start, end: h.start + word.end }, false)
          }}
        />
        {!result && (
          <>
            <TopicList topics={topics} current={topic.id} onPick={p.onPick} onNew={() => p.onSheet('topic-new')} />
            {live.error !== undefined && <Problem>{errorText(t, live.error)}</Problem>}
            <SourceList
              sources={sources}
              open={open?.id}
              adding={p.files.adding}
              notes={p.files.notes}
              blocked={!p.canAdd}
              onClearNotes={p.files.clear}
              onAdd={() => p.onSheet('add')}
              onOpen={(s) => show(s.id)}
            />
          </>
        )}
        <button className="kn-btn kn-primary kn-narrow kn-to-talk" onClick={() => setPane('talk')}>
          {t('knowledge.toTalk', { topic: topic.name })}
        </button>
      </aside>
      <section className="kn-talk" aria-label={t('knowledge.ask')}>
        <Talk
          key={topic.id}
          client={client}
          available={p.available}
          topic={topic}
          sources={sources}
          draft={p.kept.drafts[topic.id] ?? ''}
          onDraft={(text) => p.onKept((k) => ({ ...k, drafts: { ...k.drafts, [topic.id]: text } }))}
          thread={p.kept.threads[topic.id]}
          onThread={(id) => p.onKept((k) => ({ ...k, threads: { ...k.threads, [topic.id]: id } }))}
          onSpot={(id, spot?: KnowledgeSpot) => show(id, spot)}
          onSettings={() => p.onSheet('topic')}
          onBack={() => setPane('list')}
        />
      </section>
      {open && (
        <section className="kn-source" ref={box} aria-label={t('knowledge.source')}>
          <SourcePane
            client={client.knowledge}
            topic={topic}
            open={open}
            found={lookup(open.id)}
            onDelete={(source) => p.onSheet({ remove: source })}
            onClose={hide}
          />
        </section>
      )}
    </div>
  )
}

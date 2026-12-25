import type { KnowledgeSnapshot, KnowledgeTopicView } from '@pitter/protocol'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { UI_FONT } from '../theme/fonts.js'
import { CloseIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import { AddSheet, useAddFiles } from './AddSheet.js'
import './knowledge.css'
import { closeKnowledge, useKnowledgeOpen } from './open.js'
import { Panes, useOpenSource, type Kept, type SheetKind } from './Panes.js'
import { Problem } from './Sheet.js'
import { errorText } from './text.js'
import { DeleteSheet, FolderSheet, NewTopicSheet, TopicSheet } from './TopicSheets.js'
import { trapTab, useReturnFocus } from './use-focus.js'
import { useLive } from './use-knowledge.js'

const keptOf = new WeakMap<PitterClient, Kept>()

export function KnowledgeRoot({ client }: { client: PitterClient }) {
  return useKnowledgeOpen() ? <KnowledgeWindow client={client} close={closeKnowledge} /> : null
}

/** 놓은 파일을 브라우저가 열어 앱을 벗어나지 않게, 넣을 수 없을 때에도 창 전체에서 받는다. */
function useDrop(can: boolean, onFiles: (files: File[]) => void) {
  const [over, setOver] = useState(false)
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  const handlers = {
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = can ? 'copy' : 'none'
      setOver(can)
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
    },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setOver(false)
      if (can) onFiles([...e.dataTransfer.files])
    },
  }
  return { over, handlers }
}

function Banners(p: { snapshot: KnowledgeSnapshot | undefined; error: unknown; onRetry(): void }) {
  const { t } = useI18n()
  const { snapshot, error } = p
  return (
    <>
      {error !== undefined && (
        <div className="kn-banner">
          <Problem>{errorText(t, error)}</Problem>
          <button className="kn-btn kn-small" onClick={p.onRetry}>
            {t('knowledge.retry')}
          </button>
        </div>
      )}
      {snapshot && !snapshot.available && <p className="kn-banner kn-warn">{t('knowledge.error.unavailable')}</p>}
      {!!snapshot?.broken && <p className="kn-banner kn-warn">{t('knowledge.broken', { n: snapshot.broken })}</p>}
      {!snapshot && error === undefined && (
        <p className="kn-banner" role="status">
          {t('knowledge.loading')}
        </p>
      )}
    </>
  )
}

function Sheets(p: {
  client: PitterClient
  sheet: SheetKind | undefined
  topic: KnowledgeTopicView | undefined
  dir: string | undefined
  files: ReturnType<typeof useAddFiles>
  onSheet(next: SheetKind | undefined): void
  onMade(topicId: string): void
  /** 보던 자료나 주제를 지웠다. */
  onGone(): void
}) {
  const { t } = useI18n()
  const { client, sheet, topic, files } = p
  const shut = () => p.onSheet(undefined)
  const done = () => {
    p.onGone()
    shut()
  }
  if (sheet === 'folder') return <FolderSheet client={client.knowledge} dir={p.dir} onClose={shut} />
  if (sheet === 'topic-new')
    return (
      <NewTopicSheet
        client={client.knowledge}
        onClose={shut}
        onMade={(made) => {
          p.onMade(made.id)
          shut()
        }}
      />
    )
  if (!sheet || !topic) return null
  if (sheet === 'topic')
    return (
      <TopicSheet client={client.knowledge} topic={topic} onClose={shut} onDelete={() => p.onSheet('topic-delete')} />
    )
  if (sheet === 'topic-delete')
    return (
      <DeleteSheet
        title={t('knowledge.topic.delete')}
        name={topic.name}
        note={t('knowledge.topic.deleteNote', { n: topic.sources })}
        work={() => client.knowledge.removeTopic(topic.id)}
        onClose={shut}
        onDone={done}
      />
    )
  if (sheet === 'add')
    return (
      <AddSheet
        client={client}
        topicId={topic.id}
        busy={!!files.adding}
        onFiles={(list) => void files.add(topic.id, list)}
        onClose={shut}
      />
    )
  const { remove } = sheet
  return (
    <DeleteSheet
      title={t('knowledge.source.delete')}
      name={remove.title}
      note={t('knowledge.source.deleteNote')}
      work={() => client.knowledge.remove(remove.topicId, remove.id)}
      onClose={shut}
      onDone={done}
    />
  )
}

export function KnowledgeWindow({ client, close }: { client: PitterClient; close(): void }) {
  const { t } = useI18n()
  const [kept, setKept] = useState<Kept>(() => keptOf.get(client) ?? { threads: {}, drafts: {} })
  useEffect(() => void keptOf.set(client, kept), [client, kept])
  const snap = useLive(client, 'all', () => client.knowledge.snapshot())
  const topics = snap.data?.topics ?? []
  const topic = topics.find((x) => x.id === kept.topicId) ?? topics[0]
  const at = useOpenSource()
  const [sheet, setSheet] = useState<SheetKind>()
  const files = useAddFiles(client)
  const root = useRef<HTMLDivElement>(null)
  useReturnFocus(root)
  useEscape(close)

  const pick = (topicId: string) => {
    if (topicId !== topic?.id) at.clear()
    setKept((k) => ({ ...k, topicId }))
  }
  useEffect(() => {
    root.current?.querySelector<HTMLElement>('[role="dialog"]')?.focus()
  }, [])

  const canAdd = !!topic && !!snap.data?.available && !files.adding
  const drop = useDrop(canAdd && !sheet, (list) => void files.add(topic!.id, list))
  return (
    <div ref={root} className="kr kn" style={{ fontFamily: UI_FONT }} onKeyDown={trapTab} {...drop.handlers}>
      <div role="presentation" className="kn-veil" onMouseDown={(e) => e.target === e.currentTarget && close()}>
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('knowledge.title')}
          tabIndex={-1}
          className="kn-dialog"
          inert={!!sheet}
        >
          <div className="kn-head">
            <h1>{t('knowledge.title')}</h1>
            <button className="kn-btn kn-small" onClick={() => setSheet('folder')}>
              {t('knowledge.folder')}
            </button>
            <button className="kn-icon" aria-label={t('add.close')} onClick={close}>
              <CloseIcon size={14} stroke={2.4} />
            </button>
          </div>
          <Banners snapshot={snap.data} error={snap.error} onRetry={snap.reload} />
          {snap.data && !topic && (
            <div className="kn-first">
              <strong>{t('knowledge.first')}</strong>
              <p>{t('knowledge.firstHint')}</p>
              <button className="kn-btn kn-primary" onClick={() => setSheet('topic-new')}>
                {t('knowledge.topic.new')}
              </button>
            </div>
          )}
          {snap.data && topic && (
            <Panes
              client={client}
              topics={topics}
              topic={topic}
              available={snap.data.available}
              kept={kept}
              onKept={setKept}
              files={files}
              canAdd={canAdd}
              at={at}
              onPick={pick}
              onSheet={setSheet}
            />
          )}
          {drop.over && <div className="kn-drop">{t('knowledge.drop', { topic: topic?.name ?? '' })}</div>}
        </div>
      </div>
      <Sheets
        client={client}
        sheet={sheet}
        topic={topic}
        dir={snap.data?.dir}
        files={files}
        onSheet={setSheet}
        onMade={pick}
        onGone={() => at.clear()}
      />
    </div>
  )
}

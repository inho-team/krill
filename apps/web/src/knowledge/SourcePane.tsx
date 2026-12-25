import type { KnowledgeSource, KnowledgeTopicView } from '@pitter/protocol'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, Markdown } from '../agent/Markdown.js'
import type { KnowledgeClient } from '../api/knowledge.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import { titleOf } from './Answer.js'
import { statusText } from './Library.js'
import { MARK, markRange } from './mark-range.js'
import { Problem } from './Sheet.js'
import { markedBy, sectionsOf, type Range, type Section } from './source-text.js'
import { placeText, useAction } from './text.js'
import type { FoundSource } from './use-knowledge.js'
import { useSourceText } from './use-source-text.js'

/** 보고 있는 원문. nonce는 같은 자리를 다시 눌러도 그리로 가게 한다. */
export type OpenSource = { id: string; nonce: number; spot?: Range & { page?: number; row?: number }; quoted: boolean }

type Props = {
  client: KnowledgeClient
  topic: KnowledgeTopicView
  open: OpenSource
  found: FoundSource
  onDelete(source: KnowledgeSource): void
  onClose(): void
}

export function SourcePane(p: Props) {
  const { t } = useI18n()
  const { found, open } = p
  useEscape(p.onClose)
  const { source } = found
  const place = open.spot && placeText(t, open.spot)
  return (
    <>
      <header className="kn-source-head">
        <h2>{found.state === 'loading' ? t('knowledge.loading') : titleOf(t, found)}</h2>
        <button className="kn-icon" aria-label={t('knowledge.source.close')} onClick={p.onClose}>
          <CloseIcon size={14} />
        </button>
        {source && <Facts {...p} source={source} old={found.state === 'old'} />}
        {open.spot && source?.status === 'ready' && (
          <p role="status" className="kn-place-now">
            {[place, t(open.quoted ? 'knowledge.source.quoted' : 'knowledge.source.word')].filter(Boolean).join(' · ')}
          </p>
        )}
      </header>
      {source?.status === 'ready' ? (
        <Text key={source.id} client={p.client} source={source} open={open} />
      ) : (
        <div className="kn-text" tabIndex={0} data-first>
          {found.state === 'gone' && <p>{t('knowledge.source.gone')}</p>}
          {found.state === 'failed' && <Problem>{t('knowledge.error.offline')}</Problem>}
          {source && (
            <p className={source.status === 'unreadable' ? 'kn-bad' : undefined} role="status">
              {statusText(t, source)}
            </p>
          )}
          {source?.status === 'unreadable' && <p>{t('knowledge.source.unreadableHint')}</p>}
        </div>
      )}
    </>
  )
}

function Facts({ client, topic, source, old, onDelete }: Props & { source: KnowledgeSource; old: boolean }) {
  const { t, lang } = useI18n()
  const { busy, error, run } = useAction()
  const save = () =>
    run(async () => {
      const { url } = await client.link(topic.id, source.id)
      const a = document.createElement('a')
      a.href = url
      a.download = ''
      a.click()
    })
  const added = new Intl.DateTimeFormat(lang, { dateStyle: 'medium' }).format(source.addedAt)
  return (
    <div className="kn-facts">
      <p className="kn-note">
        {t(source.kind === 'text' ? 'knowledge.source.kindText' : `knowledge.source.${source.kind}`)} · {added}
        {source.url && (
          <>
            {' · '}
            <Link href={source.url}>{source.url}</Link>
          </>
        )}
      </p>
      {old && <p className="kn-warn">{t('knowledge.source.old')}</p>}
      <div className="kn-actions">
        <label className="kn-check">
          <input
            type="checkbox"
            checked={source.ai}
            disabled={busy || old}
            onChange={(e) => {
              const { checked } = e.target
              void run(async () => void (await client.setAi(topic.id, source.id, checked)))
            }}
          />
          <span>{t('knowledge.ai.send')}</span>
        </label>
        {source.original && (
          <button className="kn-btn kn-small" disabled={busy} onClick={() => void save()}>
            {t('knowledge.source.download')}
          </button>
        )}
        <button className="kn-btn kn-small kn-delete" disabled={busy} onClick={() => onDelete(source)}>
          {t('knowledge.delete')}
        </button>
      </div>
      {!topic.ai && <p className="kn-note">{t('knowledge.ai.topicOff')}</p>}
      {topic.ai && !source.ai && (
        <p className="kn-note">
          {t('knowledge.ai.already')} {t('knowledge.ai.limit')}
        </p>
      )}
      <Problem>{error}</Problem>
    </div>
  )
}

function Text({ client, source, open }: { client: KnowledgeClient; source: KnowledgeSource; open: OpenSource }) {
  const { t } = useI18n()
  const { spot } = open
  const root = useRef<HTMLDivElement>(null)
  const { pieces, before, after, busy, error, more, loaded } = useSourceText(client, source, open)
  const [lost, setLost] = useState(false)
  const marked = markedBy(source)
  const sections = useMemo(() => sectionsOf(pieces, !!marked), [pieces, marked])

  // 새 자리를 읽으면 칠한 곳으로 간다. 앞뒤를 더 읽을 때는 보던 자리에 둔다.
  useLayoutEffect(() => {
    if (!loaded) return
    const mark = root.current?.querySelector(`.${MARK}`)
    mark?.scrollIntoView({ block: 'center' })
    setLost(!!spot && !mark)
    // 자리는 loaded(읽은 nonce)와 함께 바뀐다.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded])
  // 앞을 더 읽으면 보던 글이 밀려난 만큼 따라간다.
  const height = useRef<number>(undefined)
  const start = pieces[0]?.start
  useLayoutEffect(() => {
    const el = root.current
    if (el && height.current !== undefined) el.scrollTop += el.scrollHeight - height.current
    height.current = undefined
  }, [start])

  return (
    <div className="kn-text" ref={root} tabIndex={0} data-first role="region" aria-label={t('knowledge.source.text')}>
      <Problem>{error}</Problem>
      {lost && <p className="kn-warn">{t('knowledge.source.lost')}</p>}
      {before && (
        <button
          className="kn-btn"
          disabled={busy}
          onClick={() => {
            height.current = root.current?.scrollHeight
            more('before')
          }}
        >
          {t('knowledge.source.before')}
        </button>
      )}
      {sections.map((s) => (
        <section key={s.start}>
          {marked && s.n !== undefined && <h3 className="kn-place">{placeText(t, { [marked]: s.n })}</h3>}
          {marked ? <Plain section={s} spot={spot} /> : <Rich section={s} spot={spot} />}
        </section>
      ))}
      {after && (
        <button className="kn-btn" disabled={busy} onClick={() => more('after')}>
          {t('knowledge.source.after')}
        </button>
      )}
    </div>
  )
}

/** PDF와 CSV에서 꺼낸 글. 마크다운이 아니므로 적힌 대로 보인다. */
function Plain({ section, spot }: { section: Section; spot: Range | undefined }) {
  const { text } = section
  const at = (n: number) => Math.min(Math.max(n - section.start, 0), text.length)
  const from = at(spot?.start ?? 0)
  const to = at(spot?.end ?? 0)
  return (
    <p className="kn-plain">
      {text.slice(0, from)}
      {from < to && <mark className={MARK}>{text.slice(from, to)}</mark>}
      {text.slice(to)}
    </p>
  )
}

function Rich({ section, spot }: { section: Section; spot: Range | undefined }) {
  const { start, text } = section
  const plugins = useMemo(
    () =>
      spot && spot.start < start + text.length && spot.end > start
        ? [markRange({ start: spot.start - start, end: spot.end - start })]
        : undefined,
    [start, text, spot],
  )
  return <Markdown text={text} rehypePlugins={plugins} />
}

import type { KnowledgeAnswer, KnowledgeSentence, KnowledgeSpot } from '@pitter/protocol'
import { Markdown } from '../agent/Markdown.js'
import type { KnowledgeClient } from '../api/knowledge.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { AlertIcon } from '../theme/icons.js'
import { Problem } from './Sheet.js'
import { placeText, useAction } from './text.js'
import type { FoundSource } from './use-knowledge.js'

type Lookup = (id: string) => FoundSource
type OpenSpot = (sourceId: string, spot?: KnowledgeSpot) => void

export function titleOf(t: Translate, found: FoundSource): string {
  if (found.source) return found.source.title
  return t(found.state === 'gone' ? 'knowledge.gone' : 'knowledge.untitled')
}

/** Numbers each quoted place. Quoting the same place again gives the same number. */
function numbering(sentences: KnowledgeSentence[]) {
  const numbers = new Map<string, number>()
  const key = (s: KnowledgeSpot) => `${s.sourceId}:${s.start}:${s.end}`
  for (const { quotes } of sentences)
    for (const { spot } of quotes) if (spot && !numbers.has(key(spot))) numbers.set(key(spot), numbers.size + 1)
  return (s: KnowledgeSpot) => numbers.get(key(s))!
}

export function Answer(p: {
  client: KnowledgeClient
  answer: KnowledgeAnswer
  lookup: Lookup
  onSpot: OpenSpot
  /** If absent, it cannot be asked again right now. */
  onRetry: (() => void) | undefined
}) {
  const { t } = useI18n()
  const { answer: a } = p
  const { busy, error, run } = useAction()
  return (
    <article className="kn-answer" data-answer={a.id} data-status={a.status}>
      <h3 className="kn-question">{a.question}</h3>
      {a.status === 'running' && (
        <p className="kn-wait">
          <span className="kn-spin" aria-hidden="true" />
          {t('knowledge.answer.running')}
          <button
            className="kn-btn kn-small"
            disabled={busy}
            onClick={() => void run(async () => void (await p.client.cancel(a.id)))}
          >
            {t('knowledge.answer.cancel')}
          </button>
        </p>
      )}
      <Problem>{error}</Problem>
      {(a.status === 'failed' || a.status === 'canceled') && (
        <p className="kn-wait">
          {a.status === 'canceled' ? (
            t('knowledge.answer.canceled')
          ) : (
            <span className="kn-bad">{t(`knowledge.answer.error.${a.error ?? 'internal'}`)}</span>
          )}
          {p.onRetry && (
            <button className="kn-btn kn-small" onClick={p.onRetry}>
              {t('knowledge.answer.again')}
            </button>
          )}
        </p>
      )}
      {a.status === 'done' && <Body answer={a} lookup={p.lookup} onSpot={p.onSpot} />}
      {a.sent.length > 0 && (
        <details className="kn-sent">
          <summary>{t('knowledge.sent', { n: a.sent.length })}</summary>
          <ul>
            {a.sent.map((id) => {
              const found = p.lookup(id)
              const name = titleOf(t, found)
              return <li key={id}>{found.source ? <button onClick={() => p.onSpot(id)}>{name}</button> : name}</li>
            })}
          </ul>
        </details>
      )}
    </article>
  )
}

function Body({ answer: a, lookup, onSpot }: { answer: KnowledgeAnswer; lookup: Lookup; onSpot: OpenSpot }) {
  const { t } = useI18n()
  const number = numbering(a.sentences)
  const checked = a.sentences.filter((s) => s.checked).length
  return (
    <>
      {a.notFound && (
        <div className="kn-notfound">
          <strong>{t('knowledge.answer.notFound')}</strong>
          <span>{t('knowledge.answer.notFoundHint')}</span>
        </div>
      )}
      {a.sentences.map((s, i) => (
        <div key={i} className="kn-sentence" data-checked={s.checked}>
          <Markdown text={s.text} />{' '}
          {s.quotes.map((q, j) => {
            if (!q.spot) return null
            const { spot } = q
            const where = [titleOf(t, lookup(spot.sourceId)), placeText(t, spot)].filter(Boolean).join(', ')
            return (
              <button
                key={j}
                className="kn-cite"
                aria-label={t('knowledge.cite', { n: number(spot), where })}
                title={`${where}\n“${q.text}”`}
                onClick={() => onSpot(spot.sourceId, spot)}
              >
                {number(spot)}
              </button>
            )
          })}
          {!s.checked && <Unchecked sentence={s} />}
        </div>
      ))}
      {a.missing && (
        <p className="kn-missing">
          <b>{t('knowledge.answer.missing')}</b> {a.missing}
        </p>
      )}
      {a.sentences.length > 0 && (
        <p className="kn-note kn-checked">
          {t('knowledge.checked', { n: checked, total: a.sentences.length })} {t('knowledge.checkedLimit')}
        </p>
      )}
    </>
  )
}

function Unchecked({ sentence }: { sentence: KnowledgeSentence }) {
  const { t } = useI18n()
  const lost = sentence.quotes.filter((q) => !q.spot)
  return (
    <div className="kn-unchecked">
      <span className="kn-tag">
        <AlertIcon size={12} /> {t('knowledge.unchecked')}
      </span>
      {lost.length ? (
        lost.map((q, i) => <span key={i}>{t('knowledge.lostQuote', { text: q.text })}</span>)
      ) : (
        <span>{t('knowledge.noQuote')}</span>
      )}
    </div>
  )
}

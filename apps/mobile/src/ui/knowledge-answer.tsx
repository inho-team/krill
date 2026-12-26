import type { KnowledgeAnswer, KnowledgeSentence, KnowledgeSpot } from '@pitter/protocol'
import { memo, useState } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'
import { t } from '../i18n'
import { citesOf, placeText, titleOf, type FoundSource } from '../state/knowledge'
import { openSource, Problem } from './knowledge-parts'
import { Markdown } from './markdown'
import { Button, Card, Row } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { useAct, useKnowledgeApi } from './use-knowledge'

type Lookup = (id: string) => FoundSource

/** One question and its answer. Without onRetry, it cannot be asked again right now. */
export const Answer = memo(function Answer({
  answer: a,
  lookup,
  onRetry,
}: {
  answer: KnowledgeAnswer
  lookup: Lookup
  onRetry: (() => void) | undefined
}) {
  const colors = useColors()
  const api = useKnowledgeApi()
  const { busy, problem, run } = useAct()
  return (
    <View style={{ gap: SIZES['space.3'] }}>
      <Text kind="row-title" color="strong" selectable accessibilityRole="header">
        {a.question}
      </Text>
      {a.status === 'running' && (
        <>
          <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
            <ActivityIndicator size="small" color={colors.work} />
            <Text color="muted" style={{ flex: 1 }}>
              {t('knowledge.answer.running')}
            </Text>
          </View>
          <Button
            label={t('knowledge.answer.cancel')}
            busy={busy}
            onPress={() => run(async () => void (await api?.cancel(a.id)))}
          />
        </>
      )}
      <Problem>{problem}</Problem>
      {a.status === 'canceled' && <Text color="muted">{t('knowledge.answer.canceled')}</Text>}
      {a.status === 'failed' && (
        <Text color="need" accessibilityRole="alert">
          {t(`knowledge.answer.error.${a.error ?? 'internal'}`)}
        </Text>
      )}
      {(a.status === 'failed' || a.status === 'canceled') && onRetry && (
        <Button label={t('knowledge.answer.again')} onPress={onRetry} />
      )}
      {a.status === 'done' && <Body answer={a} lookup={lookup} />}
      {a.sent.length > 0 && <Sent answer={a} lookup={lookup} />}
    </View>
  )
})

function Body({ answer: a, lookup }: { answer: KnowledgeAnswer; lookup: Lookup }) {
  const cites = citesOf(a.sentences)
  const checked = a.sentences.filter((s) => s.checked).length
  return (
    <>
      {a.notFound && (
        <View style={{ gap: SIZES['space.1'] }}>
          <Text color="strong">{t('knowledge.answer.notFound')}</Text>
          <Text color="muted">{t('knowledge.answer.notFoundHint')}</Text>
        </View>
      )}
      {a.sentences.map((s, i) => (
        <View key={i} style={{ gap: SIZES['space.1'] }}>
          <Markdown text={s.text} />
          {cites[i]!.length > 0 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {cites[i]!.map(({ n, spot }) => (
                <Cite key={n} n={n} topic={a.topicId} spot={spot} title={titleOf(t, lookup(spot.sourceId))} />
              ))}
            </View>
          )}
          {!s.checked && <Unchecked sentence={s} />}
        </View>
      ))}
      {!!a.missing && (
        <Text>
          <Text color="strong" style={{ fontWeight: '600' }}>
            {t('knowledge.answer.missing')}
          </Text>{' '}
          {a.missing}
        </Text>
      )}
      {a.sentences.length > 0 && (
        <Text kind="support" color="muted">
          {`${t('knowledge.checked', { n: checked, total: a.sentences.length })} ${t('knowledge.checkedLimit')}`}
        </Text>
      )}
    </>
  )
}

/** The number of a citation. The touch area stays 48 while the visible part is small. */
function Cite({ n, topic, spot, title }: { n: number; topic: string; spot: KnowledgeSpot; title: string }) {
  const colors = useColors()
  const where = [title, placeText(t, spot)].filter(Boolean).join(', ')
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('knowledge.cite', { n, where })}
      onPress={() => openSource(topic, spot.sourceId, spot)}
      style={({ pressed }) => ({
        minWidth: SIZES['size.touch'],
        minHeight: SIZES['size.touch'],
        justifyContent: 'center',
        alignItems: 'flex-start',
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <View
        style={{
          minWidth: 32,
          paddingHorizontal: SIZES['space.2'],
          paddingVertical: SIZES['space.1'],
          borderRadius: SIZES['radius.control'],
          borderWidth: 1,
          borderColor: colors.lineControl,
          backgroundColor: colors.card,
          alignItems: 'center',
        }}
      >
        <Text kind="section" color="accentText">
          {n}
        </Text>
      </View>
    </Pressable>
  )
}

/** A sentence that could not be confirmed in the original. Marked with text, not just color. */
function Unchecked({ sentence }: { sentence: KnowledgeSentence }) {
  const colors = useColors()
  const lost = sentence.quotes.filter((q) => !q.spot)
  return (
    <View
      style={{
        gap: SIZES['space.1'],
        padding: SIZES['space.3'],
        borderRadius: SIZES['radius.control'],
        backgroundColor: colors.needBg,
      }}
    >
      <Text kind="section" color="need">
        {t('knowledge.unchecked')}
      </Text>
      {lost.map((q, i) => (
        <Text key={i} kind="support" color="strong">
          {t('knowledge.lostQuote', { text: q.text })}
        </Text>
      ))}
      {lost.length === 0 && (
        <Text kind="support" color="strong">
          {t('knowledge.noQuote')}
        </Text>
      )}
    </View>
  )
}

/** The sources sent to Claude. Tap to expand. */
function Sent({ answer: a, lookup }: { answer: KnowledgeAnswer; lookup: Lookup }) {
  const [open, setOpen] = useState(false)
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{
          minHeight: SIZES['size.touch'],
          flexDirection: 'row',
          alignItems: 'center',
          gap: SIZES['space.2'],
        }}
      >
        <Text kind="support" color="muted" style={{ flexShrink: 1 }}>
          {t('knowledge.sent', { n: a.sent.length })}
        </Text>
        <Text color="muted" allowFontScaling={false}>
          {open ? '▴' : '▾'}
        </Text>
      </Pressable>
      {open && (
        <Card>
          {a.sent.map((id, i) => {
            const found = lookup(id)
            return (
              <Row
                key={id}
                first={i === 0}
                label={titleOf(t, found)}
                {...(found.source ? { onPress: () => openSource(a.topicId, id) } : {})}
              >
                <Text style={{ flex: 1 }}>{titleOf(t, found)}</Text>
              </Row>
            )
          })}
        </Card>
      )}
    </View>
  )
}

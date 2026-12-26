import { knowledgeMarkedBy, type KnowledgeSource } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { memo, useMemo, useState } from 'react'
import { FlatList, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { t } from '../../src/i18n'
import { findSource, placeText, readSpot, statusText, titleOf, type SpotParams } from '../../src/state/knowledge'
import { firstShown, paragraphsOf, type Paragraph } from '../../src/state/source-text'
import { Problem } from '../../src/ui/knowledge-parts'
import { Block, useMarkColor } from '../../src/ui/markdown'
import { Button, EDGE, IconButton, Note, Screen, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useKnowledge } from '../../src/ui/use-knowledge'
import { useSourceText } from '../../src/ui/use-source-text'

type Params = SpotParams & { id: string; topic: string }

/** The original text of a source. When opened from an answer's number or a search, it starts at that paragraph. */
export default function SourceScreen() {
  const p = useLocalSearchParams<Params>()
  const { id, topic } = p
  const {
    data: found,
    problem,
    reload,
  } = useKnowledge(`source/${topic}/${id}`, async (k) =>
    findSource((x) => k.source(topic, x), await k.sources(topic), id),
  )
  if (!found)
    return (
      <Screen back linked title={t('knowledge.sources')}>
        {problem ? (
          <Note action={<Button label={t('knowledge.reload')} onPress={reload} />}>{problem}</Note>
        ) : (
          <Waiting />
        )}
      </Screen>
    )
  const { source } = found
  const spot = readSpot(p)
  const where =
    spot && [placeText(t, spot), t(p.quoted ? 'knowledge.source.quoted' : 'knowledge.source.word')].filter(Boolean)
  const head = {
    back: true,
    linked: true,
    title: titleOf(t, found),
    ...(source
      ? {
          action: (
            <IconButton
              name="info"
              label={t('knowledge.source.info')}
              onPress={() => router.push({ pathname: '/knowledge-source', params: { topic, id } })}
            />
          ),
        }
      : {}),
  }
  if (source?.status !== 'ready')
    return (
      <Screen {...head}>
        {source ? (
          <Note title={statusText(t, source)}>
            {source.status === 'unreadable' ? t('knowledge.source.unreadableHint') : ''}
          </Note>
        ) : (
          <Note>{t('knowledge.source.gone')}</Note>
        )}
      </Screen>
    )
  return (
    <Screen {...head} fill subtitle={where?.join(' · ')}>
      <SourceText key={source.id} source={source} old={found.state === 'old'} params={p} />
    </Screen>
  )
}

function SourceText({ source, old, params }: { source: KnowledgeSource; old: boolean; params: Params }) {
  const insets = useSafeAreaInsets()
  // The values in the address do not change while the screen is up.
  const [spot] = useState(() => readSpot(params))
  const text = useSourceText(source, spot)
  const marks = knowledgeMarkedBy(source)
  const all = useMemo(() => paragraphsOf(text.pieces, !!marks, spot), [text.pieces, marks, spot])
  /** Whether the beginning is expanded. Until then, it shows from the target paragraph. */
  const [opened, setOpened] = useState(false)
  const from = opened ? 0 : firstShown(all, spot)
  const shown = useMemo(() => all.slice(from), [all, from])
  const label = t(params.quoted ? 'knowledge.source.quoted' : 'knowledge.source.word')
  const lost = text.loaded && !!spot && !all.some((x) => x.marked)
  if (!text.loaded)
    return (
      <View style={{ paddingHorizontal: EDGE }}>
        {text.problem ? (
          <Note action={<Button label={t('knowledge.reload')} busy={text.busy} onPress={text.retry} />}>
            {text.problem}
          </Note>
        ) : (
          <Waiting />
        )}
      </View>
    )
  return (
    <FlatList
      data={shown}
      keyExtractor={(x) => String(x.start)}
      renderItem={({ item }) => <Line paragraph={item} marks={marks} label={label} />}
      // Loading more of the beginning keeps the paragraph being read in place.
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      contentContainerStyle={{
        gap: SIZES['space.3'],
        paddingTop: SIZES['space.2'],
        paddingLeft: EDGE + insets.left,
        paddingRight: EDGE + insets.right,
        paddingBottom: insets.bottom + SIZES['space.8'],
        width: '100%',
        maxWidth: 760,
        alignSelf: 'center',
      }}
      ListHeaderComponent={
        <View style={{ gap: SIZES['space.2'] }}>
          {old && (
            <Text kind="support" color="need">
              {t('knowledge.source.old')}
            </Text>
          )}
          {lost && <Problem>{t('knowledge.source.lost')}</Problem>}
          {(from > 0 || text.before) && (
            <Button
              label={t('knowledge.source.before')}
              busy={text.busy}
              onPress={() => (from > 0 ? setOpened(true) : text.readBefore())}
            />
          )}
          <Problem>{text.problem}</Problem>
        </View>
      }
      ListFooterComponent={
        text.after ? (
          <Button label={t('knowledge.source.after')} busy={text.busy} onPress={text.readAfter} />
        ) : undefined
      }
    />
  )
}

/** One paragraph. A highlighted paragraph also says in words what it is. */
const Line = memo(function Line({
  paragraph: { n, marked, body },
  marks,
  label,
}: {
  paragraph: Paragraph
  marks: 'page' | 'row' | undefined
  label: string
}) {
  const color = useMarkColor()
  return (
    <View style={{ gap: SIZES['space.1'] }}>
      {marks && n !== undefined && (
        <Text kind="section" color="muted" accessibilityRole="header">
          {placeText(t, { [marks]: n })}
        </Text>
      )}
      {marked && (
        <Text kind="section" color="need">
          {label}
        </Text>
      )}
      {body.kind === 'rich' ? (
        <Block node={body.node} />
      ) : (
        <Text selectable>
          {body.text.slice(0, body.mark?.start ?? 0)}
          {body.mark && (
            <Text color="strong" style={{ backgroundColor: color }}>
              {body.text.slice(body.mark.start, body.mark.end)}
            </Text>
          )}
          {body.text.slice(body.mark?.end ?? 0)}
        </Text>
      )}
    </View>
  )
})

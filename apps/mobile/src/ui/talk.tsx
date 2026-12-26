import { isPendingAsk, visibleRequest, type AgentItem } from '@pitter/protocol'
import { memo, useMemo, useState } from 'react'
import { FlatList, Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { t } from '../i18n'
import type { Talk } from '../state/live'
import { talkRows, type TalkRow } from '../state/talk'
import type { SessionRef } from '../state/views'
import { AskCard } from './ask'
import { Markdown, Pre } from './markdown'
import { SentImage } from './sent-image'
import { Note, StatusLabel } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { Visual } from './visual'

const EDGE = SIZES['space.4']

/** A chat. The last message sticks to the bottom, and while reading above, the position holds even when new messages arrive. */
export function TalkList({ session, talk }: { session: SessionRef; talk: Talk }) {
  const insets = useSafeAreaInsets()
  const rows = useMemo(() => talkRows(talk.items).reverse(), [talk.items])
  if (!rows.length && !talk.working)
    return (
      <View style={{ paddingHorizontal: EDGE }}>
        <Note>
          {t(
            talk.phase === 'loading'
              ? 'talk.connecting'
              : talk.phase === 'live'
                ? 'talk.empty'
                : talk.reason === 'end'
                  ? 'talk.closed'
                  : 'talk.ended',
          )}
        </Note>
      </View>
    )
  return (
    <FlatList
      inverted
      data={rows}
      keyExtractor={(r) => r.key}
      renderItem={({ item, index }) => <Row row={item} session={session} live={talk.working && index === 0} />}
      maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 80 }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      ListHeaderComponent={<End talk={talk} />}
      contentContainerStyle={{
        gap: EDGE,
        paddingVertical: EDGE,
        paddingLeft: EDGE + insets.left,
        paddingRight: EDGE + insets.right,
        width: '100%',
        maxWidth: 760,
        alignSelf: 'center',
      }}
    />
  )
}

/** Shows the current state on one line at the end of the chat. */
function End({ talk }: { talk: Talk }) {
  if (talk.phase === 'ended')
    return (
      <Text kind="support" color="muted">
        {t(talk.reason === 'end' ? 'talk.closed' : 'talk.ended')}
      </Text>
    )
  // While waiting for an answer, it is not working.
  const waits = talk.items.some(isPendingAsk)
  return talk.working && talk.phase === 'live' && !waits ? <StatusLabel status="work" text={t('talk.working')} /> : null
}

const Row = memo(
  function Row({ row, session, live }: { row: TalkRow; session: SessionRef; live: boolean }) {
    if ('run' in row) return <Run items={row.run} live={live} />
    return <Item item={row.item} session={session} />
  },
  (a, b) =>
    a.live === b.live &&
    ('run' in a.row && 'run' in b.row
      ? a.row.run.length === b.row.run.length && a.row.run.every((x, i) => x === (b.row as typeof a.row).run[i])
      : 'item' in a.row && 'item' in b.row && a.row.item === b.row.item),
)

function Item({ item, session }: { item: AgentItem; session: SessionRef }) {
  const colors = useColors()
  switch (item.kind) {
    case 'user':
      return (
        <View
          style={{
            alignSelf: 'flex-end',
            maxWidth: '86%',
            paddingHorizontal: SIZES['space.3'],
            paddingVertical: SIZES['space.2'],
            borderRadius: SIZES['radius.card'],
            backgroundColor: colors.control,
          }}
        >
          {!!item.images && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
              {(item.files ?? []).slice(0, item.images).map((name, i) => (
                <SentImage key={`${i}/${name}`} session={session} itemId={item.id} index={i} name={name} />
              ))}
            </View>
          )}
          {(item.files?.length ?? 0) > (item.images ?? 0) && (
            <Text kind="location" color="muted">
              {item.files!.slice(item.images ?? 0).join(', ')}
            </Text>
          )}
          {!!item.text && (
            <Text selectable color="strong">
              {visibleRequest(item.text)}
            </Text>
          )}
        </View>
      )
    case 'assistant':
      return (
        <View style={{ gap: SIZES['space.3'] }}>
          {(item.parts ?? [{ kind: 'text' as const, text: item.text ?? '' }]).map((p, i) =>
            p.kind === 'text' ? (
              <Markdown key={i} text={p.text} />
            ) : (
              <Visual key={`${i}/${p.file}`} session={session} file={p.file} title={p.title} over={p.over} />
            ),
          )}
        </View>
      )
    case 'approval':
    case 'question':
      return (
        <View
          style={{
            padding: SIZES['space.3'],
            borderRadius: SIZES['radius.card'],
            borderWidth: 1,
            borderColor: colors.lineSubtle,
            backgroundColor: isPendingAsk(item) ? colors.needBg : colors.card,
          }}
        >
          <AskCard session={session} item={item} />
        </View>
      )
    case 'diff':
      return <Quiet>{t('talk.diff', { path: item.label ?? '' })}</Quiet>
    case 'status':
      return <Quiet>{item.text ?? item.label ?? ''}</Quiet>
    case 'turn':
      return <Quiet>{t('talk.turn', { state: item.label ?? '' })}</Quiet>
    default:
      return <Quiet>{t('talk.unknownItem', { kind: item.label ?? item.kind })}</Quiet>
  }
}

const Quiet = ({ children }: { children: string }) => (
  <Text kind="support" color="muted" selectable>
    {children}
  </Text>
)

/** A run of tools and thinking. Collapsed, it shows only what is happening now or how many were used. */
function Run({ items, live }: { items: AgentItem[]; live: boolean }) {
  const [open, setOpen] = useState(false)
  const tools = items.flatMap((i) => i.tool ?? [])
  const failed = tools.filter((x) => x.state === 'failed').length
  const now = live ? tools.findLast((x) => x.state === 'running') : undefined
  const title = now
    ? now.input || now.name
    : tools.length
      ? t('talk.tools', { n: tools.length })
      : t(live ? 'talk.thinking' : 'talk.thought')
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ minHeight: SIZES['size.touch'], flexDirection: 'row', alignItems: 'center', gap: SIZES['space.2'] }}
      >
        <Text kind="support" color="muted" allowFontScaling={false}>
          {open ? '▾' : '▸'}
        </Text>
        <Text kind="support" color="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
          {title}
        </Text>
        {failed > 0 && (
          <Text kind="support" color="need">
            {t('talk.failedTools', { n: failed })}
          </Text>
        )}
      </Pressable>
      {open &&
        items.map((i) => (
          <View key={i.id} style={{ gap: SIZES['space.1'], paddingLeft: EDGE }}>
            {i.tool ? (
              <>
                <Text kind="caption" color={i.tool.state === 'failed' ? 'need' : 'muted'}>
                  {[
                    i.tool.name,
                    i.tool.state === 'failed' && t('talk.toolFailed'),
                    i.tool.state === 'running' && t('talk.running'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                {i.tool.input !== '' && <Pre>{i.tool.input}</Pre>}
                {i.tool.output && <Pre>{clip(i.tool.output)}</Pre>}
              </>
            ) : (
              <Quiet>{i.text ?? t('talk.thought')}</Quiet>
            )}
          </View>
        ))}
    </View>
  )
}

/** Long output shows only its end. Putting thousands of lines in one text element freezes the phone. */
const clip = (text: string) => (text.length > 8000 ? `…\n${text.slice(-8000)}` : text)

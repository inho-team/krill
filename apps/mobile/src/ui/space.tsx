import type { BrowserAsk, BrowserSpaceView } from '@pitter/protocol'
import { ScrollView, View } from 'react-native'
import { t } from '../i18n'
import { isOpen } from '../state/layout'
import { doing, permissionNames, SHAPE } from '../state/spaces'
import { useGo, useOpened } from './columns'
import { Button, Card, Row, StatusLabel } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

const spaceHref = (id: string) => ({ pathname: '/browser/[id]' as const, params: { id } })

/** Shows several spaces as rows in one card. */
export function SpaceCard({ spaces }: { spaces: BrowserSpaceView[] }) {
  const go = useGo()
  const opened = useOpened()
  return (
    <Card>
      {spaces.map((s, i) => {
        const state = doing(s)
        const about = [s.who, s.ticket, s.last?.site].filter(Boolean).join(' · ')
        return (
          <Row
            key={s.id}
            first={i === 0}
            on={isOpen(opened, 'browser/[id]', { id: s.id })}
            label={[s.name, about, t(`browser.${state}`)].filter(Boolean).join(', ')}
            onPress={() => go(spaceHref(s.id))}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text kind="row-title" color="strong" numberOfLines={1}>
                {s.name}
              </Text>
              {about !== '' && (
                <Text kind="caption" color="muted" numberOfLines={1}>
                  {about}
                </Text>
              )}
            </View>
            <StatusLabel status={SHAPE[state]} text={t(`browser.${state}`)} />
          </Row>
        )
      })}
    </Card>
  )
}

/** The space button below a chat. Goes to the browser this chat's agent opened. */
export function SpaceStrip({ spaces }: { spaces: BrowserSpaceView[] }) {
  const go = useGo()
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{
        gap: SIZES['space.2'],
        paddingHorizontal: SIZES['space.4'],
        paddingVertical: SIZES['space.2'],
      }}
    >
      {spaces.map((s) => (
        <Button
          key={s.id}
          label={`${t('browser.title')} · ${s.name} · ${t(`browser.${doing(s)}`)}`}
          onPress={() => go(spaceHref(s.id))}
        />
      ))}
    </ScrollView>
  )
}

/** A card for answering an agent's request. There is no "always allow". */
export function SpaceAsk({
  space,
  ask,
  busy,
  onTake,
  onAnswer,
}: {
  space: BrowserSpaceView
  ask: BrowserAsk
  busy: boolean
  onTake(): void
  onAnswer(allow: boolean): void
}) {
  const colors = useColors()
  const title =
    ask.kind === 'handoff'
      ? t('browser.handoff', { name: space.who ?? t('browser.agent') })
      : ask.kind === 'login'
        ? t('browser.login', { site: ask.site })
        : t('browser.permission', { site: ask.site, what: permissionNames(ask, (k) => t(`browser.what.${k}`)) })
  return (
    <View
      style={{
        gap: SIZES['space.2'],
        padding: SIZES['space.4'],
        borderWidth: 1,
        borderColor: colors.lineSubtle,
        borderRadius: SIZES['radius.card'],
        backgroundColor: colors.card,
      }}
    >
      <Text kind="row-title" color="strong" accessibilityRole="header">
        {title}
      </Text>
      <ScrollView style={{ maxHeight: 160, flexGrow: 0 }}>
        <Text color="body">
          {ask.kind === 'handoff'
            ? ask.reason
            : ask.kind === 'login'
              ? t('browser.loginMeaning', { site: ask.site })
              : t('browser.permissionMeaning')}
        </Text>
      </ScrollView>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
        <Button label={t('browser.deny')} disabled={busy} onPress={() => onAnswer(false)} />
        <Button
          kind="primary"
          label={t(ask.kind === 'handoff' ? 'browser.take' : 'browser.allow')}
          disabled={busy}
          onPress={() => (ask.kind === 'handoff' ? onTake() : onAnswer(true))}
        />
      </View>
    </View>
  )
}

import type { ReactNode } from 'react'
import { ActivityIndicator, Pressable, ScrollView, View, type PressableProps, type ViewProps } from 'react-native'
import { router } from 'expo-router'
import { useUpdates } from 'expo-updates'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../connection/provider'
import { ago, t } from '../i18n'
import type { BotRow, Status } from '../state/views'
import { applyUpdate } from '../updates'
import { Icon, StatusShape } from './icons'
import { Text, useColors, useLargeText } from './theme'
import { SIZES } from './tokens'

const EDGE = SIZES['space.4']
/** 큰 태블릿에서도 줄이 너무 길지 않게 한다. 머리와 내용이 같은 선에서 시작한다. */
const COLUMN = { width: '100%', maxWidth: 760, alignSelf: 'center' } as const

/** 화면 하나: 머리, 연결 띠, 스크롤되는 내용. */
export function Screen({
  title,
  back,
  linked,
  action,
  children,
  footer,
}: {
  title: string
  back?: boolean
  /** 컴퓨터에서 받은 목록이다. 끊기면 띠를 띄우고 내용을 흐리게 둔다. */
  linked?: boolean
  action?: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const offline = useConnection().phase.kind === 'offline'
  const side = { paddingLeft: EDGE + insets.left, paddingRight: EDGE + insets.right }
  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
      <View
        style={[side, COLUMN, { flexDirection: 'row', alignItems: 'center', minHeight: 56, gap: SIZES['space.2'] }]}
      >
        {back && (
          <IconButton name="back" label={t('common.back')} onPress={() => router.back()} style={{ marginLeft: -12 }} />
        )}
        <Text kind={back ? 'row-title' : 'screen-title'} color="strong" accessibilityRole="header" style={{ flex: 1 }}>
          {title}
        </Text>
        {action}
      </View>
      <ScrollView
        contentContainerStyle={[side, COLUMN, { paddingBottom: SIZES['space.8'] }]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {linked && !back && <UpdateNotice />}
        {linked && <ConnectionBanner />}
        <View style={linked && offline && { opacity: 0.7 }}>{children}</View>
      </ScrollView>
      {footer}
    </View>
  )
}

export function IconButton({
  name,
  label,
  style,
  ...rest
}: PressableProps & { name: 'back' | 'settings'; label: string; style?: ViewProps['style'] }) {
  const colors = useColors()
  const touch = SIZES['size.touch']
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      {...rest}
      style={({ pressed }) => [
        { width: touch, height: touch, borderRadius: SIZES['radius.control'] },
        { alignItems: 'center', justifyContent: 'center' },
        pressed && { backgroundColor: colors.control },
        style,
      ]}
    >
      <Icon name={name} color={colors.muted} />
    </Pressable>
  )
}

export function Button({
  label,
  kind = 'secondary',
  busy = false,
  disabled = false,
  onPress,
}: {
  label: string
  kind?: 'primary' | 'secondary' | 'danger'
  busy?: boolean
  disabled?: boolean
  onPress(): void
}) {
  const colors = useColors()
  const [fill, on] = {
    primary: [colors.accentFill, 'accentOn' as const],
    secondary: [colors.control, 'strong' as const],
    danger: [colors.dangerFill, 'dangerOn' as const],
  }[kind] as [string, 'accentOn' | 'strong' | 'dangerOn']
  const off = disabled || busy
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        paddingVertical: SIZES['space.3'],
        paddingHorizontal: EDGE,
        borderRadius: SIZES['radius.control'],
        backgroundColor: fill,
        opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: SIZES['space.2'],
      })}
    >
      {busy && <ActivityIndicator size="small" color={colors[on]} />}
      <Text kind="row-title" color={on} center>
        {label}
      </Text>
    </Pressable>
  )
}

export function StatusLabel({ status, text }: { status: Status; text?: string }) {
  const colors = useColors()
  const color = status === 'unknown' ? 'idle' : status
  // 끊긴 동안에는 지금도 도는 것처럼 보이지 않게 멈춘다.
  const still = useConnection().phase.kind === 'offline'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.1'] }}>
      <StatusShape
        status={status}
        color={colors[color]}
        on={status === 'need' ? colors.needBg : colors.canvas}
        still={still}
      />
      <Text kind="caption" color={color}>
        {text ?? t(`status.${status}`)}
      </Text>
    </View>
  )
}

export function SectionTitle({ children }: { children: string }) {
  return (
    <Text
      kind="section"
      color="body"
      accessibilityRole="header"
      style={{ marginTop: SIZES['space.6'], marginBottom: SIZES['space.2'] }}
    >
      {children}
    </Text>
  )
}

export function Card({ children, style }: ViewProps) {
  const colors = useColors()
  return (
    <View
      style={[
        { backgroundColor: colors.card, borderRadius: SIZES['radius.card'], overflow: 'hidden' },
        { borderWidth: 1, borderColor: colors.lineSubtle },
        style,
      ]}
    >
      {children}
    </View>
  )
}

/** 카드 안의 줄. onPress가 없으면 누르는 부품이 아니다. */
export function Row({
  first = false,
  onPress,
  label,
  children,
}: {
  first?: boolean
  onPress?(): void
  /** 화면 낭독기가 읽을 말. */
  label?: string
  children: ReactNode
}) {
  const colors = useColors()
  const style = {
    minHeight: 64,
    paddingVertical: SIZES['space.3'],
    paddingHorizontal: EDGE,
    borderTopWidth: first ? 0 : 1,
    borderTopColor: colors.lineSubtle,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: SIZES['space.3'],
  }
  if (!onPress)
    return (
      <View accessible accessibilityRole="text" style={style} accessibilityLabel={label}>
        {children}
      </View>
    )
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [style, pressed && { backgroundColor: colors.control }]}
    >
      {children}
      <Icon name="next" size={20} color={colors.muted} />
    </Pressable>
  )
}

/** 이름과 값 한 쌍. 글자가 크면 위아래로 놓는다. */
export function Fact({ name, value, first }: { name: string; value: string; first?: boolean }) {
  const large = useLargeText()
  return (
    <Row first={first ?? false} label={`${name}, ${value}`}>
      <View style={{ flex: 1, flexDirection: large ? 'column' : 'row', gap: large ? SIZES['space.1'] : EDGE }}>
        <Text color="strong">{name}</Text>
        <Text color="muted" selectable style={large ? undefined : { flex: 1, textAlign: 'right' }}>
          {value}
        </Text>
      </View>
    </Row>
  )
}

export function Note({ title, children, action }: { title?: string; children?: string; action?: ReactNode }) {
  return (
    <View style={{ paddingVertical: SIZES['space.8'], gap: SIZES['space.3'] }}>
      {title && (
        <Text kind="row-title" color="strong">
          {title}
        </Text>
      )}
      {children && <Text color="muted">{children}</Text>}
      {action}
    </View>
  )
}

const letter = (name: string) => [...name.trim()][0]?.toUpperCase() ?? '?'

/** Bot이나 세션 한 줄(DESIGN.md bot-row). */
export function BotLine({ row, now }: { row: BotRow; now: number }) {
  const colors = useColors()
  const large = useLargeText()
  const need = row.status === 'need'
  const where = [row.host, row.branch].filter(Boolean).join(' · ')
  const when = row.at === undefined ? undefined : ago(t, row.at, now)
  const text = row.text ?? row.role ?? t('bots.waiting')
  const session = row.session
  const label = [row.name, row.lead && t('bots.lead'), t(`status.${row.status}`), when, text]
    .concat(need ? t('bots.answerOnComputer') : '', where)
    .filter(Boolean)
    .join(', ')
  const state = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.2'] }}>
      <StatusLabel status={row.status} />
      {when && (
        <Text kind="caption" color="muted">
          {when}
        </Text>
      )}
    </View>
  )
  return (
    <Pressable
      accessibilityRole={session ? 'button' : 'text'}
      accessibilityLabel={label}
      disabled={!session}
      onPress={() =>
        session &&
        router.push({ pathname: '/session/[host]/[id]', params: { host: session.hostId, id: session.sessionId } })
      }
      style={({ pressed }) => ({
        minHeight: SIZES['size.row.bot'],
        marginHorizontal: -EDGE,
        paddingHorizontal: EDGE,
        paddingVertical: SIZES['space.3'],
        flexDirection: 'row',
        gap: SIZES['space.3'],
        backgroundColor: pressed ? colors.control : need ? colors.needBg : undefined,
      })}
    >
      <View
        style={{
          width: SIZES['size.avatar'],
          height: SIZES['size.avatar'],
          borderRadius: SIZES['size.avatar'] / 2,
          backgroundColor: row.color ?? colors.control,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text kind="row-title" allowFontScaling={false} style={{ color: row.color ? '#ffffff' : colors.strong }}>
          {letter(row.name)}
        </Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: large ? 'column' : 'row', gap: large ? 2 : SIZES['space.2'] }}>
          <View style={{ flex: large ? undefined : 1, flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
            <Text kind="row-title" color="strong" numberOfLines={large ? 2 : 1} style={{ flexShrink: 1 }}>
              {row.name}
            </Text>
            {row.lead && (
              <Text kind="caption" color="muted">
                {t('bots.lead')}
              </Text>
            )}
          </View>
          {state}
        </View>
        <Text kind="support" color={need ? 'strong' : 'body'} numberOfLines={need ? 4 : 2}>
          {text}
        </Text>
        {need && (
          <Text kind="support" color="need">
            {t('bots.answerOnComputer')}
          </Text>
        )}
        {where !== '' && (
          <Text kind="location" color="muted" numberOfLines={large ? 3 : 1}>
            {where}
          </Text>
        )}
      </View>
    </Pressable>
  )
}

/** 12:40처럼 적는다. toLocaleTimeString은 앱 언어가 아니라 기기 설정을 따라 iOS에서 `AM`이 섞인다. */
const clock = (at: number) =>
  [new Date(at).getHours(), new Date(at).getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')

/** 끊겼거나 읽지 못한 것이 있을 때만 보이는 띠(DESIGN.md connection-banner). */
function ConnectionBanner() {
  const { phase, seenAt, problem, retry } = useConnection()
  const colors = useColors()
  if (phase.kind === 'connected' && !problem) return null
  const offline = phase.kind === 'offline'
  const time = seenAt === undefined ? '' : clock(seenAt)
  const text =
    phase.kind === 'connected'
      ? t('problem.message', { type: problem ?? '' })
      : !offline
        ? t('link.connecting')
        : phase.reason === 'unreachable'
          ? t('link.offline')
          : t(`fail.${phase.reason}`)
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        marginBottom: SIZES['space.3'],
        gap: SIZES['space.2'],
        paddingHorizontal: EDGE,
        paddingVertical: SIZES['space.2'],
        borderRadius: SIZES['radius.card'],
        backgroundColor: colors.card,
      }}
    >
      <StatusShape
        status={offline || problem ? 'need' : 'work'}
        color={offline || problem ? colors.need : colors.work}
        on={colors.card}
      />
      <Text kind="support" color="strong" style={{ flexGrow: 1, flexShrink: 1, minWidth: 120 }}>
        {text}
        {time !== '' && <Text kind="support" color="muted">{`  ${t('link.asOf', { time })}`}</Text>}
      </Text>
      {offline && (
        <Pressable
          accessibilityRole="button"
          onPress={retry}
          style={{ minHeight: SIZES['size.touch'], justifyContent: 'center', paddingHorizontal: SIZES['space.2'] }}
        >
          <Text kind="section" color="accentText">
            {t('link.retry')}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

/** 목록이 아직 없을 때: 불러오는 중이거나 닿지 않는다. */
export function Waiting() {
  const { phase, retry } = useConnection()
  if (phase.kind !== 'offline') return <Note>{t('common.loading')}</Note>
  if (phase.reason !== 'unreachable')
    return <Note action={<Button label={t('link.retry')} onPress={retry} />}>{t(`fail.${phase.reason}`)}</Note>
  return (
    <View style={{ paddingVertical: SIZES['space.6'], gap: EDGE }}>
      <Button kind="primary" label={t('link.retry')} onPress={retry} />
      <Text kind="row-title" color="strong">
        {t('offline.check')}
      </Text>
      {(['offline.vpn', 'offline.sleep', 'offline.running'] as const).map((k, i) => (
        <Text key={k}>{`${i + 1}. ${t(k)}`}</Text>
      ))}
    </View>
  )
}

export function SettingsButton() {
  return <IconButton name="settings" label={t('common.settings')} onPress={() => router.push('/settings')} />
}

/** 받아 둔 새 버전이 있을 때만 보인다. 누르지 않아도 다음에 앱을 켤 때 적용된다. */
export function UpdateNotice() {
  const { isUpdatePending } = useUpdates()
  if (!isUpdatePending) return null
  return (
    <Card style={{ padding: SIZES['space.4'], gap: SIZES['space.3'], marginBottom: SIZES['space.4'] }}>
      <Text color="strong">{t('update.ready')}</Text>
      <Button label={t('update.apply')} onPress={() => void applyUpdate()} />
    </Card>
  )
}

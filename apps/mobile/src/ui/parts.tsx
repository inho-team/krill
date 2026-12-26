import { botIcon } from '@pitter/protocol'
import type { ReactNode } from 'react'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  View,
  type PressableProps,
  type ViewProps,
} from 'react-native'
import { router, type Href } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useUpdates } from 'expo-updates'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SvgXml } from 'react-native-svg'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { isOpen } from '../state/layout'
import type { SessionRef, Status } from '../state/views'
import { applyUpdate } from '../updates'
import { useColumns, useFirst, useOpened, useWindowInsets } from './columns'
import { Icon, Logo, StatusBadge, StatusShape, type IconName } from './icons'
import { Text, useColors, useLargeText } from './theme'
import { SIZES, type Palette } from './tokens'

export const EDGE = SIZES['space.4']
/** 큰 태블릿에서도 줄이 너무 길지 않게 한다. 머리와 내용이 같은 선에서 시작한다. */
const COLUMN = { width: '100%', maxWidth: 760, alignSelf: 'center' } as const

/** Clock and battery color on the head color (head.bar). */
export const headStatusBar = (colors: Palette) => (colors.headOn === '#111827' ? 'dark' : 'light')

/** 화면 하나: 머리, 연결 띠, 스크롤되는 내용. fill이면 내용이 스스로 스크롤하고 아래 칸이 자판 위에 붙는다. */
export function Screen({
  title,
  subtitle,
  fill = false,
  wide = false,
  sheet = false,
  brand = false,
  mark,
  chat = false,
  onTitle,
  back,
  linked,
  action,
  below,
  floating,
  children,
  footer,
}: {
  title: string
  /** 컴퓨터와 워크트리처럼 늘 보여야 하는 곳. */
  subtitle?: string | undefined
  fill?: boolean
  /** 내용이 화면 너비를 다 쓴다. 제목도 같은 줄에서 시작한다. */
  wide?: boolean
  /** 아래에서 올라온 화면이다. 위쪽 안전 여백이 필요 없고 닫기로 끝낸다. */
  sheet?: boolean
  /** Tab screen. The head uses the skin color (head.bar) and the content sits on a rounded panel over it. */
  brand?: boolean
  /** Picture before the title. */
  mark?: ReactNode
  /** Conversation head. Sets the text under the title in the body font and draws a line below. */
  chat?: boolean
  /** What pressing the title does. Makes the title pressable. */
  onTitle?: () => void
  back?: boolean
  /** 컴퓨터에서 받은 목록이다. 끊기면 띠를 띄우고 내용을 흐리게 둔다. */
  linked?: boolean
  action?: ReactNode
  /** 머리 안, 제목 아래에 놓는 것. */
  below?: ReactNode
  /** 내용 위에 떠 있는 단추. */
  floating?: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const strip = useWindowInsets().top - insets.top
  const strips = useColumns() !== 'one'
  const first = useFirst()
  const offline = useConnection().phase.kind === 'offline'
  const barTitle = (
    <Text
      kind={brand ? 'head-title' : chat ? 'name' : back || sheet ? 'row-title' : 'screen-title'}
      color={brand ? 'headOn' : 'strong'}
      accessibilityRole="header"
      {...(fill ? { numberOfLines: 1 } : {})}
    >
      {title}
    </Text>
  )
  const pad = { paddingLeft: EDGE + insets.left, paddingRight: EDGE + insets.right }
  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <StatusBar style={brand || strips ? headStatusBar(colors) : 'auto'} />
      <View
        style={{
          backgroundColor: brand ? colors.headBar : undefined,
          paddingTop: sheet && Platform.OS === 'ios' ? SIZES['space.2'] : insets.top,
          paddingBottom: (below ? SIZES['space.3'] : 0) + (brand ? SIZES['radius.panel'] : 0),
          borderBottomWidth: chat ? 1 : 0,
          borderBottomColor: colors.lineSubtle,
        }}
      >
        <View
          style={[
            pad,
            !wide && COLUMN,
            { flexDirection: 'row', alignItems: 'center', minHeight: 56, gap: SIZES['space.2'] },
          ]}
        >
          {back && !first && (
            <IconButton
              name="back"
              label={t('common.back')}
              onPress={() => router.back()}
              style={{ marginLeft: -12 }}
            />
          )}
          {mark}
          {onTitle ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[title, subtitle].filter(Boolean).join(', ')}
              onPress={onTitle}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: SIZES['size.touch'],
                justifyContent: 'center',
                marginVertical: SIZES['space.1'],
                paddingHorizontal: SIZES['space.3'],
                paddingVertical: SIZES['space.1'],
                borderRadius: SIZES['radius.card'],
                backgroundColor: colors.control,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              {barTitle}
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text kind="meta" color="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {subtitle}
                </Text>
                <Icon name="next" size={14} color={colors.muted} />
              </View>
            </Pressable>
          ) : (
            <View style={{ flex: 1 }}>
              {barTitle}
              {subtitle && (
                <Text kind={chat ? 'meta' : 'location'} color="muted" numberOfLines={2}>
                  {subtitle}
                </Text>
              )}
            </View>
          )}
          {action}
          {sheet && (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.back()}
              style={{ minHeight: SIZES['size.touch'], justifyContent: 'center', paddingLeft: SIZES['space.3'] }}
            >
              <Text kind="section" color="accentText">
                {t('common.close')}
              </Text>
            </Pressable>
          )}
        </View>
        {below && <View style={[pad, COLUMN]}>{below}</View>}
      </View>
      {fill ? (
        <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={strip} style={{ flex: 1 }}>
          <View style={[pad, !wide && COLUMN]}>{linked && <ConnectionBanner />}</View>
          <View style={{ flex: 1 }}>{children}</View>
          {footer}
        </KeyboardAvoidingView>
      ) : (
        // iOS는 아래 automaticallyAdjustKeyboardInsets가 자판을 피한다. Android는 화면을 줄여야 쓰는 칸이 자판에 가리지 않는다.
        <KeyboardAvoidingView
          behavior="padding"
          enabled={Platform.OS === 'android'}
          keyboardVerticalOffset={strip}
          style={[
            { flex: 1 },
            brand && {
              marginTop: -SIZES['radius.panel'],
              borderTopLeftRadius: SIZES['radius.panel'],
              borderTopRightRadius: SIZES['radius.panel'],
              overflow: 'hidden',
              backgroundColor: colors.canvas,
            },
          ]}
        >
          <ScrollView
            contentContainerStyle={[
              pad,
              COLUMN,
              { paddingTop: brand ? SIZES['space.4'] : 0, paddingBottom: SIZES['space.8'] },
            ]}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            // 글 칸 아래의 단추를 보려고 내리면 자판이 내려간다.
            keyboardDismissMode="on-drag"
          >
            {linked && !back && <UpdateNotice />}
            {linked && <ConnectionBanner />}
            <View style={linked && offline && { opacity: 0.7 }}>{children}</View>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
      {!fill && footer}
      {floating}
    </View>
  )
}

export function IconButton({
  name,
  label,
  color,
  style,
  ...rest
}: PressableProps & { name: IconName; label: string; color?: string; style?: ViewProps['style'] }) {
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
      <Icon name={name} color={color ?? colors.muted} />
    </Pressable>
  )
}

export function Button({
  label,
  kind = 'secondary',
  busy = false,
  disabled = false,
  selected,
  accessibilityLabel,
  onPress,
}: {
  label: string
  /** 같은 이름의 단추가 여럿일 때 화면 낭독기가 구분해 읽을 말. */
  accessibilityLabel?: string
  kind?: 'primary' | 'secondary' | 'danger'
  busy?: boolean
  disabled?: boolean
  /** 여럿 가운데 하나를 고르는 단추에서만 준다. */
  selected?: boolean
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
      {...(accessibilityLabel ? { accessibilityLabel } : {})}
      accessibilityState={{ disabled: off, busy, ...(selected === undefined ? {} : { selected }) }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        minWidth: SIZES['size.touch'],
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
  on = false,
  children,
}: {
  first?: boolean
  /** 이 줄의 화면이 옆 칸에 열려 있다. */
  on?: boolean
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
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => [style, (pressed || on) && { backgroundColor: colors.control }]}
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

export const sessionHref = (s: SessionRef): Href => ({
  pathname: '/session/[host]/[id]',
  params: { host: s.hostId, id: s.sessionId },
})
export const openSession = (s: SessionRef) => router.push(sessionHref(s))

/** 목록 칸에서 이 대화가 옆에 열려 있는가. */
export function useSessionOpen(s: SessionRef | undefined): boolean {
  const opened = useOpened()
  return !!s && isOpen(opened, 'session/[host]/[id]', { host: s.hostId, id: s.sessionId })
}

export const openOptions = (s: SessionRef) =>
  router.push({ pathname: '/options/[host]/[id]', params: { host: s.hostId, id: s.sessionId } })

/** id가 new면 새 티켓을 쓴다. */
export const openTicket = (id: string) => router.push({ pathname: '/ticket/[id]', params: { id } })

export const openTerminal = (hostId: string, terminalId: string) =>
  router.push({ pathname: '/terminal/[host]/[id]', params: { host: hostId, id: terminalId } })

export const openFiles = (hostId: string, worktreeId: string, path = '') =>
  router.push({ pathname: '/files/[host]/[id]', params: { host: hostId, id: worktreeId, path } })

export const openChanges = (hostId: string, worktreeId: string) =>
  router.push({ pathname: '/changes/[host]/[id]', params: { host: hostId, id: worktreeId } })

export const openHistory = (hostId: string, worktreeId: string) =>
  router.push({ pathname: '/history/[host]/[id]', params: { host: hostId, id: worktreeId } })

export const openBranches = (hostId: string, worktreeId: string) =>
  router.push({ pathname: '/branches/[host]/[id]', params: { host: hostId, id: worktreeId } })

/** staged면 커밋에 담은 쪽을 비교한다. */
export const openDiff = (hostId: string, worktreeId: string, path: string, staged: boolean) =>
  router.push({
    pathname: '/diff/[host]/[id]',
    params: { host: hostId, id: worktreeId, path, staged: staged ? '1' : '' },
  })

export const openEdit = (hostId: string, worktreeId: string, path: string) =>
  router.push({ pathname: '/edit/[host]/[id]', params: { host: hostId, id: worktreeId, path } })

/** line을 주면 그 줄을 고른 채로 연다. */
export const openFile = (hostId: string, worktreeId: string, path: string, line?: number) =>
  router.push({
    pathname: '/file/[host]/[id]',
    params: { host: hostId, id: worktreeId, path, ...(line === undefined ? {} : { line: String(line) }) },
  })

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
        <Text key={k} color="body">{`${i + 1}. ${t(k)}`}</Text>
      ))}
    </View>
  )
}

/** Search button in a conversation head. Opens quick jump. */
export function JumpButton() {
  const colors = useColors()
  return (
    <IconButton
      name="search"
      label={t('jump.title')}
      color={colors.strong}
      onPress={() => router.push('/jump')}
      style={{ marginRight: -SIZES['space.3'] }}
    />
  )
}

const letter = (name: string) => [...name.trim()][0]?.toUpperCase() ?? '?'

/**
 * Face: the Bot's character icon. Without one, the logo for the assistant or the first letter of the name in a rounded
 * square. A status is attached at the bottom right.
 */
export function Face({
  iconId,
  name,
  color,
  size = SIZES['size.avatar'],
  assistant = false,
  status,
  ring,
}: {
  name: string
  color?: string | undefined
  iconId?: number | undefined
  size?: number
  assistant?: boolean
  status?: Status | undefined
  /** Background behind the face. Colors the ring that separates the status from the face. */
  ring?: string
}) {
  const colors = useColors()
  const badge = status && <StatusBadge status={status} ring={ring ?? colors.canvas} size={size >= 50 ? 22 : 18} />
  if (iconId !== undefined)
    return (
      <View style={{ width: size, height: size }}>
        <SvgXml xml={botIcon(iconId)} width={size} height={size} />
        {badge}
      </View>
    )
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.26),
        backgroundColor: assistant ? '#24324d' : (color ?? colors.control),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {assistant ? (
        <Logo height={size * 0.56} />
      ) : (
        <Text
          allowFontScaling={false}
          style={{
            color: color ? '#ffffff' : colors.strong,
            fontSize: Math.max(12, Math.round(size * 0.44)),
            lineHeight: size,
            fontWeight: '700',
          }}
        >
          {letter(name)}
        </Text>
      )}
      {badge}
    </View>
  )
}

/** 12:40처럼 적는다. toLocaleTimeString은 앱 언어가 아니라 기기 설정을 따라 iOS에서 `AM`이 섞인다. */
export const clock = (at: number) =>
  [new Date(at).getHours(), new Date(at).getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')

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

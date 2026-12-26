import { memberLabel } from '@pitter/protocol'
import { router } from 'expo-router'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAsks, useConnection, useRooms } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { withDm } from '../../src/state/dms'
import { roomRows } from '../../src/state/rooms'
import { needsOf } from '../../src/state/spaces'
import { botsView, spacesView, type BotRow, type Status } from '../../src/state/views'
import { isOpen } from '../../src/state/layout'
import { assistantName } from '../../src/ui/names'
import { useColumns, useGo, useOpened, useShowTab } from '../../src/ui/columns'
import { useDmHref, useDmOpen } from '../../src/ui/dm'
import { Icon, StatusShape } from '../../src/ui/icons'
import { Face, JumpButton, Screen, sessionHref, SettingsButton, useSessionOpen, Waiting } from '../../src/ui/parts'
import { Text, useColors } from '../../src/ui/theme'
import { sidebarStatus, SIZES } from '../../src/ui/tokens'

const EDGE = SIZES['space.4']

/** 첫 화면. 채널, Bot, 워크트리를 한 목록으로 보인다(DESIGN.md channel-row). */
export default function Home() {
  const { lists } = useConnection()
  const rooms = useRooms()
  const asks = useAsks() ?? []
  const colors = useColors()
  const go = useGo()
  const opened = useOpened()
  const show = useShowTab()
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const match = (...words: (string | undefined)[]) => words.some((w) => w?.toLowerCase().includes(q))

  const view = botsView(lists)
  const needs = needsOf(lists)
  // 한 Bot이 여러 팀에 있어도 한 줄만 보인다.
  const seen = new Set<string>()
  const people = [
    ...(view.assistant ? [{ ...view.assistant, name: assistantName(lists) }] : []),
    ...view.sections.filter((s) => s.kind !== 'loose').flatMap((s) => s.rows.map((r) => withDm(r, rooms.data))),
  ].filter((r) => {
    const id = r.memberId ?? r.key
    if (seen.has(id) || !match(r.name, r.role)) return false
    seen.add(id)
    return true
  })
  const channels = roomRows(rooms.data).filter((r) => match(r.name))
  const hosts = spacesView(lists)
  const worktrees = hosts
    .flatMap((h) => h.repos.flatMap((r) => r.worktrees.map((w) => ({ ...w, hostId: h.host.id, host: h.host.name }))))
    .filter((w) => match(w.name, w.branch))
  const nothing = q !== '' && !channels.length && !people.length && !worktrees.length

  return (
    <Screen
      brand
      side
      title="Pitter"
      linked={!!lists.teams}
      action={
        <>
          <JumpButton on />
          <SettingsButton on />
        </>
      }
      below={<Search value={query} onChange={setQuery} />}
      floating={lists.teams && <ComposeButton />}
    >
      {!lists.teams ? (
        <Waiting />
      ) : (
        <>
          {needs > 0 && q === '' && (
            <Line
              label={t('home.needs', { n: needs })}
              lead={<StatusShape status="need" color={sidebarStatus(colors, 'need')} on={colors.brandSide} />}
              // 폰에서 답할 수 있는 것이 있으면 바로 차례로 답한다.
              onPress={() => (asks.length ? router.push('/answer') : show('activity'))}
              strong
            />
          )}
          <Section title={t('home.channels')}>
            {channels.map((r) => (
              <Line
                key={r.id}
                label={r.name}
                lead={<Mark>#</Mark>}
                strong={r.waiting}
                on={isOpen(opened, 'room/[id]', { id: r.id })}
                onPress={() => go({ pathname: '/room/[id]', params: { id: r.id } })}
                tail={r.waiting ? <Pill>{t('home.waiting')}</Pill> : <Quiet>{t('home.people', { n: r.people })}</Quiet>}
                say={[r.name, r.waiting ? t('home.waiting') : t('home.people', { n: r.people })].join(', ')}
              />
            ))}
            {!channels.length && q === '' && rooms.phase !== 'loading' && (
              <Hint>{t(rooms.phase === 'unsupported' ? 'home.unsupported' : 'home.noChannels')}</Hint>
            )}
            {rooms.phase === 'ready' && (
              <Line label={t('room.create')} lead={<Mark>＋</Mark>} onPress={() => go('/new-room')} />
            )}
          </Section>
          <Section title={t('home.dms')}>
            {people.map((r) => (
              <Person key={r.memberId ?? r.key} row={r} />
            ))}
            {!people.length && q === '' && <Hint>{t('bots.emptyHelp')}</Hint>}
          </Section>
          {worktrees.length > 0 && (
            <Section title={t('home.worktrees')}>
              {worktrees.map((w) => {
                const needs = w.sessions.filter((s) => s.status === 'attention').length
                const place = w.host
                return (
                  <Line
                    key={`${w.hostId}/${w.id}`}
                    label={w.name}
                    lead={<Mark>›</Mark>}
                    strong={needs > 0}
                    on={isOpen(opened, 'worktree/[host]/[id]', { host: w.hostId, id: w.id })}
                    onPress={() => go({ pathname: '/worktree/[host]/[id]', params: { host: w.hostId, id: w.id } })}
                    tail={
                      <>
                        <Quiet>{place}</Quiet>
                        {needs > 0 && <Pill>{t('home.needN', { n: needs })}</Pill>}
                      </>
                    }
                    say={[w.name, place, needs > 0 && t('home.needN', { n: needs })].filter(Boolean).join(', ')}
                  />
                )
              })}
            </Section>
          )}
          {nothing && <Hint>{t('home.none')}</Hint>}
          {/* 떠 있는 단추가 마지막 줄을 가리지 않게 한다. */}
          <View style={{ height: SIZES['size.touch'] + EDGE }} />
        </>
      )}
    </Screen>
  )
}

/** 머리 안의 찾기 칸. 쓰는 대로 아래 목록을 거른다. */
function Search({ value, onChange }: { value: string; onChange(text: string): void }) {
  const colors = useColors()
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: SIZES['space.2'],
        minHeight: SIZES['size.touch'],
        paddingHorizontal: SIZES['space.3'],
        borderRadius: SIZES['radius.control'],
        backgroundColor: colors.brandOn + '1f',
      }}
    >
      <Icon name="search" size={20} color={colors.brandOn} />
      <TextInput
        accessibilityLabel={t('home.search')}
        placeholder={t('home.search')}
        placeholderTextColor={colors.brandOn}
        value={value}
        onChangeText={onChange}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        clearButtonMode="while-editing"
        style={{ flex: 1, paddingVertical: SIZES['space.2'], color: colors.brandOn, fontSize: 16 }}
      />
    </View>
  )
}

/** 접을 수 있는 묶음. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const colors = useColors()
  const [open, setOpen] = useState(true)
  return (
    <View style={{ marginTop: SIZES['space.3'] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => ({
          minHeight: SIZES['size.touch'],
          marginHorizontal: -SIZES['space.2'],
          paddingHorizontal: SIZES['space.2'],
          borderRadius: SIZES['radius.control'],
          flexDirection: 'row',
          alignItems: 'center',
          gap: SIZES['space.2'],
          backgroundColor: pressed ? colors.brandSelected : undefined,
        })}
      >
        {({ pressed }) => (
          <>
            <Text kind="section" color={pressed ? 'brandOn' : 'brandMuted'} allowFontScaling={false}>
              {open ? '▾' : '▸'}
            </Text>
            <Text kind="section" color={pressed ? 'brandOn' : 'brandMuted'} style={{ flex: 1 }}>
              {title}
            </Text>
          </>
        )}
      </Pressable>
      {open && children}
    </View>
  )
}

/** 줄이 고른 색인가. 그 위의 옅은 글자를 흰색으로 바꾼다. */
const Lit = createContext(false)
const useQuiet = () => (useContext(Lit) ? 'brandOn' : 'brandMuted')

/** 목록의 한 줄. 누르는 동안과 옆 칸에 열려 있는 동안 고른 줄의 색이 된다. */
function Line({
  label,
  lead,
  tail,
  say,
  strong = false,
  on = false,
  onPress,
}: {
  label: string
  lead: ReactNode
  tail?: ReactNode
  /** 화면 낭독기가 읽을 말. */
  say?: string
  strong?: boolean
  /** 옆 칸에 열려 있는 줄. */
  on?: boolean
  onPress(): void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={say ?? label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        marginHorizontal: -SIZES['space.2'],
        paddingHorizontal: SIZES['space.2'],
        paddingVertical: SIZES['space.2'],
        borderRadius: SIZES['radius.control'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: SIZES['space.3'],
        backgroundColor: pressed || on ? colors.brandSelected : undefined,
      })}
    >
      {({ pressed }) => (
        <Lit.Provider value={pressed || on}>
          <View style={{ width: 24, alignItems: 'center' }}>{lead}</View>
          <Text
            kind={strong ? 'row-title' : 'body'}
            color={pressed || on ? 'brandOn' : 'brandInk'}
            numberOfLines={1}
            style={{ flex: 1 }}
          >
            {label}
          </Text>
          {tail}
        </Lit.Provider>
      )}
    </Pressable>
  )
}

const LABEL: Record<Status, 'status.need' | 'status.work' | 'status.done' | 'status.idle' | 'status.unknown'> = {
  need: 'status.need',
  work: 'status.work',
  done: 'status.done',
  idle: 'status.idle',
  unknown: 'status.unknown',
}

/** Bot 한 명. 누르면 DM을 연다. DM이 없는 비서와 옛 컴퓨터에서는 열린 대화로, 없으면 맡길 일을 쓰러 간다. */
function Person({ row }: { row: BotRow }) {
  const need = row.status === 'need'
  const session = row.session
  const go = useGo()
  const dm = useDmHref()(row.memberId)
  const sessionOn = useSessionOpen(session)
  const dmOn = useDmOpen(row.memberId)
  return (
    <Line
      label={memberLabel(row)}
      lead={<Face iconId={row.iconId} name={row.name} color={row.color} size={24} />}
      strong={need}
      on={dm ? dmOn : sessionOn}
      say={[memberLabel(row), t(LABEL[row.status])].join(', ')}
      onPress={() =>
        dm
          ? go(dm)
          : session
            ? go(sessionHref(session))
            : router.push({ pathname: '/new', params: { member: row.memberId ?? '' } })
      }
      tail={
        need ? (
          <Pill>{t('status.need')}</Pill>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.1'] }}>
            <Dot status={row.status} />
            {row.status === 'work' && <Quiet>{t('status.work')}</Quiet>}
          </View>
        )
      }
    />
  )
}

const Mark = ({ children }: { children: string }) => (
  <Text kind="row-title" color={useQuiet()} allowFontScaling={false}>
    {children}
  </Text>
)

const Quiet = ({ children }: { children: string }) => (
  <Text kind="caption" color={useQuiet()} numberOfLines={1} style={{ maxWidth: 140 }}>
    {children}
  </Text>
)

/** 줄 끝의 상태. 고른 줄의 색 위에서는 상태 색이 묻혀 모양만 밝은 색으로 남긴다. */
function Dot({ status }: { status: Status }) {
  const colors = useColors()
  const lit = useContext(Lit)
  const still = useConnection().phase.kind === 'offline'
  return (
    <StatusShape
      status={status}
      color={lit ? colors.brandOn : sidebarStatus(colors, status === 'unknown' ? 'idle' : status)}
      on={lit ? colors.brandSelected : colors.brandSide}
      still={still}
    />
  )
}

const Hint = ({ children }: { children: string }) => (
  <Text kind="support" color="brandMuted" style={{ paddingVertical: SIZES['space.2'] }}>
    {children}
  </Text>
)

/** 답을 기다리는 줄의 표시. 색과 글자를 함께 쓴다. */
function Pill({ children }: { children: string }) {
  const colors = useColors()
  return (
    <View
      style={{
        paddingHorizontal: SIZES['space.2'],
        paddingVertical: 2,
        borderRadius: 999,
        backgroundColor: colors.need,
      }}
    >
      <Text kind="caption" style={{ color: colors.needBg }} maxFontSizeMultiplier={1.5}>
        {children}
      </Text>
    </View>
  )
}

/** 새 일을 맡기는 떠 있는 단추. 엄지가 닿는 오른쪽 아래에 둔다. */
function ComposeButton() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const bottom = useColumns() === 'one' ? 0 : insets.bottom
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('bots.compose')}
      onPress={() => router.push('/new')}
      style={({ pressed }) => ({
        position: 'absolute',
        right: EDGE + insets.right,
        bottom: EDGE + bottom,
        width: 56,
        height: 56,
        borderRadius: 28,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.accentFill,
        opacity: pressed ? 0.8 : 1,
        borderWidth: 1,
        borderColor: colors.brandMuted,
      })}
    >
      <Icon name="compose" color={colors.accentOn} />
    </Pressable>
  )
}

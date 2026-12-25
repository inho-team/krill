import type { AgentCommands, CallTarget } from '@pitter/protocol'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, View, type TextInputProps } from 'react-native'
import { t } from '../i18n'
import { asking, suggestions, type Suggestion } from '../state/suggest'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

const RETRY_MS = 5000
const TRIES = 6
const KIND = {
  team: 'suggest.team',
  member: 'suggest.member',
  skill: 'suggest.skill',
  command: 'suggest.command',
} as const

/**
 * 글 칸에서 /로 스킬을, @로 팀과 에이전트를 찾는다. input은 TextInput에, list는 그 위에 둔다.
 * load는 /를 처음 쓸 때 부른다. from이 바뀌면 다시 읽는다.
 */
export function useSuggest(o: {
  text: string
  onText(text: string): void
  people: CallTarget[]
  codex?: boolean
  disabled?: boolean
  load?: { from: string; read(): Promise<AgentCommands> } | undefined
}): { input: Pick<TextInputProps, 'selection' | 'onSelectionChange'>; list: React.ReactNode } {
  const [caret, setCaret] = useState(-1)
  /** 고른 직후에만 커서를 옮긴다. 늘 정해 주면 자판의 조합이 끊긴다. */
  const [move, setMove] = useState<number>()
  const [got, setGot] = useState<{ from: string; catalog?: AgentCommands; failed?: boolean }>()
  const codex = !!o.codex
  const what = o.disabled ? undefined : asking(o.text, caret, codex)
  const { load } = o
  const from = load?.from
  // load는 그릴 때마다 새로 만들어진다. 무엇을 읽는지는 from이 정한다.
  const reader = useRef(load)
  useLayoutEffect(() => {
    reader.current = load
  })
  const mine = got && got.from === from ? got : undefined
  const settled = !!mine && (mine.failed || !mine.catalog?.pending)
  const wanted = what === 'command' && !settled
  useEffect(() => {
    if (!wanted || from === undefined) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // 컴퓨터가 목록을 준비하는 동안에는 일부만 온다.
    const read = (left: number) =>
      reader.current!.read().then(
        (catalog) => {
          if (!live) return
          const more = catalog.pending && left > 1
          setGot({ from, catalog: { ...catalog, pending: more } })
          if (more) timer = setTimeout(() => void read(left - 1), RETRY_MS)
        },
        () => live && setGot({ from, failed: true }),
      )
    void read(TRIES)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [wanted, from])

  const input = {
    ...(move === undefined ? {} : { selection: { start: move, end: move } }),
    onSelectionChange: (e: { nativeEvent: { selection: { start: number; end: number } } }) => {
      const { start, end } = e.nativeEvent.selection
      setMove(undefined)
      setCaret(start === end ? start : -1)
    },
  }
  if (!what || (what === 'command' && !load) || (what === 'call' && !o.people.length)) return { input, list: null }
  const found = suggestions(o.text, caret, { people: o.people, commands: mine?.catalog?.commands ?? [], codex })
  const note =
    what === 'command' && !settled
      ? 'suggest.loading'
      : what === 'command' && mine?.failed
        ? 'suggest.failed'
        : found.length
          ? undefined
          : 'suggest.empty'
  const pick = (s: Suggestion) => {
    o.onText(s.next.text)
    setCaret(s.next.caret)
    setMove(s.next.caret)
  }
  return { input, list: <List found={found} note={note} onPick={pick} /> }
}

function List({
  found,
  note,
  onPick,
}: {
  found: Suggestion[]
  note: 'suggest.loading' | 'suggest.failed' | 'suggest.empty' | undefined
  onPick(s: Suggestion): void
}) {
  const colors = useColors()
  return (
    <ScrollView
      accessibilityLabel={t('suggest.list')}
      // 자판을 내리지 않고 고른다.
      keyboardShouldPersistTaps="always"
      style={{
        maxHeight: 240,
        flexGrow: 0,
        borderWidth: 1,
        borderColor: colors.lineSubtle,
        borderRadius: SIZES['radius.card'],
        backgroundColor: colors.card,
      }}
    >
      {found.map((s, i) => (
        <Pressable
          key={s.key}
          accessibilityRole="button"
          accessibilityState={{ disabled: !!s.blocked }}
          disabled={!!s.blocked}
          onPress={() => onPick(s)}
          style={({ pressed }) => ({
            minHeight: SIZES['size.touch'],
            justifyContent: 'center',
            paddingHorizontal: SIZES['space.3'],
            paddingVertical: SIZES['space.2'],
            borderTopWidth: i ? 1 : 0,
            borderTopColor: colors.lineSubtle,
            backgroundColor: pressed ? colors.control : undefined,
            opacity: s.blocked ? 0.45 : 1,
          })}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.2'] }}>
            <Text color="strong" numberOfLines={1} style={{ flexShrink: 1 }}>
              {s.label}
            </Text>
            <Text kind="caption" color="muted">
              {t(KIND[s.kind])}
            </Text>
          </View>
          {!!(s.help || s.blocked === 'ambiguous') && (
            <Text kind="support" color="muted" numberOfLines={1}>
              {s.blocked === 'ambiguous' ? t('suggest.ambiguous') : s.help}
            </Text>
          )}
        </Pressable>
      ))}
      {note && (
        <Text kind="support" color="muted" style={{ padding: SIZES['space.3'] }}>
          {t(note)}
        </Text>
      )}
    </ScrollView>
  )
}

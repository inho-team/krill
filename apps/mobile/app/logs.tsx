import { LOG_LEVELS, type EmulatorDeviceSummary, type LogLevel, type LogLine, type LogSource } from '@pitter/protocol'
import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { FlatList, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { devices as devicesOf, logs, RequestFailed } from '../src/connection/api'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { addChunk, EMPTY_TAIL, nextRequest, shownLines, type LogTail } from '../src/state/logs'
import { Field } from '../src/ui/field'
import { Button, EDGE, Screen, Waiting } from '../src/ui/parts'
import { mono, Text, useColors } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'

const EVERY_MS = 1000
/** 꺼진 시뮬레이터처럼 읽지 못하면 천천히 다시 묻는다. */
const RETRY_MS = 5000

/** 서버가 도는 컴퓨터의 Pitter와 켜진 시뮬레이터의 최근 로그. 보는 동안만 읽는다. */
export default function Logs() {
  const { session, phase, lists } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? logs(fetch, c) : undefined), [c])
  const connected = phase.kind === 'connected'
  const local = lists.hosts?.find((h) => h.isLocal && h.state === 'connected')?.id
  const [devices, setDevices] = useState<EmulatorDeviceSummary[]>([])
  const [source, setSource] = useState<LogSource>({ kind: 'app' })
  const [min, setMin] = useState<LogLevel>('debug')
  const [query, setQuery] = useState('')

  useFocusEffect(
    useCallback(() => {
      if (!c || !connected || !local) return
      let live = true
      devicesOf(fetch, c, local)
        .list()
        .then(
          (r) => live && setDevices(r.devices.filter((d) => d.state === 'booted')),
          (e: unknown) => {
            // 시뮬레이터 목록을 못 읽어도 Pitter의 로그는 본다.
            if (!(e instanceof RequestFailed)) throw e
          },
        )
      return () => void (live = false)
    }, [c, connected, local]),
  )

  const key = JSON.stringify(source)
  const pick = (label: string, s: LogSource) => (
    <Button
      key={JSON.stringify(s)}
      label={label}
      kind={JSON.stringify(s) === key ? 'primary' : 'secondary'}
      selected={JSON.stringify(s) === key}
      onPress={() => setSource(s)}
    />
  )
  return (
    <Screen back fill title={t('logs.title')}>
      <View style={{ gap: SIZES['space.3'], paddingHorizontal: EDGE, paddingBottom: SIZES['space.3'] }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SIZES['space.2'] }}>
          {pick(t('logs.app'), { kind: 'app' })}
          {devices.map((d) => pick(d.name, { kind: 'device', deviceId: d.id }))}
        </ScrollView>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SIZES['space.2'] }}>
          {LOG_LEVELS.map((l) => (
            <Button
              key={l}
              label={t(`logs.level.${l}`)}
              kind={min === l ? 'primary' : 'secondary'}
              selected={min === l}
              onPress={() => setMin(l)}
            />
          ))}
        </ScrollView>
        <Field label={t('logs.find')} value={query} onChangeText={setQuery} autoCapitalize="none" />
      </View>
      {api && <Tail key={key} read={api.read} source={source} on={connected} min={min} query={query} />}
    </Screen>
  )
}

function Tail({
  read,
  source,
  on,
  min,
  query,
}: {
  read: ReturnType<typeof logs>['read']
  source: LogSource
  on: boolean
  min: LogLevel
  query: string
}) {
  const insets = useSafeAreaInsets()
  const [tail, setTail] = useState<LogTail>(EMPTY_TAIL)
  const [loaded, setLoaded] = useState(false)
  const [problem, setProblem] = useState('')
  const [paused, setPaused] = useState(false)
  /** 다음에 물을 자리. 비워도 받은 자리는 남는다. */
  const cursor = useRef<LogTail>(EMPTY_TAIL)
  const list = useRef<FlatList<LogLine>>(null)

  useFocusEffect(
    useCallback(() => {
      if (!on || paused) return
      const stop = new AbortController()
      let timer: ReturnType<typeof setTimeout>
      const next = (ms: number) => {
        if (!stop.signal.aborted) timer = setTimeout(() => void turn(), ms)
      }
      const turn = async () => {
        try {
          const chunk = await read(nextRequest(source, cursor.current), stop.signal)
          if (stop.signal.aborted) return
          cursor.current = { ...addChunk(cursor.current, chunk), lines: [] }
          setTail((now) => addChunk(now, chunk))
          setLoaded(true)
          setProblem('')
          next(EVERY_MS)
        } catch (e) {
          if (stop.signal.aborted) return
          if (!(e instanceof RequestFailed)) throw e
          setLoaded(true)
          // 옛 서버에는 이 길이 없다.
          setProblem(e.reason === 'unreachable' ? t('logs.unsupported') : (e.detail ?? t('logs.failed')))
          next(RETRY_MS)
        }
      }
      void turn()
      return () => {
        stop.abort()
        clearTimeout(timer)
      }
    }, [on, paused, read, source]),
  )

  const shown = useMemo(() => shownLines(tail.lines, min, query), [tail.lines, min, query])
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', gap: SIZES['space.2'], paddingHorizontal: EDGE }}>
        <Button label={t(paused ? 'logs.resume' : 'logs.pause')} onPress={() => setPaused(!paused)} />
        <Button label={t('logs.clear')} onPress={() => setTail((now) => ({ ...now, lines: [] }))} />
      </View>
      <FlatList
        ref={list}
        data={shown}
        keyExtractor={(l) => String(l.seq)}
        // 멈추지 않은 동안에는 새 줄을 따라 내려간다.
        onContentSizeChange={() => paused || list.current?.scrollToEnd({ animated: false })}
        contentContainerStyle={{ padding: EDGE, paddingBottom: insets.bottom + SIZES['space.8'] }}
        renderItem={({ item }) => <Line line={item} />}
        ListFooterComponent={
          <View style={{ gap: SIZES['space.3'], paddingTop: SIZES['space.3'] }}>
            {!loaded && <Waiting />}
            {loaded && problem === '' && shown.length === 0 && (
              <Text color="muted">{t(tail.lines.length ? 'logs.noMatch' : 'logs.empty')}</Text>
            )}
            {problem !== '' && (
              <Text color="need" accessibilityLiveRegion="polite">
                {problem}
              </Text>
            )}
            <Text kind="support" color="muted">
              {t('logs.secret')}
            </Text>
          </View>
        }
      />
    </View>
  )
}

const TONE = { debug: 'muted', info: 'body', warn: 'work', error: 'need' } as const

function Line({ line }: { line: LogLine }) {
  const colors = useColors()
  return (
    <Text selectable kind="support" style={{ fontFamily: mono, color: colors[TONE[line.level]] }}>
      {[line.at, line.from, line.text].filter(Boolean).join(' ')}
    </Text>
  )
}

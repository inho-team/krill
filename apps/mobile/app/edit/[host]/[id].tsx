import type { FileContent } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RequestFailed } from '../../../src/connection/api'
import { useConnection } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { textDiff } from '../../../src/state/changes'
import { codeFont, codeWrap } from '../../../src/state/device-prefs'
import { editDraft, editKey } from '../../../src/state/device-drafts'
import { dirOf, nameOf } from '../../../src/state/files'
import { lostLines, merge3, type Merged } from '../../../src/state/merge'
import { findWorktree } from '../../../src/state/views'
import { lineHeightOf } from '../../../src/ui/code-view'
import { DiffLines, foldLines, shownDiff, type ShownLine } from '../../../src/ui/diff-lines'
import { Button, EDGE, openChanges, Screen, Waiting } from '../../../src/ui/parts'
import { mono, Text, useColors } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { fileProblem, useFiles } from '../../../src/ui/use-files'

/** 폰의 글 칸이 버티는 크기. 더 큰 파일은 컴퓨터에서 고친다. */
const EDIT_MAX = 200_000
const DRAFT_MS = 500
/** 덮어쓰기 전에 다 적는 줄 수. */
const LISTED = 8

type Disk = FileContent & { version: string }
type Phase =
  | { kind: 'loading' }
  | { kind: 'blocked'; why: string }
  | { kind: 'edit' }
  /** 그 사이 바뀐 파일과 저절로 합쳤다. 보고 나서 저장한다. */
  | { kind: 'merged'; disk: Disk; merged: Extract<Merged, { ok: true }> }
  /** 같은 곳을 고쳐 합치지 못했다. */
  | { kind: 'clash'; disk: Disk; mine: string }
  | { kind: 'overwrite'; disk: Disk; mine: string }
  | { kind: 'missing' }

/** 고칠 수 없는 까닭. 고칠 수 있으면 undefined다. */
function blockOf(file: FileContent): string | undefined {
  if (file.binary) return t('edit.blockBinary')
  if (file.truncated || file.content.length > EDIT_MAX) return t('edit.blockLarge')
  if (file.locked === 'encoding') return t('edit.blockEncoding')
  if (file.version === undefined) return t('edit.blockUpdate')
  return undefined
}

export default function Edit() {
  const { host, id, path } = useLocalSearchParams<{ host: string; id: string; path: string }>()
  return <Page key={`${host}/${id}/${path}`} host={host} id={id} path={path} />
}

function Page({ host, id, path }: { host: string; id: string; path: string }) {
  const { lists, phase: link } = useConnection()
  const source = useFiles(host, id)
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const store = useMemo(() => editDraft(editKey(host, id, path)), [host, id, path])
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  /** 파일을 연 때의 글과 버전. 저장할 때 그 사이 바뀌었는지 가린다. */
  const [origin, setOrigin] = useState({ base: '', version: '' })
  const text = useRef('')
  const [dirty, setDirty] = useState(false)
  /** 글 칸을 다시 만들 때 넣을 글. 치는 동안의 글은 text에 있다. */
  const [seed, setSeed] = useState({ n: 0, text: '' })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState('')
  const [turn, setTurn] = useState(0)
  const [fontSize] = useState(codeFont)
  const [wrap] = useState(codeWrap)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const keep = useCallback(
    (at: { base: string; version: string }) => {
      clearTimeout(timer.current)
      if (text.current === at.base) store.remove()
      else store.write({ ...at, text: text.current })
    },
    [store],
  )
  const put = (next: string) => {
    text.current = next
    setSeed((v) => ({ n: v.n + 1, text: next }))
  }
  /** 글 칸으로 돌아간다. 다른 화면을 보는 동안 글 칸은 사라져 있었다. */
  const toEdit = () => {
    put(text.current)
    setPhase({ kind: 'edit' })
  }

  useEffect(() => {
    if (!source) return
    const stop = new AbortController()
    /** 쓰다 만 글이 있으면 그 글과 그때의 바탕으로 이어 쓴다. 그 사이 파일이 바뀌었으면 저장할 때 알게 된다. */
    const begin = (base: string, version: string) => {
      const draft = store.read()
      setOrigin(draft ? { base: draft.base, version: draft.version } : { base, version })
      text.current = draft?.text ?? base
      setSeed((v) => ({ n: v.n + 1, text: text.current }))
      setDirty(draft !== undefined)
      setNote(draft ? t('edit.resumed') : '')
      setPhase({ kind: 'edit' })
    }
    source.read(path, stop.signal).then(
      (file) => {
        const why = blockOf(file)
        if (why) setPhase({ kind: 'blocked', why })
        else begin(file.content, file.version!)
      },
      (e: unknown) => {
        if (stop.signal.aborted) return
        const draft = store.read()
        // 파일이 지워졌어도 쓰던 글은 열어 준다. 저장할 때 다시 만들지 묻는다.
        if (draft && e instanceof RequestFailed && e.reason === 'refused') begin(draft.base, draft.version)
        else setProblem(fileProblem(e))
      },
    )
    return () => stop.abort()
  }, [source, path, store, turn])

  // 화면을 나갈 때 기다리던 글을 마저 남긴다.
  const latest = useRef(origin)
  useEffect(() => {
    latest.current = origin
  }, [origin])
  useEffect(
    () => () => {
      if (timer.current !== undefined) keep(latest.current)
    },
    [keep],
  )

  const saved = (content: string, version: string) => {
    put(content)
    setOrigin({ base: content, version })
    clearTimeout(timer.current)
    timer.current = undefined
    store.remove()
    setDirty(false)
    setNote(t('edit.saved'))
    setPhase({ kind: 'edit' })
  }
  /** 디스크가 바뀌었다. 지금 내용을 읽어 합쳐 보거나 고르게 한다. */
  const meet = async (reason: 'changed' | 'missing' | 'not-utf8') => {
    if (reason === 'missing') return setPhase({ kind: 'missing' })
    if (reason === 'not-utf8') return setProblem(t('edit.blockEncoding'))
    const disk = await source!.read(path)
    const why = blockOf(disk)
    if (why) return setProblem(t('edit.changedBlocked', { why }))
    const merged = merge3(origin.base, text.current, disk.content)
    setPhase(
      merged.ok
        ? { kind: 'merged', disk: disk as Disk, merged }
        : { kind: 'clash', disk: disk as Disk, mine: text.current },
    )
  }
  const write = async (content: string, version: string, recreate = false) => {
    if (!source) return
    setBusy(true)
    setNote('')
    setProblem('')
    try {
      const r = await source.write({ path, content, version, ...(recreate ? { recreate: true as const } : {}) })
      if (r.state === 'saved') saved(content, r.version)
      else await meet(r.reason)
    } catch (e) {
      // 같은 글을 다시 저장해도 덮어쓰지 않으므로 다시 해도 된다.
      const lost = e instanceof RequestFailed && (e.reason === 'unreachable' || e.code === 'outcome_unknown')
      setProblem(lost ? t('edit.unknown') : fileProblem(e))
    } finally {
      setBusy(false)
    }
  }

  const place = findWorktree(lists, host, id)
  const hostName = lists.hosts?.find((h) => h.id === host)?.name
  const off = busy || link.kind !== 'connected'
  const bar = (children: ReactNode) => (
    <View
      style={{
        paddingHorizontal: EDGE + Math.max(insets.left, insets.right),
        paddingTop: SIZES['space.2'],
        paddingBottom: insets.bottom + SIZES['space.2'],
        gap: SIZES['space.2'],
        borderTopWidth: 1,
        borderTopColor: colors.lineSubtle,
        backgroundColor: colors.raised,
      }}
    >
      {(problem !== '' || note !== '') && (
        <Text kind="support" color={problem ? 'need' : 'body'} accessibilityLiveRegion="polite">
          {problem || note}
        </Text>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>{children}</View>
    </View>
  )
  const back = <Button label={t('edit.back')} disabled={busy} onPress={toEdit} />
  const explain = (title: string, body: string, rows?: ShownLine[], more?: ReactNode) => (
    <View style={{ flex: 1 }}>
      <View style={{ padding: EDGE, gap: SIZES['space.2'] }}>
        <Text kind="row-title" color="strong" accessibilityRole="header">
          {title}
        </Text>
        <Text kind="support" color="body">
          {body}
        </Text>
        {more}
      </View>
      {rows && <DiffLines rows={rows} fontSize={fontSize} wrap={wrap} />}
    </View>
  )

  let body: ReactNode
  let footer: ReactNode
  if (phase.kind === 'loading') {
    body = (
      <View style={{ padding: EDGE, gap: SIZES['space.3'] }}>
        {problem === '' ? (
          <Waiting />
        ) : (
          <>
            <Text color="need" accessibilityLiveRegion="polite">
              {problem}
            </Text>
            <Button
              label={t('files.retry')}
              onPress={() => {
                setProblem('')
                setTurn(turn + 1)
              }}
            />
          </>
        )}
      </View>
    )
  } else if (phase.kind === 'blocked') {
    body = (
      <Text color="muted" style={{ padding: EDGE }}>
        {phase.why}
      </Text>
    )
  } else if (phase.kind === 'edit') {
    body = (
      <TextInput
        key={seed.n}
        accessibilityLabel={t('edit.field', { name: nameOf(path) })}
        defaultValue={seed.text}
        onChangeText={(next) => {
          text.current = next
          setDirty(next !== origin.base)
          if (note) setNote('')
          clearTimeout(timer.current)
          timer.current = setTimeout(() => {
            timer.current = undefined
            keep(origin)
          }, DRAFT_MS)
        }}
        multiline
        scrollEnabled
        autoCorrect={false}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        smartInsertDelete={false}
        textAlignVertical="top"
        allowFontScaling={false}
        style={{
          flex: 1,
          paddingHorizontal: EDGE + Math.max(insets.left, insets.right),
          paddingVertical: SIZES['space.3'],
          color: colors.body,
          fontFamily: mono,
          fontSize,
          lineHeight: lineHeightOf(fontSize),
        }}
      />
    )
    footer = bar(
      <>
        <Button
          kind="primary"
          label={t('edit.save')}
          busy={busy}
          disabled={off || !dirty}
          onPress={() => void write(text.current, origin.version)}
        />
        {!dirty && note === t('edit.saved') && (
          <Button label={t('changes.open')} onPress={() => openChanges(host, id)} />
        )}
        {dirty && (
          <Button
            label={t('edit.revert')}
            disabled={busy}
            onPress={() => {
              put(origin.base)
              setDirty(false)
              clearTimeout(timer.current)
              timer.current = undefined
              store.remove()
              setNote(t('edit.reverted'))
            }}
          />
        )}
      </>,
    )
  } else if (phase.kind === 'merged') {
    const { lines, removed } = phase.merged
    const rows = foldLines(
      lines.map((l, i) => ({
        kind: 'line' as const,
        n: i + 1,
        text: l.text,
        mark: l.by === 'mine' ? '+' : l.by === 'theirs' ? '•' : ' ',
        ...(l.by === 'mine'
          ? { tone: 'add' as const, label: t('edit.byMine') }
          : l.by === 'theirs'
            ? { tone: 'other' as const, label: t('edit.byTheirs') }
            : {}),
      })),
    )
    body = explain(
      t('edit.mergedTitle'),
      t('edit.mergedHelp'),
      rows,
      removed.mine + removed.theirs > 0 && (
        <Text kind="support" color="muted">
          {t('edit.mergedRemoved', removed)}
        </Text>
      ),
    )
    footer = bar(
      <>
        <Button
          kind="primary"
          label={t('edit.saveMerged')}
          busy={busy}
          disabled={off}
          onPress={() => void write(phase.merged.text, phase.disk.version)}
        />
        {back}
      </>,
    )
  } else if (phase.kind === 'clash') {
    body = explain(t('edit.clashTitle'), t('edit.clashHelp'), shownDiff(textDiff(phase.disk.content, phase.mine).rows))
    footer = bar(
      <>
        {back}
        <Button
          label={t('edit.takeDisk')}
          disabled={busy}
          onPress={() => {
            // 내 글을 버리고 컴퓨터의 지금 내용에서 다시 시작한다.
            put(phase.disk.content)
            setOrigin({ base: phase.disk.content, version: phase.disk.version })
            setDirty(false)
            store.remove()
            setNote(t('edit.tookDisk'))
            setPhase({ kind: 'edit' })
          }}
        />
        <Button label={t('edit.overwrite')} disabled={off} onPress={() => setPhase({ ...phase, kind: 'overwrite' })} />
      </>,
    )
  } else if (phase.kind === 'overwrite') {
    const lost = lostLines(origin.base, phase.disk.content)
    body = (
      <ScrollView contentContainerStyle={{ padding: EDGE, gap: SIZES['space.3'] }}>
        <Text kind="row-title" color="strong" accessibilityRole="header">
          {t('edit.overwriteTitle')}
        </Text>
        <Text color="need">{t(lost.length ? 'edit.overwriteLost' : 'edit.overwriteRestored', { n: lost.length })}</Text>
        {lost.slice(0, LISTED).map((l, i) => (
          <Text key={i} kind="support" numberOfLines={2} style={{ fontFamily: mono }}>
            {l.trim() || ' '}
          </Text>
        ))}
        {lost.length > LISTED && (
          <Text kind="support" color="muted">
            {t('edit.overwriteMore', { n: lost.length - LISTED })}
          </Text>
        )}
      </ScrollView>
    )
    footer = bar(
      <>
        <Button
          kind="danger"
          label={t('edit.overwrite')}
          busy={busy}
          disabled={off}
          onPress={() => void write(phase.mine, phase.disk.version)}
        />
        <Button label={t('changes.cancel')} disabled={busy} onPress={() => setPhase({ ...phase, kind: 'clash' })} />
      </>,
    )
  } else {
    body = explain(t('edit.missingTitle'), t('edit.missingHelp'))
    footer = bar(
      <>
        <Button
          kind="primary"
          label={t('edit.recreate')}
          busy={busy}
          disabled={off}
          onPress={() => void write(text.current, origin.version, true)}
        />
        {back}
      </>,
    )
  }

  return (
    <Screen
      back
      linked
      fill
      wide
      title={`${dirty ? '● ' : ''}${nameOf(path)}`}
      subtitle={[hostName, place?.worktree.branch, dirOf(path)].filter(Boolean).join(' · ')}
      footer={footer}
    >
      {body}
    </Screen>
  )
}

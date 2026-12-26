import type { FileContent } from '@pitter/protocol'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RequestFailed } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t, type TextKey } from '../i18n'
import { textDiff } from '../state/changes'
import { codeFont, codeWrap } from '../state/device-prefs'
import { editDraft } from '../state/device-drafts'
import { nameOf } from '../state/files'
import { lostLines, merge3, type Merged } from '../state/merge'
import { lineHeightOf } from './code-view'
import { DiffLines, foldLines, shownDiff, type ShownLine } from './diff-lines'
import { Button, EDGE, Screen, Waiting } from './parts'
import { mono, Text, useColors } from './theme'
import { SIZES } from './tokens'

/** The size a phone's text field can handle. Larger files are edited on the computer. */
const EDIT_MAX = 200_000
const DRAFT_MS = 500
/** How many lines are listed in full before overwriting. */
const LISTED = 8

/** Where the file being edited lives. Worktree files and files on saved servers use the same screen. */
export type EditSource = {
  /** If why is given, the file cannot be edited. */
  read(path: string, signal?: AbortSignal): Promise<FileContent & { why?: string }>
  write(q: { path: string; content: string; version: string; recreate?: true; inPlace?: true }): Promise<EditResult>
  problem(e: unknown): string
  /** Whether the error may mean the file was deleted. */
  gone(e: unknown): boolean
}
/** With in-place, the file cannot be swapped for a new one and must be overwritten where it is. */
export type EditResult =
  { state: 'saved'; version: string } | { state: 'conflict'; reason: 'changed' | 'missing' | 'not-utf8' | 'in-place' }

/** For files on a saved server, the text says 'server' instead of 'computer'. */
const ON_SERVER: Partial<Record<TextKey, TextKey>> = {
  'edit.saved': 'edit.server.saved',
  'edit.changedBlocked': 'edit.server.changedBlocked',
  'edit.mergedTitle': 'edit.server.mergedTitle',
  'edit.mergedHelp': 'edit.server.mergedHelp',
  'edit.mergedRemoved': 'edit.server.mergedRemoved',
  'edit.byTheirs': 'edit.server.byTheirs',
  'edit.clashTitle': 'edit.server.clashTitle',
  'edit.clashHelp': 'edit.server.clashHelp',
  'edit.takeDisk': 'edit.server.takeDisk',
  'edit.tookDisk': 'edit.server.tookDisk',
  'edit.overwriteTitle': 'edit.server.overwriteTitle',
  'edit.overwriteLost': 'edit.server.overwriteLost',
  'edit.overwriteRestored': 'edit.server.overwriteRestored',
  'edit.missingTitle': 'edit.server.missingTitle',
}

type Disk = FileContent & { version: string }
type Phase =
  | { kind: 'loading' }
  | { kind: 'blocked'; why: string }
  | { kind: 'edit' }
  /** Merged automatically with a file that changed in the meantime. Review it, then save. */
  | { kind: 'merged'; disk: Disk; merged: Extract<Merged, { ok: true }> }
  /** Could not merge because the same place was edited. */
  | { kind: 'clash'; disk: Disk; mine: string }
  | { kind: 'overwrite'; disk: Disk; mine: string }
  | { kind: 'missing' }
  | { kind: 'in-place'; content: string; version: string }

/** Why it cannot be edited. undefined if it can. */
function blockOf(file: FileContent & { why?: string }): string | undefined {
  if (file.why) return file.why
  if (file.binary) return t('edit.blockBinary')
  if (file.truncated || file.content.length > EDIT_MAX) return t('edit.blockLarge')
  if (file.locked === 'encoding') return t('edit.blockEncoding')
  if (file.version === undefined) return t('edit.blockUpdate')
  return undefined
}

/** Edits one text file. When the file changes, key creates a new one. */
export function FileEditor({
  source,
  draftKey,
  path,
  subtitle,
  server = false,
  onChanges,
}: {
  source: EditSource | undefined
  draftKey: string
  path: string
  subtitle: string
  /** A file on a saved server. */
  server?: boolean
  /** Goes to view the changed file after saving. */
  onChanges?(): void
}) {
  const link = useConnection().phase
  const say = (key: TextKey, values?: Record<string, string | number>) => t((server && ON_SERVER[key]) || key, values)
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const store = useMemo(() => editDraft(draftKey), [draftKey])
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  /** The text and version from when the file was opened. Used when saving to tell whether it changed meanwhile. */
  const [origin, setOrigin] = useState({ base: '', version: '' })
  const text = useRef('')
  const [dirty, setDirty] = useState(false)
  /** The text to put in when the text field is recreated. Text while typing is in text. */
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
  /** Returns to the text field. It had been gone while another screen was viewed. */
  const toEdit = () => {
    put(text.current)
    setPhase({ kind: 'edit' })
  }

  useEffect(() => {
    if (!source) return
    const stop = new AbortController()
    /** If there is unfinished text, continue with it and its original base. If the file changed meanwhile, saving will find out. */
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
        // Even if the file was deleted, open the unfinished text. Saving asks whether to create the file again.
        if (draft && source.gone(e)) begin(draft.base, draft.version)
        else setProblem(source.problem(e))
      },
    )
    return () => stop.abort()
  }, [source, path, store, turn])

  // When leaving the screen, save any text still waiting.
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
    setNote(say('edit.saved'))
    setPhase({ kind: 'edit' })
  }
  /** The disk changed. Read the current content and try to merge, or let the user choose. */
  const meet = async (reason: 'changed' | 'missing' | 'not-utf8') => {
    if (reason === 'missing') return setPhase({ kind: 'missing' })
    if (reason === 'not-utf8') return setProblem(t('edit.blockEncoding'))
    const disk = await source!.read(path)
    const why = blockOf(disk)
    if (why) return setProblem(say('edit.changedBlocked', { why }))
    const merged = merge3(origin.base, text.current, disk.content)
    setPhase(
      merged.ok
        ? { kind: 'merged', disk: disk as Disk, merged }
        : { kind: 'clash', disk: disk as Disk, mine: text.current },
    )
  }
  const write = async (content: string, version: string, how: { recreate?: true; inPlace?: true } = {}) => {
    if (!source) return
    setBusy(true)
    setNote('')
    setProblem('')
    try {
      const r = await source.write({ path, content, version, ...how })
      if (r.state === 'saved') saved(content, r.version)
      else if (r.reason === 'in-place') setPhase({ kind: 'in-place', content, version })
      else await meet(r.reason)
    } catch (e) {
      // Saving the same text again does not overwrite, so it is safe to repeat.
      const lost = e instanceof RequestFailed && (e.reason === 'unreachable' || e.code === 'outcome_unknown')
      setProblem(lost ? t('edit.unknown') : source.problem(e))
    } finally {
      setBusy(false)
    }
  }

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
        {onChanges && !dirty && note === say('edit.saved') && <Button label={t('changes.open')} onPress={onChanges} />}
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
            ? { tone: 'other' as const, label: say('edit.byTheirs') }
            : {}),
      })),
    )
    body = explain(
      say('edit.mergedTitle'),
      say('edit.mergedHelp'),
      rows,
      removed.mine + removed.theirs > 0 && (
        <Text kind="support" color="muted">
          {say('edit.mergedRemoved', removed)}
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
    body = explain(
      say('edit.clashTitle'),
      say('edit.clashHelp'),
      shownDiff(textDiff(phase.disk.content, phase.mine).rows),
    )
    footer = bar(
      <>
        {back}
        <Button
          label={say('edit.takeDisk')}
          disabled={busy}
          onPress={() => {
            // Discard my text and start again from what the computer has now.
            put(phase.disk.content)
            setOrigin({ base: phase.disk.content, version: phase.disk.version })
            setDirty(false)
            store.remove()
            setNote(say('edit.tookDisk'))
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
          {say('edit.overwriteTitle')}
        </Text>
        <Text color="need">
          {say(lost.length ? 'edit.overwriteLost' : 'edit.overwriteRestored', { n: lost.length })}
        </Text>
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
  } else if (phase.kind === 'in-place') {
    body = explain(t('rf.inPlaceTitle'), t('rf.inPlace'))
    footer = bar(
      <>
        <Button
          label={t('rf.inPlaceSave')}
          busy={busy}
          disabled={off}
          onPress={() => void write(phase.content, phase.version, { inPlace: true })}
        />
        {back}
      </>,
    )
  } else {
    body = explain(say('edit.missingTitle'), t('edit.missingHelp'))
    footer = bar(
      <>
        <Button
          kind="primary"
          label={t('edit.recreate')}
          busy={busy}
          disabled={off}
          onPress={() => void write(text.current, origin.version, { recreate: true })}
        />
        {back}
      </>,
    )
  }

  return (
    <Screen back linked fill wide title={`${dirty ? '● ' : ''}${nameOf(path)}`} subtitle={subtitle} footer={footer}>
      {body}
    </Screen>
  )
}

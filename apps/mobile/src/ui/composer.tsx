import { callTargets, type AgentQueue, type QueueAction } from '@pitter/protocol'
import { useLayoutEffect, useState } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { useDraft } from '../state/device-drafts'
import { LiveError, type Talk } from '../state/live'
import { gate } from '../state/press'
import { moveAction } from '../state/talk'
import { findSession, type SessionRef } from '../state/views'
import { PickedList, UploadFailed, useAttachments } from './attach'
import { Button } from './parts'
import { useSuggest } from './suggest'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { useKeyboardOpen } from './use-keyboard'

export const talkDraft = (s: SessionRef) => `talk/${s.hostId}/${s.sessionId}`

/** 컴퓨터가 거절한 까닭. 됐는지 모르는 요청과 구분한다. */
export function whyFailed(e: unknown, unknown: string, failed: (detail: string) => string): string {
  if (!(e instanceof LiveError)) throw e
  if (e.code === 'outcome_unknown') return unknown
  return failed(e.code === 'offline' ? '' : e.message).trim()
}

/** 할 말을 쓰는 칸(DESIGN.md composer). 일하는 중에 칸이 비면 보내기가 정지로 바뀐다. */
export function Composer({ session, talk }: { session: SessionRef; talk: Talk }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardOpen()
  const { live, lists, phase } = useConnection()
  const [text, setText] = useDraft(talkDraft(session))
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string>()
  const ready = phase.kind === 'connected' && talk.phase === 'live'
  const files = useAttachments()
  const [adding, setAdding] = useState(false)
  const suggest = useSuggest({
    text,
    onText: setText,
    people: callTargets(lists.teams ?? { teams: [], members: [] }),
    codex: findSession(lists, session)?.agent === 'codex',
    disabled: !ready || sending,
    load: { from: `${session.hostId}/${session.sessionId}`, read: () => live.commands(session) },
  })
  const empty = !text.trim() && !files.picked.length
  const stops = talk.working && empty && !sending
  // 보내기가 정지로 바뀌었거나 자판이 오르내려 단추가 옮겨진 직후의 누름은 받지 않는다.
  useLayoutEffect(() => gate.changed(), [stops, keyboard])

  const send = async () => {
    const said = text.trim()
    if (empty || !ready || sending || !gate.tap()) return
    setSending(true)
    setProblem(undefined)
    setAdding(false)
    try {
      // 파일은 보낼 때마다 새로 맡긴다. 맡긴 것은 한 번 쓰면 컴퓨터가 버린다.
      const ids = await files.upload()
      await live.say(session, said, ids)
      setText('')
      files.clear()
    } catch (e) {
      // 됐는지 모르면 글과 파일을 남기고 다시 보낼지는 사람이 정한다.
      if (e instanceof UploadFailed) setProblem(e.message)
      else setProblem(whyFailed(e, t('talk.unknown'), (detail) => t('talk.failed', { detail })))
    } finally {
      setSending(false)
    }
  }
  const change = async (action: QueueAction): Promise<QueueOutcome> => {
    if (!gate.tap()) return 'failed'
    setProblem(undefined)
    try {
      await live.queue(session, action)
      return 'done'
    } catch (e) {
      const code = e instanceof LiveError ? e.code : undefined
      if (code === 'request_gone') {
        setProblem(t('talk.gone'))
        return 'gone'
      }
      if (code === 'conflict') setProblem(t(action.op === 'move' ? 'talk.moveChanged' : 'talk.editChanged'))
      else setProblem(whyFailed(e, t('talk.unknown'), (detail) => t('talk.failed', { detail })))
      return 'failed'
    }
  }
  // 고치는 사이 전달된 말은 다시 보낼 수 있게 아래 칸으로 옮긴다.
  const orphan = (said: string) => {
    setText([text.trim(), said].filter(Boolean).join('\n\n'))
    setProblem(t('talk.orphan'))
  }
  const edge = SIZES['space.4']
  return (
    <View
      style={{
        borderTopWidth: 1,
        borderTopColor: colors.lineSubtle,
        backgroundColor: colors.raised,
        paddingTop: SIZES['space.2'],
        paddingBottom: Math.max(keyboard ? 0 : insets.bottom, SIZES['space.2']),
        paddingLeft: edge + insets.left,
        paddingRight: edge + insets.right,
      }}
    >
      <View style={{ width: '100%', maxWidth: 760, alignSelf: 'center', gap: SIZES['space.2'] }}>
        {talk.queue && <Queue queue={talk.queue} disabled={!ready} onChange={change} onOrphan={orphan} />}
        {problem && (
          <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {problem}
          </Text>
        )}
        {!ready && phase.kind !== 'connected' && (
          <Text kind="support" color="muted">
            {t('talk.offline')}
          </Text>
        )}
        <PickedList files={files} disabled={sending} />
        {adding && (
          <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
            <Button label={t('attach.photos')} disabled={files.busy || sending} onPress={files.addPhotos} />
            <Button label={t('attach.files')} disabled={files.busy || sending} onPress={files.addFiles} />
          </View>
        )}
        {suggest.list}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: SIZES['space.2'] }}>
          <Button
            label="+"
            accessibilityLabel={t('attach.open')}
            selected={adding}
            disabled={sending}
            onPress={() => setAdding(!adding)}
          />
          <TextInput
            accessibilityLabel={t('talk.placeholder')}
            placeholder={t('talk.placeholder')}
            placeholderTextColor={colors.muted}
            multiline
            value={text}
            editable={!sending}
            onChangeText={setText}
            {...suggest.input}
            style={{
              flex: 1,
              minHeight: SIZES['size.touch'],
              maxHeight: 160,
              paddingHorizontal: SIZES['space.3'],
              paddingTop: SIZES['space.3'],
              paddingBottom: SIZES['space.3'],
              borderWidth: 1,
              borderColor: colors.lineControl,
              borderRadius: SIZES['radius.control'],
              backgroundColor: colors.card,
              color: colors.strong,
              fontSize: 16,
            }}
          />
          {stops ? (
            <Button label={t('talk.stop')} disabled={!ready} onPress={() => gate.tap() && live.stop(session)} />
          ) : (
            <Button
              kind="primary"
              label={t('talk.send')}
              busy={sending}
              disabled={!ready || empty}
              onPress={() => void send()}
            />
          )}
        </View>
      </View>
    </View>
  )
}

type QueueOutcome = 'done' | 'gone' | 'failed'

/** 에이전트가 일하는 동안 컴퓨터가 맡아 둔 말. 고치기와 순서 바꾸기는 컴퓨터가 알 때만 보인다. */
function Queue({
  queue,
  disabled,
  onChange,
  onOrphan,
}: {
  queue: AgentQueue
  disabled: boolean
  onChange(action: QueueAction): Promise<QueueOutcome>
  /** 고치던 말이 그 사이 전달됐다. */
  onOrphan(text: string): void
}) {
  const colors = useColors()
  const [editing, setEditing] = useState<{ id: string; version: string; text: string }>()
  const [saving, setSaving] = useState(false)
  if (!queue.messages.length) return null
  const save = async () => {
    if (!editing || saving) return
    setSaving(true)
    const { id, version, text } = editing
    const how = await onChange({ op: 'edit', messageId: id, version, text: text.trim() })
    setSaving(false)
    if (how === 'failed') return
    setEditing(undefined)
    if (how === 'gone') onOrphan(text.trim())
  }
  const several = !!queue.movable && queue.messages.length > 1
  return (
    // 기다리는 말이 많아도 대화를 다 가리지 않게 높이를 묶고 안에서 민다.
    <ScrollView
      style={{ maxHeight: 264, flexGrow: 0 }}
      contentContainerStyle={{ gap: SIZES['space.2'] }}
      keyboardShouldPersistTaps="handled"
    >
      {queue.paused && (
        <>
          <Text kind="support" color="muted">
            {t('talk.paused')}
          </Text>
          <Button label={t('talk.resume')} disabled={disabled} onPress={() => void onChange({ op: 'resume' })} />
        </>
      )}
      {queue.messages.map((m) => {
        const mine = editing?.id === m.id ? editing : undefined
        const up = moveAction(queue.messages, m.id, -1)
        const down = moveAction(queue.messages, m.id, 1)
        return (
          <View key={m.id} style={{ gap: SIZES['space.1'] }}>
            <Text kind="caption" color={m.state === 'returned' ? 'need' : 'muted'}>
              {t(m.state === 'returned' ? 'talk.returned' : m.held ? 'talk.held' : 'talk.queued')}
            </Text>
            {mine ? (
              <TextInput
                accessibilityLabel={t('talk.editLabel')}
                multiline
                autoFocus
                value={mine.text}
                editable={!saving}
                onChangeText={(text) => setEditing({ ...mine, text })}
                style={{
                  minHeight: SIZES['size.touch'],
                  maxHeight: 120,
                  padding: SIZES['space.3'],
                  borderWidth: 1,
                  borderColor: colors.lineControl,
                  borderRadius: SIZES['radius.control'],
                  backgroundColor: colors.card,
                  color: colors.strong,
                  fontSize: 16,
                }}
              />
            ) : (
              <Text kind="support" color="strong" numberOfLines={2}>
                {[m.text, ...(m.files ?? [])].filter(Boolean).join(' · ')}
              </Text>
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
              {mine ? (
                <>
                  <Button
                    kind="primary"
                    label={t('talk.save')}
                    busy={saving}
                    disabled={disabled || (!mine.text.trim() && !m.files?.length)}
                    onPress={() => void save()}
                  />
                  <Button label={t('talk.cancel')} disabled={saving} onPress={() => setEditing(undefined)} />
                </>
              ) : (
                <>
                  <Button
                    label={t('talk.sendNow')}
                    disabled={disabled}
                    onPress={() => void onChange({ op: 'send', messageId: m.id })}
                  />
                  {m.editable && (
                    <Button
                      label={t('talk.edit')}
                      disabled={disabled || !!editing}
                      onPress={() => setEditing({ id: m.id, version: m.version, text: m.text })}
                    />
                  )}
                  <Button
                    label={t('talk.remove')}
                    disabled={disabled}
                    onPress={() => void onChange({ op: 'remove', messageId: m.id })}
                  />
                  {/* 끝에 있는 말에는 갈 수 없는 쪽 단추를 두지 않는다. */}
                  {several && up && (
                    <Button label={t('talk.up')} disabled={disabled} onPress={() => void onChange(up)} />
                  )}
                  {several && down && (
                    <Button label={t('talk.down')} disabled={disabled} onPress={() => void onChange(down)} />
                  )}
                </>
              )}
            </View>
          </View>
        )
      })}
    </ScrollView>
  )
}

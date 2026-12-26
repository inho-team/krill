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

/** Why the computer refused. Kept apart from requests whose outcome is unknown. */
export function whyFailed(e: unknown, unknown: string, failed: (detail: string) => string): string {
  if (!(e instanceof LiveError)) throw e
  if (e.code === 'outcome_unknown') return unknown
  return failed(e.code === 'offline' ? '' : e.daemon ? t(`daemon.fail.${e.daemon}`) : e.message).trim()
}

/** The field for writing a message (composer in DESIGN.md). While the agent works and the field is empty, send turns into stop. */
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
  // Ignore presses right after send turned into stop, or after the keyboard moved the button.
  useLayoutEffect(() => gate.changed(), [stops, keyboard])

  const send = async () => {
    const said = text.trim()
    if (empty || !ready || sending || !gate.tap()) return
    setSending(true)
    setProblem(undefined)
    setAdding(false)
    try {
      // Files are handed over anew on every send. The computer drops them after one use.
      const ids = await files.upload()
      await live.say(session, said, ids)
      setText('')
      files.clear()
    } catch (e) {
      // If the outcome is unknown, keep the text and files, and let the person decide whether to send again.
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
  // A message that was delivered while being edited moves to the field below so it can be sent again.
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

/** Messages the computer holds while the agent works. Editing and reordering show only when the computer supports them. */
function Queue({
  queue,
  disabled,
  onChange,
  onOrphan,
}: {
  queue: AgentQueue
  disabled: boolean
  onChange(action: QueueAction): Promise<QueueOutcome>
  /** The message being edited was delivered in the meantime. */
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
    // Limit the height and scroll inside, so many waiting messages do not cover the whole chat.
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
                  {/* A message at either end has no button for the direction it cannot go. */}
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

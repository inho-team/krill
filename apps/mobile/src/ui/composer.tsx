import type { AgentQueue, QueueAction } from '@pitter/protocol'
import { useLayoutEffect, useState } from 'react'
import { TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { useDraft } from '../state/device-drafts'
import { LiveError, type Talk } from '../state/live'
import { gate } from '../state/press'
import type { SessionRef } from '../state/views'
import { Button } from './parts'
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
  const { live, phase } = useConnection()
  const [text, setText] = useDraft(talkDraft(session))
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string>()
  const ready = phase.kind === 'connected' && talk.phase === 'live'
  const stops = talk.working && !text.trim() && !sending
  // 보내기가 정지로 바뀌었거나 자판이 오르내려 단추가 옮겨진 직후의 누름은 받지 않는다.
  useLayoutEffect(() => gate.changed(), [stops, keyboard])

  const send = () => {
    const said = text.trim()
    if (!said || !ready || sending || !gate.tap()) return
    setSending(true)
    setProblem(undefined)
    live
      .say(session, said)
      .then(
        () => setText(''),
        // 됐는지 모르면 글을 남기고 다시 보낼지는 사람이 정한다.
        (e: unknown) => setProblem(whyFailed(e, t('talk.unknown'), (detail) => t('talk.failed', { detail }))),
      )
      .finally(() => setSending(false))
  }
  const change = (action: QueueAction) => {
    if (!gate.tap()) return
    setProblem(undefined)
    live
      .queue(session, action)
      .catch((e: unknown) => setProblem(whyFailed(e, t('talk.unknown'), (detail) => t('talk.failed', { detail }))))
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
        {talk.queue && <Queue queue={talk.queue} disabled={!ready} onChange={change} />}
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
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: SIZES['space.2'] }}>
          <TextInput
            accessibilityLabel={t('talk.placeholder')}
            placeholder={t('talk.placeholder')}
            placeholderTextColor={colors.muted}
            multiline
            value={text}
            editable={!sending}
            onChangeText={setText}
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
              disabled={!ready || !text.trim()}
              onPress={send}
            />
          )}
        </View>
      </View>
    </View>
  )
}

/** 에이전트가 일하는 동안 컴퓨터가 맡아 둔 말. */
function Queue({
  queue,
  disabled,
  onChange,
}: {
  queue: AgentQueue
  disabled: boolean
  onChange(action: QueueAction): void
}) {
  if (!queue.messages.length) return null
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      {queue.paused && (
        <>
          <Text kind="support" color="muted">
            {t('talk.paused')}
          </Text>
          <Button label={t('talk.resume')} disabled={disabled} onPress={() => onChange({ op: 'resume' })} />
        </>
      )}
      {queue.messages.map((m) => (
        <View key={m.id} style={{ gap: SIZES['space.1'] }}>
          <Text kind="caption" color={m.state === 'returned' ? 'need' : 'muted'}>
            {t(m.state === 'returned' ? 'talk.returned' : 'talk.queued')}
          </Text>
          <Text kind="support" color="strong" numberOfLines={2}>
            {[m.text, ...(m.files ?? [])].filter(Boolean).join(' · ')}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
            <Button
              label={t('talk.sendNow')}
              disabled={disabled}
              onPress={() => onChange({ op: 'send', messageId: m.id })}
            />
            <Button
              label={t('talk.remove')}
              disabled={disabled}
              onPress={() => onChange({ op: 'remove', messageId: m.id })}
            />
          </View>
        </View>
      ))}
    </View>
  )
}

import {
  ANSWER_MAX_BYTES,
  answersReady,
  answerText,
  emptyDraft,
  isInstant,
  isPendingAsk,
  pickOption,
  toAnswers,
  typeAnswer,
  type AgentItem,
  type AgentQuestion,
  type AnswerDraft,
  type AnswerOutcome,
} from '@pitter/protocol'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { useDraft } from '../state/device-drafts'
import { gate } from '../state/press'
import type { SessionRef } from '../state/views'
import { Field, Mark } from './field'
import { Pre } from './markdown'
import { Button } from './parts'
import { Text, useColors, useLargeText } from './theme'
import { SIZES } from './tokens'

type Outcome = AnswerOutcome | 'sending' | 'tooLong'
type Props = {
  session: SessionRef
  item: AgentItem
  /** Inside an activity row. Buttons sit side by side. */
  inline?: boolean
}

/** 질문이나 승인 하나(DESIGN.md answer-actions). 풀렸는지는 컴퓨터가 보낸 상태로만 안다. */
export function AskCard(p: Props) {
  const { item } = p
  // 내용이 바뀌면 고르던 답과 보낸 결과를 버린다.
  const key = `${item.id}/${item.revision}`
  if (item.approval) return <Approval key={key} {...p} approval={item.approval} />
  if (item.ask) return <Questions key={key} {...p} ask={item.ask} />
  return null
}

function useAnswer(item: AgentItem) {
  const offline = useConnection().phase.kind !== 'connected'
  const [outcome, setOutcome] = useState<Outcome>()
  const pending = isPendingAsk(item)
  const busy = outcome === 'sending' || outcome === 'sent'
  /** 두 번째 누름과 화면이 바뀐 직후의 누름은 버린다. */
  const send = (ask: () => Promise<AnswerOutcome>) => {
    if (busy || offline || !gate.tap()) return
    setOutcome('sending')
    void ask().then(setOutcome)
  }
  return { pending, busy, offline, outcome, setOutcome, send }
}

function Result({ outcome, offline }: { outcome: Outcome | undefined; offline: boolean }) {
  if (outcome === 'sent')
    return (
      <Text kind="support" color="muted" accessibilityLiveRegion="polite">
        {t('ask.sent')}
      </Text>
    )
  if (outcome && outcome !== 'sending')
    return (
      <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
        {t(`ask.${outcome}`)}
      </Text>
    )
  return offline ? (
    <Text kind="support" color="muted">
      {t('ask.offline')}
    </Text>
  ) : null
}

const isAllow = (intent: string) => /allow|accept|approve|yes/i.test(intent)

function Approval({
  session,
  item,
  approval,
  inline = false,
}: Props & { approval: NonNullable<AgentItem['approval']> }) {
  const { live } = useConnection()
  const large = useLargeText()
  const a = useAnswer(item)
  const [chosen, setChosen] = useState<string>()
  const first = approval.options.find((o) => isAllow(o.intent))?.id
  const row = inline && !large
  return (
    <View style={{ gap: SIZES['space.3'] }}>
      <Text kind={inline ? 'body' : 'row-title'} color="strong">
        {approval.title}
      </Text>
      {approval.detail && <Pre wrap>{approval.detail}</Pre>}
      {a.pending ? (
        <View
          style={{ flexDirection: row ? 'row' : 'column', flexWrap: row ? 'wrap' : 'nowrap', gap: SIZES['space.2'] }}
        >
          {approval.options.map((o) => (
            <View key={o.id} style={row ? { flexGrow: 1 } : undefined}>
              <Button
                label={o.label}
                kind={o.id === first ? 'primary' : 'secondary'}
                busy={a.busy && chosen === o.id}
                disabled={a.offline || a.busy}
                onPress={() =>
                  a.send(() => {
                    setChosen(o.id)
                    return live.approve(session, item, o.id)
                  })
                }
              />
            </View>
          ))}
        </View>
      ) : (
        <Text kind="support" color="muted">
          {t('ask.answered', {
            option: approval.options.find((o) => o.id === approval.selected)?.label ?? approval.selected ?? '',
          })}
        </Text>
      )}
      {a.pending && <Result outcome={a.outcome} offline={a.offline} />}
    </View>
  )
}

function readDrafts(questions: AgentQuestion[], saved: string): Record<string, AnswerDraft> {
  let old: Record<string, AnswerDraft> = {}
  try {
    old = JSON.parse(saved || '{}') as Record<string, AnswerDraft>
  } catch {
    // 읽지 못하면 빈 답에서 시작한다.
  }
  return Object.fromEntries(questions.map((q) => [q.id, old[q.id] ?? emptyDraft(q)]))
}

function Questions({ session, item, ask, inline = false }: Props & { ask: NonNullable<AgentItem['ask']> }) {
  const { live } = useConnection()
  const a = useAnswer(item)
  const [saved, save] = useDraft(`ask/${session.hostId}/${session.sessionId}/${item.id}/${item.revision}`)
  const drafts = readDrafts(ask.questions, saved)
  const put = (q: AgentQuestion, d: AnswerDraft) => save(JSON.stringify({ ...drafts, [q.id]: d }))
  const instant = isInstant(ask.questions)
  const large = useLargeText()
  const [chosen, setChosen] = useState<string>()
  const locked = a.busy || a.offline
  const submit = (from: Record<string, AnswerDraft>) => {
    const answers = toAnswers(ask.questions, from)
    if (answers.some((x) => new TextEncoder().encode(x.other ?? '').length > ANSWER_MAX_BYTES))
      return a.setOutcome('tooLong')
    a.send(() =>
      live.answer(session, item, answers).then((got) => {
        if (got === 'sent') save('')
        return got
      }),
    )
  }
  const pick = (q: AgentQuestion, id: string) => {
    if (!gate.open()) return
    const d = pickOption(q, drafts[q.id]!, id)
    // 누르면 바로 답이 되는 질문은 고른 것을 남기지 않는다. 보내지 못한 답이 답한 것처럼 보인다.
    if (!instant) return put(q, d)
    setChosen(id)
    submit({ [q.id]: d })
  }
  return (
    <View style={{ gap: SIZES['space.4'] }}>
      {ask.questions.map((q) => (
        <View key={q.id} style={{ gap: SIZES['space.2'] }}>
          {q.header && (
            <Text kind="caption" color="muted">
              {q.header}
            </Text>
          )}
          <Text kind={inline ? 'body' : 'row-title'} color="strong">
            {q.text}
          </Text>
          {a.pending ? (
            <>
              {q.multi && (
                <Text kind="support" color="muted">
                  {t('ask.multi')}
                </Text>
              )}
              <View
                style={{
                  flexDirection: inline && !large && q.options.length === 2 ? 'row' : 'column',
                  gap: SIZES['space.2'],
                }}
              >
                {q.options.map((o) => (
                  <Option
                    key={o.id}
                    option={o}
                    multi={q.multi}
                    chip={inline && instant}
                    on={instant ? a.busy && chosen === o.id : drafts[q.id]!.picked.includes(o.id)}
                    disabled={locked}
                    onPress={() => pick(q, o.id)}
                  />
                ))}
              </View>
              {q.free && (
                <Field
                  label={t('ask.other')}
                  placeholder={q.free.placeholder}
                  value={drafts[q.id]!.typed}
                  editable={!a.busy}
                  multiline={q.free.multiline}
                  onChangeText={(v) => put(q, typeAnswer(q, drafts[q.id]!, v))}
                />
              )}
            </>
          ) : (
            ask.state === 'resolved' && (
              <Text kind="support" color="muted">
                {t('ask.answered', { option: answerText(q, ask.answers) || t('ask.skipped') })}
              </Text>
            )
          )}
        </View>
      ))}
      {ask.state === 'cancelled' && (
        <Text kind="support" color="muted">
          {t('ask.cancelled')}
        </Text>
      )}
      {a.pending && !instant && (
        <Button
          kind={inline ? 'secondary' : 'primary'}
          label={t('ask.send')}
          busy={a.busy}
          disabled={a.offline || !answersReady(ask.questions, drafts)}
          onPress={() => submit(drafts)}
        />
      )}
      {a.pending && <Result outcome={a.outcome} offline={a.offline} />}
    </View>
  )
}

function Option({
  option,
  multi,
  chip,
  on,
  disabled,
  onPress,
}: {
  option: AgentQuestion['options'][number]
  multi: boolean
  /** A choice that answers on press. Has no selected mark and shares the row width. */
  chip: boolean
  on: boolean
  disabled: boolean
  onPress(): void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole={chip ? 'button' : multi ? 'checkbox' : 'radio'}
      accessibilityState={chip ? { busy: on, disabled } : { checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        ...(chip ? { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' as const } : {}),
        minHeight: SIZES['size.touch'],
        flexDirection: 'row',
        gap: SIZES['space.3'],
        paddingVertical: SIZES['space.3'],
        paddingHorizontal: SIZES['space.3'],
        borderRadius: SIZES['radius.control'],
        borderWidth: 1,
        borderColor: on ? colors.accentText : colors.lineControl,
        backgroundColor: pressed ? colors.control : colors.card,
        opacity: disabled && !on ? 0.45 : 1,
      })}
    >
      {!chip && <Mark on={on} square={multi} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Text kind={chip ? 'section' : 'body'} color="strong">
          {option.label}
        </Text>
        {option.description && (
          <Text kind="support" color="muted">
            {option.description}
          </Text>
        )}
        {option.preview && <Pre>{option.preview}</Pre>}
      </View>
    </Pressable>
  )
}

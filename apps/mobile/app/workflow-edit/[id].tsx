import {
  FOLLOWUP_LIMIT,
  insertStep,
  newNode,
  NODE_GROUPS,
  NODE_KINDS,
  nodeGroup,
  type NodeKind,
  type Workflow,
} from '@pitter/protocol'
import { router, useLocalSearchParams, useNavigation, usePreventRemove } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import {
  baseOf,
  chatReady,
  draftOf,
  draftProblem,
  inputOf,
  lastStep,
  standing,
  type Draft,
  type Edit,
} from '../../src/state/flow-edit'
import { isLive, ownerName, runsOf, stepLines } from '../../src/state/workflows'
import { Check, Field, Picker } from '../../src/ui/field'
import { StepForm } from '../../src/ui/flow-form'
import { Button, Card, EDGE, Note, Row, Screen, SectionTitle, Waiting } from '../../src/ui/parts'
import { Text, useColors } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { About, branchText, MARK, Problem, useWorkflows } from '../../src/ui/workflow'

/** 워크플로의 단계를 고친다. 저장하기 전에는 이 화면에만 있다. */
export default function WorkflowEdit() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { lists } = useConnection()
  const w = lists.workflows?.workflows.find((x) => x.id === id)
  if (w) return <Editor key={id} live={w} />
  return (
    <Screen back linked title={t('flow.edit')}>
      {lists.workflows ? <Note>{t('flow.gone')}</Note> : <Waiting />}
    </Screen>
  )
}

/** 지금 보이는 곳. 목록, 단계 하나, 새 단계 고르기가 한 화면 안에서 바뀐다. */
type View_ =
  { at: 'list' } | { at: 'step'; id: string } | { at: 'add'; after?: string | undefined; from: 'list' | 'step' }
const LIST: View_ = { at: 'list' }

function Editor({ live }: { live: Workflow }) {
  const [edit, setEdit] = useState<Edit>()
  const [view, setView] = useState<View_>(LIST)
  const { act, busy, problem, off } = useWorkflows()
  const [clash, setClash] = useState(false)
  const now = edit ? standing(edit, live) : { dirty: false, moved: false, at: live.updatedAt }
  const draft = edit && now.dirty ? edit.draft : draftOf(live)
  const change = (next: Draft) => setEdit({ base: edit && now.dirty ? edit.base : baseOf(live), draft: next })
  const leave = useLeave(now.dirty, view, () => setView(back(view)))
  const node = view.at === 'step' ? draft.nodes.find((n) => n.id === view.id) : undefined

  const save = async (at: number) => {
    const r = await act((api) => api.save(live.id, inputOf(draft), at))
    if (r === 'conflict') setClash(true)
    else if (r) leave.now()
  }
  const footer = (
    <SaveBar
      dirty={now.dirty}
      busy={busy}
      off={off}
      bad={draftProblem(draft, live.scope)}
      problem={problem}
      clash={now.moved || (clash && now.dirty)}
      onSave={() => void save(now.at)}
      onMine={() => void save(live.updatedAt)}
      onTheirs={() => {
        setEdit(undefined)
        setClash(false)
        setView(LIST)
      }}
      leaving={leave.asking}
      onLeave={leave.now}
      onStay={leave.stay}
    />
  )
  if (view.at === 'add')
    return (
      <Screen key="add" back linked title={t('flow.addStep')} subtitle={draft.name}>
        <AddStep
          draft={draft}
          after={view.after}
          onAdd={(kind, after) => {
            const made = newNode(kind, t(`flow.kind.${kind}`), draft.nodes)
            if (kind === 'human.check') made.config.prompt = t('flow.defaultCheck')
            if (kind === 'human.ask') made.config.prompt = t('flow.defaultAsk')
            change(insertStep(draft, made, after))
            setView({ at: 'step', id: made.id })
          }}
        />
      </Screen>
    )
  if (node)
    return (
      <Screen
        key={node.id}
        back
        linked
        title={node.title || t(`flow.kind.${node.kind}`)}
        subtitle={draft.name}
        footer={footer}
      >
        <StepForm
          draft={draft}
          node={node}
          scope={live.scope}
          onDraft={change}
          onOpen={(id) => setView({ at: 'step', id })}
          onAdd={() => setView({ at: 'add', after: node.id, from: 'step' })}
          onRemoved={() => setView(LIST)}
        />
      </Screen>
    )
  return (
    <Overview
      live={live}
      draft={draft}
      footer={footer}
      onDraft={change}
      onOpen={(id) => setView({ at: 'step', id })}
      onAdd={() => setView({ at: 'add', after: lastStep(draft), from: 'list' })}
      // 지우면 이 화면과 앞의 워크플로 화면이 함께 비므로 목록으로 간다.
      onRemove={() => void act((api) => api.remove(live.id)).then((r) => r && router.dismissTo('/workflows'))}
      off={off || now.dirty}
    />
  )
}

const back = (v: View_): View_ => (v.at === 'add' && v.from === 'step' && v.after ? { at: 'step', id: v.after } : LIST)

/** 뒤로 가면 안쪽 화면부터 닫고, 고친 것이 있으면 나가기 전에 묻는다. */
function useLeave(dirty: boolean, view: View_, onBack: () => void) {
  const navigation = useNavigation()
  type Action = Parameters<typeof navigation.dispatch>[0]
  const [asking, setAsking] = useState<Action>()
  const [done, setDone] = useState(false)
  const inside = view.at !== 'list'
  usePreventRemove(!done && (dirty || inside), ({ data }) => {
    const type = data.action.type
    if (inside && (type === 'GO_BACK' || type === 'POP')) return onBack()
    // 다른 탭이나 목록으로 가는 것이면 안쪽 화면을 닫는 대신 그대로 보낸다.
    if (!dirty) return navigation.dispatch(data.action)
    setAsking(data.action)
  })
  const wanted = useRef<Action>(undefined)
  useEffect(() => {
    if (!done) return
    if (wanted.current) navigation.dispatch(wanted.current)
    else router.back()
  }, [done, navigation])
  return {
    asking: asking !== undefined && dirty,
    stay: () => setAsking(undefined),
    /** 묻지 않고 나간다. 막힌 이동이 있었으면 그리로 간다. */
    now: () => {
      wanted.current = asking
      setDone(true)
    },
  }
}

function SaveBar(p: {
  dirty: boolean
  busy: boolean
  off: boolean
  bad: ReturnType<typeof draftProblem>
  problem: string
  clash: boolean
  leaving: boolean
  onSave(): void
  onMine(): void
  onTheirs(): void
  onLeave(): void
  onStay(): void
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  if (!p.dirty) return null
  const bad = p.bad && t(`flow.bad.${p.bad.what}`, { step: p.bad.step?.title ?? '' })
  const ask = (title: string, body: string, first: [string, () => void], second: [string, () => void]) => (
    <>
      <Text kind="row-title" color="strong" accessibilityRole="header" accessibilityLiveRegion="assertive">
        {title}
      </Text>
      <Text kind="support" color="body">
        {body}
      </Text>
      <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
        <View style={{ flex: 1 }}>
          <Button label={first[0]} disabled={p.busy} onPress={first[1]} />
        </View>
        <View style={{ flex: 1 }}>
          <Button kind="danger" label={second[0]} busy={p.busy} onPress={second[1]} />
        </View>
      </View>
    </>
  )
  return (
    <View
      style={{
        paddingHorizontal: EDGE + Math.max(insets.left, insets.right),
        paddingTop: SIZES['space.3'],
        paddingBottom: insets.bottom + SIZES['space.2'],
        gap: SIZES['space.2'],
        borderTopWidth: 1,
        borderTopColor: colors.lineSubtle,
        backgroundColor: colors.raised,
      }}
    >
      <Problem>{bad ?? p.problem}</Problem>
      {p.leaving ? (
        ask(t('flow.leaveTitle'), t('flow.leaveBody'), [t('flow.stay'), p.onStay], [t('flow.leave'), p.onLeave])
      ) : p.clash && !p.bad ? (
        ask(
          t('flow.movedTitle'),
          t('flow.movedBody'),
          [t('flow.loadTheirs'), p.onTheirs],
          [t('flow.keepMine'), p.onMine],
        )
      ) : (
        <Button
          kind="primary"
          label={t('flow.save')}
          busy={p.busy}
          disabled={p.off || p.bad !== undefined}
          onPress={p.onSave}
        />
      )}
    </View>
  )
}

/** 이름, 단계 목록, 채널에서 쓰는 조건. */
function Overview({
  live,
  draft,
  footer,
  off,
  onDraft,
  onOpen,
  onAdd,
  onRemove,
}: {
  live: Workflow
  draft: Draft
  footer: React.ReactNode
  off: boolean
  onDraft(d: Draft): void
  onOpen(id: string): void
  onAdd(): void
  onRemove(): void
}) {
  const { lists } = useConnection()
  const steps = stepLines(draft)
  const title = (id: string) => draft.nodes.find((n) => n.id === id)?.title ?? ''
  const next = (id: string) =>
    draft.edges
      .filter((e) => e.from === id)
      .map((e) => {
        const kind = draft.nodes.find((n) => n.id === id)!.kind
        return e.label ? `${branchText(kind, e.label)} → ${title(e.to)}` : `→ ${title(e.to)}`
      })
      .join('\n')
  return (
    <Screen key="list" back linked title={t('flow.edit')} subtitle={ownerName(lists, live)} footer={footer}>
      <View style={{ gap: SIZES['space.3'] }}>
        {live.on && (
          <Text kind="support" color="muted">
            {t('flow.liveHelp')}
          </Text>
        )}
        <Field
          label={t('flow.name')}
          value={draft.name}
          maxLength={64}
          onChangeText={(name) => onDraft({ ...draft, name })}
        />
      </View>
      <SectionTitle>{t('flow.steps')}</SectionTitle>
      {steps.length === 0 ? (
        <Text color="muted">{t('flow.noSteps')}</Text>
      ) : (
        <Card>
          {steps.map((s, i) => (
            <Row key={s.id} first={i === 0} onPress={() => onOpen(s.id)}>
              <Text
                color="muted"
                allowFontScaling={false}
                accessibilityElementsHidden
                importantForAccessibility="no"
                style={{ width: 20, textAlign: 'center' }}
              >
                {MARK[nodeGroup(s.kind)]}
              </Text>
              <View style={{ flex: 1, gap: 2 }}>
                <Text kind="row-title" color="strong">
                  {s.title}
                </Text>
                <About node={s.node} />
                <Text kind="caption" color="muted">
                  {next(s.id) || t('flow.last')}
                </Text>
              </View>
            </Row>
          ))}
        </Card>
      )}
      <View style={{ marginTop: SIZES['space.3'] }}>
        <Button label={t('flow.addStep')} disabled={draft.nodes.length >= 60} onPress={onAdd} />
      </View>
      <View style={{ marginTop: SIZES['space.6'], gap: SIZES['space.4'] }}>
        <Field
          label={t('flow.chatRule')}
          hint={t(chatReady(draft) ? 'flow.chatRuleHint' : 'flow.chatBlocked')}
          value={draft.chatRule ?? ''}
          multiline
          maxLength={800}
          onChangeText={(chatRule) => onDraft({ ...draft, chatRule })}
        />
        <Card>
          <Check
            first
            label={t('flow.followUps')}
            help={t('flow.followUpsHelp', { n: FOLLOWUP_LIMIT })}
            on={draft.followUps !== false}
            onPress={() => onDraft({ ...draft, followUps: draft.followUps === false })}
          />
        </Card>
      </View>
      {live.process && <Remove live={live} off={off} onRemove={onRemove} />}
    </Screen>
  )
}

/** 팀과 Bot의 기본 워크플로는 지울 수 없고, 더해 만든 것만 지운다. */
function Remove({ live, off, onRemove }: { live: Workflow; off: boolean; onRemove(): void }) {
  const { lists } = useConnection()
  const [asking, setAsking] = useState(false)
  const stuck = live.on || runsOf(lists, live.id).some(isLive)
  if (asking && !stuck)
    return (
      <Card style={{ marginTop: SIZES['space.6'], padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
        <Text kind="row-title" color="strong" accessibilityRole="header">
          {t('flow.removeTitle')}
        </Text>
        <Text kind="support" color="body">
          {t('flow.removeBody')}
        </Text>
        <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
          <View style={{ flex: 1 }}>
            <Button label={t('flow.keep')} onPress={() => setAsking(false)} />
          </View>
          <View style={{ flex: 1 }}>
            <Button kind="danger" label={t('flow.remove')} disabled={off} onPress={onRemove} />
          </View>
        </View>
      </Card>
    )
  return (
    <View style={{ marginTop: SIZES['space.6'], gap: SIZES['space.2'] }}>
      <Button label={t('flow.remove')} disabled={off || stuck} onPress={() => setAsking(true)} />
      {stuck && (
        <Text kind="support" color="muted">
          {t('flow.removeOff')}
        </Text>
      )}
    </View>
  )
}

const LOOSE = ''

function AddStep({
  draft,
  after: first,
  onAdd,
}: {
  draft: Draft
  after: string | undefined
  onAdd(kind: NodeKind, after: string | undefined): void
}) {
  const [after, setAfter] = useState(first ?? LOOSE)
  return (
    <View style={{ gap: SIZES['space.4'] }}>
      {draft.nodes.length > 0 && (
        <>
          <Picker
            label={t('flow.addAfter')}
            value={after}
            options={[
              ...stepLines(draft).map((s) => ({ id: s.id, label: s.title })),
              { id: LOOSE, label: t('flow.addLoose') },
            ]}
            onPick={setAfter}
          />
          <Text kind="support" color="muted">
            {t('flow.addHelp')}
          </Text>
        </>
      )}
      <Text kind="section">{t('flow.addKind')}</Text>
      {NODE_GROUPS.map((group) => (
        <Card key={group}>
          {NODE_KINDS.filter((k) => k.group === group && k.runnable).map((k, i) => (
            <Row key={k.kind} first={i === 0} onPress={() => onAdd(k.kind, after || undefined)}>
              <Text
                color="muted"
                allowFontScaling={false}
                accessibilityElementsHidden
                importantForAccessibility="no"
                style={{ width: 20, textAlign: 'center' }}
              >
                {MARK[group]}
              </Text>
              <Text kind="row-title" color="strong" style={{ flex: 1 }}>
                {t(`flow.kind.${k.kind}`)}
              </Text>
            </Row>
          ))}
        </Card>
      ))}
    </View>
  )
}

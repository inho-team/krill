import type { NodeGroup, NodeKind, WorkflowNode, WorkflowRun } from '@pitter/protocol'
import { nodeGroup } from '@pitter/protocol'
import { useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { RequestFailed } from '../connection/api'
import { workflows as workflowsApi } from '../connection/planning'
import { useConnection } from '../connection/provider'
import { ago, t, type TextKey } from '../i18n'
import { isOpen } from '../state/layout'
import { gate } from '../state/press'
import { knownOption, RUN_SHAPE, triggerOf, whoOf, type StepLine } from '../state/workflows'
import { useGo, useOpened } from './columns'
import { Icon } from './icons'
import { Button, Card, openSession, Row, StatusLabel } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

export const workflowHref = (id: string) => ({ pathname: '/workflow/[id]' as const, params: { id } })
export const editHref = (id: string) => ({ pathname: '/workflow-edit/[id]' as const, params: { id } })
export const runHref = (id: string) => ({ pathname: '/run/[id]' as const, params: { id } })

export const runStatus = (r: Pick<WorkflowRun, 'status'>) => t(`flow.${r.status}`)

export function triggerText(text: string): string {
  const x = triggerOf(text)
  if (x.why === 'other') return x.text
  if (x.why === 'daily') return t('flow.why.daily', { time: x.time })
  if (x.why === 'every') return t('flow.why.every', { n: x.n })
  return t(`flow.why.${x.why}`)
}

/** Sends actions to the server one at a time. The changed list arrives over the connection. */
export function useWorkflows() {
  const { session, phase } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? workflowsApi(fetch, c) : undefined), [c])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const act = async <T,>(work: (a: NonNullable<typeof api>) => Promise<T>): Promise<T | undefined> => {
    if (!api || busy || phase.kind !== 'connected' || !gate.tap()) return undefined
    setBusy(true)
    setProblem('')
    try {
      return await work(api)
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      // If it did not get through, the server may have done it already. Have the user look at the list before pressing again.
      setProblem(e.reason === 'unreachable' ? t('flow.unknown') : t('flow.refused', { detail: e.detail ?? '' }).trim())
      return undefined
    } finally {
      setBusy(false)
    }
  }
  return { act, busy, problem, off: busy || !api || phase.kind !== 'connected' }
}

export function Problem({ children }: { children: string }) {
  if (!children) return null
  return (
    <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
      {children}
    </Text>
  )
}

/** Shows several runs as rows in one card. With name, also says which workflow each belongs to. */
export function RunCard({ runs, now, name }: { runs: WorkflowRun[]; now: number; name?: (r: WorkflowRun) => string }) {
  const go = useGo()
  const opened = useOpened()
  return (
    <Card>
      {runs.map((r, i) => {
        const title = name ? `${name(r)} #${r.number}` : `#${r.number}`
        const about = `${triggerText(r.trigger)} · ${ago(t, r.startedAt, now)}`
        return (
          <Row
            key={r.id}
            first={i === 0}
            on={isOpen(opened, 'run/[id]', { id: r.id })}
            label={[title, r.need?.prompt ?? about, runStatus(r)].join(', ')}
            onPress={() => go(runHref(r.id))}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text kind="row-title" color="strong" numberOfLines={1}>
                {title}
              </Text>
              <Text kind="caption" color="muted" numberOfLines={2}>
                {r.need?.prompt ?? about}
              </Text>
            </View>
            <StatusLabel status={RUN_SHAPE[r.status]} text={runStatus(r)} />
          </Row>
        )
      })}
    </Card>
  )
}

const optionText = (o: string) => {
  const known = knownOption(o)
  return known ? t(`flow.${known}`) : o
}

const FIXED: Record<string, TextKey> = {
  'flow.condition/yes': 'step.yes',
  'flow.condition/no': 'step.no',
  'flow.loop/again': 'step.again',
  'flow.loop/done': 'step.done',
}
/** A branch name. Branches of conditions and loops are stored under fixed English names. */
export function branchText(kind: NodeKind, label: string): string {
  const key = FIXED[`${kind}/${label}`]
  return key ? t(key) : optionText(label)
}

/** A step that has stopped and waits for a person's answer. */
export function RunAsk({
  need,
  off,
  onPick,
}: {
  need: NonNullable<WorkflowRun['need']>
  off: boolean
  onPick(option: string): void
}) {
  return (
    <Card style={{ padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
      <Text kind="row-title" color="strong" accessibilityRole="header" selectable>
        {need.prompt}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
        {need.options.map((o) => (
          <Button
            key={o}
            kind={knownOption(o) === 'approve' ? 'primary' : 'secondary'}
            label={optionText(o)}
            disabled={off}
            onPress={() => onPick(o)}
          />
        ))}
      </View>
    </Card>
  )
}

export const MARK: Record<NodeGroup, string> = { trigger: '▶', agent: 'A', flow: '∥', human: '!', action: '→' }

export function About({ node }: { node: WorkflowNode }) {
  const { lists } = useConnection()
  const who = whoOf(lists, node)
  const by = who && ('name' in who ? who.name : t(`flow.who.${who.role}`))
  const text = [t(`flow.kind.${node.kind}`), by].filter(Boolean).join(' · ')
  return (
    <Text kind="caption" color="muted">
      {text}
    </Text>
  )
}

/** Shows the steps in running order. Tapping one expands its instructions and the next steps. */
export function Steps({
  steps,
  next,
}: {
  steps: StepLine[]
  /** The paths that follow this step. Includes the branch name if there is one. */
  next(id: string): { label?: string | undefined; title: string }[]
}) {
  const colors = useColors()
  const [open, setOpen] = useState<string>()
  return (
    <Card>
      {steps.map((s, i) => {
        const on = open === s.id
        const detail = ['instructions', 'prompt', 'command', 'text', 'url']
          .map((k) => s.node.config[k])
          .find((v): v is string => typeof v === 'string' && v.trim() !== '')
        const after = next(s.id)
        return (
          <View key={s.id} style={{ borderTopWidth: i === 0 ? 0 : 1, borderTopColor: colors.lineSubtle }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: on }}
              onPress={() => setOpen(on ? undefined : s.id)}
              style={({ pressed }) => ({
                minHeight: 64,
                flexDirection: 'row',
                alignItems: 'center',
                gap: SIZES['space.3'],
                paddingHorizontal: SIZES['space.4'],
                paddingVertical: SIZES['space.3'],
                backgroundColor: pressed ? colors.control : undefined,
              })}
            >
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
              </View>
              {s.step && <StatusLabel status={RUN_SHAPE[s.step]} text={t(`flow.${s.step}`)} />}
              <View style={{ transform: [{ rotate: on ? '-90deg' : '90deg' }] }}>
                <Icon name="next" size={16} color={colors.muted} />
              </View>
            </Pressable>
            {on && (
              <View style={{ paddingHorizontal: SIZES['space.4'], paddingBottom: SIZES['space.4'], gap: 8 }}>
                {s.sub !== '' && <Text color="body">{s.sub}</Text>}
                {detail && (
                  <Text kind="support" color="body" selectable>
                    {detail}
                  </Text>
                )}
                <Text kind="caption" color="muted">
                  {after.length
                    ? after
                        .map((n) => (n.label ? `${branchText(s.kind, n.label)} → ${n.title}` : `→ ${n.title}`))
                        .join('\n')
                    : t('flow.last')}
                </Text>
                {s.session && <Button label={t('flow.talk')} onPress={() => openSession(s.session!)} />}
              </View>
            )}
          </View>
        )
      })}
    </Card>
  )
}

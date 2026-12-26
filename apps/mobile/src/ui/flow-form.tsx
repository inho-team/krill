import {
  connectSteps,
  cutStep,
  labelEdge,
  nodeGroup,
  outcomes,
  RUNNABLE,
  REWORK_LIMIT,
  TICKET_STATUSES,
  type WorkflowNode,
  type WorkflowScope,
} from '@pitter/protocol'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { useConnection } from '../connection/provider'
import { t, type TextKey } from '../i18n'
import {
  fieldsOf,
  readOptions,
  reviewChoices,
  spaceKey,
  spaceOptions,
  whoOptions,
  workspaceOf,
  type Draft,
  type PickSource,
  type StepField,
} from '../state/flow-edit'
import type { Lists } from '../state/lists'
import type { Option } from '../state/schedule'
import { Check, Field, Picker } from './field'
import { Button, Card, SectionTitle } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { branchText } from './workflow'

const VARS = ['key', 'title', 'body', 'status', 'tag'] as const

const pick = (id: string, key: TextKey): Option => ({ id, label: t(key) })
const statuses = () => TICKET_STATUSES.map((s) => pick(s, `tickets.${s}`))

/** The options for a picker field. */
function optionsOf(from: PickSource, lists: Lists): Option[] {
  switch (from) {
    case 'event':
      return (['created', 'status', 'assigned'] as const).map((e) => pick(e, `step.event.${e}`))
    case 'ticketField':
      return (['tag', 'status'] as const).map((f) => pick(f, `step.field.${f}`))
    case 'anyStatus':
      return [pick('', 'step.anyStatus'), ...statuses()]
    case 'status':
      return statuses()
    case 'person':
      return [
        pick('', 'step.anyone'),
        ...(lists.teams?.members ?? []).map((m): Option => ({ id: m.id, label: m.name })),
      ]
    case 'whoOrPrevious':
      return [pick('previous', 'flow.who.previous'), ...optionsOf('who', lists)]
    case 'who':
      return [pick('assignee', 'flow.who.assignee'), pick('lead', 'flow.who.lead'), ...whoOptions(lists)]
  }
}

type Part = { node: WorkflowNode; set(key: string, value: unknown): void }

const textOf = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')

function PickField({ f, node, set }: Part & { f: Extract<StepField, { type: 'pick' }> }) {
  const { lists } = useConnection()
  const value = textOf(node.config[f.key]) || (f.usual ?? '')
  const options = optionsOf(f.from, lists)
  // A deleted Bot or a value not chosen yet still shows as it is now.
  const known = options.some((o) => o.id === value)
  const now = value ? pick(value, 'step.gone') : pick('', 'step.pickStatus')
  return (
    <Picker
      label={t(`step.${f.label}`)}
      value={value}
      options={known ? options : [now, ...options]}
      onPick={(id) => set(f.key, id || undefined)}
    />
  )
}

/** Adds a placeholder for the ticket's content at the end of the text. */
function Vars({ onPick }: { onPick(text: string): void }) {
  const colors = useColors()
  return (
    <View style={{ gap: SIZES['space.1'] }}>
      <Text kind="support" color="muted">
        {t('step.vars')}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
        {VARS.map((v) => (
          <Pressable
            key={v}
            accessibilityRole="button"
            accessibilityLabel={`${t('step.vars')}, ${t(`step.var.${v}`)}`}
            onPress={() => onPick(`{{ticket.${v}}}`)}
            style={({ pressed }) => ({
              minHeight: SIZES['size.touch'],
              justifyContent: 'center',
              paddingHorizontal: SIZES['space.3'],
              borderRadius: SIZES['radius.control'],
              borderWidth: 1,
              borderColor: colors.lineControl,
              backgroundColor: pressed ? colors.control : colors.card,
            })}
          >
            <Text color="strong">{t(`step.var.${v}`)}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  )
}

function TextField({ f, node, set }: Part & { f: Extract<StepField, { type: 'text' | 'long' | 'time' }> }) {
  const value = textOf(node.config[f.key])
  const name = f.key === 'instructions' || f.key === 'prompt' || f.key === 'text' || f.key === 'message'
  return (
    <>
      <Field
        label={t(`step.${f.label}`)}
        value={value}
        multiline={f.type === 'long'}
        {...(f.type === 'time'
          ? { placeholder: '09:00', maxLength: 5, keyboardType: 'numbers-and-punctuation' as const }
          : {})}
        {...(name ? {} : { autoCapitalize: 'none' as const })}
        onChangeText={(v) => set(f.key, v)}
      />
      {f.type !== 'time' && f.vars && <Vars onPick={(v) => set(f.key, value + v)} />}
    </>
  )
}

/** Keeps the text as is while typing. Splitting right away would drop a comma typed at the end. */
function OptionsField({ node, set }: Part) {
  const [text, setText] = useState(() => outcomes(node).join(', '))
  return (
    <Field
      label={t('step.options')}
      hint={t('step.optionsHint')}
      value={text}
      onChangeText={(v) => {
        setText(v)
        set('options', readOptions(v))
      }}
    />
  )
}

function NumberField({ f, node, set }: Part & { f: Extract<StepField, { type: 'number' }> }) {
  return (
    <Field
      label={t(`step.${f.label}`)}
      value={textOf(node.config[f.key])}
      keyboardType="number-pad"
      maxLength={6}
      {...(f.usual ? { hint: t('step.usual', { n: f.usual }) } : {})}
      onChangeText={(v) => {
        const digits = v.replace(/\D/g, '')
        set(f.key, digits === '' ? undefined : Number(digits))
      }}
    />
  )
}

type Whole = { draft: Draft; node: WorkflowNode; onDraft(d: Draft): void }
const withConfig = (d: Draft, id: string, config: Record<string, unknown>): Draft => ({
  ...d,
  nodes: d.nodes.map((n) => (n.id === id ? { ...n, config } : n)),
})

/** Whether a Bot step edits files, where it works, and whether it reviews an earlier step. */
function WorkFields({ draft, node, onDraft }: Whole) {
  const { lists } = useConnection()
  const c = node.config
  const put = (x: Record<string, unknown>) => onDraft(withConfig(draft, node.id, { ...c, ...x }))
  const talk = c.chatOnly === true
  const spaces = spaceOptions(lists)
  const pinned = workspaceOf(node)
  const at = pinned ? spaceKey(pinned) : ''
  const reviews = reviewChoices(draft, node)
  const review = (id: string) => {
    const on = reviews.filter((r) => (r.id === id ? !r.on : r.on)).map((r) => r.id)
    put({ chatOnly: false, reviewTargets: on.length ? on : undefined })
  }
  return (
    <>
      <Card>
        <Check
          first
          label={t('step.chatOnly')}
          help={t('step.chatOnlyHelp')}
          on={talk}
          onPress={() => put({ chatOnly: !talk, reviewTargets: undefined })}
        />
      </Card>
      {!talk && (
        <>
          <Picker
            label={t('step.space')}
            value={at}
            options={[
              pick('', 'step.spaceUsual'),
              ...(pinned && !spaces.some((s) => s.id === at) ? [pick(at, 'step.spaceGone')] : []),
              ...spaces,
            ]}
            onPick={(id) =>
              id !== at && put({ chatOnly: false, workspace: spaces.find((s) => s.id === id)?.space ?? undefined })
            }
          />
          <Text kind="support" color="muted">
            {t('step.spaceHelp')}
          </Text>
        </>
      )}
      {!talk && reviews.length > 0 && (
        <View style={{ gap: SIZES['space.2'] }}>
          <Text kind="section">{t('step.review')}</Text>
          <Card>
            {reviews.map((r, i) => (
              <Check
                key={r.id}
                first={i === 0}
                label={r.title ?? t('step.reviewGone')}
                on={r.on}
                onPress={() => review(r.id)}
              />
            ))}
          </Card>
          <Text kind="support" color="muted">
            {t('step.reviewHelp', { n: REWORK_LIMIT })}
          </Text>
        </View>
      )}
    </>
  )
}

function Fields({ scope, ...p }: Whole & { scope: WorkflowScope }) {
  const { draft, node, onDraft } = p
  const set = (key: string, value: unknown) => onDraft(withConfig(draft, node.id, { ...node.config, [key]: value }))
  const part = { node, set }
  return fieldsOf(node, scope).map((f, i) => {
    switch (f.type) {
      case 'pick':
        return <PickField key={i} f={f} {...part} />
      case 'number':
        return <NumberField key={i} f={f} {...part} />
      case 'check':
        return (
          <Card key={i}>
            <Check
              first
              label={t(`step.${f.label}`)}
              on={node.config[f.key] === true}
              onPress={() => set(f.key, node.config[f.key] !== true)}
            />
          </Card>
        )
      case 'options':
        return <OptionsField key={i} {...part} />
      case 'work':
        return <WorkFields key={i} {...p} />
      default:
        return <TextField key={i} f={f} {...part} />
    }
  })
}

/** The path to what follows this step. For a step with branches, chooses which answer leads there. */
function NextSteps({ draft, node, onDraft, onOpen, onAdd }: Whole & { onOpen(id: string): void; onAdd(): void }) {
  const outs = draft.edges.filter((e) => e.from === node.id)
  const branches = outcomes(node)
  const title = (id: string) => draft.nodes.find((n) => n.id === id)?.title ?? ''
  const rest = draft.nodes.filter(
    (n) => n.id !== node.id && nodeGroup(n.kind) !== 'trigger' && !outs.some((e) => e.to === n.id),
  )
  return (
    <View style={{ gap: SIZES['space.4'] }}>
      {outs.length === 0 && <Text color="muted">{t('step.noNext')}</Text>}
      {outs.map((e) => (
        <Card key={e.id} style={{ padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.2'] }}>
            <Pressable
              accessibilityRole="link"
              onPress={() => onOpen(e.to)}
              style={{ flex: 1, minHeight: SIZES['size.touch'], justifyContent: 'center' }}
            >
              <Text kind="row-title" color="strong">{`→ ${title(e.to)}`}</Text>
            </Pressable>
            <Button
              label={t('step.unlinkShort')}
              accessibilityLabel={t('step.unlink', { title: title(e.to) })}
              onPress={() => onDraft({ ...draft, edges: draft.edges.filter((x) => x.id !== e.id) })}
            />
          </View>
          {(branches.length > 0 || e.label) && (
            <Picker
              label={t('step.branch')}
              value={e.label ?? ''}
              options={[
                pick('', 'step.noBranch'),
                ...(e.label && !branches.includes(e.label)
                  ? [{ id: e.label, label: t('step.oldBranch', { name: e.label }) }]
                  : []),
                ...branches.map((b) => ({ id: b, label: branchText(node.kind, b) })),
              ]}
              onPick={(label) => onDraft(labelEdge(draft, e.id, label))}
            />
          )}
        </Card>
      ))}
      <Button label={t('step.addNext')} onPress={onAdd} />
      {rest.length > 0 && (
        <Picker
          label={t('step.join')}
          value=""
          options={[pick('', 'step.joinPick'), ...rest.map((n) => ({ id: n.id, label: n.title }))]}
          onPick={(to) => to && onDraft(connectSteps(draft, node.id, to))}
        />
      )}
    </View>
  )
}

/** Edits one step. */
export function StepForm({
  scope,
  onRemoved,
  ...p
}: Whole & { scope: WorkflowScope; onOpen(id: string): void; onAdd(): void; onRemoved(): void }) {
  const { draft, node, onDraft } = p
  const patch = (x: Partial<WorkflowNode>) =>
    onDraft({ ...draft, nodes: draft.nodes.map((n) => (n.id === node.id ? { ...n, ...x } : n)) })
  return (
    <>
      <View style={{ gap: SIZES['space.4'] }}>
        {!RUNNABLE.has(node.kind) && <Text color="need">{t('step.notYet')}</Text>}
        <Field label={t('step.title')} value={node.title} maxLength={80} onChangeText={(title) => patch({ title })} />
        <Field label={t('step.sub')} value={node.sub} maxLength={160} onChangeText={(sub) => patch({ sub })} />
        <Fields scope={scope} draft={draft} node={node} onDraft={onDraft} />
      </View>
      <SectionTitle>{t('step.next')}</SectionTitle>
      <NextSteps {...p} />
      <View style={{ marginTop: SIZES['space.6'], gap: SIZES['space.2'] }}>
        <Button
          label={t('step.remove')}
          onPress={() => {
            onDraft(cutStep(draft, node.id))
            onRemoved()
          }}
        />
        <Text kind="support" color="muted">
          {t('step.removeHelp')}
        </Text>
      </View>
    </>
  )
}

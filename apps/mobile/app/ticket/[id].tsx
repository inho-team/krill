import { TICKET_STATUSES, type TicketPatch } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { RequestFailed } from '../../src/connection/api'
import { tickets as ticketsApi } from '../../src/connection/planning'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { drafts } from '../../src/state/device-drafts'
import { EMPTY_FORM, formOf, formProblem, inputOf, patchOf, ticketView, type TicketForm } from '../../src/state/tickets'
import { Choice, Field } from '../../src/ui/field'
import { Button, Card, Note, Screen, SectionTitle, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'

const NEW = 'new'
/** The unsent text on the new-task screen. */
const NEW_DRAFT = 'new'

function problemOf(e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.reason === 'unreachable') return t('ticket.offline')
  return t('ticket.failed', { detail: e.detail ?? '' }).trim()
}

/** One ticket. Change its status and assigned Bot, edit it, delete it, or hand it to a Bot. If id is new, it creates one. */
export default function TicketScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { lists, session, phase } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? ticketsApi(fetch, c) : undefined), [c])
  const view = id === NEW ? undefined : ticketView(lists, id)
  const [form, setForm] = useState<TicketForm | undefined>(id === NEW ? EMPTY_FORM : undefined)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [removing, setRemoving] = useState(false)
  const off = phase.kind !== 'connected' || busy || !api

  const run = async (work: () => Promise<unknown>, then?: () => void) => {
    if (off) return
    setBusy(true)
    setProblem('')
    try {
      await work()
      then?.()
    } catch (e) {
      setProblem(problemOf(e))
    } finally {
      setBusy(false)
    }
  }
  const patch = (p: TicketPatch) => view && api && void run(() => api.patch(view.ticket.id, p))
  const alert = !!problem && (
    <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
      {problem}
    </Text>
  )

  if (form) {
    const bad = formProblem(form)
    const change = view ? patchOf(view.ticket, form) : undefined
    const save = () => {
      if (bad || !api) return
      if (!view) return void run(() => api.create(inputOf(form)), router.back)
      if (!change) return setForm(undefined)
      void run(
        () => api.patch(view.ticket.id, change),
        () => setForm(undefined),
      )
    }
    const set = (k: keyof TicketForm) => (text: string) => setForm({ ...form, [k]: text })
    return (
      <Screen back linked title={t(view ? 'ticket.edit' : 'ticket.new')} subtitle={view?.key}>
        <View style={{ gap: SIZES['space.4'] }}>
          <Field
            label={t('ticket.title')}
            value={form.title}
            autoFocus={!view}
            editable={!busy}
            onChangeText={set('title')}
          />
          <Field label={t('ticket.body')} value={form.body} multiline editable={!busy} onChangeText={set('body')} />
          <Field
            label={t('ticket.tag')}
            value={form.tag}
            autoCapitalize="none"
            editable={!busy}
            onChangeText={set('tag')}
          />
          <Field
            label={t('ticket.link')}
            hint={t('ticket.linkHint')}
            value={form.link}
            autoCapitalize="none"
            editable={!busy}
            onChangeText={set('link')}
          />
          {bad && (bad.why === 'long' || form.title.length > 0) && (
            <Text kind="support" color="need">
              {t(`ticket.bad.${bad.why}`, { field: t(`ticket.${bad.field}`) })}
            </Text>
          )}
          {alert}
          <Button kind="primary" label={t('ticket.save')} busy={busy} disabled={off || !!bad} onPress={save} />
          <Button
            label={t('changes.cancel')}
            disabled={busy}
            onPress={() => (view ? setForm(undefined) : router.back())}
          />
        </View>
      </Screen>
    )
  }

  if (!view)
    return (
      <Screen back linked title={t('tab.tickets')}>
        {lists.tickets ? <Note>{t('ticket.gone')}</Note> : <Waiting />}
      </Screen>
    )

  const { ticket } = view
  const members = lists.teams?.members ?? []
  const hand = () => {
    if (!ticket.assigneeId) return
    // If the new-task screen has unsent text, keep it and append.
    const now = drafts.get(NEW_DRAFT).trim()
    // Pressing twice for the same ticket adds it only once.
    if (!now.includes(view.prompt)) drafts.set(NEW_DRAFT, [now, view.prompt].filter(Boolean).join('\n\n'))
    router.push({ pathname: '/new', params: { member: ticket.assigneeId } })
  }
  return (
    <Screen back linked title={view.key} subtitle={t(`tickets.${ticket.status}`)}>
      <View style={{ gap: SIZES['space.2'] }}>
        <Text kind="row-title" color="strong" selectable accessibilityRole="header">
          {ticket.title}
        </Text>
        {!!(ticket.tag || ticket.link) && (
          <Text kind="location" color="muted" selectable>
            {[ticket.tag, ticket.link].filter(Boolean).join(' · ')}
          </Text>
        )}
        <Text selectable color={ticket.body.trim() ? 'body' : 'muted'}>
          {ticket.body.trim() || t('ticket.noBody')}
        </Text>
        {alert}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'], marginTop: SIZES['space.4'] }}>
        {view.assignee && <Button kind="primary" label={t('ticket.hand', { name: view.assignee })} onPress={hand} />}
        <Button label={t('ticket.edit')} disabled={busy} onPress={() => setForm(formOf(ticket))} />
        <Button label={t('ticket.remove')} disabled={off} onPress={() => setRemoving(true)} />
      </View>
      {removing && (
        <Card style={{ marginTop: SIZES['space.3'], padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
          <Text kind="row-title" color="strong" accessibilityRole="header">
            {t('ticket.removeTitle', { key: view.key })}
          </Text>
          <Text kind="support" color="need">
            {t('ticket.removeBody')}
          </Text>
          <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
            <View style={{ flex: 1 }}>
              <Button label={t('changes.cancel')} onPress={() => setRemoving(false)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                kind="danger"
                label={t('ticket.remove')}
                busy={busy}
                disabled={off}
                onPress={() => api && void run(() => api.remove(ticket.id), router.back)}
              />
            </View>
          </View>
        </Card>
      )}

      <SectionTitle>{t('ticket.status')}</SectionTitle>
      <Card accessibilityRole="radiogroup">
        {TICKET_STATUSES.map((s, i) => (
          <Choice
            key={s}
            first={i === 0}
            label={t(`tickets.${s}`)}
            on={ticket.status === s}
            disabled={off}
            onPress={() => ticket.status !== s && patch({ status: s })}
          />
        ))}
      </Card>

      <SectionTitle>{t('ticket.assignee')}</SectionTitle>
      <Card accessibilityRole="radiogroup">
        <Choice
          first
          label={t('tickets.unassigned')}
          on={!view.assignee}
          disabled={off}
          onPress={() => ticket.assigneeId !== null && patch({ assigneeId: null })}
        />
        {members.map((m) => (
          <Choice
            key={m.id}
            label={m.name}
            {...(m.role ? { help: m.role } : {})}
            on={ticket.assigneeId === m.id}
            disabled={off}
            onPress={() => ticket.assigneeId !== m.id && patch({ assigneeId: m.id })}
          />
        ))}
      </Card>
    </Screen>
  )
}

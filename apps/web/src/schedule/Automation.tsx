import {
  calendarTrigger,
  type Member,
  type Team,
  type ScheduleItem,
  type Workflow,
  type WorkflowRun,
} from '@pitter/protocol'
import { useI18n, reviewReply, serverText } from '../i18n/index.js'
import { Select } from '../theme/pick.js'

export function Automation({
  teams = [],
  members,
  draft,
  workflows,
  runs,
  zone,
  disabled = false,
  patch,
}: {
  teams?: Team[]
  members: Member[]
  draft: ScheduleItem
  workflows: Workflow[]
  runs: WorkflowRun[]
  zone: string
  disabled?: boolean
  patch: (fields: Partial<ScheduleItem>) => void
}) {
  const { lang, t } = useI18n()
  const active = workflows.filter((w) => w.on)
  const history = draft.id
    ? runs.filter((r) => r.trigger === 'Calendar ' + draft.id).sort((a, b) => b.startedAt - a.startedAt)
    : []
  const gone =
    draft.memberId &&
    !members.some((m) => m.id === draft.memberId) &&
    !teams.some((team) => 'team:' + team.id === draft.memberId)
  const who = (id: unknown) =>
    teams.find((team) => 'team:' + team.id === id)?.name ?? members.find((m) => m.id === id)?.name
  /** Teams and bots taking part in the process, in order. */
  const path = (w: Workflow) => [...new Set(w.nodes.map((n) => who(n.config.who)).filter(Boolean))].join(' → ')
  const blocked =
    draft.time && !active.some((w) => draft.workflowId === w.id && calendarTrigger(w, draft.ticketId, draft.time))
  const help = draft.memberId
    ? t(draft.memberId.startsWith('team:') ? 'cal.teamHelp' : 'cal.memberHelp')
    : draft.workflowId
      ? t('cal.jobHelp') + (blocked ? ' ' + t('cal.unavailable') : '')
      : !active.length && !members.length && t('cal.noWorkflows')
  return (
    <>
      <Select
        label={t('cal.workflow')}
        hint={help}
        disabled={disabled}
        value={draft.memberId ? 'member:' + draft.memberId : (draft.workflowId ?? '')}
        onChange={(value) =>
          patch(
            value.startsWith('member:')
              ? { memberId: value.slice(7), workflowId: '' }
              : { memberId: '', workflowId: value },
          )
        }
        options={[
          { value: '', label: t('cal.noJob') },
          ...(gone ? [{ value: 'member:' + draft.memberId, label: t('cal.inactive') }] : []),
          {
            label: t('cal.member'),
            options: members.map((m) => ({ value: 'member:' + m.id, label: m.name, sub: m.role })),
          },
          {
            label: t('wf.teams'),
            options: teams.map((team) => ({
              value: 'member:team:' + team.id,
              label: team.name,
              sub: members.find((m) => m.id === team.leadId)?.name ?? t('wf.noLead'),
              disabled: !team.leadId,
            })),
          },
          {
            label: t('cal.flows'),
            options: [
              ...(draft.workflowId && !active.some((w) => w.id === draft.workflowId)
                ? [{ value: draft.workflowId, label: t('cal.inactive') }]
                : []),
              ...active.map((w) => ({ value: w.id, label: w.name, sub: w.process ? path(w) : undefined })),
            ],
          },
        ]}
      />
      {!!history.length && (
        <details className="ui-more">
          <summary>
            {t('cal.history')} ({history.length})
          </summary>
          {history.map((r) => (
            <p key={r.id}>
              {new Date(r.startedAt).toLocaleString(lang, { timeZone: zone })} ·{' '}
              {t(r.status === 'canceled' ? 'wf.run.canceled' : `wf.step.${r.status}`)} {serverText(r.error)}
              {r.replies?.map((reply, i) => (
                <span style={{ display: 'block', whiteSpace: 'pre-wrap' }} key={i}>
                  <b>{reply.name}</b> {reviewReply(reply.text)}
                </span>
              ))}
            </p>
          ))}
        </details>
      )}
    </>
  )
}

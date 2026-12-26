import {
  calendarTrigger,
  type Member,
  type Team,
  type ScheduleItem,
  type Workflow,
  type WorkflowRun,
} from '@pitter/protocol'
import { useI18n, reviewReply, serverText } from '../i18n/index.js'

export function Automation({
  teams = [],
  members,
  draft,
  workflows,
  runs,
  zone,
  patch,
}: {
  teams?: Team[]
  members: Member[]
  draft: ScheduleItem
  workflows: Workflow[]
  runs: WorkflowRun[]
  zone: string
  patch: (fields: Partial<ScheduleItem>) => void
}) {
  const { lang, t } = useI18n()
  const active = workflows.filter((w) => w.on)
  const history = draft.id
    ? runs.filter((r) => r.trigger === 'Calendar ' + draft.id).sort((a, b) => b.startedAt - a.startedAt)
    : []
  return (
    <>
      <label>
        {t('cal.workflow')}
        <select
          value={draft.memberId ? 'member:' + draft.memberId : (draft.workflowId ?? '')}
          onChange={(e) => {
            const value = e.target.value
            patch(
              value.startsWith('member:')
                ? { memberId: value.slice(7), workflowId: '' }
                : { memberId: '', workflowId: value },
            )
          }}
        >
          <option value="">{t('cal.noJob')}</option>
          {draft.memberId &&
            !members.some((m) => m.id === draft.memberId) &&
            !teams.some((team) => 'team:' + team.id === draft.memberId) && (
              <option value={'member:' + draft.memberId}>{t('cal.inactive')}</option>
            )}
          {!!members.length && (
            <optgroup label={t('cal.member')}>
              {members.map((m) => (
                <option key={m.id} value={'member:' + m.id}>
                  {m.name}
                </option>
              ))}
            </optgroup>
          )}
          {!!teams.length && (
            <optgroup label={t('wf.teams')}>
              {teams.map((team) => (
                <option key={team.id} value={'member:team:' + team.id} disabled={!team.leadId}>
                  {team.name} · {members.find((m) => m.id === team.leadId)?.name ?? t('wf.noLead')}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label={t('cal.flows')}>
            {draft.workflowId && !active.some((w) => w.id === draft.workflowId) && (
              <option value={draft.workflowId}>{t('cal.inactive')}</option>
            )}
            {active.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
                {w.process
                  ? ' · ' +
                    [
                      ...new Set(
                        w.nodes
                          .map(
                            (n) =>
                              teams.find((team) => 'team:' + team.id === n.config.who)?.name ??
                              members.find((m) => m.id === n.config.who)?.name,
                          )
                          .filter(Boolean),
                      ),
                    ].join(' → ')
                  : ''}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {draft.memberId ? (
        <small>{t(draft.memberId.startsWith('team:') ? 'cal.teamHelp' : 'cal.memberHelp')}</small>
      ) : draft.workflowId ? (
        <small>
          {t('cal.jobHelp')}{' '}
          {draft.time &&
            !active.some((w) => draft.workflowId === w.id && calendarTrigger(w, draft.ticketId, draft.time)) &&
            t('cal.unavailable')}
        </small>
      ) : (
        !active.length && !members.length && <small>{t('cal.noWorkflows')}</small>
      )}
      {!!history.length && (
        <details>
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

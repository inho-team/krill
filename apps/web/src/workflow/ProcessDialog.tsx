import { useState } from 'react'
import type { Member, Team, WorkflowInput, WorkflowNode } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { DialogFrame, primaryBtn, ghostBtn, input, fieldLabel } from '../team/DialogFrame.js'

export function Targets({ teams, members }: { teams: Team[]; members: Member[] }) {
  const { t } = useI18n()
  return (
    <>
      <optgroup label={t('wf.teams')}>
        {teams.map((team) => {
          const lead = members.find((m) => m.id === team.leadId)
          return (
            <option key={team.id} disabled={!lead} value={'team:' + team.id}>
              {team.name} · {lead?.name ?? t('wf.noLead')}
            </option>
          )
        })}
      </optgroup>
      <optgroup label={t('wf.agent')}>
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </optgroup>
    </>
  )
}

type Props = {
  teams: Team[]
  members: Member[]
  initial: string
  onClose: () => void
  onCreate: (input: WorkflowInput) => Promise<void>
}
export function ProcessDialog(p: Props) {
  const { t } = useI18n()
  const [chatRule, setChatRule] = useState('')
  const [name, setName] = useState('')
  const [trigger, setTrigger] = useState<'trigger.manual' | 'trigger.schedule' | 'trigger.ticket'>('trigger.manual')
  const [time, setTime] = useState('09:00')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const next = () => ({ who: p.initial, instructions: '' })
  const [steps, setSteps] = useState([next()])
  const label = (who: string) =>
    p.teams.find((team) => 'team:' + team.id === who)?.name ?? p.members.find((m) => m.id === who)?.name
  const valid = (who: string) =>
    who.startsWith('team:') ? p.teams.some((team) => 'team:' + team.id === who && team.leadId) : !!label(who)
  const create = async () => {
    setBusy(true)
    const nodes: WorkflowNode[] = [
      {
        id: 'start',
        title: t(`wf.kind.${trigger}`),
        sub: trigger === 'trigger.schedule' ? time : '',
        kind: trigger,
        x: 40,
        y: 42,
        config:
          trigger === 'trigger.schedule' ? { daily: time } : trigger === 'trigger.ticket' ? { event: 'created' } : {},
      },
    ]
    steps.forEach(({ who, instructions }, i) => {
      const title = label(who)!
      nodes.push({
        id: 'step' + i,
        title,
        sub: instructions.trim().slice(0, 120),
        x: 40,
        y: 160 + i * 116,
        kind: 'agent.assign',
        config: {
          who,
          chatOnly: true,
          instructions:
            instructions.trim() +
            (trigger === 'trigger.ticket' ? '\n{{ticket.key}} {{ticket.title}}\n{{ticket.body}}' : ''),
        },
      })
    })
    try {
      await p.onCreate({
        name: name.trim(),
        ...(trigger !== 'trigger.ticket' && chatRule.trim() ? { chatRule: chatRule.trim() } : {}),
        nodes,
        edges: steps.map((_, i) => ({ id: 'e' + i, from: nodes[i]!.id, to: nodes[i + 1]!.id })),
      })
    } catch (e) {
      setError(String(e))
      setBusy(false)
    }
  }
  const field = { ...fieldLabel, display: 'grid', gap: 6, minWidth: 0 }
  return (
    <DialogFrame
      title={t('wf.addProcess')}
      maxWidth={590}
      zIndex={65}
      onClose={p.onClose}
      footer={
        <>
          <button style={ghostBtn} onClick={p.onClose}>
            {t('member.cancel')}
          </button>
          <button
            style={primaryBtn}
            disabled={
              busy ||
              !name.trim() ||
              (trigger === 'trigger.schedule' && !time) ||
              steps.some((s) => !s.instructions.trim() || !valid(s.who))
            }
            onClick={() => void create()}
          >
            {t('wf.createProcess')}
          </button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 16, padding: 20 }}>
        <label style={field}>
          {t('wf.processName')}
          <input
            style={input}
            maxLength={64}
            value={name}
            placeholder={t('wf.processExample')}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div style={{ display: 'flex', gap: 12 }}>
          <label style={{ ...field, flex: 1 }}>
            {t('wf.startWhen')}
            <select style={input} value={trigger} onChange={(e) => setTrigger(e.target.value as typeof trigger)}>
              <option value="trigger.manual">{t('wf.manualCalendar')}</option>
              <option value="trigger.schedule">{t('wf.eachDay')}</option>
              <option value="trigger.ticket">{t('wf.ticketCreated')}</option>
            </select>
          </label>
          {trigger === 'trigger.schedule' && (
            <label style={field}>
              {t('wf.eachDay')}
              <input style={input} type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
          )}
        </div>
        {trigger !== 'trigger.ticket' && (
          <label style={field}>
            {t('wf.rules')}
            <textarea
              value={chatRule}
              rows={2}
              maxLength={800}
              style={{ ...input, height: 64, padding: 10 }}
              onChange={(e) => setChatRule(e.target.value)}
              placeholder={t('wf.ruleHint')}
            />
            <small>{t('wf.ruleHelp')}</small>
          </label>
        )}
        <small style={{ color: 'var(--text3)', lineHeight: 1.6 }}>{t('wf.processHint')}</small>
        {steps.map((step, i) => (
          <div key={i} style={{ display: 'grid', gap: 8, borderLeft: '3px solid var(--purple)', paddingLeft: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <b>{i + 1}</b>
              <select
                style={{ ...input, flex: 1, minWidth: 0 }}
                aria-label={t('wf.who') + ' ' + (i + 1)}
                value={step.who}
                onChange={(e) => setSteps(steps.map((s, j) => (i === j ? { ...s, who: e.target.value } : s)))}
              >
                <Targets teams={p.teams} members={p.members} />
              </select>
              {steps.length > 1 && (
                <button style={ghostBtn} onClick={() => setSteps(steps.filter((_, j) => i !== j))}>
                  {t('wf.deleteStep')}
                </button>
              )}
            </div>
            <textarea
              style={{ ...input, height: 68, padding: 10, resize: 'vertical' }}
              aria-label={t('wf.instructions') + ' ' + (i + 1)}
              placeholder={t('wf.stepHint')}
              maxLength={4000}
              value={step.instructions}
              onChange={(e) => setSteps(steps.map((s, j) => (i === j ? { ...s, instructions: e.target.value } : s)))}
            />
          </div>
        ))}
        <button style={ghostBtn} disabled={steps.length >= 59} onClick={() => setSteps([...steps, next()])}>
          ＋ {t('wf.addTask')}
        </button>
        {error && <div role="alert">{error}</div>}
      </div>
    </DialogFrame>
  )
}

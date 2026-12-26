import { memberLabel } from '@pitter/protocol'
import { TEAM_COLORS, TEAM_WORKFLOWS, type Member, type Team, type TeamInput } from '@pitter/protocol'
import { useId, useState } from 'react'
import { Avatar } from '../chrome/AgentsPanel.js'
import { useI18n } from '../i18n/index.js'
import { ChevronDown } from '../theme/icons.js'
import { DialogFrame, fieldLabel, ghostBtn, input, primaryBtn } from './DialogFrame.js'

/** 팀 색 → CSS 색(시안 4.10절 견본). */
export const TEAM_CSS: Record<Team['color'], { fg: string; bg: string }> = {
  purple: { fg: 'var(--purple)', bg: 'var(--tagpurple)' },
  blue: { fg: 'var(--blue)', bg: 'var(--tagblue)' },
  green: { fg: 'var(--green)', bg: 'var(--taggreen)' },
  orange: { fg: 'var(--engc)', bg: 'var(--tagamber)' },
}

export type TeamDraft = Required<Omit<TeamInput, 'defaultSpace' | 'leadId'>> & {
  leadId: string | null
  defaultSpace: { hostId: string; worktreeId: string } | null
}
export type SpaceOption = { hostId: string; worktreeId: string; label: string }

type Props = {
  team?: Team
  members: Member[]
  spaces: SpaceOption[]
  onSave(d: TeamDraft): Promise<void>
  /** 새 팀을 만들고 그 워크플로우 편집기를 연다. */
  onCreateAndEdit?(d: TeamDraft): Promise<void>
  /** Bot이 하나도 없을 때 이 창 위에 새 Bot 창을 연다. */
  onNewMember?(): void
  onDelete?(): Promise<void>
  onClose(): void
}

const quiet = { fontSize: 11.5, fontWeight: 400, color: 'var(--muted)', wordBreak: 'keep-all' } as const
const key = (s: { hostId: string; worktreeId: string }) => `${s.hostId}\u0000${s.worktreeId}`

/** 새 팀·팀 고치기(시안 4.10절). 팀장은 고른 칩의 ★로 정한다(Q10). */
export function TeamDialog({ team, members, spaces, onSave, onCreateAndEdit, onNewMember, onDelete, onClose }: Props) {
  const { t } = useI18n()
  const [d, setD] = useState<TeamDraft>({
    name: team?.name ?? '',
    color: team?.color ?? 'purple',
    owns: team?.owns ?? '',
    memberIds: team?.memberIds ?? [],
    leadId: team?.leadId ?? null,
    defaultSpace: team?.defaultSpace ?? null,
    pickUp: team?.pickUp ?? 'label',
    workflow: team?.workflow ?? 'review',
  })
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  /** 이름만 있으면 팀을 만들 수 있어, 새 팀에서는 나머지를 접어 둔다. */
  const [more, setMore] = useState(!!team)
  const unnamed = !d.name.trim()
  const hint = useId()
  const toggleMember = (id: string) => {
    const on = d.memberIds.includes(id)
    setD({
      ...d,
      memberIds: on ? d.memberIds.filter((x) => x !== id) : [...d.memberIds, id],
      leadId: on && d.leadId === id ? null : d.leadId,
    })
  }
  const save = (run: (d: TeamDraft) => Promise<void> = onSave) => {
    setBusy(true)
    run({ ...d, name: d.name.trim() }).then(onClose, () => setBusy(false))
  }
  const c = TEAM_CSS[d.color]
  return (
    <DialogFrame
      title={team ? t('teamDlg.edit', { name: team.name }) : t('teamDlg.new')}
      maxWidth={600}
      zIndex={42}
      onClose={onClose}
      footer={
        <>
          {team && onDelete && (
            <button
              onClick={() => (confirm ? void onDelete().then(onClose, () => undefined) : setConfirm(true))}
              style={{ ...ghostBtn, color: 'var(--redtext)', marginRight: 'auto' }}
            >
              {confirm ? t('teamDlg.deleteConfirm', { name: team.name }) : t('teamDlg.delete')}
            </button>
          )}
          <button onClick={onClose} style={ghostBtn}>
            {t('member.cancel')}
          </button>
          {onCreateAndEdit && (
            <button
              disabled={!onCreateAndEdit || !d.name.trim() || busy}
              onClick={() => onCreateAndEdit && save(onCreateAndEdit)}
              style={{ ...ghostBtn, padding: '0 14px' }}
            >
              {t(team ? 'room.editFlow' : 'teamDlg.createAndEdit')}
            </button>
          )}
          <button disabled={!d.name.trim() || busy} onClick={() => save()} style={primaryBtn}>
            {team ? t('member.save') : t('teamDlg.create')}
          </button>
        </>
      }
    >
      <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12 }}>
          <span
            aria-hidden="true"
            style={{
              width: 44,
              height: 44,
              flex: 'none',
              borderRadius: 12,
              background: c.bg,
              color: c.fg,
              fontSize: 18,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {Array.from(d.name.trim())[0]?.toUpperCase() ?? '?'}
          </span>
          <label style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={fieldLabel}>
              {t('teamDlg.name')} <span style={quiet}>{t('teamDlg.required')}</span>
            </span>
            <input
              autoFocus={!team}
              required
              aria-describedby={unnamed ? hint : undefined}
              placeholder={t('teamDlg.nameHint')}
              aria-label={t('teamDlg.name')}
              value={d.name}
              maxLength={64}
              onChange={(e) => setD({ ...d, name: e.target.value })}
              style={input}
            />
          </label>
          <span style={{ display: 'flex', gap: 6, paddingBottom: 7 }}>
            {TEAM_COLORS.map((col) => (
              <button
                key={col}
                aria-label={t('teamDlg.colour', { colour: col })}
                aria-pressed={d.color === col}
                onClick={() => setD({ ...d, color: col })}
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 6,
                  background: TEAM_CSS[col].fg,
                  outline: d.color === col ? '2px solid var(--text)' : 'none',
                  outlineOffset: 2,
                }}
              />
            ))}
          </span>
        </div>
        {unnamed && (
          <span id={hint} style={{ ...quiet, marginTop: -8, paddingLeft: 56 }}>
            {t('teamDlg.nameNeeded')}
          </span>
        )}
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={fieldLabel}>{t('teamDlg.owns')}</span>
          <textarea
            aria-label={t('teamDlg.owns')}
            placeholder={t('teamDlg.ownsHint')}
            rows={2}
            value={d.owns}
            onChange={(e) => setD({ ...d, owns: e.target.value })}
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              border: '1px solid var(--line2)',
              background: 'var(--bg)',
              color: 'var(--text)',
              fontSize: 13,
              lineHeight: 1.5,
              font: 'inherit',
              resize: 'vertical',
            }}
          />
        </label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={fieldLabel}>{t('teamDlg.members')}</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {members.map((m) => {
              const on = d.memberIds.includes(m.id)
              const lead = d.leadId === m.id
              return (
                <span
                  key={m.id}
                  style={{
                    height: 34,
                    padding: '0 4px 0 4px',
                    borderRadius: 999,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    border: `1px solid ${on ? 'var(--accent)' : 'var(--line2)'}`,
                    background: on ? 'var(--active)' : 'transparent',
                  }}
                >
                  <button
                    aria-label={memberLabel(m)}
                    aria-pressed={on}
                    onClick={() => toggleMember(m.id)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      fontSize: 12.5,
                      color: on ? 'var(--text)' : 'var(--text4)',
                      paddingRight: on ? 0 : 8,
                    }}
                  >
                    <Avatar m={m} size={26} font={11} />
                    {memberLabel(m)}
                  </button>
                  {on && (
                    <button
                      aria-label={t('teamDlg.makeLead', { name: m.name })}
                      aria-pressed={lead}
                      title={t('team.lead')}
                      onClick={() => setD({ ...d, leadId: lead ? null : m.id })}
                      style={{
                        padding: '0 6px',
                        fontSize: 10.5,
                        color: lead ? 'var(--accent)' : 'var(--muted)',
                      }}
                    >
                      {lead ? `★ ${t('teamDlg.lead')}` : '☆'}
                    </button>
                  )}
                </span>
              )
            })}
          </div>
          {members.length > 0 ? (
            <span style={quiet}>{t('teamDlg.membersHelp')}</span>
          ) : (
            <span style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={quiet}>{t('teamDlg.noMembers')}</span>
              {onNewMember && (
                <button onClick={onNewMember} style={{ ...ghostBtn, height: 30, padding: '0 12px', fontSize: 12.5 }}>
                  {t('teamDlg.newMember')}
                </button>
              )}
            </span>
          )}
        </div>
        <button
          aria-expanded={more}
          onClick={() => setMore((v) => !v)}
          style={{ ...fieldLabel, display: 'flex', alignItems: 'center', gap: 6, height: 28, alignSelf: 'flex-start' }}
        >
          <ChevronDown size={12} style={{ transform: more ? 'none' : 'rotate(-90deg)' }} />
          {t('teamDlg.more')}
        </button>
        {more && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={fieldLabel}>{t('teamDlg.space')}</span>
                <select
                  aria-label={t('teamDlg.space')}
                  value={d.defaultSpace ? key(d.defaultSpace) : ''}
                  onChange={(e) => {
                    const s = spaces.find((x) => key(x) === e.target.value)
                    setD({ ...d, defaultSpace: s ? { hostId: s.hostId, worktreeId: s.worktreeId } : null })
                  }}
                  style={{ ...input, height: 36, fontSize: 13 }}
                >
                  <option value="">{t('teamDlg.noSpace')}</option>
                  {spaces.map((s) => (
                    <option key={key(s)} value={key(s)}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={fieldLabel}>{t('teamDlg.pickUp')}</span>
                <select
                  aria-label={t('teamDlg.pickUp')}
                  value={d.pickUp}
                  onChange={(e) => setD({ ...d, pickUp: e.target.value as TeamDraft['pickUp'] })}
                  style={{ ...input, height: 36, fontSize: 13 }}
                >
                  <option value="label">
                    {unnamed ? t('teamDlg.pickUp.labelAny') : t('teamDlg.pickUp.label', { name: d.name.trim() })}
                  </option>
                  <option value="assigned">{t('teamDlg.pickUp.assigned')}</option>
                </select>
              </label>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={fieldLabel}>{t('teamDlg.workflow')}</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 }}>
                {TEAM_WORKFLOWS.map((w) => {
                  const on = d.workflow === w
                  return (
                    <button
                      key={w}
                      aria-pressed={on}
                      onClick={() => setD({ ...d, workflow: w })}
                      style={{
                        padding: 12,
                        borderRadius: 10,
                        border: `1.5px solid ${on ? 'var(--accent)' : 'var(--line2)'}`,
                        background: on ? 'var(--active)' : 'var(--surface)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                        textAlign: 'left',
                      }}
                    >
                      <span style={{ fontSize: 13, fontWeight: 600 }}>{t(`teamDlg.wf.${w}`)}</span>
                      <span style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.4 }}>
                        {t(`teamDlg.wf.${w}.desc`)}
                      </span>
                    </button>
                  )
                })}
              </div>
              {team && d.workflow !== team.workflow && (
                <span role="note" style={{ fontSize: 11.5, color: 'var(--hash)' }}>
                  {t('teamDlg.workflowReplace')}
                </span>
              )}
              {!team && <span style={quiet}>{t('teamDlg.workflowOff')}</span>}
            </div>
          </>
        )}
      </div>
    </DialogFrame>
  )
}

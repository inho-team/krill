import { memberLabel, ENGINES, TEAM_WORKFLOWS, type Member, type Team, type TeamInput } from '@pitter/protocol'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { EngineMark } from '../agent/EngineMark.js'
import { Avatar } from '../chrome/AgentsPanel.js'
import { useI18n } from '../i18n/index.js'
import { ChevronDown } from '../theme/icons.js'
import { fieldLabel } from '../team/DialogFrame.js'
import { Sheet } from './NewTabSheet.js'

const ENGINE_SUB: Record<Member['engine'], string> = { claude: 'Anthropic', codex: 'OpenAI', gemini: 'Google' }

const field: CSSProperties = {
  height: 44,
  padding: '0 12px',
  borderRadius: 10,
  border: '1px solid var(--line2)',
  background: 'var(--bg)',
  color: 'var(--text)',
  fontSize: 15,
  width: '100%',
  boxSizing: 'border-box',
}
const btn = (primary: boolean): CSSProperties => ({
  flex: 1,
  height: 48,
  borderRadius: 12,
  fontSize: 15,
  fontWeight: 600,
  border: primary ? 'none' : '1px solid var(--line2)',
  background: primary ? 'var(--accent-fill)' : 'transparent',
  color: primary ? 'var(--accent-on)' : 'var(--text)',
})

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={fieldLabel}>{label}</span>
      {children}
    </label>
  )
}

function Buttons(p: { ok: string; disabled: boolean; onOk(): void; onCancel(): void }) {
  const { t } = useI18n()
  return (
    <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
      <button onClick={p.onCancel} style={btn(false)}>
        {t('member.cancel')}
      </button>
      <button disabled={p.disabled} onClick={p.onOk} style={{ ...btn(true), opacity: p.disabled ? 0.5 : 1 }}>
        {p.ok}
      </button>
    </div>
  )
}

/** 저장 중 표시와 실패 시 다시 누를 수 있게 하는 공통 처리. */
function useSubmit(onClose: () => void) {
  const [busy, setBusy] = useState(false)
  return {
    busy,
    run: (p: Promise<void>) => {
      setBusy(true)
      p.then(onClose, () => setBusy(false))
    },
  }
}

/** 모바일 팀원 설정 시트(시안 5.9절): 이름·역할·엔진만. 나머지는 데스크톱 대화상자에서 고친다. member가 없으면 새 팀원. */
export function MemberSheet(p: {
  member?: Member
  teamName: string
  onSave(d: { name: string; role?: string; engine: Member['engine'] }): Promise<void>
  onConnectEngine(): void
  onClose(): void
}) {
  const { t } = useI18n()
  const [name, setName] = useState(p.member?.name ?? '')
  const [role, setRole] = useState(p.member?.role ?? '')
  const [engine, setEngine] = useState<Member['engine']>(p.member?.engine ?? 'claude')
  const [open, setOpen] = useState(false)
  const submit = useSubmit(p.onClose)
  const save = () => {
    const m = p.member
    const changedRole = role.trim() !== (m?.role ?? '')
    if (m && !changedRole && name.trim() === m.name && engine === m.engine) return p.onClose()
    submit.run(p.onSave({ name: name.trim(), engine, ...(changedRole ? { role: role.trim() } : {}) }))
  }
  const row = (e: Member['engine'], head: boolean) => (
    <>
      <EngineMark agent={e} size={30} />
      <span style={{ display: 'flex', flexDirection: 'column', textAlign: 'left', flex: 1 }}>
        <span style={{ fontSize: 15, fontWeight: 600 }}>{t(`engine.${e}`)}</span>
        <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{ENGINE_SUB[e]}</span>
      </span>
      {head ? <ChevronDown size={14} /> : e === engine && <span style={{ color: 'var(--green)' }}>✓</span>}
    </>
  )
  return (
    <Sheet title={p.member ? t('team.memberSettings') : t('member.new')} onClose={p.onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '0 8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Avatar
            m={{ ...p.member, name: name || '?', color: p.member?.color ?? 'var(--muted2)' }}
            size={44}
            font={18}
          />
          <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{p.teamName}</span>
        </div>
        <Field label={t('member.name')}>
          <input value={name} onChange={(e) => setName(e.target.value)} style={field} />
        </Field>
        <Field label={t('member.role')}>
          <input
            value={role}
            maxLength={60}
            placeholder={t('member.roleHint')}
            onChange={(e) => setRole(e.target.value)}
            style={field}
          />
        </Field>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={fieldLabel}>{t('member.engine')}</span>
          <div
            style={{ borderRadius: 12, border: '1px solid var(--line2)', background: 'var(--bg)', overflow: 'hidden' }}
          >
            <button
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              style={{
                width: '100%',
                height: 52,
                padding: '0 14px 0 10px',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
              }}
            >
              {row(engine, true)}
            </button>
            {open && (
              <div role="listbox" aria-label={t('member.engine')}>
                {ENGINES.map((e) => (
                  <button
                    key={e}
                    role="option"
                    aria-selected={e === engine}
                    onClick={() => {
                      setEngine(e)
                      setOpen(false)
                    }}
                    style={{
                      width: '100%',
                      height: 48,
                      padding: '0 14px 0 10px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      borderTop: '1px solid var(--line)',
                      background: e === engine ? 'var(--active)' : 'transparent',
                    }}
                  >
                    {row(e, false)}
                  </button>
                ))}
                <button
                  onClick={p.onConnectEngine}
                  style={{
                    width: '100%',
                    height: 48,
                    paddingLeft: 50,
                    textAlign: 'left',
                    fontSize: 14,
                    color: 'var(--text3)',
                    borderTop: '1px solid var(--line)',
                  }}
                >
                  {t('member.connectEngine')}
                </button>
              </div>
            )}
          </div>
        </div>
        <Buttons ok={t('member.save')} disabled={!name.trim() || submit.busy} onOk={save} onCancel={p.onClose} />
      </div>
    </Sheet>
  )
}

/** 모바일 새 팀 시트(시안 5.14절): 이름·팀원·워크플로우. 색·기본 스페이스는 데스크톱에서 고친다. */
const quiet = { fontSize: 12, color: 'var(--muted)', wordBreak: 'keep-all' } as const

export function NewTeamSheet(p: { members: Member[]; onCreate(input: TeamInput): Promise<void>; onClose(): void }) {
  const { t } = useI18n()
  const [name, setName] = useState('')
  const [ids, setIds] = useState<string[]>([])
  const [workflow, setWorkflow] = useState<Team['workflow']>('review')
  const submit = useSubmit(p.onClose)
  return (
    <Sheet title={t('teamDlg.new')} onClose={p.onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '0 8px' }}>
        <Field label={t('teamDlg.name')}>
          <input
            value={name}
            required
            placeholder={t('teamDlg.nameHint')}
            onChange={(e) => setName(e.target.value)}
            style={field}
          />
        </Field>
        {!name.trim() && <span style={quiet}>{t('teamDlg.nameNeeded')}</span>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={fieldLabel}>{t('teamDlg.members')}</span>
          {p.members.length === 0 && <span style={quiet}>{t('teamDlg.noMembers')}</span>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
            {p.members.map((m) => {
              const on = ids.includes(m.id)
              return (
                <button
                  key={m.id}
                  aria-pressed={on}
                  onClick={() => setIds(on ? ids.filter((x) => x !== m.id) : [...ids, m.id])}
                  style={{
                    height: 38,
                    padding: '0 12px 0 5px',
                    borderRadius: 999,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                    fontSize: 13,
                    border: `1px solid ${on ? 'var(--accent)' : 'var(--line2)'}`,
                    background: on ? 'var(--active)' : 'transparent',
                  }}
                >
                  <Avatar m={m} size={28} font={12} />
                  {memberLabel(m)}
                </button>
              )
            })}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={fieldLabel}>{t('teamDlg.workflow')}</span>
          {TEAM_WORKFLOWS.map((w) => (
            <button
              key={w}
              aria-pressed={w === workflow}
              onClick={() => setWorkflow(w)}
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                textAlign: 'left',
                border: `1.5px solid ${w === workflow ? 'var(--accent)' : 'var(--line2)'}`,
              }}
            >
              <span style={{ fontSize: 14, fontWeight: 600 }}>{t(`teamDlg.wf.${w}`)}</span>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t(`teamDlg.wf.${w}.desc`)}</span>
            </button>
          ))}
          <span style={quiet}>{t('teamDlg.workflowOff')}</span>
        </div>
        <Buttons
          ok={t('teamDlg.create')}
          disabled={!name.trim() || submit.busy}
          onOk={() => submit.run(p.onCreate({ name: name.trim(), color: 'purple', memberIds: ids, workflow }))}
          onCancel={p.onClose}
        />
      </div>
    </Sheet>
  )
}

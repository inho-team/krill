import {
  DEFAULT_PERSONALITY,
  ENGINES,
  type AssistantBot,
  type Member,
  type Personality,
  type Team,
} from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import { EngineMark } from '../agent/EngineMark.js'
import { Avatar } from '../chrome/AgentsPanel.js'
import type { MessageKey } from '../i18n/en.js'
import { useI18n } from '../i18n/index.js'
import { ChevronDown, WorkflowIcon } from '../theme/icons.js'
import { autoWrite } from './autowrite.js'
import { DialogFrame, fieldLabel, ghostBtn, input, primaryBtn } from './DialogFrame.js'

export type MemberDraft = {
  name: string
  role: string
  engine: Member['engine']
  model: string | null
  /** 비서만 고른다. */
  effort?: string | null
  personality: Personality
  instructions: string
  teamIds: string[]
}

/** 준비해 둔 특성. 에이전트에게는 영어 이름을 그대로 보낸다. */
const TRAITS: Record<string, MessageKey> = {
  Thorough: 'member.trait.thorough',
  'Test first': 'member.trait.testFirst',
  'Keeps docs updated': 'member.trait.docs',
  'Small commits': 'member.trait.commits',
}
const ENGINE_SUB: Record<Member['engine'], string> = { claude: 'Anthropic', codex: 'OpenAI', gemini: 'Google' }

type Props = {
  member?: Member | AssistantBot
  teams: Team[]
  /** 이 팀원이 지금 속한 팀 id. */
  memberTeams: string[]
  onSave(d: MemberDraft): Promise<void>
  /** 없으면 지울 수 없는 Bot이다. */
  onDelete?(): Promise<void>
  onClose(): void
  onConnectEngine(): void
  /** 이 팀원의 워크플로우를 연다(있는 팀원만). */
  onWorkflow?(): void
  /** 비서 설정이면 비서에만 있는 칸과 바닥 단추. 워크플로우와 팀은 감춘다. */
  assistant?: { fields: ReactNode; footer: ReactNode }
}

/** 팀원 설정(시안 4.6절). 역할 입력과 팀 칩(여러 팀)은 시안에 없어 더했다(Q8). */
export function MemberDialog({
  member,
  teams,
  memberTeams,
  onSave,
  onDelete,
  onClose,
  onConnectEngine,
  onWorkflow,
  assistant,
}: Props) {
  const { t } = useI18n()
  const [d, setD] = useState<MemberDraft>({
    name: member?.name ?? '',
    role: member?.role ?? '',
    engine: member?.engine ?? 'claude',
    model: member?.model ?? null,
    personality: member?.personality ?? DEFAULT_PERSONALITY,
    instructions: member?.instructions ?? '',
    teamIds: memberTeams,
    ...(assistant ? { effort: (member as AssistantBot | undefined)?.effort ?? null } : {}),
  })
  const [wrote, setWrote] = useState(false)
  const [engineOpen, setEngineOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [custom, setCustom] = useState<string>()
  const p = d.personality
  const setP = (x: Partial<Personality>) => setD({ ...d, personality: { ...p, ...x } })
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const save = () => {
    setBusy(true)
    onSave({ ...d, name: d.name.trim(), role: d.role.trim() }).then(onClose, () => setBusy(false))
  }
  const title = member ? t('member.title', { name: member.name }) : t('member.new')
  const firstTeam = teams.find((x) => d.teamIds.includes(x.id))?.name ?? ''

  return (
    <DialogFrame
      title={title}
      maxWidth={540}
      // 새 팀 창 위에서도 열린다.
      zIndex={43}
      onClose={onClose}
      footer={
        <>
          {assistant?.footer}
          {!assistant && (
            <button
              disabled={!member || !onWorkflow}
              onClick={() => {
                onClose()
                onWorkflow?.()
              }}
              style={{ ...ghostBtn, padding: '0 12px', display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <WorkflowIcon size={14} />
              {t('member.editWorkflow')}
            </button>
          )}
          {member && onDelete && (
            <button
              onClick={() => (confirm ? void onDelete().then(onClose, () => undefined) : setConfirm(true))}
              style={{ ...ghostBtn, color: 'var(--redtext)' }}
            >
              {confirm ? t('member.deleteConfirm', { name: member.name }) : t('member.delete')}
            </button>
          )}
          <span style={{ marginRight: 'auto' }} />
          <button onClick={onClose} style={ghostBtn}>
            {t('member.cancel')}
          </button>
          <button disabled={!d.name.trim() || busy} onClick={save} style={primaryBtn}>
            {t('member.save')}
          </button>
        </>
      }
    >
      <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12 }}>
          <Avatar
            m={{ ...member, name: d.name || '?', color: d.name ? (member?.color ?? '#D0694A') : 'var(--muted2)' }}
            size={52}
            font={20}
          />
          <label style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={fieldLabel}>{t('member.name')}</span>
            <input
              aria-label={t('member.name')}
              value={d.name}
              maxLength={64}
              placeholder={t('member.nameHint')}
              onChange={(e) => setD({ ...d, name: e.target.value })}
              style={input}
            />
          </label>
          <label style={{ width: 170, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={fieldLabel}>{t('member.role')}</span>
            <input
              aria-label={t('member.role')}
              value={d.role}
              maxLength={60}
              placeholder={t('member.roleHint')}
              onChange={(e) => setD({ ...d, role: e.target.value })}
              style={input}
            />
          </label>
        </div>
        {teams.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={fieldLabel}>{t('member.teams')}</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {teams.map((x) => (
                <Chip
                  key={x.id}
                  on={d.teamIds.includes(x.id)}
                  onClick={() => setD({ ...d, teamIds: toggle(d.teamIds, x.id) })}
                >
                  {x.name}
                </Chip>
              ))}
            </div>
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={fieldLabel}>{t('member.personality')}</span>
          <div
            style={{
              padding: 12,
              borderRadius: 10,
              border: '1px solid var(--line)',
              background: 'var(--bg)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              <Seg
                label={t('member.tone')}
                value={p.tone}
                options={[
                  ['polite', t('member.tone.polite')],
                  ['casual', t('member.tone.casual')],
                ]}
                onPick={(tone) => setP({ tone })}
              />
              <Seg
                label={t('member.reporting')}
                value={p.reporting}
                options={[
                  ['brief', t('member.reporting.brief')],
                  ['detailed', t('member.reporting.detailed')],
                ]}
                onPick={(reporting) => setP({ reporting })}
              />
              <Seg
                label={t('member.whenStuck')}
                value={p.whenStuck}
                options={[
                  ['ask', t('member.whenStuck.ask')],
                  ['autonomous', t('member.whenStuck.autonomous')],
                ]}
                onPick={(whenStuck) => setP({ whenStuck })}
              />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'var(--text4)' }}>
              <span>{t('member.workStyle.careful')}</span>
              <input
                type="range"
                aria-label={t('member.workStyle')}
                min={0}
                max={100}
                value={p.workStyle}
                onChange={(e) => setP({ workStyle: Number(e.target.value) })}
                style={{ flex: 1, accentColor: 'var(--accent)' }}
              />
              <span>{t('member.workStyle.bold')}</span>
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {[...new Set([...Object.keys(TRAITS), ...p.traits])].map((x) => (
                <Chip key={x} on={p.traits.includes(x)} onClick={() => setP({ traits: toggle(p.traits, x) })}>
                  {TRAITS[x] ? t(TRAITS[x]) : x}
                </Chip>
              ))}
              {custom === undefined ? (
                <button
                  onClick={() => setCustom('')}
                  style={{
                    height: 28,
                    padding: '0 12px',
                    borderRadius: 999,
                    border: '1px dashed var(--line2)',
                    color: 'var(--muted)',
                    fontSize: 12.5,
                  }}
                >
                  {t('member.addTrait')}
                </button>
              ) : (
                <input
                  aria-label={t('member.addTrait')}
                  autoFocus
                  value={custom}
                  maxLength={40}
                  onChange={(e) => setCustom(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && custom.trim()) {
                      setP({ traits: [...new Set([...p.traits, custom.trim()])] })
                      setCustom(undefined)
                    }
                    if (e.key === 'Escape') {
                      // 창까지 닫지 않는다.
                      e.preventDefault()
                      setCustom(undefined)
                    }
                  }}
                  style={{ ...input, height: 28, width: 160, fontSize: 12.5, borderRadius: 999 }}
                />
              )}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, position: 'relative' }}>
          <span style={fieldLabel}>{t('member.engine')}</span>
          <button
            aria-haspopup="listbox"
            aria-expanded={engineOpen}
            onClick={() => setEngineOpen(!engineOpen)}
            style={{
              height: 44,
              padding: '0 12px 0 8px',
              borderRadius: 8,
              border: '1px solid var(--line2)',
              background: 'var(--bg)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <EngineMark agent={d.engine} size={28} />
            <span style={{ fontSize: 13, fontWeight: 600 }}>{t(`engine.${d.engine}`)}</span>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>{ENGINE_SUB[d.engine]}</span>
            <span className="mono" style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--muted)' }}>
              {d.model ?? ''}
            </span>
            <ChevronDown size={12} />
          </button>
          {engineOpen && (
            <div
              role="listbox"
              style={{
                position: 'absolute',
                top: 70,
                left: 0,
                right: 0,
                zIndex: 2,
                padding: 6,
                borderRadius: 10,
                background: 'var(--menu)',
                border: '1px solid var(--line3)',
                boxShadow: '0 12px 32px rgba(0,0,0,.35)',
              }}
            >
              {ENGINES.map((e) => (
                <button
                  key={e}
                  role="option"
                  aria-selected={e === d.engine}
                  onClick={() => {
                    setD({
                      ...d,
                      engine: e,
                      ...(e === d.engine ? {} : { model: null, ...(assistant ? { effort: null } : {}) }),
                    })
                    setEngineOpen(false)
                  }}
                  style={{
                    width: '100%',
                    height: 40,
                    padding: '0 8px',
                    borderRadius: 8,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    background: e === d.engine ? 'var(--active)' : 'transparent',
                  }}
                >
                  <EngineMark agent={e} size={22} />
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{t(`engine.${e}`)}</span>
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>{ENGINE_SUB[e]}</span>
                  <span style={{ marginLeft: 'auto', width: 14, color: 'var(--green)' }}>
                    {e === d.engine ? '✓' : ''}
                  </span>
                </button>
              ))}
              <div style={{ height: 1, background: 'var(--line)', margin: '4px 0' }} />
              <button
                onClick={onConnectEngine}
                style={{
                  width: '100%',
                  height: 34,
                  paddingLeft: 40,
                  textAlign: 'left',
                  fontSize: 12.5,
                  color: 'var(--text3)',
                }}
              >
                {t('member.connectEngine')}
              </button>
            </div>
          )}
          <input
            aria-label={t('member.model')}
            className="mono"
            value={d.model ?? ''}
            placeholder={t('member.modelHint')}
            onChange={(e) => setD({ ...d, model: e.target.value.trim() ? e.target.value : null })}
            style={{ ...input, height: 32, fontSize: 12 }}
          />
          {assistant && (
            <input
              aria-label={t('assistant.effort')}
              className="mono"
              value={d.effort ?? ''}
              maxLength={40}
              placeholder={t('assistant.effortHint')}
              onChange={(e) => setD({ ...d, effort: e.target.value.trim() || null })}
              style={{ ...input, height: 32, fontSize: 12 }}
            />
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ display: 'flex', alignItems: 'center' }}>
            <span style={fieldLabel}>{t('member.instructions')}</span>
            {/* 초안은 팀원의 역할로 쓰므로 비서에게는 맞지 않는다. */}
            {!assistant && (
              <button
                title={t('member.autoWriteHint')}
                disabled={!d.name.trim()}
                onClick={() => {
                  setD({ ...d, instructions: autoWrite({ name: d.name.trim(), role: d.role.trim(), team: firstTeam }) })
                  setWrote(true)
                }}
                style={{
                  marginLeft: 'auto',
                  height: 26,
                  padding: '0 10px',
                  borderRadius: 6,
                  border: '1px solid var(--line2)',
                  fontSize: 12,
                  color: 'var(--text3)',
                }}
              >
                {wrote ? t('member.rewrite') : t('member.autoWrite')}
              </button>
            )}
          </span>
          <textarea
            aria-label={t('member.instructions')}
            rows={5}
            value={d.instructions}
            onChange={(e) => setD({ ...d, instructions: e.target.value })}
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              border: '1px solid var(--line2)',
              background: 'var(--bg)',
              color: 'var(--text)',
              fontSize: 13,
              lineHeight: 1.5,
              resize: 'vertical',
              font: 'inherit',
            }}
          />
          <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>
            {t(assistant ? 'assistant.instructionsNote' : 'member.instructionsNote')}
          </span>
        </div>
        {assistant?.fields}
      </div>
    </DialogFrame>
  )
}

export function Chip({ on, onClick, children }: { on: boolean; onClick(): void; children: string }) {
  return (
    <button
      aria-pressed={on}
      onClick={onClick}
      style={{
        height: 28,
        padding: '0 12px',
        borderRadius: 999,
        fontSize: 12.5,
        border: `1px solid ${on ? 'var(--accent)' : 'var(--line2)'}`,
        background: on ? 'var(--active)' : 'transparent',
        color: on ? 'var(--text)' : 'var(--text4)',
      }}
    >
      {children}
    </button>
  )
}

function Seg<T extends string>(p: { label: string; value: T; options: [T, string][]; onPick(v: T): void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 11, color: 'var(--muted)' }}>{p.label}</span>
      <div
        style={{
          display: 'flex',
          padding: 2,
          borderRadius: 8,
          background: 'var(--surface)',
          border: '1px solid var(--line2)',
        }}
      >
        {p.options.map(([v, label]) => (
          <button
            key={v}
            aria-pressed={v === p.value}
            onClick={() => p.onPick(v)}
            style={{
              flex: 1,
              height: 26,
              borderRadius: 6,
              fontSize: 12,
              background: v === p.value ? 'var(--active)' : 'transparent',
              color: v === p.value ? 'var(--text)' : 'var(--text4)',
              fontWeight: v === p.value ? 600 : 400,
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}

import { DEFAULT_PERSONALITY, type AssistantBot, type Member, type Personality, type Team } from '@pitter/protocol'
import { useId, useState, type ReactNode } from 'react'
import { Avatar } from '../chrome/AgentsPanel.js'
import { useI18n } from '../i18n/index.js'
import { Section, Tabs } from '../theme/form.js'
import { ChatIcon, WorkflowIcon } from '../theme/icons.js'
import {
  botSessions,
  ChannelRunFields,
  SessionsTab,
  SkillsTab,
  useBotProfile,
  type BotProfile,
  type ProfileSource,
} from './BotProfile.js'
import { DialogFrame } from './DialogFrame.js'
import { EngineFields, InstructionsField, NameFields, PersonalityField, TeamField } from './MemberFields.js'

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
  /** For a bot used in channels, adds tabs for skills and tools, run settings, and sessions. */
  profile?: ProfileSource
}

/** Bot settings. An existing bot gets tabs; a new bot is a single page. */
export function MemberDialog(props: Props) {
  const { member, memberTeams, onSave, onDelete, onClose, assistant, profile: source } = props
  const { t } = useI18n()
  const [d, setD] = useState<MemberDraft>(() => draftOf(member, memberTeams, !!assistant))
  const [first] = useState(d)
  const profile = useBotProfile(source, member?.id ?? '', d.engine)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<Tab>('info')
  const panel = useId()
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      // Do not resend the bot when only its channel settings changed.
      if (!source || JSON.stringify(d) !== JSON.stringify(first))
        await onSave({ ...d, name: d.name.trim(), role: d.role.trim() })
      await profile.save()
      onClose()
    } catch (e) {
      if (source) setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  const tabbed = member && source ? { member, source } : undefined
  const parts = { ...props, d, setD, profile }
  return (
    <DialogFrame
      title={member ? t('member.title', { name: member.name }) : t('member.new')}
      maxWidth={tabbed ? 640 : 540}
      {...(tabbed ? { height: 720 } : {})}
      // Also opens on top of the new-team and channel dialogs.
      zIndex={61}
      onClose={onClose}
      alert={error}
      {...(member ? { head: <Head {...parts} member={member} source={source} /> } : {})}
      {...(tabbed ? { tabs: <BotTabs {...tabbed} value={tab} panel={panel} profile={profile} onPick={setTab} /> } : {})}
      footer={
        <>
          {assistant?.footer}
          {member && onDelete && (
            <button
              className="ui-btn danger"
              onClick={() => (confirm ? void onDelete().then(onClose, () => undefined) : setConfirm(true))}
            >
              {confirm ? t('member.deleteConfirm', { name: member.name }) : t('member.delete')}
            </button>
          )}
          <span style={{ marginRight: 'auto' }} />
          <button className="ui-btn" onClick={onClose}>
            {t('member.cancel')}
          </button>
          <button
            className="ui-btn primary"
            disabled={!d.name.trim() || busy || !profile.valid}
            onClick={() => void save()}
          >
            {t('member.save')}
          </button>
        </>
      }
    >
      {tabbed ? (
        <div role="tabpanel" id={panel}>
          <TabBody {...parts} {...tabbed} tab={tab} />
        </div>
      ) : (
        <div className="ui-form" style={member ? undefined : { paddingInline: 20 }}>
          <InfoFields {...parts} />
          <EngineFields d={d} setD={setD} assistant={!!assistant} onConnect={props.onConnectEngine} />
          {assistant?.fields}
        </div>
      )}
    </DialogFrame>
  )
}

type Tab = 'info' | 'skills' | 'run' | 'sessions'
type Parts = Omit<Props, 'profile'> & { d: MemberDraft; setD(d: MemberDraft): void; profile: BotProfile }
type Existing = { member: Member | AssistantBot; source: ProfileSource }

function draftOf(member: Props['member'], teamIds: string[], assistant: boolean): MemberDraft {
  return {
    name: member?.name ?? '',
    role: member?.role ?? '',
    engine: member?.engine ?? 'claude',
    model: member?.model ?? null,
    personality: member?.personality ?? DEFAULT_PERSONALITY,
    instructions: member?.instructions ?? '',
    teamIds,
    ...(assistant ? { effort: (member as AssistantBot | undefined)?.effort ?? null } : {}),
  }
}

function Head({
  d,
  member,
  assistant,
  source,
  onClose,
  onWorkflow,
}: Parts & { member: Member | AssistantBot; source: ProfileSource | undefined }) {
  const { t } = useI18n()
  const about = [d.role.trim(), t(`engine.${d.engine}`), d.model]
  return (
    <div className="ui-person">
      <Avatar m={{ name: d.name || '?', color: member.color }} size={44} font={18} />
      <div>
        <strong>{d.name || member.name}</strong>
        <small>{about.filter(Boolean).join(' · ')}</small>
      </div>
      <div className="ui-actions">
        {source && (
          <button
            className="ui-btn"
            onClick={() => {
              onClose()
              source.openRoom('dm:' + member.id)
            }}
          >
            <ChatIcon size={14} />
            {t('bot.message')}
          </button>
        )}
        {!assistant && (
          <button
            className="ui-btn"
            disabled={!onWorkflow}
            onClick={() => {
              onClose()
              onWorkflow?.()
            }}
          >
            <WorkflowIcon size={14} />
            {t('member.editWorkflow')}
          </button>
        )}
      </div>
    </div>
  )
}

function BotTabs(p: Existing & { value: Tab; panel: string; profile: BotProfile; onPick(tab: Tab): void }) {
  const { t } = useI18n()
  const { own, channel } = botSessions(p.source, p.member)
  return (
    <Tabs
      label={t('member.title', { name: p.member.name })}
      value={p.value}
      panel={p.panel}
      onPick={p.onPick}
      tabs={[
        { id: 'info', label: t('bot.tab.info') },
        { id: 'skills', label: t('bot.tab.skills'), count: p.profile.values.skills.length },
        { id: 'run', label: t('bot.tab.run') },
        { id: 'sessions', label: t('bot.tab.sessions'), count: own.length + channel.length },
      ]}
    />
  )
}

function InfoFields({ d, setD, teams, assistant }: Parts) {
  return (
    <>
      <NameFields d={d} setD={setD} />
      <TeamField d={d} setD={setD} teams={teams} />
      <PersonalityField d={d} setD={setD} />
      <InstructionsField d={d} setD={setD} teams={teams} assistant={!!assistant} />
    </>
  )
}

function TabBody(p: Parts & Existing & { tab: Tab }) {
  const { t } = useI18n()
  const { d, setD, assistant, member, source, profile } = p
  if (p.tab === 'skills') return <SkillsTab source={source} memberId={member.id} profile={profile} />
  if (p.tab === 'sessions') return <SessionsTab source={source} member={member} onClose={p.onClose} />
  if (p.tab === 'run')
    return (
      <div className="ui-form">
        <Section title={t('bot.engine')}>
          <EngineFields d={d} setD={setD} assistant={!!assistant} onConnect={p.onConnectEngine} />
        </Section>
        <ChannelRunFields engine={d.engine} profile={profile} />
      </div>
    )
  return (
    <div className="ui-form">
      <InfoFields {...p} />
      {assistant?.fields}
    </div>
  )
}

import {
  channelAccess,
  channelAccessModes,
  isPending,
  type ChannelAccess,
  type ChannelRef,
  type ChannelSession,
  type Member,
} from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { BotTools, type BotToolsClient } from '../chrome/BotTools.js'
import { workspaceKey } from '../chrome/panel-routing.js'
import type { Rooms } from '../chrome/rooms.js'
import { useI18n } from '../i18n/index.js'
import { NumberInput, TextInput } from '../theme/field.js'
import { Section } from '../theme/form.js'
import { ChatIcon, CloseIcon, ForwardIcon, WorktreeIcon } from '../theme/icons.js'
import { Select } from '../theme/pick.js'

const MAX_SKILLS = 16
type Session = ChannelRef & { sessionId: string }

/** What the dialog of a channel bot needs. Without it (a new bot) only the basic fields show. */
export type ProfileSource = {
  rooms: Rooms
  skills(): Promise<{ name: string; description: string }[]>
  tools: BotToolsClient
  members: Member[]
  spaces: (ChannelRef & { label: string })[]
  openRoom(id: string): void
  openSession(s: Session): void
}
type Values = { skills: string[]; effort: string; limit: number; access: ChannelAccess | undefined }

/** Channel run settings. Holds only edits, so late-arriving stored values are never overwritten with blanks. */
export function useBotProfile(source: ProfileSource | undefined, memberId: string, engine: Member['engine']) {
  const [edits, setEdits] = useState<Partial<Values>>({})
  const stored = source?.rooms.data.profiles.find((x) => x.memberId === memberId)
  const values: Values = {
    skills: stored?.skills ?? [],
    effort: stored?.effort ?? '',
    limit: stored?.limit ?? 3,
    access: stored?.access,
    ...edits,
  }
  values.access = channelAccess(engine, values.access)
  const dirty = Object.keys(edits).length > 0
  return {
    values,
    edit: (x: Partial<Values>) => setEdits((e) => ({ ...e, ...x })),
    loaded: source?.rooms.loaded ?? false,
    valid: Number.isInteger(values.limit) && values.limit >= 1 && values.limit <= 16,
    save: async () => {
      if (source && dirty) await source.rooms.act({ kind: 'profile', memberId, ...values })
    },
  }
}
export type BotProfile = ReturnType<typeof useBotProfile>

export function SkillsTab(p: { source: ProfileSource; memberId: string; profile: BotProfile }) {
  const { t } = useI18n()
  const { values, edit, loaded } = p.profile
  const { skills } = p.source
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof skills>>>()
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    skills().then(
      (x) => alive && setCatalog(x),
      (e) => alive && setError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      alive = false
    }
  }, [skills])
  const picked = values.skills
  const drop = (name: string) => edit({ skills: picked.filter((n) => n !== name) })
  const q = search.trim().toLowerCase()
  const found = catalog?.filter((x) => (x.name + ' ' + x.description).toLowerCase().includes(q))
  return (
    <div className="ui-form">
      <BotTools memberId={p.memberId} client={p.source.tools} members={p.source.members} />
      <Section title={t('room.skills')} count={`${picked.length} / ${MAX_SKILLS}`}>
        {picked.length > 0 && (
          <div className="ui-tokens">
            {picked.map((name) => (
              <button key={name} aria-label={t('bot.dropSkill', { name })} onClick={() => drop(name)}>
                {name}
                <CloseIcon size={10} stroke={2.4} />
              </button>
            ))}
          </div>
        )}
        <input
          className="ui-input"
          type="search"
          placeholder={t('room.skillSearch')}
          aria-label={t('room.skillSearch')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {error && (
          <p role="alert" className="ui-hint" style={{ color: 'var(--redtext)' }}>
            {error}
          </p>
        )}
        {found && !found.length && <p className="ui-empty">{t(q ? 'bot.noMatch' : 'bot.noSkills')}</p>}
        {!!found?.length && (
          <div className="ui-list">
            {found.map((x) => {
              const on = picked.includes(x.name)
              return (
                <label key={x.name} className="ui-row">
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!loaded || (!on && picked.length >= MAX_SKILLS)}
                    onChange={() => (on ? drop(x.name) : edit({ skills: [...picked, x.name] }))}
                  />
                  <span>
                    {x.name}
                    <small>{x.description}</small>
                  </span>
                </label>
              )
            })}
          </div>
        )}
      </Section>
    </div>
  )
}

/** Applies only to runs called from a channel, not to the main conversation. */
export function ChannelRunFields({ engine, profile }: { engine: Member['engine']; profile: BotProfile }) {
  const { t } = useI18n()
  const { values, edit, loaded } = profile
  const { access } = values
  return (
    <Section title={t('bot.channelRun')} hint={t('bot.channelRunNote')}>
      <Select<ChannelAccess | ''>
        label={t('agent.permissions')}
        hint={access ? t(`perm.${access}.body`) : t('perm.defaultNote')}
        disabled={!loaded}
        value={access ?? ''}
        onChange={(v) => edit({ access: v || undefined })}
        options={[
          { value: '', label: t('room.default') },
          ...channelAccessModes[engine].map((a) => ({ value: a, label: t(`perm.${a}`) })),
        ]}
      />
      <div className="ui-pair">
        <TextInput
          label={t('agent.effort')}
          disabled={!loaded}
          value={values.effort}
          placeholder={t('room.default')}
          maxLength={50}
          onChange={(effort) => edit({ effort })}
        />
        <NumberInput
          label={t('room.limit')}
          hint={t('bot.limitNote')}
          min={1}
          max={16}
          disabled={!loaded}
          value={values.limit || undefined}
          onChange={(limit) => edit({ limit: limit ?? 0 })}
        />
      </div>
    </Section>
  )
}

/** The bot's sessions, newest first, with the main conversation and assigned work on top. */
export function botSessions(source: ProfileSource, m: Member) {
  return {
    own: [...(m.session ? [m.session] : []), ...(m.works ?? [])],
    channel: source.rooms.data.sessions.filter((s) => s.memberId === m.id).reverse(),
  }
}

export function SessionsTab(p: { source: ProfileSource; member: Member; onClose(): void }) {
  const { source, member: m } = p
  const { t } = useI18n()
  const { rooms, messages, runs } = source.rooms.data
  const { own, channel } = botSessions(source, m)
  const running = runs.filter((x) => x.memberId === m.id && isPending(x)).length
  const place = (ref: ChannelRef & Pick<ChannelSession, 'home'>) =>
    ref.home
      ? t('room.home')
      : (source.spaces.find((x) => workspaceKey(x) === workspaceKey(ref))?.label ?? ref.worktreeId)
  const row = (s: Session, title: string, sub: string, main: boolean) => (
    <button
      key={JSON.stringify([s.hostId, s.sessionId])}
      className="ui-row"
      onClick={() => {
        p.onClose()
        source.openSession(s)
      }}
    >
      {main ? <ChatIcon size={16} /> : <WorktreeIcon size={16} />}
      <span>
        {title}
        <small>{sub}</small>
      </span>
      <ForwardIcon size={14} />
    </button>
  )
  return (
    <div className="ui-form">
      <Section title={t('room.sessions')} count={`${t('room.running')} ${running}`}>
        {own.length + channel.length === 0 ? (
          <p className="ui-empty">{t('room.noSessions')}</p>
        ) : (
          <div className="ui-list">
            {own.map((s) => row(s, t(s === m.session ? 'room.main' : 'room.work'), place(s), s === m.session))}
            {channel.map((s) => {
              const text = messages.find((x) => x.id === s.threadId)?.text
              const at = rooms.find((x) => x.id === s.roomId)
              return row(s, text || t('room.thread'), `${at ? '# ' + at.name : t('channel.dm')} · ${place(s)}`, false)
            })}
          </div>
        )}
      </Section>
    </div>
  )
}

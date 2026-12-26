import { channelRoster, type ChannelRef, type Member, type Room, type Team } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../team/DialogFrame.js'
import { TextInput } from '../theme/field.js'
import { FieldGroup } from '../theme/form.js'
import { Select } from '../theme/pick.js'
import { Avatar } from './AgentsPanel.js'
import { workspaceKey } from './panel-routing.js'
import type { Rooms } from './rooms.js'
type Props = {
  rooms: Rooms
  members: Member[]
  teams: Team[]
  spaces: (ChannelRef & { label: string })[]
  openRoom: (id: string) => void
  editMember: (id: string) => void
}
function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
}
export function Configure(p: Props & { room: Room | undefined }) {
  const { room, rooms: r, members, spaces } = p
  const { t } = useI18n()
  const [name, setName] = useState(room?.name ?? '')
  const [teamIds, setTeams] = useState(
    () => room?.teamIds?.filter((id) => p.teams.some((team) => team.id === id && team.memberIds.length)) ?? [],
  )
  const [botIds, setBots] = useState(() =>
    room
      ? (room.botIds ?? room.participants.map((x) => x.memberId)).filter((id) => members.some((m) => m.id === id))
      : members.length === 1
        ? [members[0]!.id]
        : [],
  )
  const [chosen, setLead] = useState(room?.leadId)
  const [overrides, setRefs] = useState(() => new Map(room?.participants.map((x) => [x.memberId, x.ref])))
  const roster = channelRoster(teamIds, botIds, p.teams, members)
  const refs = new Map(
    roster.participants.map(({ memberId, ref }) => [
      memberId,
      overrides.has(memberId) ? overrides.get(memberId)! : ref,
    ]),
  )
  const lead = chosen && refs.has(chosen) ? chosen : roster.leadId
  const included = new Set(p.teams.filter((team) => teamIds.includes(team.id)).flatMap((team) => team.memberIds))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const overLimit = refs.size > 32 || teamIds.length > 32
  const joined = members.filter((m) => refs.has(m.id))
  const close = () => r.edit(undefined)
  const save = async () => {
    setBusy(true)
    try {
      const participants = members.flatMap((m) => {
        const ref = refs.get(m.id)
        return refs.has(m.id)
          ? [{ memberId: m.id, ref: ref ? { hostId: ref.hostId, worktreeId: ref.worktreeId } : null }]
          : []
      })
      const result = await r.act({
        kind: 'room',
        id: room?.id,
        room: { name, teamIds, botIds, leadId: lead, participants },
      })
      p.openRoom(room?.id ?? result.rooms.at(-1)!.id)
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  return (
    <DialogFrame
      title={t(room ? 'room.configure' : 'room.new')}
      maxWidth={590}
      zIndex={60}
      onClose={close}
      alert={overLimit ? t('room.rosterLimit') : error}
      footer={
        <>
          <button className="ui-btn" onClick={close}>
            {t('member.cancel')}
          </button>
          <button
            className="ui-btn primary"
            disabled={busy || overLimit || !name.trim() || !refs.has(lead)}
            onClick={() => void save()}
          >
            {t('room.save')}
          </button>
        </>
      }
    >
      <div className="ui-form">
        <TextInput label={t('room.name')} required autoFocus={!room} value={name} maxLength={64} onChange={setName} />
        <p className="ui-hint">{t('room.selectLead')}</p>
        {!!p.teams.length && (
          <FieldGroup label={t('room.teams')}>
            <div className="ui-list">
              {p.teams.map((team) => {
                const group = members.filter((m) => team.memberIds.includes(m.id))
                return (
                  <label key={team.id} className="ui-row">
                    <input
                      type="checkbox"
                      aria-label={team.name}
                      disabled={!group.length}
                      checked={teamIds.includes(team.id)}
                      onChange={() => setTeams(toggle(teamIds, team.id))}
                    />
                    <span>
                      {team.name}
                      <small>{group.map((m) => m.name).join(', ') || t('room.emptyTeam')}</small>
                    </span>
                  </label>
                )
              })}
            </div>
          </FieldGroup>
        )}
        {!!members.length && (
          <FieldGroup label={t('room.bots')}>
            <div className="ui-list">
              {members.map((m) => {
                const inherited = included.has(m.id) && !botIds.includes(m.id)
                return (
                  <label key={m.id} className="ui-row">
                    <input
                      type="checkbox"
                      aria-label={m.name}
                      disabled={inherited}
                      checked={refs.has(m.id)}
                      onChange={() => setBots(toggle(botIds, m.id))}
                    />
                    <Avatar m={m} size={28} font={12} />
                    <span>
                      {m.name}
                      <small>{inherited ? t('room.inTeam') : m.role || m.engine}</small>
                    </span>
                  </label>
                )
              })}
            </div>
          </FieldGroup>
        )}
        {!members.length && (
          <button
            className="ui-btn"
            onClick={() => {
              close()
              p.editMember('new')
            }}
          >
            {t('left.addMember')}
          </button>
        )}
        <Select
          label={t('room.lead')}
          value={lead}
          onChange={setLead}
          disabled={!refs.size}
          placeholder={t('room.leadFirst')}
          options={joined.map((m) => ({
            value: m.id,
            label: m.name,
            sub: m.role,
            icon: <Avatar m={m} size={20} font={10} />,
          }))}
        />
        {refs.size > 0 && (
          <details className="ui-more">
            <summary>
              {t('room.locations')}
              <small>
                {Array.from(refs.values()).filter(Boolean).length}/{refs.size}
              </small>
            </summary>
            <p className="ui-hint">{t('room.assign')}</p>
            {joined.map((m) => {
              const at = refs.get(m.id)
              const known = !at || spaces.some((s) => workspaceKey(s) === workspaceKey(at))
              return (
                <div key={m.id} className="ui-line">
                  <Avatar m={m} size={24} font={11} />
                  <span>{m.name}</span>
                  <Select
                    aria-label={m.name + ' ' + t('room.space')}
                    value={at ? workspaceKey(at) : ''}
                    onChange={(v) =>
                      setRefs(new Map(overrides).set(m.id, spaces.find((s) => workspaceKey(s) === v) ?? null))
                    }
                    options={[
                      { value: '', label: t('room.unassigned') },
                      ...(known ? [] : [{ value: workspaceKey(at), label: `${at.hostId} · ${at.worktreeId}` }]),
                      ...spaces.map((s) => ({ value: workspaceKey(s), label: s.label })),
                    ]}
                  />
                </div>
              )
            })}
          </details>
        )}
      </div>
    </DialogFrame>
  )
}

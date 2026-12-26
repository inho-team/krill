import { channelRoster, type ChannelRef, type Member, type Room, type Team } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../team/DialogFrame.js'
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
      footer={
        <button
          className="room-save"
          disabled={busy || overLimit || !name.trim() || !refs.has(lead)}
          onClick={() => void save()}
        >
          {t('room.save')}
        </button>
      }
    >
      <div className="room-form">
        <label>
          {t('room.name')} {t('teamDlg.required')}
          <input required value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
        </label>
        <p>{t('room.selectLead')}</p>
        {!!p.teams.length && (
          <fieldset className="channel-roster">
            <legend>{t('room.teams')}</legend>
            {p.teams.map((team) => {
              const group = members.filter((m) => team.memberIds.includes(m.id))
              return (
                <label key={team.id}>
                  <input
                    type="checkbox"
                    aria-label={team.name}
                    disabled={!group.length}
                    checked={teamIds.includes(team.id)}
                    onChange={() => setTeams(toggle(teamIds, team.id))}
                  />
                  <span>
                    <b>{team.name}</b>
                    <small>{group.map((m) => m.name).join(', ') || t('room.emptyTeam')}</small>
                  </span>
                </label>
              )
            })}
          </fieldset>
        )}
        {!!members.length && (
          <fieldset className="channel-roster">
            <legend>{t('room.bots')}</legend>
            {members.map((m) => {
              const inherited = included.has(m.id) && !botIds.includes(m.id)
              return (
                <label key={m.id}>
                  <input
                    type="checkbox"
                    aria-label={m.name}
                    disabled={inherited}
                    checked={refs.has(m.id)}
                    onChange={() => setBots(toggle(botIds, m.id))}
                  />
                  <Avatar m={m} size={24} font={11} />
                  <span>
                    <b>{m.name}</b>
                    <small>{inherited ? t('room.inTeam') : m.role || m.engine}</small>
                  </span>
                </label>
              )
            })}
          </fieldset>
        )}
        {!members.length && (
          <button
            onClick={() => {
              close()
              p.editMember('new')
            }}
          >
            {t('left.addMember')}
          </button>
        )}

        <label>
          {t('room.lead')} {t('teamDlg.required')}
          <select required value={lead} onChange={(e) => setLead(e.target.value)}>
            {members
              .filter((m) => refs.has(m.id))
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </select>
        </label>
        {refs.size > 0 && (
          <details className="channel-work">
            <summary>
              {t('room.locations')} · {Array.from(refs.values()).filter(Boolean).length}/{refs.size}
            </summary>
            <p>{t('room.assign')}</p>
            {members
              .filter((m) => refs.has(m.id))
              .map((m) => {
                const at = refs.get(m.id)
                return (
                  <label key={m.id}>
                    <span>{m.name}</span>
                    <select
                      aria-label={m.name + ' ' + t('room.space')}
                      value={at ? workspaceKey(at) : ''}
                      onChange={(e) =>
                        setRefs(
                          new Map(overrides).set(m.id, spaces.find((s) => workspaceKey(s) === e.target.value) ?? null),
                        )
                      }
                    >
                      <option value="">{t('room.unassigned')}</option>
                      {at && !spaces.some((s) => workspaceKey(s) === workspaceKey(at)) && (
                        <option value={workspaceKey(at)}>
                          {at.hostId} · {at.worktreeId}
                        </option>
                      )}
                      {spaces.map((s) => (
                        <option key={workspaceKey(s)} value={workspaceKey(s)}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )
              })}
          </details>
        )}
        {overLimit && <div role="alert">{t('room.rosterLimit')}</div>}
        {error && <div role="alert">{error}</div>}
      </div>
    </DialogFrame>
  )
}

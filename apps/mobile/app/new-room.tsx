import { router, useNavigation } from 'expo-router'
import { useState } from 'react'
import { Keyboard, View } from 'react-native'
import { RequestFailed } from '../src/connection/api'
import { useConnection, useRooms } from '../src/connection/provider'
import { t } from '../src/i18n'
import { places } from '../src/state/delegate'
import { roomInput } from '../src/state/rooms'
import { gate } from '../src/state/press'
import { Check, Field } from '../src/ui/field'
import { Button, Card, Screen, SectionTitle } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'

const toggle = (id: string) => (ids: string[]) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])

export default function NewRoom() {
  const { lists, rooms, phase } = useConnection()
  const snapshot = useRooms()
  const navigation = useNavigation()
  const { teams = [], members = [] } = lists.teams ?? {}
  const [name, setName] = useState('')
  const [teamIds, setTeams] = useState<string[]>([])
  const [botIds, setBots] = useState<string[]>(() => (members.length === 1 ? [members[0]!.id] : []))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const all = places(lists)
  const room = roomInput(name, teamIds, botIds, teams, members)
  const lead = members.find((m) => m.id === room.leadId)
  const count = room.participants.length
  const selected = new Set(room.participants.map((p) => p.memberId))
  const trimmed = room.name
  const error = /[#@\r\n]/.test(trimmed)
    ? t('room.invalidName')
    : snapshot.data.rooms.some((r) => r.name === trimmed)
      ? t('room.duplicate')
      : count > 32 || teamIds.length > 32
        ? t('room.tooMany')
        : ''
  const ready = phase.kind === 'connected' && snapshot.phase === 'ready' && trimmed && lead && !error

  async function save() {
    if (!ready || busy || !gate.tap()) return
    Keyboard.dismiss()
    setBusy(true)
    setProblem('')
    try {
      await rooms.act({ kind: 'room', room })
      if (!navigation.isFocused()) return
      const created = rooms.state.data.rooms.find((r) => r.name === trimmed)
      if (created) router.replace({ pathname: '/room/[id]', params: { id: created.id } })
      else setProblem(t('room.createUnknown'))
    } catch (e) {
      setProblem(e instanceof RequestFailed && e.reason === 'refused' && e.detail ? e.detail : t('room.createUnknown'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen
      sheet
      linked
      title={t('room.create')}
      action={<Button kind="primary" label={t('room.save')} busy={busy} disabled={!ready} onPress={save} />}
    >
      <View style={{ gap: SIZES['space.3'] }}>
        <Field
          label={t('room.name')}
          value={name}
          maxLength={64}
          autoCapitalize="none"
          editable={!busy}
          onChangeText={(value) => {
            setName(value)
            setProblem('')
          }}
        />
        <Text kind="support" color="muted">
          {lead
            ? [t('room.lead', { name: lead.name }), t('room.members', { n: count })].join(' · ')
            : t('room.pickMembers')}
        </Text>
        {!!(error || problem) && (
          <Text color="need" accessibilityRole="alert">
            {error || problem}
          </Text>
        )}
        {teams.length > 0 && (
          <>
            <SectionTitle>{t('team.teams')}</SectionTitle>
            <Card>
              {teams.map((team, i) => {
                const space = team.defaultSpace
                const place = all.find((p) => p.hostId === space?.hostId && p.worktreeId === space.worktreeId)
                const names = members.filter((m) => team.memberIds.includes(m.id)).map((m) => m.name)
                const host = lists.hosts?.find((h) => h.id === space?.hostId)
                const location =
                  space &&
                  [place?.name ?? space.worktreeId, place?.repo, host?.name ?? space.hostId].filter(Boolean).join(' · ')
                return (
                  <Check
                    key={team.id}
                    first={i === 0}
                    label={team.name}
                    help={[names.join(', '), location].filter(Boolean).join('\n')}
                    on={teamIds.includes(team.id)}
                    disabled={busy || !names.length}
                    onPress={() => {
                      setTeams(toggle(team.id))
                      setProblem('')
                    }}
                  />
                )
              })}
            </Card>
          </>
        )}
        {members.length > 0 ? (
          <>
            <SectionTitle>{t('room.bots')}</SectionTitle>
            <Card>
              {members.map((bot, i) => (
                <Check
                  key={bot.id}
                  first={i === 0}
                  label={bot.name}
                  help={bot.role}
                  on={selected.has(bot.id)}
                  disabled={busy || (selected.has(bot.id) && !botIds.includes(bot.id))}
                  onPress={() => {
                    setBots(toggle(bot.id))
                    setProblem('')
                  }}
                />
              ))}
            </Card>
          </>
        ) : (
          <Text color="muted">{t('bots.emptyHelp')}</Text>
        )}
      </View>
    </Screen>
  )
}

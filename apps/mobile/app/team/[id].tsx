import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { teams as teamsApi } from '../../src/connection/api'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import {
  EMPTY_TEAM,
  teamFormOf,
  teamInput,
  teamPatch,
  teamProblem,
  toggleMember,
  type TeamForm,
} from '../../src/state/bots'
import { Group, RemoveCard, saveProblem, TEAM_SWATCHES } from '../../src/ui/bot-forms'
import { Check, Choice, Field, Swatches } from '../../src/ui/field'
import { Button, Card, Note, Screen, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'

const NEW = 'new'

/** Edits one team (id) or creates one (new). */
export default function Team() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { lists, session, phase } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? teamsApi(fetch, c) : undefined), [c])
  const all = lists.teams
  const team = id === NEW ? undefined : all?.teams.find((x) => x.id === id)
  const [edited, setEdited] = useState<TeamForm>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [removing, setRemoving] = useState(false)

  const head = { back: true, linked: true, title: t(id === NEW ? 'team.new' : 'team.edit') }
  if (!all)
    return (
      <Screen {...head}>
        <Waiting />
      </Screen>
    )
  if (id !== NEW && !team)
    return (
      <Screen {...head}>
        <Note>{t('team.gone')}</Note>
      </Screen>
    )

  const form = edited ?? (team ? teamFormOf(team) : EMPTY_TEAM)
  const bad = teamProblem(form)
  const change = team ? teamPatch(team, form) : undefined
  const off = phase.kind !== 'connected' || busy || !api
  const inTeam = all.members.filter((m) => form.memberIds.includes(m.id))

  const run = async (work: () => Promise<unknown>) => {
    if (off) return
    setBusy(true)
    setProblem('')
    try {
      await work()
      router.back()
    } catch (e) {
      setProblem(saveProblem(e))
      setBusy(false)
    }
  }
  const save = () => {
    if (bad || !api) return
    if (!team) return void run(() => api.createTeam(teamInput(form)))
    if (!change) return router.back()
    void run(() => api.patchTeam(team.id, change))
  }

  // Below the long form, the delete confirmation would be pushed off screen, so show only this card instead of the form.
  if (team && removing)
    return (
      <Screen {...head} subtitle={team.name}>
        <View style={{ gap: SIZES['space.4'], paddingTop: SIZES['space.2'] }}>
          <RemoveCard
            title={t('team.removeTitle', { name: team.name })}
            body={t('team.removeBody')}
            busy={busy}
            disabled={off}
            onCancel={() => setRemoving(false)}
            onRemove={() => api && void run(() => api.removeTeam(team.id))}
          />
          {!!problem && (
            <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
              {problem}
            </Text>
          )}
        </View>
      </Screen>
    )
  return (
    <Screen {...head} subtitle={team?.name}>
      <View style={{ gap: SIZES['space.4'], paddingTop: SIZES['space.2'] }}>
        <Field
          label={t('team.name')}
          value={form.name}
          autoFocus={!team}
          maxLength={80}
          editable={!busy}
          onChangeText={(name) => setEdited({ ...form, name })}
        />
        <Group label={t('bot.color')}>
          <Swatches
            colors={TEAM_SWATCHES}
            names={(color) => t(`team.color.${color}`)}
            value={form.color}
            disabled={busy}
            onPick={(color) => setEdited({ ...form, color })}
          />
        </Group>
        <Field
          label={t('team.owns')}
          hint={t('team.ownsHint')}
          value={form.owns}
          multiline
          editable={!busy}
          onChangeText={(owns) => setEdited({ ...form, owns })}
        />
        <Group label={t('team.members')}>
          {all.members.length ? (
            <Card>
              {all.members.map((m, i) => (
                <Check
                  key={m.id}
                  first={i === 0}
                  label={m.name}
                  {...(m.role ? { help: m.role } : {})}
                  on={form.memberIds.includes(m.id)}
                  disabled={busy}
                  onPress={() => setEdited(toggleMember(form, m.id))}
                />
              ))}
            </Card>
          ) : (
            <Text kind="support" color="muted">
              {t('bot.none')}
            </Text>
          )}
        </Group>
        {inTeam.length > 0 && (
          <Group label={t('team.lead')}>
            <Card accessibilityRole="radiogroup">
              <Choice
                first
                label={t('team.noLead')}
                on={form.leadId === null}
                disabled={busy}
                onPress={() => setEdited({ ...form, leadId: null })}
              />
              {inTeam.map((m) => (
                <Choice
                  key={m.id}
                  label={m.name}
                  on={form.leadId === m.id}
                  disabled={busy}
                  onPress={() => setEdited({ ...form, leadId: m.id })}
                />
              ))}
            </Card>
          </Group>
        )}
        {bad && (bad.why !== 'empty' || !!edited) && (
          <Text kind="support" color="need">
            {t(`bot.bad.${bad.why}`, { field: t(`team.${bad.field}`) })}
          </Text>
        )}
        {!!problem && (
          <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {problem}
          </Text>
        )}
        <Button kind="primary" label={t('bot.save')} busy={busy} disabled={off || !!bad} onPress={save} />
        {team && <Button label={t('team.remove')} disabled={off} onPress={() => setRemoving(true)} />}
      </View>
    </Screen>
  )
}

import { ASSISTANT_ID, ASSISTANT_RULES, ENGINES } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { teams as teamsApi } from '../../src/connection/api'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import {
  assistantPatch,
  botFormOf,
  botInput,
  botPatch,
  botProblem,
  EMPTY_BOT,
  pickEngine,
  type BotForm,
} from '../../src/state/bots'
import { assistantBot, findSession, sessionRow, workRows } from '../../src/state/views'
import { BotLine } from '../../src/ui/bot-line'
import { BOT_SWATCHES, Group, RemoveCard, saveProblem } from '../../src/ui/bot-forms'
import { Check, Choice, Field, Swatches } from '../../src/ui/field'
import { Button, Card, Note, Screen, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useNow } from '../../src/ui/use-now'

const NEW = 'new'
const AGENTS: Record<string, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' }

/** Edits one Bot (id) or creates one (new). The assistant cannot be deleted, but it can start a new conversation instead. */
export default function Bot() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { lists, session, phase } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? teamsApi(fetch, c) : undefined), [c])
  const all = lists.teams
  const { bot: assistant } = id === ASSISTANT_ID ? assistantBot(lists) : {}
  const member = id === NEW ? undefined : (assistant ?? all?.members.find((m) => m.id === id))
  // Send only the edited fields, so changes made on the computer after opening are not overwritten.
  const [edited, setEdited] = useState<BotForm>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [removing, setRemoving] = useState(false)
  const [rules, setRules] = useState(false)
  const now = useNow()

  const head = {
    back: true,
    linked: true,
    title: t(id === NEW ? 'bot.new' : id === ASSISTANT_ID ? 'bot.editAssistant' : 'bot.edit'),
  }
  if (!all)
    return (
      <Screen {...head}>
        <Waiting />
      </Screen>
    )
  if (id !== NEW && !member)
    return (
      <Screen {...head}>
        <Note>{t('bot.gone')}</Note>
      </Screen>
    )

  const form = edited ?? (member ? botFormOf(member, all.teams) : EMPTY_BOT)
  const set = <K extends keyof BotForm>(k: K, v: BotForm[K]) => setEdited({ ...form, [k]: v })
  const bad = botProblem(form)
  const change = member && !assistant ? botPatch(member, all.teams, form) : undefined
  const chat = all.members.find((m) => m.id === id)?.session
  const main = chat && findSession(lists, chat)
  const works = member ? workRows(lists, member.id) : []
  const off = phase.kind !== 'connected' || busy || !api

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
    if (assistant) {
      const patch = assistantPatch(assistant, form)
      return patch ? void run(() => api.patchAssistant(patch)) : router.back()
    }
    if (!member) return void run(() => api.createBot(botInput(form)))
    if (!change) return router.back()
    void run(() => api.patchBot(member.id, change))
  }

  // Below the long form, the delete confirmation would be pushed off screen, so show only this card instead of the form.
  if (member && removing)
    return (
      <Screen {...head} subtitle={member.name}>
        <View style={{ gap: SIZES['space.4'], paddingTop: SIZES['space.2'] }}>
          <RemoveCard
            title={assistant ? t('bot.renewTitle') : t('bot.removeTitle', { name: member.name })}
            body={t(assistant ? 'bot.renewBody' : 'bot.removeBody')}
            {...(assistant ? { confirm: t('bot.renew') } : {})}
            busy={busy}
            disabled={off}
            onCancel={() => setRemoving(false)}
            onRemove={() => api && void run(() => (assistant ? api.renewAssistant() : api.removeBot(member.id)))}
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
    <Screen {...head} subtitle={member?.name}>
      <View style={{ gap: SIZES['space.4'], paddingTop: SIZES['space.2'] }}>
        <Field
          label={t('bot.name')}
          value={form.name}
          autoFocus={!member}
          maxLength={80}
          editable={!busy}
          onChangeText={(v) => set('name', v)}
        />
        <Field
          label={t('bot.role')}
          placeholder={t('bot.rolePlaceholder')}
          value={form.role}
          maxLength={80}
          editable={!busy}
          onChangeText={(v) => set('role', v)}
        />
        <Group label={t('bot.color')}>
          <Swatches
            colors={BOT_SWATCHES}
            names={(_id, i) => t('bot.colorN', { n: i + 1 })}
            value={form.color}
            disabled={busy}
            onPick={(v) => set('color', v)}
          />
        </Group>
        <Group label={t('bot.engine')}>
          <Card accessibilityRole="radiogroup">
            {ENGINES.map((e, i) => (
              <Choice
                key={e}
                first={i === 0}
                label={AGENTS[e] ?? e}
                on={form.engine === e}
                disabled={busy}
                onPress={() => setEdited(pickEngine(form, e, !!assistant))}
              />
            ))}
          </Card>
        </Group>
        <Field
          label={t('bot.model')}
          hint={t('bot.modelHint')}
          value={form.model}
          autoCapitalize="none"
          editable={!busy}
          onChangeText={(v) => set('model', v)}
        />
        {assistant && (
          <Field
            label={t('bot.effort')}
            hint={t('bot.effortHint')}
            value={form.effort}
            autoCapitalize="none"
            editable={!busy}
            onChangeText={(v) => set('effort', v)}
          />
        )}
        {(['tone', 'reporting', 'whenStuck'] as const).map((key) => (
          <Group key={key} label={t(`bot.${key}`)}>
            <Card accessibilityRole="radiogroup">
              {OPTIONS[key].map((value, i) => (
                <Choice
                  key={value}
                  first={i === 0}
                  label={t(`bot.${key}.${value}` as Parameters<typeof t>[0])}
                  on={form[key] === value}
                  disabled={busy}
                  onPress={() => set(key, value as never)}
                />
              ))}
            </Card>
          </Group>
        ))}
        <Field
          label={t('bot.traits')}
          hint={t('bot.traitsHint')}
          value={form.traits}
          editable={!busy}
          onChangeText={(v) => set('traits', v)}
        />
        <Field
          label={t('bot.instructions')}
          hint={t(assistant ? 'bot.assistantHint' : 'bot.instructionsHint')}
          value={form.instructions}
          multiline
          editable={!busy}
          onChangeText={(v) => set('instructions', v)}
        />
        {assistant && (
          <View style={{ gap: SIZES['space.2'] }}>
            <Button label={t(rules ? 'bot.rulesHide' : 'bot.rules')} onPress={() => setRules(!rules)} />
            {rules && (
              <Text selectable kind="support" color="muted">
                {ASSISTANT_RULES}
              </Text>
            )}
          </View>
        )}
        {!assistant && all.teams.length > 0 && (
          <Group label={t('bot.teams')}>
            <Card>
              {all.teams.map((team, i) => (
                <Check
                  key={team.id}
                  first={i === 0}
                  label={team.name}
                  on={form.teamIds.includes(team.id)}
                  disabled={busy}
                  onPress={() =>
                    set(
                      'teamIds',
                      form.teamIds.includes(team.id)
                        ? form.teamIds.filter((x) => x !== team.id)
                        : [...form.teamIds, team.id],
                    )
                  }
                />
              ))}
            </Card>
          </Group>
        )}
        {main && !assistant && (
          <Group label={t('dm.main')}>
            <BotLine row={sessionRow(lists, main)} now={now} />
          </Group>
        )}
        {!!works.length && (
          <Group label={t('bot.works')}>
            {works.map((row) => (
              <BotLine key={row.key} row={row} now={now} />
            ))}
          </Group>
        )}
        {bad && (bad.why !== 'empty' || !!edited) && (
          <Text kind="support" color="need">
            {t(`bot.bad.${bad.why}`, { field: t(`bot.${bad.field}`) })}
          </Text>
        )}
        {!!problem && (
          <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {problem}
          </Text>
        )}
        <Button kind="primary" label={t('bot.save')} busy={busy} disabled={off || !!bad} onPress={save} />
        {member && (!assistant || all.assistant) && (
          <Button
            label={t(assistant ? 'bot.renew' : 'bot.removeBot')}
            disabled={off}
            onPress={() => setRemoving(true)}
          />
        )}
      </View>
    </Screen>
  )
}

const OPTIONS = {
  tone: ['polite', 'casual'],
  reporting: ['brief', 'detailed'],
  whenStuck: ['ask', 'autonomous'],
} as const

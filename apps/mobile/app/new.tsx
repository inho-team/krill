import { callTargets, exceptAssistant } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useState, type ReactNode } from 'react'
import { Keyboard, Pressable, View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import {
  agentsAt,
  assistantHost,
  openChat,
  places,
  planOf,
  startSettings,
  type StartOptions,
  type StartPicks,
  type Who,
} from '../src/state/delegate'
import { drafts, useDraft } from '../src/state/device-drafts'
import { gate } from '../src/state/press'
import { modelNow } from '../src/state/talk'
import { homeOf, type SessionRef, type SpaceRef } from '../src/state/views'
import { assistantName } from '../src/ui/names'
import { PickedList, UploadFailed, useAttachments } from '../src/ui/attach'
import { talkDraft, whyFailed } from '../src/ui/composer'
import { Choice, Field } from '../src/ui/field'
import { Button, Card, openSession, Screen } from '../src/ui/parts'
import { useSuggest } from '../src/ui/suggest'
import { Text, useColors } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'

const AGENTS: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  gemini: 'Gemini',
}
const agentName = (id: string) => AGENTS[id] ?? id
const NEW_DRAFT = 'new'

/** Hands off a new task. What, to whom, and where are chosen on one screen. */
export default function New() {
  const given = useLocalSearchParams<{ member?: string; host?: string; worktree?: string }>()
  const { lists, live, phase } = useConnection()
  const [text, setText] = useDraft(NEW_DRAFT)
  const [who, setWho] = useState<Who | undefined>(given.member ? { kind: 'member', id: given.member } : undefined)
  const [where, setWhere] = useState<SpaceRef | undefined>(() =>
    given.host && given.worktree
      ? { hostId: given.host, worktreeId: given.worktree }
      : given.member
        ? homeOf(lists, given.member)
        : undefined,
  )
  const [fresh, setFresh] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()

  const offline = phase.kind !== 'connected'
  const members = exceptAssistant(lists.teams?.members ?? [])
  const member = who?.kind === 'member' ? members.find((m) => m.id === who.id) : undefined
  const open = openChat(lists, member)
  const plan = planOf(lists, { text, who, where, fresh })
  const all = places(lists)
  const place = all.find((p) => p.hostId === where?.hostId && p.worktreeId === where.worktreeId)
  const files = useAttachments()
  // Who starts it and where is settled even before any text is written.
  const shape = planOf(lists, { text: '-', who, where, fresh })
  const target = shape.kind === 'create' ? shape : undefined
  const key = target ? `${target.hostId}/${target.worktreeId}/${target.agent}` : ''
  // The lists and choices belong to that computer, worktree and agent. Drop them when it changes.
  const [loaded, setLoaded] = useState<{ key: string; options?: StartOptions }>()
  const [picked, setPicked] = useState<{ key: string } & StartPicks>()
  const [confirming, setConfirming] = useState(false)
  const options = loaded?.key === key ? loaded.options : undefined
  const picks: StartPicks = picked?.key === key ? picked : {}
  const pick = (more: StartPicks) => setPicked({ ...picks, ...more, key })
  const hostId = target?.hostId
  const worktreeId = target?.worktreeId
  const agent = target?.agent
  useEffect(() => {
    if (!hostId || !worktreeId || !agent || offline) return
    let current = true
    const at = `${hostId}/${worktreeId}/${agent}`
    live.startOptions({ hostId, worktreeId, agent }).then(
      (o) => current && setLoaded({ key: at, options: o }),
      // If it cannot be read, choose nothing and start with the defaults.
      () => current && setLoaded({ key: at }),
    )
    return () => {
      current = false
    }
  }, [live, hostId, worktreeId, agent, offline])
  const settings = startSettings(options, picks, member?.model)
  const skillAgent = agent === 'claude' || agent === 'codex' ? agent : undefined
  const suggest = useSuggest({
    text,
    onText: setText,
    people: callTargets(lists.teams ?? { teams: [], members: [] }),
    codex: agent === 'codex',
    disabled: offline || busy,
    load:
      hostId && worktreeId && skillAgent
        ? { from: key, read: () => live.skills({ hostId, worktreeId, agent: skillAgent }) }
        : undefined,
  })
  const model = options && modelNow(options.models, settings.model)
  const efforts = model?.efforts ?? []
  const effort = settings.effort ?? model?.defaultEffort

  const why =
    files.picked.length && plan.kind === 'continue'
      ? t('new.filesContinue')
      : plan.kind === 'missing'
        ? t(({ text: 'new.needText', who: 'new.needWho', where: 'new.needWhere' } as const)[plan.what])
        : plan.kind === 'noAgent'
          ? t('new.noAgent', { agent: agentName(plan.agent) })
          : offline
            ? t('talk.offline')
            : undefined

  const go = (session: SessionRef) => {
    router.back()
    openSession(session)
  }
  const start = () => {
    if (busy || offline || !gate.tap()) return
    if (plan.kind === 'continue') {
      // If there is unsent text, keep it and append. The user presses send after reading the chat.
      const key = talkDraft(plan.session)
      drafts.set(key, [drafts.get(key), text.trim()].filter(Boolean).join('\n\n'))
      setText('')
      return go(plan.session)
    }
    if (plan.kind !== 'create' && plan.kind !== 'assistant') return
    setBusy(true)
    setProblem(undefined)
    const said = text.trim()
    // Hand over the files first. If that fails, do not start the chat.
    files
      .upload()
      .then((ids) =>
        plan.kind === 'assistant'
          ? live.startAssistant(plan.hostId, said, ids)
          : live.create({
              hostId: plan.hostId,
              worktreeId: plan.worktreeId,
              agent: plan.agent,
              text: said,
              ...(plan.memberId ? { memberId: plan.memberId } : {}),
              ...settings,
              ...(ids.length ? { files: ids } : {}),
            }),
      )
      .then(
        (session) => {
          setText('')
          files.clear()
          go(session)
        },
        (e: unknown) =>
          setProblem(
            e instanceof UploadFailed
              ? e.message
              : whyFailed(e, t('new.unknown'), (detail) => t('new.failed', { detail })),
          ),
      )
      .finally(() => setBusy(false))
  }

  const whoText =
    member?.name ??
    (who?.kind === 'agent'
      ? t('new.noBot', { agent: agentName(who.agent) })
      : who?.kind === 'assistant'
        ? assistantName(lists)
        : t('new.pick'))
  return (
    <Screen sheet linked title={t('new.title')}>
      <View style={{ gap: SIZES['space.4'] }}>
        <Field
          label={t('new.text')}
          placeholder={t('new.placeholder')}
          multiline
          autoFocus={!text}
          value={text}
          editable={!busy}
          onChangeText={setText}
          {...suggest.input}
        />
        {suggest.list}
        <View style={{ gap: SIZES['space.2'] }}>
          <PickedList files={files} disabled={busy} />
          <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
            <Button
              label={t('attach.photos')}
              accessibilityLabel={t('new.addPhotos')}
              disabled={files.busy || busy}
              onPress={files.addPhotos}
            />
            <Button
              label={t('attach.files')}
              accessibilityLabel={t('new.addFiles')}
              disabled={files.busy || busy}
              onPress={files.addFiles}
            />
          </View>
        </View>
        <Picker label={t('new.who')} value={whoText} chosen={!!who}>
          {(close) => (
            <>
              {assistantHost(lists) !== undefined && (
                <Choice
                  label={assistantName(lists)}
                  help={t('new.assistantHelp')}
                  on={who?.kind === 'assistant'}
                  onPress={() => {
                    setWho({ kind: 'assistant' })
                    close()
                  }}
                />
              )}
              {members.map((m) => (
                <Choice
                  key={m.id}
                  label={m.name}
                  help={[m.role, agentName(m.engine)].filter(Boolean).join(' · ')}
                  on={member?.id === m.id}
                  onPress={() => {
                    setWho({ kind: 'member', id: m.id })
                    setFresh(false)
                    if (!where) setWhere(homeOf(lists, m.id))
                    close()
                  }}
                />
              ))}
              {agentsAt(lists, where?.hostId).map((agent) => (
                <Choice
                  key={agent}
                  label={t('new.noBot', { agent: agentName(agent) })}
                  on={who?.kind === 'agent' && who.agent === agent}
                  onPress={() => {
                    setWho({ kind: 'agent', agent })
                    close()
                  }}
                />
              ))}
            </>
          )}
        </Picker>
        {member && open && (
          <View style={{ gap: SIZES['space.2'] }}>
            <Text kind="support" color="muted">
              {t('new.busy', { name: member.name })}
            </Text>
            <Card>
              <Choice label={t('new.continue')} on={!fresh} onPress={() => setFresh(false)} />
              <Choice label={t('new.fresh')} on={fresh} onPress={() => setFresh(true)} />
            </Card>
          </View>
        )}
        {who?.kind !== 'assistant' && !(open && !fresh) && (
          <Picker
            label={t('new.where')}
            value={place ? [place.host, place.repo, place.name].join(' · ') : t('new.pick')}
            chosen={!!place}
          >
            {(close) =>
              all.length ? (
                all.map((p) => (
                  <Choice
                    key={`${p.hostId}/${p.worktreeId}`}
                    label={p.name}
                    help={`${p.host} · ${p.repo}`}
                    on={p === place}
                    onPress={() => {
                      setWhere({ hostId: p.hostId, worktreeId: p.worktreeId })
                      close()
                    }}
                  />
                ))
              ) : (
                <Text color="muted" style={{ padding: SIZES['space.4'] }}>
                  {t('new.noPlace')}
                </Text>
              )
            }
          </Picker>
        )}
        {target && loaded?.key === key && !options && (
          <Text kind="support" color="muted">
            {t('new.optionsFailed')}
          </Text>
        )}
        {options && options.models.length > 0 && (
          <Picker label={t('options.model')} value={model?.label ?? t('new.auto')} chosen={!!model}>
            {(close) =>
              options.models.map((m) => (
                <Choice
                  key={m.id}
                  label={m.label}
                  {...(m.isDefault ? { help: t('options.default') } : {})}
                  on={m.id === model?.id}
                  onPress={() => {
                    // Each model offers different reasoning efforts, so clear this too.
                    setPicked({
                      key,
                      model: m.id,
                      ...(picks.permissionMode ? { permissionMode: picks.permissionMode } : {}),
                    })
                    close()
                  }}
                />
              ))
            }
          </Picker>
        )}
        {efforts.length > 0 && (
          <Picker
            label={t('options.effort')}
            value={efforts.find((e) => e.value === effort)?.label ?? t('new.auto')}
            chosen={!!effort}
          >
            {(close) =>
              efforts.map((e) => (
                <Choice
                  key={e.value}
                  label={e.label}
                  on={e.value === effort}
                  onPress={() => {
                    pick({ ...(model ? { model: model.id } : {}), effort: e.value })
                    close()
                  }}
                />
              ))
            }
          </Picker>
        )}
        {options && options.permissionModes.length > 0 && (
          <Picker
            label={t('options.permission')}
            value={settings.permissionMode ? t(`perm.${settings.permissionMode}`) : t('new.ownMode')}
            chosen
          >
            {(close) => (
              <>
                <Choice
                  label={t('new.ownMode')}
                  on={!settings.permissionMode}
                  onPress={() => {
                    const { permissionMode: _mode, ...rest } = picks
                    setPicked({ ...rest, key })
                    setConfirming(false)
                    close()
                  }}
                />
                {options.permissionModes.map((m) => (
                  <Choice
                    key={m}
                    label={t(`perm.${m}`)}
                    help={t(`perm.${m}.body`)}
                    on={m === settings.permissionMode}
                    onPress={() => {
                      // It will edit and run without asking, so confirm once more.
                      if (m === 'full-access' && m !== settings.permissionMode) return setConfirming(true)
                      setConfirming(false)
                      pick({ permissionMode: m })
                      close()
                    }}
                  />
                ))}
                {confirming && (
                  <View style={{ padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
                    <Text kind="row-title" color="strong" accessibilityRole="header">
                      {t('new.fullAccess')}
                    </Text>
                    <Text kind="support" color="need">
                      {t('perm.confirmBody')}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
                      <View style={{ flex: 1 }}>
                        <Button label={t('perm.cancel')} onPress={() => setConfirming(false)} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Button
                          kind="danger"
                          label={t('perm.allow')}
                          onPress={() => {
                            setConfirming(false)
                            pick({ permissionMode: 'full-access' })
                            close()
                          }}
                        />
                      </View>
                    </View>
                  </View>
                )}
              </>
            )}
          </Picker>
        )}
        {problem && (
          <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {problem}
          </Text>
        )}
        <Button
          kind="primary"
          label={busy ? t('new.starting') : t(plan.kind === 'continue' ? 'new.continue' : 'new.start')}
          busy={busy}
          disabled={!!why}
          onPress={start}
        />
        {why && (
          <Text kind="support" color="muted">
            {why}
          </Text>
        )}
      </View>
    </Screen>
  )
}

/** A row showing the chosen value. Tapping it expands the list below. */
function Picker({
  label,
  value,
  chosen,
  children,
}: {
  label: string
  value: string
  chosen: boolean
  children(close: () => void): ReactNode
}) {
  const colors = useColors()
  const [open, setOpen] = useState(false)
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      <Text kind="section">{label}</Text>
      <Card>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${value}`}
          accessibilityState={{ expanded: open }}
          onPress={() => {
            // Keep the options from being covered by the keyboard.
            Keyboard.dismiss()
            setOpen(!open)
          }}
          style={({ pressed }) => ({
            minHeight: SIZES['size.touch'],
            flexDirection: 'row',
            alignItems: 'center',
            gap: SIZES['space.3'],
            paddingHorizontal: SIZES['space.4'],
            paddingVertical: SIZES['space.3'],
            backgroundColor: pressed ? colors.control : undefined,
          })}
        >
          <Text color={chosen ? 'strong' : 'muted'} style={{ flex: 1 }}>
            {value}
          </Text>
          <Text color="muted" allowFontScaling={false}>
            {open ? '▴' : '▾'}
          </Text>
        </Pressable>
        {open && children(() => setOpen(false))}
      </Card>
    </View>
  )
}

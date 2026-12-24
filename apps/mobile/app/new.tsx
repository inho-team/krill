import { router, useLocalSearchParams } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Keyboard, Pressable, View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { agentsAt, assistantHost, openChat, places, planOf, type Who } from '../src/state/delegate'
import { drafts, useDraft } from '../src/state/device-drafts'
import { gate } from '../src/state/press'
import { homeOf, type SessionRef, type SpaceRef } from '../src/state/views'
import { talkDraft, whyFailed } from '../src/ui/composer'
import { Field, Mark } from '../src/ui/field'
import { Button, Card, openSession, Screen } from '../src/ui/parts'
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

/** 새 일을 맡긴다. 무엇을, 누구에게, 어디에서를 한 화면에서 고른다. */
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
  const members = lists.teams?.members ?? []
  const member = who?.kind === 'member' ? members.find((m) => m.id === who.id) : undefined
  const open = openChat(lists, member)
  const plan = planOf(lists, { text, who, where, fresh })
  const all = places(lists)
  const place = all.find((p) => p.hostId === where?.hostId && p.worktreeId === where.worktreeId)
  const why =
    plan.kind === 'missing'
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
      // 쓰던 글이 있으면 지우지 않고 뒤에 붙인다. 보내기는 대화를 보고 누른다.
      const key = talkDraft(plan.session)
      drafts.set(key, [drafts.get(key), text.trim()].filter(Boolean).join('\n\n'))
      setText('')
      return go(plan.session)
    }
    if (plan.kind !== 'create' && plan.kind !== 'assistant') return
    setBusy(true)
    setProblem(undefined)
    const { kind: _kind, ...to } = plan
    const made =
      plan.kind === 'assistant'
        ? live.startAssistant(plan.hostId, text.trim())
        : live.create({ ...(to as Omit<typeof plan, 'kind'>), text: text.trim() })
    made
      .then(
        (session) => {
          setText('')
          go(session)
        },
        (e: unknown) => setProblem(whyFailed(e, t('new.unknown'), (detail) => t('new.failed', { detail }))),
      )
      .finally(() => setBusy(false))
  }

  const whoText =
    member?.name ??
    (who?.kind === 'agent'
      ? t('new.noBot', { agent: agentName(who.agent) })
      : who?.kind === 'assistant'
        ? t('new.assistant')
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
        />
        <Picker label={t('new.who')} value={whoText} chosen={!!who}>
          {(close) => (
            <>
              {assistantHost(lists) !== undefined && (
                <Choice
                  label={t('new.assistant')}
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

/** 고른 값을 보이는 줄. 누르면 아래로 목록이 펼쳐진다. */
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
            // 고를 것이 자판에 가려지지 않게 한다.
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

function Choice({ label, help, on, onPress }: { label: string; help?: string; on: boolean; onPress(): void }) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: SIZES['space.3'],
        paddingHorizontal: SIZES['space.4'],
        paddingVertical: SIZES['space.2'],
        borderTopWidth: 1,
        borderTopColor: colors.lineSubtle,
        backgroundColor: pressed ? colors.control : undefined,
      })}
    >
      <Mark on={on} />
      <View style={{ flex: 1 }}>
        <Text color="strong">{label}</Text>
        {!!help && (
          <Text kind="support" color="muted">
            {help}
          </Text>
        )}
      </View>
    </Pressable>
  )
}

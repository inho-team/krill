import { exceptAssistant, memberLabel } from '@pitter/protocol'
import { router } from 'expo-router'
import { View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { assistantBot } from '../src/state/views'
import { TEAM_CSS } from '../src/ui/bot-forms'
import { assistantName } from '../src/ui/names'
import { Button, Card, Face, Note, Row, Screen, SectionTitle, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'

const AGENTS: Record<string, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' }

function Dot({ color }: { color: string }) {
  return <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color }} />
}

/** Bot과 팀의 목록. 눌러서 고치고 새로 만든다. */
export default function Bots() {
  const { lists } = useConnection()
  const teams = lists.teams
  if (!teams)
    return (
      <Screen back linked title={t('bot.manage')}>
        <Waiting />
      </Screen>
    )
  const { bot } = assistantBot(lists)
  const members = exceptAssistant(teams.members)
  return (
    <Screen back linked title={t('bot.manage')}>
      {bot && (
        <>
          <SectionTitle>{t('bots.assistant')}</SectionTitle>
          <Card>
            <Row
              first
              label={`${assistantName(lists)}, ${AGENTS[bot.engine] ?? bot.engine}`}
              onPress={() => router.push({ pathname: '/bot/[id]', params: { id: bot.id } })}
            >
              <Dot color={bot.color} />
              <View style={{ flex: 1 }}>
                <Text color="strong">{assistantName(lists)}</Text>
                <Text kind="support" color="muted">
                  {[AGENTS[bot.engine] ?? bot.engine, bot.model].filter(Boolean).join(' · ')}
                </Text>
              </View>
            </Row>
          </Card>
        </>
      )}
      <SectionTitle>{t('bot.list')}</SectionTitle>
      {members.length ? (
        <Card>
          {members.map((m, i) => (
            <Row
              key={m.id}
              first={i === 0}
              label={[m.name, m.role, AGENTS[m.engine] ?? m.engine].filter(Boolean).join(', ')}
              onPress={() => router.push({ pathname: '/bot/[id]', params: { id: m.id } })}
            >
              <Face name={m.name} iconId={m.iconId} color={m.color} size={32} />
              <View style={{ flex: 1 }}>
                <Text color="strong">{memberLabel(m)}</Text>
                <Text kind="support" color="muted">
                  {AGENTS[m.engine] ?? m.engine}
                </Text>
              </View>
            </Row>
          ))}
        </Card>
      ) : (
        <Note>{t('bot.none')}</Note>
      )}
      <View style={{ marginTop: SIZES['space.3'] }}>
        <Button label={t('bot.new')} onPress={() => router.push({ pathname: '/bot/[id]', params: { id: 'new' } })} />
      </View>

      <SectionTitle>{t('team.teams')}</SectionTitle>
      {teams.teams.length ? (
        <Card>
          {teams.teams.map((team, i) => (
            <Row
              key={team.id}
              first={i === 0}
              label={`${team.name}, ${t('team.count', { n: team.memberIds.length })}`}
              onPress={() => router.push({ pathname: '/team/[id]', params: { id: team.id } })}
            >
              <Dot color={TEAM_CSS[team.color]} />
              <View style={{ flex: 1 }}>
                <Text color="strong">{team.name}</Text>
                <Text kind="support" color="muted">
                  {t('team.count', { n: team.memberIds.length })}
                </Text>
              </View>
            </Row>
          ))}
        </Card>
      ) : (
        <Note>{t('team.none')}</Note>
      )}
      <View style={{ marginTop: SIZES['space.3'] }}>
        <Button label={t('team.new')} onPress={() => router.push({ pathname: '/team/[id]', params: { id: 'new' } })} />
      </View>
    </Screen>
  )
}

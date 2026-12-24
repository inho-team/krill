import { View } from 'react-native'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { ticketsView } from '../../src/state/views'
import { Button, Card, Note, openTicket, Row, Screen, SectionTitle, SettingsButton, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'

export default function Tickets() {
  const { lists } = useConnection()
  const groups = ticketsView(lists)
  return (
    <Screen title={t('tab.tickets')} linked={!!lists.tickets} action={<SettingsButton />}>
      {!lists.tickets ? (
        <Waiting />
      ) : (
        <>
          <Button label={t('ticket.new')} onPress={() => openTicket('new')} />
          {groups.length === 0 && <Note>{t('tickets.empty')}</Note>}
          {groups.map((g) => (
            <View key={g.status}>
              <SectionTitle>{`${t(`tickets.${g.status}`)} ${g.rows.length}`}</SectionTitle>
              <Card>
                {g.rows.map((r, i) => (
                  <Row key={r.id} first={i === 0} onPress={() => openTicket(r.id)}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text color="strong">{r.title}</Text>
                      <Text kind="location" color="muted">
                        {`${r.key} · ${r.assignee ?? t('tickets.unassigned')}`}
                      </Text>
                    </View>
                  </Row>
                ))}
              </Card>
            </View>
          ))}
        </>
      )}
    </Screen>
  )
}

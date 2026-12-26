import type { Connection } from '@pitter/protocol'
import { router, useFocusEffect } from 'expo-router'
import { useCallback } from 'react'
import { View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { addressOf, connectionGroups, type ConnectionRow } from '../src/state/connections'
import { openServer, ServerName } from '../src/ui/connection-parts'
import { Problem } from '../src/ui/knowledge-parts'
import {
  Button,
  Card,
  IconButton,
  Note,
  openTerminal,
  Row,
  Screen,
  SectionTitle,
  StatusLabel,
  Waiting,
} from '../src/ui/parts'
import { Text, useColors } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useConnections } from '../src/ui/use-connections'
import { openServerFiles } from '../src/ui/use-server-files'

const edit = (id?: string) => router.push({ pathname: '/connection', params: id ? { id } : {} })

/** The list of saved servers. Tapping one opens its open terminal, or connects if there is none. */
export default function ConnectionList() {
  const connected = useConnection().phase.kind === 'connected'
  const { data, problem, reload } = useConnections()
  // After the admin lock is opened and we come back, the hidden production terminals show.
  useFocusEffect(useCallback(() => reload(), [reload]))
  const add = <Button kind="primary" label={t('ssh.new')} disabled={!connected} onPress={() => edit()} />
  const head = { back: true, linked: true, title: t('ssh.title') }
  if (!data)
    return (
      <Screen {...head}>
        {problem ? (
          <Note action={<Button label={t('knowledge.reload')} disabled={!connected} onPress={reload} />}>
            {problem}
          </Note>
        ) : (
          <Waiting />
        )}
      </Screen>
    )
  const groups = connectionGroups(data)
  return (
    <Screen {...head}>
      <View style={{ paddingTop: SIZES['space.2'] }}>
        <Problem>{problem}</Problem>
        {groups.length === 0 ? (
          <Note title={t('ssh.empty')} action={add}>
            {t('ssh.emptyHint')}
          </Note>
        ) : (
          <>
            {groups.map(({ group, rows }) => (
              <View key={group}>
                {/* Without groups, show no headings either. */}
                {(group !== '' || groups.length > 1) && <SectionTitle>{group || t('ssh.noGroup')}</SectionTitle>}
                <Card>
                  {rows.map((row, i) => (
                    <Server key={row.connection.id} row={row} first={i === 0} />
                  ))}
                </Card>
              </View>
            ))}
            <View style={{ paddingTop: SIZES['space.4'] }}>{add}</View>
          </>
        )}
      </View>
    </Screen>
  )
}

function Server({ row: { connection: c, terminals }, first }: { row: ConnectionRow; first: boolean }) {
  const colors = useColors()
  const last = terminals[terminals.length - 1]
  const open = () => (last ? openTerminal(last.hostId, last.terminalId) : openServer(c.id))
  return (
    <View style={{ borderTopWidth: first ? 0 : 1, borderTopColor: colors.lineSubtle }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Row first label={spoken(c, terminals.length > 0)} onPress={open}>
            <View style={{ flex: 1, gap: 2 }}>
              <ServerName c={c} />
              <Text kind="location" color="muted" numberOfLines={1}>
                {addressOf(c)}
              </Text>
              {last && <StatusLabel status="done" text={t('ssh.state.open')} />}
            </View>
          </Row>
        </View>
        <IconButton name="settings" label={t('ssh.more', { name: c.name })} onPress={() => edit(c.id)} />
      </View>
      {terminals.length > 1 &&
        terminals.map((x, i) => (
          <Row
            key={x.terminalId}
            label={`${c.name}, ${t('ssh.shell', { n: i + 1 })}`}
            onPress={() => openTerminal(x.hostId, x.terminalId)}
          >
            <Text style={{ flex: 1, paddingLeft: SIZES['space.4'] }}>{t('ssh.shell', { n: i + 1 })}</Text>
          </Row>
        ))}
      <Row label={`${c.name}, ${t('rf.open')}`} onPress={() => void openServerFiles(c.id)}>
        <Text color="accentText" style={{ flex: 1, paddingLeft: SIZES['space.4'] }}>
          {t('rf.open')}
        </Text>
      </Row>
      {last && (
        <Row label={`${c.name}, ${t('ssh.newTerminal')}`} onPress={() => openServer(c.id, { fresh: true })}>
          <Text color="accentText" style={{ flex: 1, paddingLeft: SIZES['space.4'] }}>
            {t('ssh.newTerminal')}
          </Text>
        </Row>
      )}
    </View>
  )
}

const spoken = (c: Connection, open: boolean) =>
  [c.name, c.production ? t('ssh.production') : '', addressOf(c), open ? t('ssh.state.open') : '']
    .filter(Boolean)
    .join(', ')

import type { Transfer } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { RequestFailed } from '../../src/connection/api'
import { useConnection } from '../../src/connection/provider'
import type { RemoteFiles } from '../../src/connection/remote-files'
import { t } from '../../src/i18n'
import { unlock } from '../../src/state/admin'
import { ACT_TEXT, nextAct, ratioOf, transferText } from '../../src/state/server-files'
import { Icon } from '../../src/ui/icons'
import { PinForm, Problem } from '../../src/ui/knowledge-parts'
import { Button, Card, Note, Screen, Waiting } from '../../src/ui/parts'
import { Text, useColors } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { Progress } from '../../src/ui/uploads'
import { useServerSubtitle } from '../../src/ui/use-connections'
import { useReading } from '../../src/ui/use-reading'
import { fileFailure, openForFiles, useRemoteFiles } from '../../src/ui/use-server-files'
import { useWork } from '../../src/ui/use-work'

/** Files being transferred between this server and the computer. File names on the computer are visible, so it opens only with the admin lock open. */
export default function Transfers() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [open, setOpen] = useState(() => unlock.token() !== undefined)
  const subtitle = useServerSubtitle(id)
  return (
    <Screen back linked title={t('rf.transfers')} subtitle={subtitle}>
      {open ? (
        <List id={id} onLocked={() => setOpen(false)} />
      ) : (
        <PinForm onOpen={() => setOpen(true)} onCancel={() => router.back()} />
      )}
    </Screen>
  )
}

function List({ id, onLocked }: { id: string; onLocked(): void }) {
  const files = useRemoteFiles()
  const say = (e: unknown) => {
    if (e instanceof RequestFailed && e.code === 'locked') {
      unlock.clear()
      onLocked()
    }
    return fileFailure(e)
  }
  const { data, problem, reload } = useReading<RemoteFiles, Transfer[]>(
    'all',
    files,
    (f) => f.transfers(),
    'transfers.changed',
    say,
  )
  const act = useWork(say)
  const [leftover, setLeftover] = useState('')
  if (!data || !files)
    return problem ? <Note action={<Button label={t('rf.again')} onPress={reload} />}>{problem}</Note> : <Waiting />
  const mine = data.filter((x) => x.connectionId === id)
  const ended = mine.filter((x) => x.state === 'done')
  const cancel = (list: Transfer[]) =>
    act.run(async () => {
      setLeftover('')
      for (const x of list) {
        const r = await files.cancelTransfer(x.id)
        if (r.leftover) setLeftover(t('rf.leftover', { path: r.leftover }))
      }
      reload()
    })
  const move = (x: Transfer, how: NonNullable<ReturnType<typeof nextAct>>) =>
    act.run(async () => {
      // If the file connection is closed, open it first. It may need prompts answered.
      if (how !== 'pause' && (await openForFiles(id)) === undefined) return
      await files.actTransfer(x.id, how)
      reload()
    })
  return (
    <View style={{ gap: SIZES['space.3'], paddingTop: SIZES['space.2'] }}>
      <Text kind="support" color="muted">
        {t('rf.transfersHelp')}
      </Text>
      <Problem>{act.problem || leftover || problem}</Problem>
      {mine.length === 0 ? (
        <Note>{t('rf.noTransfers')}</Note>
      ) : (
        <Card>
          {mine.map((x, i) => (
            <Line key={x.id} x={x} first={i === 0} busy={act.busy} onMove={move} onCancel={() => cancel([x])} />
          ))}
        </Card>
      )}
      {ended.length > 1 && <Button label={t('rf.clearDone')} disabled={act.busy} onPress={() => cancel(ended)} />}
    </View>
  )
}

function Line(p: {
  x: Transfer
  first: boolean
  busy: boolean
  onMove(x: Transfer, how: NonNullable<ReturnType<typeof nextAct>>): void
  onCancel(): void
}) {
  const { x } = p
  const colors = useColors()
  const connected = useConnection().phase.kind === 'connected'
  const off = p.busy || !connected
  const name = x.items > 1 ? t('rf.andMore', { name: x.name, n: x.items - 1 }) : x.name
  const how = nextAct(x)
  const end = t(x.state === 'done' ? 'rf.clear' : 'rf.cancel')
  const named = (act: string) => t('rf.actNamed', { name, act })
  return (
    <View
      style={{
        padding: SIZES['space.4'],
        gap: SIZES['space.2'],
        borderTopWidth: p.first ? 0 : 1,
        borderTopColor: colors.lineSubtle,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.2'] }}>
        <Icon name="file" size={20} color={colors.muted} />
        <Text color="strong" style={{ flex: 1 }} numberOfLines={1} ellipsizeMode="middle">
          {name}
        </Text>
        <Text kind="caption" color="muted">
          {t(x.direction === 'up' ? 'rf.upload' : 'rf.download')}
        </Text>
      </View>
      <Progress label={name} ratio={ratioOf(x)} />
      <Text kind="support" color={x.failure ? 'need' : 'body'}>
        {transferText(t, x)}
      </Text>
      {/* Android cannot shorten two-line text in the middle and cuts the end instead. */}
      <Text kind="location" color="muted" numberOfLines={1} ellipsizeMode="middle">
        {t('rf.to', { path: x.to })}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
        {how && (
          <Button
            label={t(ACT_TEXT[how])}
            accessibilityLabel={named(t(ACT_TEXT[how]))}
            disabled={off}
            onPress={() => p.onMove(x, how)}
          />
        )}
        <Button label={end} accessibilityLabel={named(end)} disabled={off} onPress={p.onCancel} />
      </View>
    </View>
  )
}

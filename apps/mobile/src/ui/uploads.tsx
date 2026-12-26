import { File } from 'expo-file-system'
import { useSyncExternalStore, type ReactNode } from 'react'
import { View } from 'react-native'
import { failureIn } from '../connection/api'
import type { RemoteFiles } from '../connection/remote-files'
import { t } from '../i18n'
import { formatSize } from '../state/files'
import { folderName, folderOf } from '../state/server-files'
import { uploads, type Send, type Upload } from '../state/uploads'
import { Button, Card } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

/** Streams the file as is. It is not loaded into memory. */
export const sendWith =
  (files: RemoteFiles): Send =>
  async (u, sent, signal) => {
    const { uri, headers } = files.content(u.connectionId, u.to, u.overwrite)
    const r = await new File(u.uri)
      .upload(uri, { httpMethod: 'PUT', headers, signal, onProgress: (p) => sent(p.bytesSent) })
      .catch(() => undefined)
    if (!r) return 'offline'
    if (r.status >= 200 && r.status < 300) return undefined
    if (r.status === 413) return 'proxy_limit'
    let body: unknown
    try {
      body = JSON.parse(r.body)
    } catch {
      return 'offline'
    }
    return (body as { code?: unknown } | null)?.code === 'locked' ? 'locked' : (failureIn(body) ?? 'failed')
  }

export function Progress({ label, ratio }: { label: string; ratio: number }) {
  const colors = useColors()
  const percent = Math.floor(ratio * 100)
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={{ height: 4, borderRadius: 2, backgroundColor: colors.control, overflow: 'hidden' }}
    >
      <View style={{ height: 4, width: `${percent}%`, backgroundColor: colors.accentText }} />
    </View>
  )
}

/** Files being uploaded from this phone to this server. Finished ones are gathered on one line so they do not cover the list. again uploads again after checking the connection. */
export function PhoneUploads({ id, again }: { id: string; again(u: Upload): void }) {
  const all = useSyncExternalStore(uploads.subscribe, () => uploads.list)
  const mine = all.filter((u) => u.connectionId === id)
  const done = mine.filter((u) => u.state === 'done')
  const rest = mine.filter((u) => u.state !== 'done')
  if (!mine.length) return null
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      {rest.length > 0 && (
        <Text kind="section" accessibilityRole="header">
          {t('rf.phone')}
        </Text>
      )}
      <Card>
        {rest.map((u, i) => (
          <Line key={u.key} u={u} first={i === 0} again={() => again(u)} />
        ))}
        {done.length > 0 && (
          <Side
            first={rest.length === 0}
            actions={<Button label={t('rf.clear')} onPress={() => done.forEach((u) => uploads.drop(u.key))} />}
          >
            <Text color="strong" accessibilityLiveRegion="polite">
              {done.length === 1 ? t('rf.phoneOne', { name: done[0]!.name }) : t('rf.phoneMany', { n: done.length })}
            </Text>
          </Side>
        )}
      </Card>
      {rest.some((u) => u.state !== 'failed') && (
        <Text kind="support" color="muted">
          {t('rf.phoneHint')}
        </Text>
      )}
    </View>
  )
}

function Side({ first, children, actions }: { first: boolean; children: ReactNode; actions: ReactNode }) {
  const colors = useColors()
  return (
    <View
      style={{
        padding: SIZES['space.3'],
        gap: SIZES['space.3'],
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.lineSubtle,
      }}
    >
      <View style={{ flex: 1, minWidth: 160, gap: SIZES['space.1'] }}>{children}</View>
      <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>{actions}</View>
    </View>
  )
}

function Line({ u, first, again }: { u: Upload; first: boolean; again(): void }) {
  const ratio = u.size ? Math.min(1, u.sent / u.size) : 0
  const failed = u.state === 'failed'
  const about = u.failure
    ? t(`rf.fail.${u.failure}`)
    : u.state === 'running'
      ? t('rf.phoneRunning', { percent: Math.floor(ratio * 100) })
      : t('rf.state.waiting')
  const name = { name: u.name }
  return (
    <Side
      first={first}
      actions={
        <>
          {failed && <Button label={t('rf.again')} accessibilityLabel={t('rf.phoneAgain', name)} onPress={again} />}
          <Button
            label={t(failed ? 'rf.clear' : 'settings.cancel')}
            accessibilityLabel={t(failed ? 'rf.phoneClear' : 'rf.phoneDrop', name)}
            onPress={() => uploads.drop(u.key)}
          />
        </>
      }
    >
      <Text color="strong" numberOfLines={1} ellipsizeMode="middle">
        {u.name}
      </Text>
      {u.state === 'running' && <Progress label={u.name} ratio={ratio} />}
      <Text
        kind="support"
        color={failed ? 'need' : 'muted'}
        {...(failed ? { accessibilityRole: 'alert' as const } : {})}
      >
        {[about, u.size === undefined ? '' : formatSize(u.size), folderName(folderOf(u.to))]
          .filter(Boolean)
          .join(' · ')}
      </Text>
    </Side>
  )
}

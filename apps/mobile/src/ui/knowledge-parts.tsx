import type { UnlockStatus } from '@pitter/protocol'
import { router } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { admin, RequestFailed } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { isPin, lockView, unlock } from '../state/admin'
import { spotParams } from '../state/knowledge'
import { Field } from './field'
import { Button, Card } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'
import type { Act } from './use-work'

/** A problem to be read out right away. */
export function Problem({ children }: { children: string | undefined }) {
  if (!children) return null
  return (
    <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
      {children}
    </Text>
  )
}

export const openTopic = (topic: string) => router.push({ pathname: '/knowledge/[topic]', params: { topic } })

/** The original text of a source. Given a spot, it starts at that paragraph. Without quoted, the spot came from a search. */
export const openSource = (
  topic: string,
  id: string,
  spot?: { start: number; end: number; page?: number; row?: number },
  quoted = true,
) => router.push({ pathname: '/source/[id]', params: { id, topic, ...(spot ? spotParams(spot, quoted) : {}) } })

/** Confirmation for something that cannot be undone. Shows the name of the target. */
export function ConfirmDelete({
  title,
  name,
  note,
  busy,
  onDelete,
  onCancel,
}: {
  title: string
  name: string
  note: string
  busy: boolean
  onDelete(): void
  onCancel(): void
}) {
  return (
    <Card style={{ padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
      <Text kind="row-title" color="strong" accessibilityRole="header">
        {title}
      </Text>
      <Text color="strong">{name}</Text>
      <Text kind="support" color="need">
        {note}
      </Text>
      <Button kind="danger" label={t('knowledge.delete')} busy={busy} onPress={onDelete} />
      <Button label={t('settings.cancel')} disabled={busy} onPress={onCancel} />
    </Card>
  )
}

/** A field for opening the admin lock with the PIN. Shown only when something is waiting, which then continues once unlocked. */
export function UnlockCard({ act }: { act: Act }) {
  return act.locked ? <PinForm onOpen={act.unlocked} onCancel={act.giveUp} /> : null
}

/** A card that takes the admin PIN and opens the lock. */
export function PinForm({ onOpen, onCancel }: { onOpen(): void; onCancel(): void }) {
  const { session, phase } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? admin(fetch, c) : undefined), [c])
  const connected = phase.kind === 'connected'
  const [status, setStatus] = useState<UnlockStatus>()
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  /** Reads the remaining tries again after each wrong one. */
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!api || !connected) return
    let on = true
    api.status().then(
      (s) => on && setStatus(s),
      (e: unknown) => {
        if (!(e instanceof RequestFailed)) throw e
        if (on) setProblem(t('admin.unlockFailed'))
      },
    )
    return () => void (on = false)
  }, [api, connected, tries])

  const open = async () => {
    if (!api || busy || !isPin(pin)) return
    setBusy(true)
    setProblem('')
    try {
      unlock.put(await api.unlock(pin))
      return onOpen()
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      setPin('')
      if (e.code === 'pin_wrong') setProblem(t('admin.pinWrong'))
      else if (e.code !== 'pin_locked' && e.code !== 'pin_not_set') setProblem(t('admin.unlockFailed'))
      setTries((n) => n + 1)
    } finally {
      setBusy(false)
    }
  }
  const view = status && lockView(status)
  return (
    <Card style={{ padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
      <Text kind="row-title" color="strong" accessibilityRole="header">
        {t(view === 'noPin' ? 'admin.noPin' : view === 'pinLocked' ? 'admin.pinLocked' : 'knowledge.unlock')}
      </Text>
      <Text kind="support" color="muted">
        {t(
          view === 'noPin' ? 'admin.noPinBody' : view === 'pinLocked' ? 'admin.pinLockedBody' : 'knowledge.unlock.help',
        )}
      </Text>
      {(!view || view === 'ask') && (
        <>
          <Field
            label={t('admin.pin')}
            autoFocus
            secureTextEntry
            keyboardType="number-pad"
            maxLength={12}
            textContentType="oneTimeCode"
            value={pin}
            editable={!busy}
            onChangeText={(v) => setPin(v.replace(/\D/g, ''))}
            onSubmitEditing={() => void open()}
          />
          <Problem>{problem}</Problem>
          {!!status && status.triesLeft < 5 && (
            <Text kind="support" color="need">
              {t('admin.triesLeft', { n: status.triesLeft })}
            </Text>
          )}
          <Button
            kind="primary"
            label={t(busy ? 'admin.unlocking' : 'admin.unlock')}
            busy={busy}
            disabled={!isPin(pin) || !connected}
            onPress={() => void open()}
          />
        </>
      )}
      <Button label={t('settings.cancel')} disabled={busy} onPress={onCancel} />
    </Card>
  )
}

/** Notice for topics that are not sent to AI, and its limits. */
export function AiOffNote() {
  return (
    <View style={{ gap: SIZES['space.1'] }}>
      <Text kind="support" color="need">
        {t('knowledge.ai.offHint')}
      </Text>
      <Text kind="support" color="muted">
        {t('knowledge.ai.limit')}
      </Text>
    </View>
  )
}

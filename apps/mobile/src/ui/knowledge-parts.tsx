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

/** 바로 읽어 줄 문제. */
export function Problem({ children }: { children: string | undefined }) {
  if (!children) return null
  return (
    <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
      {children}
    </Text>
  )
}

export const openTopic = (topic: string) => router.push({ pathname: '/knowledge/[topic]', params: { topic } })

/** 자료의 원문. 자리를 주면 그 문단부터 보인다. quoted가 아니면 찾기에서 온 자리다. */
export const openSource = (
  topic: string,
  id: string,
  spot?: { start: number; end: number; page?: number; row?: number },
  quoted = true,
) => router.push({ pathname: '/source/[id]', params: { id, topic, ...(spot ? spotParams(spot, quoted) : {}) } })

/** 되돌릴 수 없는 일의 확인. 대상의 이름을 보인다. */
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

/** 관리 잠금을 PIN으로 푸는 칸. 기다리는 일이 있을 때만 보이고, 풀리면 그 일을 이어서 한다. */
export function UnlockCard({ act }: { act: Act }) {
  return act.locked ? <PinForm onOpen={act.unlocked} onCancel={act.giveUp} /> : null
}

/** 관리 PIN을 받아 잠금을 푸는 카드. */
export function PinForm({ onOpen, onCancel }: { onOpen(): void; onCancel(): void }) {
  const { session, phase } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? admin(fetch, c) : undefined), [c])
  const connected = phase.kind === 'connected'
  const [status, setStatus] = useState<UnlockStatus>()
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  /** 틀릴 때마다 남은 횟수를 다시 읽는다. */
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

/** AI에 보내지 않는 주제의 안내와 그 한계. */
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

import { PermissionMode } from '@pitter/protocol'
import { useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useRef, useState } from 'react'
import { View } from 'react-native'
import { useConnection } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import type { TalkOptions } from '../../../src/state/live'
import { modelNow } from '../../../src/state/talk'
import { findSession, whoIs } from '../../../src/state/views'
import { whyFailed } from '../../../src/ui/composer'
import { Choice } from '../../../src/ui/field'
import { Button, Card, Note, Screen, SectionTitle, Waiting } from '../../../src/ui/parts'
import { Text } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'

type Key = 'model' | 'effort' | 'permissionMode'

/** This chat's model, reasoning effort and permissions. Only values the computer accepted show as chosen. */
export default function Options() {
  const { host, id } = useLocalSearchParams<{ host: string; id: string }>()
  const { lists, live, phase } = useConnection()
  const agent = findSession(lists, { hostId: host, sessionId: id })?.agent
  const who = whoIs(lists, { hostId: host, sessionId: id })
  const connected = phase.kind === 'connected'
  const [options, setOptions] = useState<TalkOptions>()
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState<Key>()
  const [confirming, setConfirming] = useState(false)
  const turn = useRef(0)

  const read = useCallback(async () => {
    if (!connected) return
    const mine = ++turn.current
    try {
      const next = await live.options({ hostId: host, sessionId: id }, agent)
      // Drop old replies that arrive late.
      if (mine === turn.current) setOptions(next)
    } catch (e) {
      if (mine === turn.current)
        setProblem(
          whyFailed(e, t('options.readFailed', { detail: '' }).trim(), (detail) => t('options.readFailed', { detail })),
        )
    }
  }, [live, host, id, agent, connected])
  // On reconnect, read changes and it is read again.
  useFocusEffect(
    useCallback(() => {
      void read()
    }, [read]),
  )

  const pick = async (key: Key, value: string) => {
    if (busy) return
    setBusy(key)
    setProblem(undefined)
    setConfirming(false)
    try {
      await live.setOption({ hostId: host, sessionId: id }, key, value)
    } catch (e) {
      setProblem(whyFailed(e, t('options.unknown'), (detail) => t('options.failed', { detail })))
    }
    // Changing the model also changes the reasoning efforts available. Read the current values again even on failure.
    await read()
    setBusy(undefined)
  }

  const head = { sheet: true, linked: true, title: t('options.title'), subtitle: who.name }
  if (!options)
    return (
      <Screen {...head}>
        {problem ? (
          <Note action={<Button label={t('options.retry')} disabled={!connected} onPress={() => void read()} />}>
            {problem}
          </Note>
        ) : (
          <Waiting />
        )}
      </Screen>
    )

  const { models, current, permissionModes } = options
  const model = modelNow(models, current.model)
  const efforts = model?.efforts ?? []
  const effort = current.effort ?? model?.defaultEffort
  const mode = PermissionMode.safeParse(current.permissionMode).data
  const off = !connected || !!busy
  return (
    <Screen {...head}>
      <View style={{ gap: SIZES['space.2'] }}>
        {problem && (
          <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {problem}
          </Text>
        )}
        {!connected && (
          <Text kind="support" color="muted">
            {t('options.offline')}
          </Text>
        )}
      </View>

      <SectionTitle>{t('options.model')}</SectionTitle>
      {models.length ? (
        <Card accessibilityRole="radiogroup">
          {models.map((m, i) => (
            <Choice
              key={m.id}
              first={i === 0}
              label={m.label}
              {...(m.isDefault ? { help: t('options.default') } : {})}
              on={m.id === model?.id}
              disabled={off}
              onPress={() => m.id !== model?.id && void pick('model', m.id)}
            />
          ))}
        </Card>
      ) : (
        <Note>{t('options.noModels')}</Note>
      )}
      {!!models.length && !model && current.model && (
        <Text kind="support" color="muted" style={{ marginTop: SIZES['space.2'] }}>
          {t('options.otherModel', { model: current.model })}
        </Text>
      )}

      {!!efforts.length && (
        <>
          <SectionTitle>{t('options.effort')}</SectionTitle>
          <Card accessibilityRole="radiogroup">
            {efforts.map((e, i) => (
              <Choice
                key={e.value}
                first={i === 0}
                label={e.label}
                on={e.value === effort}
                disabled={off}
                onPress={() => e.value !== effort && void pick('effort', e.value)}
              />
            ))}
          </Card>
        </>
      )}

      <SectionTitle>{t('options.permission')}</SectionTitle>
      {permissionModes.length ? (
        <>
          {!mode && (
            <Text kind="support" color="muted" style={{ marginBottom: SIZES['space.2'] }}>
              {t('options.ownMode')}
            </Text>
          )}
          <Card accessibilityRole="radiogroup">
            {permissionModes.map((m, i) => (
              <Choice
                key={m}
                first={i === 0}
                label={t(`perm.${m}`)}
                help={t(`perm.${m}.body`)}
                on={m === mode}
                disabled={off}
                onPress={() => {
                  if (m === mode) return
                  // It will edit and run without asking, so confirm once more.
                  if (m === 'full-access') setConfirming(true)
                  else void pick('permissionMode', m)
                }}
              />
            ))}
          </Card>
          {confirming && (
            <Card style={{ marginTop: SIZES['space.3'], padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
              <Text kind="row-title" color="strong" accessibilityRole="header">
                {t('perm.confirm')}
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
                    disabled={off}
                    onPress={() => void pick('permissionMode', 'full-access')}
                  />
                </View>
              </View>
            </Card>
          )}
        </>
      ) : (
        <Note>{t('perm.none')}</Note>
      )}
    </Screen>
  )
}

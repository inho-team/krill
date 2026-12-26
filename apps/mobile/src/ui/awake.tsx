import type { AwakeSetting, AwakeState } from '@pitter/protocol'
import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { awake, RequestFailed } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { Choice, Mark } from './field'
import { Card, SectionTitle } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'

const MODES = ['on', 'agents', 'off'] as const

/** Keeps the connected computer awake. Only the value that computer accepted shows as chosen. If the server cannot do this, nothing is shown. */
export function AwakeCard() {
  const { session, phase } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? awake(fetch, c) : undefined), [c])
  const connected = phase.kind === 'connected'
  const [state, setState] = useState<AwakeState>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const turn = useRef(0)

  const read = useCallback(async () => {
    if (!api || !connected) return
    const mine = ++turn.current
    try {
      const now = await api.get()
      // Drop old replies that arrive late.
      if (mine === turn.current) setState(now)
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      if (mine === turn.current) setProblem(t('awake.readFailed'))
    }
  }, [api, connected])
  // On reconnect, read changes and it is read again.
  useFocusEffect(
    useCallback(() => {
      void read()
    }, [read]),
  )

  const change = async (next: AwakeSetting) => {
    if (!api || busy) return
    setBusy(true)
    setProblem('')
    ++turn.current
    try {
      setState(await api.set(next))
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      setProblem(t('awake.failed'))
      // We do not know whether it changed, so read and show the current value again.
      await read()
    } finally {
      setBusy(false)
    }
  }

  if (!state)
    return problem ? (
      <View>
        <SectionTitle>{t('awake.title')}</SectionTitle>
        <Text kind="support" color="need">
          {problem}
        </Text>
      </View>
    ) : null
  const off = busy || !connected
  return (
    <View>
      <SectionTitle>{t('awake.title')}</SectionTitle>
      <Card accessibilityRole="radiogroup">
        {MODES.map((mode, i) => (
          <Choice
            key={mode}
            first={i === 0}
            label={t(`awake.${mode}`)}
            help={t(`awake.${mode}.body`)}
            on={state.mode === mode}
            disabled={off}
            onPress={() => state.mode !== mode && void change({ mode, screen: state.screen })}
          />
        ))}
      </Card>
      <Card style={{ marginTop: SIZES['space.3'] }}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: state.screen, disabled: off || state.mode === 'off' }}
          disabled={off || state.mode === 'off'}
          onPress={() => void change({ mode: state.mode, screen: !state.screen })}
          style={{
            minHeight: SIZES['size.touch'],
            flexDirection: 'row',
            alignItems: 'center',
            gap: SIZES['space.3'],
            paddingHorizontal: SIZES['space.4'],
            paddingVertical: SIZES['space.2'],
            opacity: state.mode === 'off' ? 0.5 : 1,
          }}
        >
          <Mark on={state.screen} square />
          <Text color="strong" style={{ flex: 1 }}>
            {t('awake.screen')}
          </Text>
        </Pressable>
      </Card>
      <View style={{ gap: SIZES['space.1'], marginTop: SIZES['space.2'] }}>
        <Text kind="support" color="muted" accessibilityLiveRegion="polite">
          {t(state.active ? 'awake.now' : 'awake.notNow')}
        </Text>
        {problem !== '' && (
          <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {problem}
          </Text>
        )}
      </View>
    </View>
  )
}

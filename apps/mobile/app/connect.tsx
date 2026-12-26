import { CameraView, useCameraPermissions } from 'expo-camera'
import Constants from 'expo-constants'
import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import {
  AccessibilityInfo,
  Animated,
  AppState,
  BackHandler,
  Linking,
  Platform,
  ScrollView,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RequestFailed } from '../src/connection/api'
import { readPairLink, readTyped, type PairTarget } from '../src/connection/pair-link'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { Field } from '../src/ui/field'
import { Button, EDGE, Note, Screen } from '../src/ui/parts'
import { Text, useColors } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'

const GAP = SIZES['space.4']
/** Android는 이 종류여야 한글 자판을 쓰던 사람에게도 영문 자판을 연다. iOS는 칸에 맞는 영문 자판이 따로 있다. */
const LATIN = Platform.OS === 'android' ? 'visible-password' : undefined
const options = { allowHttp: __DEV__ }

function Step({ children }: { children: ReactNode }) {
  const [opacity] = useState(() => new Animated.Value(1))
  useEffect(() => {
    let active = true
    const stop = () => {
      active = false
      opacity.stopAnimation()
      opacity.setValue(1)
    }
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', stop)
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (!active || reduced) return
      opacity.setValue(0.7)
      Animated.timing(opacity, { toValue: 1, duration: 150, useNativeDriver: true }).start()
    })
    return () => {
      sub.remove()
      stop()
    }
  }, [opacity])
  return <Animated.View style={{ opacity, gap: GAP }}>{children}</Animated.View>
}

function Problem({ children }: { children?: string | undefined }) {
  if (!children) return null
  return (
    <Text kind="support" color="need" accessibilityLiveRegion="assertive" accessibilityRole="alert">
      {children}
    </Text>
  )
}

function Scanner({ onFound }: { onFound(target: PairTarget): void }) {
  const colors = useColors()
  const [permission, request, refresh] = useCameraPermissions()
  const [problem, setProblem] = useState<string>()
  // 카메라는 같은 코드를 잇달아 알려 준다. 처음 맞은 것만 쓴다.
  const done = useRef(false)
  const read = (text: string) => {
    if (done.current) return
    const target = readPairLink(text, options)
    if (typeof target === 'string') return setProblem(t(`pair.${target}`))
    done.current = true
    onFound(target)
  }
  const denied = permission?.status === 'denied'
  useEffect(() => {
    if (!denied) return
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh()
    })
    return () => sub.remove()
  }, [denied, refresh])
  return (
    <View style={{ gap: GAP }}>
      <Text>{t('pair.help')}</Text>
      {/* 폭을 먼저 줄여야 정사각형이 된다. 한 칸에 같이 쓰면 줄이기 전 폭으로 높이를 잡는다. */}
      <View style={{ width: '100%', maxWidth: 420, alignSelf: 'center' }}>
        <View
          style={{
            aspectRatio: 1,
            borderRadius: SIZES['radius.card'],
            overflow: 'hidden',
            backgroundColor: colors.card,
            borderWidth: 1,
            borderColor: colors.lineSubtle,
            justifyContent: 'center',
          }}
        >
          {permission?.granted ? (
            <CameraView
              style={{ flex: 1 }}
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={(e) => read(e.data)}
            />
          ) : (
            <View style={{ padding: GAP, gap: GAP }}>
              {denied ? (
                <>
                  <Text center color="muted">
                    {t('pair.cameraDenied')}
                  </Text>
                  <Button
                    label={t('pair.settings')}
                    onPress={() => void Linking.openSettings().catch(() => setProblem(t('pair.settingsFailed')))}
                  />
                </>
              ) : (
                <Button label={t('pair.allowCamera')} onPress={() => void request()} />
              )}
            </View>
          )}
        </View>
      </View>
      {problem ? (
        <Problem>{problem}</Problem>
      ) : (
        permission?.granted && (
          <Text kind="support" color="muted" center>
            {t('pair.aim')}
          </Text>
        )
      )}
    </View>
  )
}

type Draft = { host: string; code: string }

function Typed({
  draft,
  onChange,
  onFound,
  onScan,
}: {
  draft: Draft
  onChange(draft: Draft): void
  onFound(target: PairTarget): void
  onScan(): void
}) {
  const { host, code } = draft
  const insets = useSafeAreaInsets()
  const codeField = useRef<ComponentRef<typeof TextInput>>(null)
  const [submitted, setSubmitted] = useState(false)
  const target = readTyped(host, code, options)
  const next = () => {
    if (typeof target === 'string') return setSubmitted(true)
    onFound(target)
  }
  const button = (
    <View style={{ gap: SIZES['space.2'] }}>
      {submitted && typeof target === 'string' && <Problem>{t(`pair.${target}`)}</Problem>}
      <Button kind="primary" label={t('pair.next')} disabled={!host.trim() || !code.trim()} onPress={next} />
    </View>
  )
  const android = Platform.OS === 'android'
  const form = (
    <Step>
      <Text>{t('pair.typeHelp')}</Text>
      <Field
        label={t('pair.address')}
        placeholder={t('pair.addressHint')}
        value={host}
        onChangeText={(host) => onChange({ host, code })}
        autoCapitalize="none"
        keyboardType={LATIN ?? 'url'}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => codeField.current?.focus()}
      />
      <Field
        ref={codeField}
        label={t('pair.code')}
        value={code}
        onChangeText={(code) => onChange({ host, code })}
        autoCapitalize="characters"
        keyboardType={LATIN ?? 'ascii-capable'}
        autoComplete="off"
        returnKeyType="next"
        onSubmitEditing={next}
      />
      {!android && button}
      <Button label={t('pair.scan')} onPress={onScan} />
    </Step>
  )
  if (!android) return <Screen title={t('pair.title')}>{form}</Screen>

  // Android에서 자판이 열려도 다음 단추는 스크롤 영역 밖에 둔다.
  const column = {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingLeft: EDGE + insets.left,
    paddingRight: EDGE + insets.right,
  } as const
  return (
    <Screen
      title={t('pair.title')}
      fill
      footer={
        <View
          style={[column, { paddingTop: SIZES['space.2'], paddingBottom: Math.max(insets.bottom, SIZES['space.2']) }]}
        >
          {button}
        </View>
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[column, { paddingBottom: GAP }]}>
        {form}
      </ScrollView>
    </Screen>
  )
}

function Confirm({ target, onCancel }: { target: PairTarget; onCancel(): void }) {
  const { pair } = useConnection()
  const [name, setName] = useState(Constants.deviceName ?? '')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (!busy) onCancel()
        return true
      })
      return () => sub.remove()
    }, [busy, onCancel]),
  )
  const go = async () => {
    setBusy(true)
    setProblem(undefined)
    try {
      await pair(target, name.trim())
    } catch (e) {
      const reason = e instanceof RequestFailed && e.reason !== 'revoked' ? e.reason : 'unreachable'
      setProblem(t(`fail.${reason}`))
      setBusy(false)
    }
  }
  return (
    <View style={{ gap: GAP }}>
      <Text kind="row-title" color="strong">
        {t('pair.confirmTitle')}
      </Text>
      <Text kind="location" color="strong" selectable style={{ fontSize: 14, lineHeight: 20 }}>
        {target.origin.replace(/^https:\/\//, '')}
      </Text>
      <Text kind="support" color="muted">
        {t('pair.confirmHelp')}
      </Text>
      <Field label={t('pair.name')} hint={t('pair.nameHint')} value={name} onChangeText={setName} maxLength={60} />
      <Problem>{problem}</Problem>
      <Button
        kind="primary"
        busy={busy}
        disabled={!name.trim()}
        label={t(busy ? 'pair.connecting' : 'pair.connect')}
        onPress={() => void go()}
      />
      <Button label={t('pair.cancel')} disabled={busy} onPress={onCancel} />
    </View>
  )
}

export default function Connect() {
  const { session } = useConnection()
  const [seen, setSeen] = useState(false)
  const [typing, setTyping] = useState(false)
  const [draft, setDraft] = useState<Draft>({ host: '', code: '' })
  const [target, setTarget] = useState<PairTarget>()
  if (session.kind === 'unpaired' && session.revoked && !seen)
    return (
      <Screen title={t('revoked.title')}>
        <Note action={<Button kind="primary" label={t('revoked.again')} onPress={() => setSeen(true)} />}>
          {t('revoked.help')}
        </Note>
      </Screen>
    )
  if (!target && typing)
    return <Typed draft={draft} onChange={setDraft} onFound={setTarget} onScan={() => setTyping(false)} />
  return (
    <Screen title={t('pair.title')}>
      {target ? (
        <Step key="confirm">
          <Confirm target={target} onCancel={() => setTarget(undefined)} />
        </Step>
      ) : (
        <Step key="scan">
          <Scanner onFound={setTarget} />
          <Button label={t('pair.type')} onPress={() => setTyping(true)} />
        </Step>
      )}
    </Screen>
  )
}

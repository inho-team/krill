import { CameraView, useCameraPermissions } from 'expo-camera'
import Constants from 'expo-constants'
import { useRef, useState, type ComponentProps, type ComponentRef } from 'react'
import { Platform, TextInput, View } from 'react-native'
import { RequestFailed } from '../src/connection/api'
import { readPairLink, readTyped, type PairTarget } from '../src/connection/pair-link'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { Button, Note, Screen } from '../src/ui/parts'
import { Text, useColors } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'

const GAP = SIZES['space.4']
/** Android는 이 종류여야 한글 자판을 쓰던 사람에게도 영문 자판을 연다. iOS는 칸에 맞는 영문 자판이 따로 있다. */
const LATIN = Platform.OS === 'android' ? 'visible-password' : undefined
const options = { allowHttp: __DEV__ }

type FieldProps = ComponentProps<typeof TextInput> & { label: string; hint?: string }

function Field({ label, hint, ...input }: FieldProps) {
  const colors = useColors()
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      <Text kind="section">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        autoCorrect={false}
        {...input}
        style={{
          minHeight: SIZES['size.touch'],
          paddingHorizontal: SIZES['space.3'],
          paddingVertical: SIZES['space.3'],
          borderWidth: 1,
          borderColor: colors.lineControl,
          borderRadius: SIZES['radius.control'],
          backgroundColor: colors.card,
          color: colors.strong,
          fontSize: 16,
        }}
      />
      {hint && (
        <Text kind="support" color="muted">
          {hint}
        </Text>
      )}
    </View>
  )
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
  const [permission, request] = useCameraPermissions()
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
  const denied = permission?.granted === false && !permission.canAskAgain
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
            <View style={{ padding: GAP }}>
              {denied ? (
                <Text center color="muted">
                  {t('pair.cameraDenied')}
                </Text>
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

function Typed({ onFound }: { onFound(target: PairTarget): void }) {
  const [host, setHost] = useState('')
  const [code, setCode] = useState('')
  const codeField = useRef<ComponentRef<typeof TextInput>>(null)
  const [problem, setProblem] = useState<string>()
  const next = () => {
    const target = readTyped(host, code, options)
    if (typeof target === 'string') return setProblem(t(`pair.${target}`))
    onFound(target)
  }
  return (
    <View style={{ gap: GAP }}>
      <Text>{t('pair.help')}</Text>
      <Field
        label={t('pair.address')}
        placeholder={t('pair.addressHint')}
        value={host}
        onChangeText={setHost}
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
        onChangeText={setCode}
        autoCapitalize="characters"
        keyboardType={LATIN ?? 'ascii-capable'}
        autoComplete="off"
        returnKeyType="next"
        onSubmitEditing={next}
      />
      <Problem>{problem}</Problem>
      <Button kind="primary" label={t('pair.next')} disabled={!host.trim() || !code.trim()} onPress={next} />
    </View>
  )
}

function Confirm({ target, onCancel }: { target: PairTarget; onCancel(): void }) {
  const { pair } = useConnection()
  const [name, setName] = useState(Constants.deviceName ?? '')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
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
  const [target, setTarget] = useState<PairTarget>()
  if (session.kind === 'unpaired' && session.revoked && !seen)
    return (
      <Screen title={t('revoked.title')}>
        <Note action={<Button kind="primary" label={t('revoked.again')} onPress={() => setSeen(true)} />}>
          {t('revoked.help')}
        </Note>
      </Screen>
    )
  return (
    <Screen title={t('pair.title')}>
      {target ? (
        <Confirm target={target} onCancel={() => setTarget(undefined)} />
      ) : (
        <View style={{ gap: GAP }}>
          {typing ? <Typed onFound={setTarget} /> : <Scanner onFound={setTarget} />}
          <Button label={t(typing ? 'pair.scan' : 'pair.type')} onPress={() => setTyping(!typing)} />
        </View>
      )}
    </Screen>
  )
}

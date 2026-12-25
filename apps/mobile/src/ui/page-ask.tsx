import type { BrowserAct, PageAsk } from '@pitter/protocol'
import { useState } from 'react'
import { KeyboardAvoidingView, ScrollView, View } from 'react-native'
import { t } from '../i18n'
import { askAnswer, askedBy } from '../state/my-tabs'
import { CoveredModal } from './app-lock'
import { useWindowInsets } from './columns'
import { Field } from './field'
import { Button } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { useKeyboardOpen } from './use-keyboard'

/** 물은 말. 페이지가 쓴 글은 그대로 보이고, Pitter가 묻는 것은 우리말로 적는다. */
const bodyOf = (ask: PageAsk) =>
  ask.kind === 'auth'
    ? t(ask.retry ? 'mine.ask.authRetry' : 'mine.ask.authHelp')
    : ask.kind === 'link'
      ? ask.url
      : 'text' in ask
        ? ask.text
        : t('mine.ask.computer')

/** 답할 수 있는 물음인지. 권한처럼 컴퓨터의 것을 쓰는 물음은 컴퓨터에서만 답한다. */
const answerable = (ask: PageAsk) => ['alert', 'confirm', 'prompt', 'auth', 'link'].includes(ask.kind)

/** 내 탭의 페이지가 띄운 창과 사이트 로그인. 컴퓨터에서는 페이지 위의 띠로 보인다. */
export function PageAskSheet({ ask, onAnswer }: { ask: PageAsk; onAnswer(a: BrowserAct): void }) {
  const colors = useColors()
  const insets = useWindowInsets()
  const keyboard = useKeyboardOpen()
  const [text, setText] = useState(ask.kind === 'prompt' ? ask.value : '')
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const host = askedBy(ask.from) ?? t('mine.ask.page')
  const reply = (ok: boolean) => onAnswer(askAnswer(ask, ok, { text, user, password }))
  const title =
    ask.kind === 'auth'
      ? t('mine.ask.auth', { host })
      : ask.kind === 'link'
        ? t('mine.ask.link')
        : t('browser.ask.says', { host })
  return (
    <CoveredModal transparent animationType="fade" onRequestClose={() => reply(ask.kind === 'alert')}>
      <KeyboardAvoidingView
        behavior="padding"
        style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' }}
      >
        <View
          accessibilityViewIsModal
          style={{
            alignSelf: 'center',
            width: '100%',
            maxWidth: 560,
            maxHeight: '80%',
            gap: SIZES['space.3'],
            padding: SIZES['space.4'],
            paddingBottom: SIZES['space.4'] + (keyboard ? 0 : insets.bottom),
            borderTopLeftRadius: SIZES['radius.card'],
            borderTopRightRadius: SIZES['radius.card'],
            backgroundColor: colors.raised,
          }}
        >
          <Text kind="row-title" color="strong" accessibilityRole="header">
            {title}
          </Text>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 1 }}>
            <Text>{bodyOf(ask)}</Text>
          </ScrollView>
          {ask.kind === 'prompt' && (
            <Field autoFocus label={t('mine.ask.text')} value={text} onChangeText={setText} autoCapitalize="none" />
          )}
          {ask.kind === 'auth' && (
            <>
              <Field
                autoFocus
                label={t('mine.ask.user')}
                value={user}
                onChangeText={setUser}
                autoCapitalize="none"
                textContentType="username"
              />
              <Field
                label={t('mine.ask.password')}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                textContentType="password"
              />
            </>
          )}
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: SIZES['space.2'] }}>
            {ask.kind !== 'alert' && <Button label={t('browser.ask.cancel')} onPress={() => reply(false)} />}
            {answerable(ask) && (
              <Button
                kind="primary"
                label={t(ask.kind === 'auth' ? 'mine.ask.login' : 'browser.ask.ok')}
                onPress={() => reply(true)}
              />
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </CoveredModal>
  )
}

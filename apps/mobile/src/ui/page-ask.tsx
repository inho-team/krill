import type { BrowserAct, PageAsk } from '@pitter/protocol'
import { useState } from 'react'
import { ScrollView } from 'react-native'
import { t } from '../i18n'
import { askAnswer, askedBy } from '../state/my-tabs'
import { AskSheet } from './ask-sheet'
import { Field } from './field'
import { Button } from './parts'
import { Text } from './theme'

/** What was asked. Text from the page is shown as is; what Pitter asks is written in the UI language. */
const bodyOf = (ask: PageAsk) =>
  ask.kind === 'auth'
    ? t(ask.retry ? 'mine.ask.authRetry' : 'mine.ask.authHelp')
    : ask.kind === 'link'
      ? ask.url
      : 'text' in ask
        ? ask.text
        : t('mine.ask.computer')

/** Whether the question can be answered here. Questions that use the computer's own resources, such as permissions, are answered only on the computer. */
const answerable = (ask: PageAsk) => ['alert', 'confirm', 'prompt', 'auth', 'link'].includes(ask.kind)

/** Dialogs and site sign-ins raised by pages in my tabs. On the computer they appear as a bar above the page. */
export function PageAskSheet({ ask, onAnswer }: { ask: PageAsk; onAnswer(a: BrowserAct): void }) {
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
    <AskSheet
      title={title}
      onClose={() => reply(ask.kind === 'alert')}
      actions={
        <>
          {ask.kind !== 'alert' && <Button label={t('browser.ask.cancel')} onPress={() => reply(false)} />}
          {answerable(ask) && (
            <Button
              kind="primary"
              label={t(ask.kind === 'auth' ? 'mine.ask.login' : 'browser.ask.ok')}
              onPress={() => reply(true)}
            />
          )}
        </>
      }
    >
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
    </AskSheet>
  )
}

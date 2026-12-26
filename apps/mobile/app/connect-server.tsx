import type { Connection, ConnectionPrompt, HostKey, HostKeyQuestion } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import type { Connections } from '../src/connection/connections'
import type { RemoteFiles } from '../src/connection/remote-files'
import { t } from '../src/i18n'
import { unlock } from '../src/state/admin'
import { addressOf, connectionProblem, ServerOpening } from '../src/state/connections'
import { ServerName } from '../src/ui/connection-parts'
import { Field } from '../src/ui/field'
import { PinForm, Problem } from '../src/ui/knowledge-parts'
import { Button, Card, openTerminal, Screen, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useConnections, useConnectionsApi } from '../src/ui/use-connections'
import { filesGate, useRemoteFiles } from '../src/ui/use-server-files'

/** The screen shown while connecting to a server. The fingerprint, password, server prompts and failures appear here, and it turns into the terminal once open. With files it opens files instead of a shell and returns to the screen that was waiting. */
export default function ConnectServer() {
  const { id, fresh, again, files } = useLocalSearchParams<{
    id: string
    fresh?: string
    again?: string
    files?: string
  }>()
  const api = useConnectionsApi()
  const remote = useRemoteFiles()
  if (!api || !remote) return null
  return <Opening api={api} id={id} fresh={!!fresh} again={!!again} {...(files ? { files: remote.open } : {})} />
}

type Props = { api: Connections; id: string; fresh: boolean; again: boolean; files?: RemoteFiles['open'] }

function Opening({ api, id, fresh, again, files }: Props) {
  // This opens a new shell, so keep one per screen to avoid starting twice.
  const [opening] = useState(() => new ServerOpening(api, id, unlock, fresh || again, files))
  const step = useSyncExternalStore(opening.subscribe, () => opening.step)
  const { data } = useConnections()
  const find = (x: string) => data?.connections.find((c) => c.id === x)
  useEffect(() => {
    void opening.start()
    return () => {
      opening.leave()
      // Closed without opening. If it had opened, that was already reported.
      filesGate.settle(id)
    }
  }, [opening, id])
  const home = step.kind === 'files' ? step.home : undefined
  useEffect(() => {
    if (home === undefined) return
    router.back()
    filesGate.settle(id, home)
  }, [home, id])
  const opened = step.kind === 'opened' ? step.terminal : undefined
  const canceled = step.kind === 'canceled'
  useEffect(() => {
    if (canceled) router.back()
    if (!opened) return
    router.back()
    if (again)
      router.replace({
        pathname: '/terminal/[host]/[id]',
        params: { host: opened.hostId, id: opened.terminalId },
      })
    else openTerminal(opened.hostId, opened.terminalId)
  }, [opened, canceled, again])
  const name = find(id)?.name ?? ''
  const close = () => router.back()
  return (
    <Screen sheet linked title={t('ssh.prompt.title', { name })}>
      <View style={{ gap: SIZES['space.4'], paddingTop: SIZES['space.2'] }}>
        {step.kind === 'locked' ? (
          <PinForm onOpen={() => void opening.unlocked()} onCancel={close} />
        ) : step.kind === 'host_key' ? (
          <HostKeyCard
            question={step.question}
            c={find(step.question.connectionId)}
            onTrust={() => void opening.trust()}
            onCancel={close}
          />
        ) : step.kind === 'prompt' ? (
          <PromptCard
            key={step.prompt.prompts.map((q) => q.prompt).join('\n') + step.prompt.connectionId}
            prompt={step.prompt}
            c={find(step.prompt.connectionId)}
            onSend={(answers) => void opening.answer(answers)}
            onCancel={close}
          />
        ) : step.kind === 'failed' ? (
          <FailedCard
            title={t('ssh.failed.title', { name: find(step.connectionId)?.name ?? name })}
            why={t(`ssh.failed.${step.failure}`)}
            onRetry={() => void opening.start()}
            onEdit={() => {
              router.back()
              router.push({ pathname: '/connection', params: { id: step.connectionId } })
            }}
          />
        ) : step.kind === 'problem' ? (
          <FailedCard
            title={t('ssh.failed.title', { name })}
            why={step.expired ? t('ssh.expired') : connectionProblem(t, step.error)}
            onRetry={() => void opening.start()}
          />
        ) : (
          <>
            <Text color="muted" accessibilityLiveRegion="polite">
              {t('ssh.connecting')}
            </Text>
            <Waiting />
            <Button label={t('settings.cancel')} onPress={close} />
          </>
        )}
      </View>
    </Screen>
  )
}

const CARD = { padding: SIZES['space.4'], gap: SIZES['space.3'] }

function Target({ c }: { c: Connection | undefined }) {
  if (!c) return null
  return (
    <View style={{ gap: 2 }}>
      <ServerName c={c} />
      <Text kind="location" color="muted">
        {addressOf(c)}
      </Text>
    </View>
  )
}

function Key({ label, of }: { label: string; of: HostKey }) {
  return (
    <View style={{ gap: SIZES['space.1'] }}>
      <Text kind="section">{`${label} · ${of.algorithm}`}</Text>
      <Text kind="location" color="strong" selectable>
        {of.fingerprint}
      </Text>
    </View>
  )
}

/** The server is seen for the first time, or its key has changed. */
function HostKeyCard({
  question,
  c,
  onTrust,
  onCancel,
}: {
  question: HostKeyQuestion
  c: Connection | undefined
  onTrust(): void
  onCancel(): void
}) {
  const changed = question.kind === 'changed'
  return (
    <Card style={CARD}>
      <Text kind="row-title" color={changed ? 'need' : 'strong'} accessibilityRole="header">
        {t(changed ? 'ssh.key.changed' : 'ssh.key.first')}
      </Text>
      <Target c={c} />
      <Text>{t(changed ? 'ssh.key.changedBody' : 'ssh.key.firstBody')}</Text>
      {changed && <Key label={t('ssh.key.previous')} of={question.previous} />}
      <Key label={t(changed ? 'ssh.key.now' : 'ssh.key.fingerprint')} of={question.seen} />
      {/* For a changed key, put cancel first so it is not accepted by accident. */}
      {changed && <Button kind="primary" label={t('settings.cancel')} onPress={onCancel} />}
      <Button
        kind={changed ? 'danger' : 'primary'}
        label={t(changed ? 'ssh.key.replace' : 'ssh.key.trust')}
        onPress={onTrust}
      />
      {!changed && <Button label={t('settings.cancel')} onPress={onCancel} />}
    </Card>
  )
}

/** The password, the private key's passphrase, or what the server asks. Answers are not saved. */
function PromptCard({
  prompt,
  c,
  onSend,
  onCancel,
}: {
  prompt: ConnectionPrompt
  c: Connection | undefined
  onSend(answers: string[]): void
  onCancel(): void
}) {
  const [answers, setAnswers] = useState(() => prompt.prompts.map(() => ''))
  const server = prompt.kind === 'server'
  return (
    <Card style={CARD}>
      <Target c={c} />
      <Text kind="support" color="muted">
        {t(server ? 'ssh.prompt.server' : 'ssh.prompt.notSaved')}
      </Text>
      {prompt.prompts.map((q, i) => (
        <Field
          key={i}
          label={prompt.kind === 'server' ? q.prompt : t(`ssh.${prompt.kind}`)}
          value={answers[i]}
          secureTextEntry={!q.echo}
          autoFocus={i === 0}
          maxLength={1024}
          autoCapitalize="none"
          autoComplete="off"
          textContentType={server ? 'oneTimeCode' : 'none'}
          onChangeText={(v) => setAnswers((all) => all.map((x, n) => (n === i ? v : x)))}
          {...(i === prompt.prompts.length - 1 ? { onSubmitEditing: () => onSend(answers) } : {})}
        />
      ))}
      <Button kind="primary" label={t('ssh.prompt.send')} onPress={() => onSend(answers)} />
      <Button label={t('settings.cancel')} onPress={onCancel} />
    </Card>
  )
}

function FailedCard(p: { title: string; why: string; onRetry(): void; onEdit?(): void }) {
  return (
    <Card style={CARD}>
      <Text kind="row-title" color="strong" accessibilityRole="header">
        {p.title}
      </Text>
      <Problem>{p.why}</Problem>
      <Button kind="primary" label={t('ssh.again')} onPress={p.onRetry} />
      {p.onEdit && <Button label={t('ssh.edit')} onPress={p.onEdit} />}
    </Card>
  )
}

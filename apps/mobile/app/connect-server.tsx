import type { Connection, ConnectionPrompt, HostKey, HostKeyQuestion } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import type { Connections } from '../src/connection/connections'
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

/** 서버에 붙는 동안의 화면. 지문, 비밀번호, 서버가 묻는 말, 실패를 여기에서 보이고 열리면 터미널로 바뀐다. */
export default function ConnectServer() {
  const { id, fresh, again } = useLocalSearchParams<{ id: string; fresh?: string; again?: string }>()
  const api = useConnectionsApi()
  return api ? <Opening api={api} id={id} fresh={!!fresh} again={!!again} /> : null
}

type Props = { api: Connections; id: string; fresh: boolean; again: boolean }

function Opening({ api, id, fresh, again }: Props) {
  // 새 셸을 여는 일이라 두 번 시작하지 않게 화면 하나에 하나만 둔다.
  const [opening] = useState(() => new ServerOpening(api, id, unlock, fresh || again))
  const step = useSyncExternalStore(opening.subscribe, () => opening.step)
  const { data } = useConnections()
  const find = (x: string) => data?.connections.find((c) => c.id === x)
  useEffect(() => {
    void opening.start()
    return () => opening.leave()
  }, [opening])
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

/** 처음 보는 서버이거나 서버의 키가 바뀌었다. */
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
      {/* 바뀐 키는 모르고 누르지 않게 취소를 먼저 둔다. */}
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

/** 비밀번호, 개인 키의 암호, 서버가 묻는 말. 답은 저장하지 않는다. */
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

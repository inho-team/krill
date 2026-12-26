import {
  canSaveConnection,
  connectionCreateOf,
  connectionDraftOf,
  ConnectionAuth,
  connectionUpdateOf,
  TAB_COLORS,
  type Connection,
  type ConnectionDraft,
  type ConnectionsSnapshot,
} from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View, type TextInputProps } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { connectionProblem } from '../src/state/connections'
import { Check, Choice, Field, Picker, Swatches } from '../src/ui/field'
import { ConfirmDelete, Problem, UnlockCard } from '../src/ui/knowledge-parts'
import { Button, Card, Note, Screen, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useConnections, useConnectionsApi } from '../src/ui/use-connections'
import { useWork } from '../src/ui/use-work'

/** Creates and edits a connection. Without an id, it creates a new one. */
export default function ConnectionPage() {
  const { id } = useLocalSearchParams<{ id?: string }>()
  const { data, problem, reload } = useConnections()
  const before = data?.connections.find((c) => c.id === id)
  if (data && (!id || before)) return <Form key={id ?? ''} all={data} current={before} />
  return (
    <Screen sheet linked title={t(id ? 'ssh.edit' : 'ssh.new')}>
      {data ? (
        <Note>{t('ssh.notFound')}</Note>
      ) : problem ? (
        <Note action={<Button label={t('knowledge.reload')} onPress={reload} />}>{problem}</Note>
      ) : (
        <Waiting />
      )}
    </Screen>
  )
}

/** Text that must be taken exactly as typed, such as an address or a key. */
const RAW = { autoCapitalize: 'none', autoComplete: 'off', spellCheck: false } satisfies TextInputProps

type Part = { d: ConnectionDraft; put(patch: Partial<ConnectionDraft>): void; before: Connection | undefined }

function Form({ all, current }: { all: ConnectionsSnapshot; current: Connection | undefined }) {
  const api = useConnectionsApi()
  const connected = useConnection().phase.kind === 'connected'
  // Edits start from the values at opening. A list change in the meantime does not lose what was typed.
  const [before] = useState(current)
  const [d, setDraft] = useState(() => connectionDraftOf(before))
  const [deleting, setDeleting] = useState(false)
  const act = useWork((e) => connectionProblem(t, e))
  const put = (patch: Partial<ConnectionDraft>) => setDraft((x) => ({ ...x, ...patch }))
  const save = () =>
    act.admin(async (token) => {
      if (!api) return
      await (before
        ? api.update(token, before.id, connectionUpdateOf(d, before))
        : api.create(token, connectionCreateOf(d)))
      router.back()
    })
  const remove = () =>
    act.admin(async (token) => {
      if (before) await api?.remove(token, before.id)
      router.back()
    })
  const open = all.terminals.some((x) => x.connectionId === before?.id)
  return (
    <Screen sheet linked title={t(before ? 'ssh.edit' : 'ssh.new')} subtitle={before?.name}>
      <View style={{ gap: SIZES['space.4'] }}>
        {act.locked ? (
          <UnlockCard act={act} />
        ) : deleting && before ? (
          <ConfirmDelete
            title={t('ssh.remove')}
            name={before.name}
            note={t(open ? 'ssh.removeOpen' : 'ssh.removeBody')}
            busy={act.busy}
            onDelete={remove}
            onCancel={() => setDeleting(false)}
          />
        ) : (
          <>
            <Place d={d} put={put} before={before} />
            <Login d={d} put={put} before={before} />
            <Look d={d} put={put} before={before} all={all.connections} />
            <Button
              kind="primary"
              label={t('ssh.save')}
              busy={act.busy}
              disabled={!connected || !canSaveConnection(d, before)}
              onPress={save}
            />
            {before && <Button label={t('ssh.remove')} disabled={!connected} onPress={() => setDeleting(true)} />}
          </>
        )}
        <Problem>{act.problem}</Problem>
      </View>
    </Screen>
  )
}

function Place({ d, put }: Part) {
  return (
    <>
      <Field
        label={t('ssh.name')}
        placeholder={t('ssh.namePlaceholder')}
        maxLength={80}
        value={d.name}
        onChangeText={(name) => put({ name })}
      />
      <Field
        {...RAW}
        label={t('ssh.host')}
        placeholder="server.example.com"
        keyboardType="url"
        maxLength={253}
        value={d.host}
        onChangeText={(host) => put({ host })}
      />
      <Field
        label={t('ssh.port')}
        keyboardType="number-pad"
        maxLength={5}
        value={d.port}
        onChangeText={(port) => put({ port })}
      />
      <Field
        {...RAW}
        label={t('ssh.user')}
        maxLength={64}
        value={d.user}
        // Keep password apps from offering to save it.
        textContentType="none"
        onChangeText={(user) => put({ user })}
      />
    </>
  )
}

function Login({ d, put, before }: Part) {
  const savedKey = before?.saved.privateKey === true
  return (
    <>
      <Picker
        label={t('ssh.auth')}
        value={d.auth}
        options={ConnectionAuth.options.map((x) => ({
          id: x,
          label: t(`ssh.auth.${x}`),
          help: t(`ssh.auth.${x}.hint`),
        }))}
        onPick={(x) => put({ auth: ConnectionAuth.parse(x) })}
      />
      {d.auth === 'key' && (
        <>
          <Text kind="section">{t('ssh.keyFrom')}</Text>
          <Card>
            <View accessibilityRole="radiogroup">
              {(['file', 'text'] as const).map((from, i) => (
                <Choice
                  key={from}
                  first={i === 0}
                  label={t(from === 'file' ? 'ssh.keyFile' : 'ssh.keyText')}
                  on={d.keyFrom === from}
                  onPress={() => put({ keyFrom: from })}
                />
              ))}
            </View>
          </Card>
          {d.keyFrom === 'file' ? (
            <Field
              {...RAW}
              label={t('ssh.keyPath')}
              hint={t('ssh.keyPathHint')}
              placeholder="~/.ssh/id_ed25519"
              maxLength={1024}
              value={d.keyPath}
              onChangeText={(keyPath) => put({ keyPath })}
            />
          ) : (
            <Field
              {...RAW}
              multiline
              label={t('ssh.privateKey')}
              {...(savedKey ? { hint: t('ssh.savedHint') } : {})}
              placeholder={savedKey ? t('ssh.savedPlaceholder') : '-----BEGIN OPENSSH PRIVATE KEY-----'}
              maxLength={32 * 1024}
              value={d.privateKey}
              onChangeText={(privateKey) => put({ privateKey })}
            />
          )}
        </>
      )}
      {(d.auth === 'password' || d.auth === 'key') && <Secret d={d} put={put} before={before} />}
    </>
  )
}

/** The password or the private key's passphrase. If left empty, it is asked on every connect. */
function Secret({ d, put, before }: Part) {
  const name = d.auth === 'key' ? 'passphrase' : 'password'
  const saved = before?.saved[name] === true
  return (
    <>
      <Field
        {...RAW}
        secureTextEntry
        textContentType="none"
        label={t(`ssh.${name}`)}
        hint={t(saved ? 'ssh.savedHint' : `ssh.${name}Hint`)}
        placeholder={saved ? t('ssh.savedPlaceholder') : ''}
        editable={!(saved && d.forget)}
        maxLength={1024}
        value={d[name]}
        onChangeText={(v) => put({ [name]: v })}
      />
      {saved && (
        <Card>
          <Check first label={t('ssh.forget')} on={d.forget} onPress={() => put({ forget: !d.forget, [name]: '' })} />
        </Card>
      )}
    </>
  )
}

const COLORS = [{ id: 'none', css: 'transparent' }, ...TAB_COLORS.map(([id, css]) => ({ id, css }))] as {
  id: 'none' | (typeof TAB_COLORS)[number][0]
  css: string
}[]

function Look({ d, put, before, all }: Part & { all: Connection[] }) {
  return (
    <>
      <Picker
        label={t('ssh.via')}
        value={d.via}
        options={[
          { id: '', label: t('ssh.viaNone') },
          ...all.filter((c) => c.id !== before?.id).map((c) => ({ id: c.id, label: c.name })),
        ]}
        onPick={(via) => put({ via })}
      />
      {d.via !== '' && (
        <Text kind="support" color="muted">
          {t('ssh.viaHint')}
        </Text>
      )}
      <Field
        label={t('ssh.group')}
        placeholder={t('ssh.groupPlaceholder')}
        maxLength={80}
        value={d.group}
        onChangeText={(group) => put({ group })}
      />
      <View style={{ gap: SIZES['space.2'] }}>
        <Text kind="section">{t('ssh.color')}</Text>
        <Swatches
          colors={COLORS}
          names={(id) => t(`ssh.color.${id}`)}
          value={COLORS.find((c) => c.css === d.color)?.id ?? 'none'}
          onPick={(id) => put({ color: id === 'none' ? undefined : COLORS.find((c) => c.id === id)!.css })}
        />
      </View>
      <Card>
        <Check
          first
          label={t('ssh.production')}
          help={t('ssh.productionHint')}
          on={d.production}
          onPress={() => put({ production: !d.production })}
        />
      </Card>
    </>
  )
}

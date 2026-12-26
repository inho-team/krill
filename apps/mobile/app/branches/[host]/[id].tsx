import type { GitBranch } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { useConnection } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { findWorktree } from '../../../src/state/views'
import { Field } from '../../../src/ui/field'
import { Button, Card, EDGE, Row, Screen, SectionTitle, Waiting } from '../../../src/ui/parts'
import { mono, Text } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { gitProblem, useChanges, useGit } from '../../../src/ui/use-git'

type Target = { name: string; kind: 'local' | 'remote' | 'new' }

export default function Branches() {
  const { host, id } = useLocalSearchParams<{ host: string; id: string }>()
  const { lists, phase, reload } = useConnection()
  const source = useGit(host, id)
  const git = useChanges(source)
  const [branches, setBranches] = useState<GitBranch[]>()
  const [problem, setProblem] = useState('')
  const [turn, setTurn] = useState(0)
  const [asking, setAsking] = useState<Target>()
  const [name, setName] = useState('')
  const [note, setNote] = useState('')

  useEffect(() => {
    if (!source) return
    const stop = new AbortController()
    source.branches(stop.signal).then(
      (next) => {
        setBranches(next)
        setProblem('')
      },
      (e: unknown) => !stop.signal.aborted && setProblem(gitProblem(e)),
    )
    return () => stop.abort()
  }, [source, turn])

  const change = async (to: Target) => {
    setAsking(undefined)
    setNote('')
    const done = await git.run({ op: 'switch', ...to })
    if (!done) return
    setName('')
    setNote(t('branches.switched', { name: to.name }))
    setTurn((n) => n + 1)
    // The branch names in the list and the header are read again too.
    reload(host)
  }

  const place = findWorktree(lists, host, id)
  const hostName = lists.hosts?.find((h) => h.id === host)?.name
  const off = git.busy !== undefined || phase.kind !== 'connected'
  const asked = name.trim()
  const group = (kind: 'local' | 'remote') => {
    const list = branches?.filter((b) => b.kind === kind) ?? []
    if (list.length === 0) return null
    return (
      <>
        <SectionTitle>{t(`branches.${kind}`)}</SectionTitle>
        <Card>
          {list.map((b, i) => (
            <Row
              key={b.name}
              first={i === 0}
              label={[b.name, b.current && t('branches.current')].filter(Boolean).join(', ')}
              {...(b.current || off ? {} : { onPress: () => setAsking({ name: b.name, kind }) })}
            >
              <Text color="strong" style={{ flex: 1, fontFamily: mono }}>
                {b.name}
              </Text>
              {b.current && (
                <Text kind="caption" color="accentText">
                  {t('branches.current')}
                </Text>
              )}
            </Row>
          ))}
        </Card>
      </>
    )
  }
  return (
    <Screen
      back
      linked
      title={t('branches.title')}
      subtitle={[hostName, place?.repo.name, git.status?.branch ?? place?.worktree.branch].filter(Boolean).join(' · ')}
    >
      {asking ? (
        <Card style={{ padding: EDGE, gap: SIZES['space.3'], marginTop: SIZES['space.2'] }}>
          <Text kind="row-title" color="strong" accessibilityRole="header">
            {t('branches.switchTitle', { name: asking.name })}
          </Text>
          <Text kind="support" color="body">
            {t('branches.switchHelp')}
          </Text>
          <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
            <View style={{ flex: 1 }}>
              <Button label={t('changes.cancel')} onPress={() => setAsking(undefined)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button kind="primary" label={t('branches.switch')} onPress={() => void change(asking)} />
            </View>
          </View>
        </Card>
      ) : (
        <>
          <View style={{ gap: SIZES['space.2'], marginTop: SIZES['space.2'] }} accessibilityLiveRegion="polite">
            {git.busy === 'switch' && <Waiting />}
            {(problem !== '' || git.problem !== '') && <Text color="need">{git.problem || problem}</Text>}
            {note !== '' && <Text color="body">{note}</Text>}
          </View>
          {!branches && problem === '' && <Waiting />}
          {!branches && problem !== '' && <Button label={t('files.retry')} onPress={() => setTurn(turn + 1)} />}
          {branches?.length === 0 && <Text color="muted">{t('branches.none')}</Text>}
          {group('local')}
          {group('remote')}
          {branches && (
            <View style={{ gap: SIZES['space.3'], marginTop: SIZES['space.6'] }}>
              <Field
                label={t('branches.new')}
                placeholder={t('branches.newHint')}
                value={name}
                onChangeText={setName}
                autoCapitalize="none"
                returnKeyType="done"
                // Even if the keyboard covers the button, the keyboard's done key moves on.
                onSubmitEditing={() => !off && asked !== '' && setAsking({ name: asked, kind: 'new' })}
              />
              <Button
                label={t('branches.create')}
                disabled={off || asked === ''}
                onPress={() => setAsking({ name: asked, kind: 'new' })}
              />
            </View>
          )}
        </>
      )}
    </Screen>
  )
}

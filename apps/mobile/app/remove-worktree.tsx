import type { RemovalCheck, RemovedWorktree } from '@pitter/protocol'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { RequestFailed, worktrees } from '../src/connection/api'
import { useConnection } from '../src/connection/provider'
import { t, serverText } from '../src/i18n'
import { losses, removableHere, type Loss } from '../src/state/worktrees'
import { Mark } from '../src/ui/field'
import { Button, Card, Note, Screen, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'

const lossText = (l: Loss) => ('n' in l ? t(`wt.lost.${l.kind}`, { n: l.n }) : t(`wt.lost.${l.kind}`))

/** Deletes a worktree. If anything would be lost, the phone does not delete it and only shows what would be lost. */
export default function RemoveWorktree() {
  const { host, id } = useLocalSearchParams<{ host: string; id: string }>()
  const { session, phase, reload } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? worktrees(fetch, c, host) : undefined), [c, host])
  const connected = phase.kind === 'connected'
  const [check, setCheck] = useState<RemovalCheck>()
  const [problem, setProblem] = useState('')
  const [deleteBranch, setDeleteBranch] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<RemovedWorktree>()
  const turn = useRef(0)

  const read = useCallback(async () => {
    if (!api || !connected) return
    const mine = ++turn.current
    try {
      const next = await api.removal(id)
      // Drop old replies that arrive late.
      if (mine === turn.current) setCheck(next)
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      if (mine === turn.current) setProblem(t('wt.checkFailed', { detail: e.detail ?? '' }).trim())
    }
  }, [api, id, connected])
  useFocusEffect(
    useCallback(() => {
      void read()
    }, [read]),
  )

  const remove = async () => {
    if (!api || !check || busy) return
    setBusy(true)
    setProblem('')
    try {
      const r = await api.remove({ worktree: id, token: check.token, deleteBranch, force: false })
      reload(host)
      const quiet = r.state === 'removed' && !r.scriptSkipped && !r.warning && !(deleteBranch && r.branch !== 'deleted')
      if (quiet) return router.dismissAll()
      setDone(r)
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      if (e.code === 'conflict') setProblem(t('wt.changed'))
      else if (e.code === 'outcome_unknown' || e.reason === 'unreachable') setProblem(t('wt.removeUnknown'))
      else
        setProblem(t('wt.removeFailed', { detail: e.daemon ? t(`daemon.fail.${e.daemon}`) : (e.detail ?? '') }).trim())
      // Read again and show what changed.
      await read()
    } finally {
      setBusy(false)
    }
  }

  const head = { sheet: true, linked: true, title: t('wt.remove'), subtitle: check?.name }
  const alert = problem !== '' && (
    <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
      {problem}
    </Text>
  )
  if (done)
    return (
      <Screen {...head}>
        <View style={{ gap: SIZES['space.3'] }}>
          <Text color="strong">{t(done.state === 'removing' ? 'wt.removing' : 'wt.removed')}</Text>
          {deleteBranch && done.branch !== 'deleted' && check?.branch && (
            <Text kind="support" color="need">
              {t('wt.branchLeft', { branch: check.branch })}
            </Text>
          )}
          {done.scriptSkipped && (
            <Text kind="support" color="need">
              {t('wt.archiveSkipped')}
            </Text>
          )}
          {!!done.warning && (
            <Text kind="support" color="need">
              {serverText(done.warning)}
            </Text>
          )}
          <Button kind="primary" label={t('common.close')} onPress={() => router.dismissAll()} />
        </View>
      </Screen>
    )
  if (!check)
    return (
      <Screen {...head}>
        {problem ? (
          <Note action={<Button label={t('wt.recheck')} disabled={!connected} onPress={() => void read()} />}>
            {problem}
          </Note>
        ) : connected ? (
          <Note>{t('wt.checking')}</Note>
        ) : (
          <Waiting />
        )}
      </Screen>
    )

  const lost = losses(check, deleteBranch)
  const here = removableHere(check, deleteBranch)
  const { branch } = check
  return (
    <Screen {...head}>
      <View style={{ gap: SIZES['space.3'] }}>
        {lost.length === 0 ? (
          <Text>{t('wt.nothingLost')}</Text>
        ) : (
          lost.map((l) => (
            <Text key={l.kind} color="need">
              {lossText(l)}
            </Text>
          ))
        )}
        {!!check.localOnly?.samples.length && (
          <Text kind="location" color="muted" selectable>
            {check.localOnly.samples.join('\n')}
          </Text>
        )}
        {check.sessions + check.terminals > 0 && (
          <Text kind="support" color="muted">
            {t('wt.closes', { sessions: check.sessions, terminals: check.terminals })}
          </Text>
        )}
        {branch !== null && (
          <Card>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: deleteBranch, disabled: busy }}
              disabled={busy}
              onPress={() => setDeleteBranch(!deleteBranch)}
              style={{
                minHeight: SIZES['size.touch'],
                flexDirection: 'row',
                alignItems: 'center',
                gap: SIZES['space.3'],
                paddingHorizontal: SIZES['space.4'],
                paddingVertical: SIZES['space.2'],
              }}
            >
              <Mark on={deleteBranch} square />
              <View style={{ flex: 1 }}>
                <Text color="strong">{t('wt.deleteBranch', { branch })}</Text>
                {!deleteBranch && (
                  <Text kind="support" color="muted">
                    {t('wt.branchKept', { branch })}
                  </Text>
                )}
              </View>
            </Pressable>
          </Card>
        )}
        {alert}
        {here ? (
          <Button
            kind="danger"
            label={t(busy ? 'wt.deleting' : 'wt.delete')}
            busy={busy}
            disabled={!connected}
            onPress={() => void remove()}
          />
        ) : (
          <Note>{t('wt.notHere')}</Note>
        )}
        <Button label={t('wt.recheck')} disabled={busy || !connected} onPress={() => void read()} />
      </View>
    </Screen>
  )
}

import { isWorktreeName, type BaseRefs, type CreatedWorktree } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard, View } from 'react-native'
import { RequestFailed, worktrees } from '../src/connection/api'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { newRequestId } from '../src/state/worktrees'
import { Choice, Field } from '../src/ui/field'
import { Button, Card, Screen } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'

/** unknown: no reply on whether it was created. Only check, with the same request. */
type Step = 'editing' | 'sending' | 'unknown'
const SEARCH_MS = 250

/** Creates a new branch and worktree in a repository. */
export default function NewWorktree() {
  const { host, repo } = useLocalSearchParams<{ host: string; repo: string }>()
  const { lists, session, phase, reload } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? worktrees(fetch, c, host) : undefined), [c, host])
  const repoName = lists.trees[host]?.repos.find((r) => r.id === repo)?.name
  const hostName = lists.hosts?.find((h) => h.id === host)?.name
  const [name, setName] = useState('')
  const [base, setBase] = useState('')
  /** The search text while looking for a base. */
  const [query, setQuery] = useState<string>()
  const [refs, setRefs] = useState<BaseRefs>()
  const [step, setStep] = useState<Step>('editing')
  const [problem, setProblem] = useState('')
  const [made, setMade] = useState<CreatedWorktree>()
  const requestId = useRef('')

  useEffect(() => {
    if (!api) return
    const stop = new AbortController()
    const timer = setTimeout(
      () =>
        api.refs(repo, query ?? '', stop.signal).then(
          (r) => {
            if (stop.signal.aborted) return
            setRefs(r)
            if (query === undefined) setBase((b) => b || (r.defaultRef ?? ''))
          },
          () => !stop.signal.aborted && setProblem(t('wt.refsFailed')),
        ),
      query ? SEARCH_MS : 0,
    )
    return () => {
      stop.abort()
      clearTimeout(timer)
    }
  }, [api, repo, query])

  const trimmed = name.trim()
  // If search text for the base remains, the visible text and the chosen base differ.
  const ready = isWorktreeName(trimmed) && isWorktreeName(base) && query === undefined
  const locked = step !== 'editing'
  const offline = phase.kind !== 'connected'

  const send = async (replay: boolean) => {
    if (!api) return
    if (!replay) requestId.current = newRequestId()
    Keyboard.dismiss()
    setStep('sending')
    setProblem('')
    try {
      const done = await api.create({
        requestId: requestId.current,
        repoId: repo,
        name: trimmed,
        baseBranch: base,
        ...(replay ? { replay } : {}),
      })
      // Open it only after it is in the list, so the screen can find it.
      await reload(host)
      if (!done.setupSkipped && !done.baseChanged)
        return router.replace({ pathname: '/worktree/[host]/[id]', params: { host, id: done.worktreeId } })
      setMade(done)
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      // Getting no reply does not mean it was not created.
      if (e.code === 'outcome_unknown' || e.reason === 'unreachable') {
        setProblem(t('wt.createUnknown'))
        setStep('unknown')
      } else if (e.code === 'request_gone') {
        setProblem(t('wt.createGone'))
        setStep('editing')
      } else {
        setProblem(t('wt.createFailed', { detail: e.detail ?? '' }).trim())
        setStep(replay ? 'unknown' : 'editing')
      }
    }
  }

  const head = {
    sheet: true,
    linked: true,
    title: t('wt.new'),
    subtitle: [hostName, repoName].filter(Boolean).join(' · '),
  }
  if (made)
    return (
      <Screen {...head}>
        <View style={{ gap: SIZES['space.3'] }}>
          <Text color="strong">{t('wt.created', { branch: made.branch })}</Text>
          {made.setupSkipped && (
            <Text kind="support" color="need">
              {t('wt.setupSkipped')}
            </Text>
          )}
          {made.baseChanged && (
            <Text kind="support" color="need">
              {t('wt.baseChanged', { base })}
            </Text>
          )}
          <Button
            kind="primary"
            label={t('wt.open')}
            onPress={() => router.replace({ pathname: '/worktree/[host]/[id]', params: { host, id: made.worktreeId } })}
          />
        </View>
      </Screen>
    )
  return (
    <Screen {...head}>
      <View style={{ gap: SIZES['space.4'] }}>
        <View style={{ gap: SIZES['space.2'] }}>
          <Field
            label={t('wt.name')}
            placeholder={t('wt.namePlaceholder')}
            autoFocus
            autoCapitalize="none"
            maxLength={200}
            value={name}
            editable={!locked}
            onChangeText={setName}
          />
          {trimmed !== '' && !isWorktreeName(trimmed) && (
            <Text kind="support" color="need">
              {t('wt.badName')}
            </Text>
          )}
        </View>
        <View style={{ gap: SIZES['space.2'] }}>
          <Field
            label={t('wt.base')}
            placeholder={base || t(refs ? 'wt.pickBase' : 'wt.loadingBase')}
            autoCapitalize="none"
            value={query ?? base}
            editable={!locked}
            onFocus={() => setQuery('')}
            onChangeText={setQuery}
          />
          {query !== undefined && !locked && (
            <Card accessibilityRole="radiogroup">
              {refs?.refs.length === 0 && (
                <Text color="muted" style={{ padding: SIZES['space.4'] }}>
                  {t('wt.noBase')}
                </Text>
              )}
              {refs?.refs.slice(0, 30).map((r, i) => (
                <Choice
                  key={r}
                  first={i === 0}
                  label={r}
                  on={r === base}
                  onPress={() => {
                    setBase(r)
                    setQuery(undefined)
                    Keyboard.dismiss()
                  }}
                />
              ))}
            </Card>
          )}
        </View>
        {problem !== '' && (
          <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {problem}
          </Text>
        )}
        {step === 'unknown' ? (
          <Button kind="primary" label={t('wt.check')} disabled={offline} onPress={() => void send(true)} />
        ) : (
          <Button
            kind="primary"
            label={t(step === 'sending' ? 'wt.creating' : 'wt.create')}
            busy={step === 'sending'}
            disabled={offline || locked || !ready}
            onPress={() => void send(false)}
          />
        )}
        {offline && (
          <Text kind="support" color="muted">
            {t('wt.offline')}
          </Text>
        )}
      </View>
    </Screen>
  )
}

import type { ConflictFix, GitAction, GitStatus } from '@pitter/protocol'
import { useState } from 'react'
import { View } from 'react-native'
import { RequestFailed, type Git } from '../connection/api'
import { t } from '../i18n'
import { pausedOf } from '../state/changes'
import { editDraft, editKey } from '../state/device-drafts'
import { dirOf, nameOf } from '../state/files'
import { Button, Card, EDGE, openFile, SectionTitle } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { gitProblem } from './use-git'

/** Why it was not resolved right away: conflict markers remain, it could not be checked, or the phone has unsaved text. */
type Held = { path: string; why: 'markers' | 'unchecked' | 'unsaved' }

/** Resolves an operation stopped by conflicts: choose for each file, continue once all are resolved, or abort. */
export function Conflicts({
  host,
  id,
  status,
  source,
  off,
  onAct,
  onChanged,
}: {
  host: string
  id: string
  status: GitStatus
  source: Git | undefined
  /** Disconnected, or sending another action. */
  off: boolean
  /** The change screen's way of sending actions. That screen also shows the result line. */
  onAct(action: GitAction, done: string): void
  onChanged(): void
}) {
  const colors = useColors()
  const [held, setHeld] = useState<Held>()
  const [problem, setProblem] = useState('')
  const [working, setWorking] = useState(false)
  const [aborting, setAborting] = useState(false)
  const paused = pausedOf(status)
  const files = [...new Map(status.changes.flatMap((c) => (c.conflict ? [[c.path, c.conflict] as const] : [])))]
  if (!paused && files.length === 0) return null
  const busy = off || working

  const fix = async (path: string, how: ConflictFix, force = false) => {
    if (!source) return
    setProblem('')
    setHeld(undefined)
    // If text edited on the phone was not saved, the file on disk still has the old content.
    if (how === 'resolved' && editDraft(editKey(host, id, path)).exists()) return setHeld({ path, why: 'unsaved' })
    setWorking(true)
    try {
      const r = await source.resolve(path, how, force)
      if (r.state !== 'resolved') setHeld({ path, why: r.state })
    } catch (e) {
      const lost = e instanceof RequestFailed && (e.reason === 'unreachable' || e.code === 'outcome_unknown')
      setProblem(lost ? t('changes.unknown') : gitProblem(e))
    } finally {
      onChanged()
      setWorking(false)
    }
  }

  return (
    <View>
      <SectionTitle>{paused ? t('conflict.title', { operation: paused }) : t('changes.conflicts')}</SectionTitle>
      <View style={{ gap: SIZES['space.3'] }}>
        <Text kind="support" color="body">
          {files.length > 0 ? t('conflict.left', { n: files.length }) : t('conflict.clear')}
        </Text>
        {files.length > 0 && (
          <Card>
            {files.map(([path, fixes], i) => (
              <View
                key={path}
                style={{
                  padding: EDGE,
                  gap: SIZES['space.2'],
                  borderTopWidth: i === 0 ? 0 : 1,
                  borderTopColor: colors.lineSubtle,
                }}
              >
                <View>
                  <Text color="strong">{nameOf(path)}</Text>
                  {dirOf(path) !== '' && (
                    <Text kind="location" color="muted">
                      {dirOf(path)}
                    </Text>
                  )}
                </View>
                {fixes.length === 0 && (
                  <Text kind="support" color="muted">
                    {t('conflict.elsewhere')}
                  </Text>
                )}
                {fixes.includes('keep') && (
                  <Text kind="support" color="muted">
                    {t('conflict.oneDeleted')}
                  </Text>
                )}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
                  <Button label={t('diff.openFile')} onPress={() => openFile(host, id, path)} />
                  {fixes.map((how) => (
                    <Button
                      key={how}
                      label={t(`conflict.fix.${how}`)}
                      disabled={busy}
                      onPress={() => void fix(path, how)}
                    />
                  ))}
                </View>
                {held?.path === path && (
                  <View style={{ gap: SIZES['space.2'] }} accessibilityLiveRegion="polite">
                    <Text kind="support" color="need">
                      {t(`conflict.held.${held.why}`)}
                    </Text>
                    {held.why !== 'unsaved' && (
                      <View style={{ flexDirection: 'row' }}>
                        <Button
                          label={t('conflict.anyway')}
                          disabled={busy}
                          onPress={() => void fix(path, 'resolved', true)}
                        />
                      </View>
                    )}
                  </View>
                )}
              </View>
            ))}
          </Card>
        )}
        {problem !== '' && (
          <Text color="need" accessibilityLiveRegion="polite">
            {problem}
          </Text>
        )}
        {paused &&
          (aborting ? (
            <Card style={{ padding: EDGE, gap: SIZES['space.3'] }}>
              <Text kind="row-title" color="strong" accessibilityRole="header">
                {t('conflict.abortTitle', { operation: paused })}
              </Text>
              <Text kind="support" color="need">
                {t('conflict.abortBody')}
              </Text>
              <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
                <View style={{ flex: 1 }}>
                  <Button label={t('changes.cancel')} onPress={() => setAborting(false)} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button
                    kind="danger"
                    label={t('conflict.abort')}
                    disabled={busy}
                    onPress={() => {
                      setAborting(false)
                      onAct(
                        { op: 'abort', operation: paused, ...(status.run ? { run: status.run } : {}) },
                        t('conflict.aborted'),
                      )
                    }}
                  />
                </View>
              </View>
            </Card>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
              <Button
                kind="primary"
                label={t('conflict.continue')}
                disabled={busy || files.length > 0}
                onPress={() =>
                  onAct(
                    { op: 'continue', operation: paused, head: status.head, run: status.run },
                    t('conflict.continued'),
                  )
                }
              />
              {status.run !== null && (
                <Button label={t('conflict.abort')} disabled={busy} onPress={() => setAborting(true)} />
              )}
            </View>
          ))}
        {paused && status.run === null && (
          <Text kind="support" color="muted">
            {t('conflict.noAbort')}
          </Text>
        )}
      </View>
    </View>
  )
}

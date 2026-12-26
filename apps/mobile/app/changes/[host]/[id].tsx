import type { GitChange, GitStatus } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import type { Git } from '../../../src/connection/api'
import { useConnection } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { commitBlock, groupChanges, partlyStaged, pausedOf } from '../../../src/state/changes'
import { dirOf, nameOf } from '../../../src/state/files'
import { findWorktree } from '../../../src/state/views'
import { Conflicts } from '../../../src/ui/conflicts'
import { Field } from '../../../src/ui/field'
import {
  Button,
  Card,
  EDGE,
  openBranches,
  openDiff,
  openHistory,
  Screen,
  SectionTitle,
  Waiting,
} from '../../../src/ui/parts'
import { mono, Text, useColors } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { useChanges, useGit, type Changes as Source } from '../../../src/ui/use-git'

/** How many files the confirmation before a commit lists in full. */
const LISTED = 5

/** Something to tell even though the action succeeded. */
const NOTES = ['conflicted', 'empty', 'autostash-conflict', 'rebase-empty', 'stopped', 'stale'] as const

type Done = { hash: string; files: string[]; push: 'pushed' | 'skipped' | { failed: string } }

export default function Changes() {
  const { host, id } = useLocalSearchParams<{ host: string; id: string }>()
  const { lists } = useConnection()
  const source = useGit(host, id)
  const git = useChanges(source)
  const place = findWorktree(lists, host, id)
  const hostName = lists.hosts?.find((h) => h.id === host)?.name
  const { status } = git
  return (
    <Screen
      back
      linked
      title={t('changes.title')}
      subtitle={[hostName, place?.repo.name, status?.branch ?? place?.worktree.branch].filter(Boolean).join(' · ')}
    >
      {git.loading && <Waiting />}
      {status && <Body host={host} id={id} status={status} git={git} source={source} />}
      {!status && git.problem !== '' && (
        <View style={{ gap: SIZES['space.3'], paddingTop: SIZES['space.4'] }}>
          <Text color="need" accessibilityLiveRegion="polite">
            {git.problem}
          </Text>
          <Button label={t('changes.reload')} onPress={git.reload} />
        </View>
      )}
    </Screen>
  )
}

function Body({
  host,
  id,
  status,
  git,
  source,
}: {
  host: string
  id: string
  status: GitStatus
  git: Source
  source: Git | undefined
}) {
  const [message, setMessage] = useState('')
  /** A commit waiting for confirmation. Holds whether to push too. */
  const [asking, setAsking] = useState<{ push: boolean }>()
  const [done, setDone] = useState<Done>()
  const [note, setNote] = useState('')
  /** Where to show the result. Kept close to the button that was pressed. */
  const [at, setAt] = useState<'top' | 'commit'>('top')
  const groups = groupChanges(status)
  const paused = pausedOf(status)
  const block = commitBlock(status, message)
  // While disconnected, send no action that changes things. Without a reply we cannot know whether it worked.
  const linked = useConnection().phase.kind === 'connected'
  const busy = git.busy !== undefined || !linked
  const branch = status.branch ?? t('changes.detached')

  const act = async (action: Parameters<Source['run']>[0], ok = '') => {
    setAt('top')
    setNote('')
    setDone(undefined)
    const r = await git.run(action)
    if (!r) return
    const known = NOTES.some((n) => n === r.result.note)
    setNote(
      r.result.note
        ? known
          ? t(`changes.note.${r.result.note as (typeof NOTES)[number]}`)
          : t('changes.note.other', { note: r.result.note })
        : ok,
    )
  }
  const commit = async (push: boolean) => {
    const files = groups.staged.map((c) => c.path)
    setAsking(undefined)
    setAt('commit')
    setNote('')
    setDone(undefined)
    const made = await git.run({ op: 'commit', message: message.trim() })
    if (!made) return
    setMessage('')
    const hash = made.status?.head?.slice(0, 7) ?? ''
    if (!push) return setDone({ hash, files, push: 'skipped' })
    // The push is sent separately. If it fails, the commit stays.
    const sent = await git.run({ op: 'push' })
    setDone({ hash, files, push: sent ? 'pushed' : { failed: '' } })
  }

  const notes = (git.problem !== '' || note !== '') && (
    <View style={{ gap: SIZES['space.2'], marginTop: SIZES['space.3'] }} accessibilityLiveRegion="polite">
      {git.problem !== '' && <Text color="need">{git.problem}</Text>}
      {note !== '' && <Text color="body">{note}</Text>}
    </View>
  )

  return (
    <View>
      <Card style={{ padding: EDGE, gap: SIZES['space.3'], marginTop: SIZES['space.2'] }}>
        <View style={{ gap: SIZES['space.1'] }}>
          <Text kind="row-title" color="strong" style={{ fontFamily: mono }} selectable>
            {branch}
          </Text>
          <Text kind="support" color="muted">
            {!status.hasUpstream
              ? t('changes.noUpstream')
              : status.ahead === 0 && status.behind === 0
                ? t('changes.synced')
                : [
                    status.ahead > 0 && t('changes.ahead', { n: status.ahead }),
                    status.behind > 0 && t('changes.behind', { n: status.behind }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
          {status.hasUpstream && (
            <Button
              label={t('changes.pull')}
              busy={git.busy === 'pull'}
              disabled={busy || paused !== undefined}
              onPress={() => void act({ op: 'pull' }, t('changes.pulled'))}
            />
          )}
          {status.branch !== null && (status.ahead > 0 || !status.hasUpstream) && (
            <Button
              label={t('changes.push')}
              busy={git.busy === 'push' && !asking}
              disabled={busy || paused !== undefined}
              onPress={() => void act({ op: 'push' }, t('changes.pushed'))}
            />
          )}
          <Button
            label={t('changes.reload')}
            disabled={git.busy !== undefined}
            onPress={() => {
              // The result line of an earlier action may not match the newly read state.
              setNote('')
              setDone(undefined)
              git.reload()
            }}
          />
          <Button label={t('changes.history')} onPress={() => openHistory(host, id)} />
          <Button label={t('changes.branches')} onPress={() => openBranches(host, id)} />
        </View>
      </Card>

      {at === 'top' && notes}
      {status.incomplete && (
        <Text color="muted" style={{ marginTop: SIZES['space.3'] }}>
          {t('changes.incomplete')}
        </Text>
      )}

      {status.changes.length === 0 && !done && (
        <Text color="muted" style={{ marginTop: SIZES['space.6'] }}>
          {t('changes.clean')}
        </Text>
      )}

      <Conflicts
        host={host}
        id={id}
        status={status}
        source={source}
        off={busy}
        onAct={(action, ok) => void act(action, ok)}
        onChanged={git.reload}
      />

      {(
        [
          ['staged', groups.staged, 'unstage'],
          ['rest', groups.rest, 'stage'],
        ] as const
      ).map(
        ([name, list, op]) =>
          list.length > 0 && (
            <View key={name}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
                <SectionTitle>{`${t(`changes.${name}`)} ${list.length}`}</SectionTitle>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  onPress={() => void act({ op, paths: [...new Set(list.map((c) => c.path))] })}
                  style={{
                    minHeight: SIZES['size.touch'],
                    justifyContent: 'flex-end',
                    paddingBottom: SIZES['space.2'],
                  }}
                >
                  <Text kind="section" color="accentText">
                    {t(op === 'stage' ? 'changes.stageAll' : 'changes.unstageAll')}
                  </Text>
                </Pressable>
              </View>
              <Card>
                {list.map((c, i) => (
                  <ChangeLine
                    key={c.path}
                    change={c}
                    first={i === 0}
                    onOpen={() => openDiff(host, id, c.path, name === 'staged')}
                    toggle={{
                      label: t(op === 'stage' ? 'changes.stage' : 'changes.unstage'),
                      hint: t(op === 'stage' ? 'changes.stageOne' : 'changes.unstageOne', { path: c.path }),
                      disabled: busy,
                      onPress: () => void act({ op, paths: [c.path] }),
                    }}
                  />
                ))}
              </Card>
            </View>
          ),
      )}

      {(status.changes.length > 0 || message !== '' || done) && (
        <View style={{ gap: SIZES['space.3'], marginTop: SIZES['space.6'] }}>
          {done && <DoneCard done={done} />}
          {at === 'commit' && notes}
          {(status.changes.length > 0 || message !== '') && (
            <>
              <Field
                label={t('changes.message')}
                placeholder={t('changes.messageHint')}
                value={message}
                onChangeText={setMessage}
                multiline
                editable={git.busy === undefined && !asking}
              />
              {asking ? (
                <Card style={{ padding: EDGE, gap: SIZES['space.3'] }}>
                  <Text kind="row-title" color="strong">
                    {t('changes.confirm')}
                  </Text>
                  <View style={{ gap: SIZES['space.1'] }}>
                    <Text kind="section">{t('changes.confirmFiles', { n: groups.staged.length })}</Text>
                    {groups.staged.slice(0, LISTED).map((c) => (
                      <Text key={c.path} kind="support" style={{ fontFamily: mono }}>
                        {c.path}
                      </Text>
                    ))}
                    {groups.staged.length > LISTED && (
                      <Text kind="support" color="muted">
                        {t('changes.andMore', { n: groups.staged.length - LISTED })}
                      </Text>
                    )}
                  </View>
                  {partlyStaged(groups).length > 0 && (
                    <Text kind="support" color="need">
                      {t('changes.partly', { paths: partlyStaged(groups).join(', ') })}
                    </Text>
                  )}
                  <Text kind="support" color="body">
                    {!asking.push
                      ? t('changes.confirmNoPush')
                      : t(status.hasUpstream ? 'changes.confirmPush' : 'changes.confirmPushNew', { branch })}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
                    <View style={{ flex: 1 }}>
                      <Button label={t('changes.cancel')} onPress={() => setAsking(undefined)} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Button
                        kind="primary"
                        label={t(asking.push ? 'changes.commitPush' : 'changes.commit')}
                        onPress={() => void commit(asking.push)}
                      />
                    </View>
                  </View>
                </Card>
              ) : (
                <>
                  {block && groups.staged.length + groups.rest.length + groups.conflicts.length > 0 && (
                    <Text kind="support" color="muted">
                      {t(`changes.block.${block}`)}
                    </Text>
                  )}
                  <Button
                    kind="primary"
                    label={t('changes.commit')}
                    busy={git.busy === 'commit'}
                    disabled={busy || block !== undefined}
                    onPress={() => setAsking({ push: false })}
                  />
                  {status.branch !== null && (
                    <Button
                      label={t('changes.commitPush')}
                      disabled={busy || block !== undefined}
                      onPress={() => setAsking({ push: true })}
                    />
                  )}
                </>
              )}
            </>
          )}
        </View>
      )}
    </View>
  )
}

/** What stays after a commit: hash, files, and whether it was pushed. */
function DoneCard({ done }: { done: Done }) {
  return (
    <Card style={{ padding: EDGE, gap: SIZES['space.2'] }}>
      <Text kind="row-title" color="done" accessibilityLiveRegion="polite">
        {t('changes.done')}
      </Text>
      {done.hash !== '' && (
        <Text kind="support" style={{ fontFamily: mono }} selectable>
          {t('changes.doneHash', { hash: done.hash })}
        </Text>
      )}
      <Text kind="support" color="muted">
        {[
          t('changes.confirmFiles', { n: done.files.length }),
          ...done.files.slice(0, LISTED),
          ...(done.files.length > LISTED ? [t('changes.andMore', { n: done.files.length - LISTED })] : []),
        ].join('\n')}
      </Text>
      <Text kind="support" color={typeof done.push === 'object' ? 'need' : 'body'}>
        {done.push === 'pushed'
          ? t('changes.donePushed')
          : done.push === 'skipped'
            ? t('changes.doneNotPushed')
            : t('changes.donePushFailed', { detail: '' }).trim()}
      </Text>
    </Card>
  )
}

/** One change row. Tapping the row opens the diff; the button on the right stages or unstages it. */
function ChangeLine({
  change,
  first,
  onOpen,
  toggle,
}: {
  change: GitChange
  first: boolean
  onOpen(): void
  toggle?: { label: string; hint: string; disabled: boolean; onPress(): void }
}) {
  const colors = useColors()
  const state = t(`changes.status.${change.status}`)
  const counts = [
    !!change.added && t('diff.added', { n: change.added }),
    !!change.removed && t('diff.removed', { n: change.removed }),
  ].filter(Boolean)
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.lineSubtle,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[change.path, state, ...counts].join(', ')}
        onPress={onOpen}
        style={({ pressed }) => [
          { flex: 1, minHeight: 64, paddingVertical: SIZES['space.3'], paddingLeft: EDGE, gap: SIZES['space.1'] },
          { justifyContent: 'center' },
          pressed && { backgroundColor: colors.control },
        ]}
      >
        <Text color="strong">{nameOf(change.path)}</Text>
        <Text kind="location" color="muted">
          {[state, ...counts, dirOf(change.path)].filter(Boolean).join(' · ')}
        </Text>
      </Pressable>
      {toggle && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={toggle.hint}
          accessibilityState={{ disabled: toggle.disabled }}
          disabled={toggle.disabled}
          onPress={toggle.onPress}
          style={({ pressed }) => ({
            minWidth: 64,
            minHeight: 64,
            paddingHorizontal: EDGE,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: toggle.disabled ? 0.45 : pressed ? 0.7 : 1,
          })}
        >
          <Text kind="section" color="accentText">
            {toggle.label}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

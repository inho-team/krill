// The test server's git. Turns the test file folder into a real repository and answers with git commands.
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OrcaGit } from '@pitter/orca-client'
import type { GitChange, GitChangeStatus } from '@pitter/protocol'
// The app does not depend on this package, so import types by name and values by path.
import { OrcaRpcError } from '../../../packages/orca-client/src/errors.js'

/** After a commit, edits a few files so that staged, unstaged and new files all exist. */
export function sampleGit(root: string): Pick<
  OrcaGit,
  'status' | 'diff' | 'act' | 'history' | 'branches' | 'resolve' | 'discard'
> & {
  failPush(on: boolean): void
  makeConflict(): void
} {
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  const origin = mkdtempSync(join(tmpdir(), 'pitter-origin-'))
  execFileSync('git', ['init', '--bare', '-q', '-b', 'main', origin])
  git('init', '-q', '-b', 'feat/desktop-tabs')
  git('add', '-A')
  git('commit', '-q', '-m', 'Create the test repository')
  git('remote', 'add', 'origin', origin)
  // Give the history and branch screens something to show.
  for (let i = 1; i <= 60; i++)
    git('commit', '-q', '--allow-empty', '-m', `chore: test commit ${i}\n\nThis is body ${i}.`)
  git('branch', 'fix/typo')
  git('push', '-q', '-u', 'origin', 'feat/desktop-tabs')
  git('push', '-q', 'origin', 'feat/desktop-tabs:refs/heads/release')
  git('fetch', '-q', 'origin')

  const app = join(root, 'src/app.ts')
  writeFileSync(app, readFileSync(app, 'utf8').replace('port: 47843', 'port: 47999'))
  git('add', 'src/app.ts')
  appendFileSync(app, '\n// Unstaged line\nexport const later = true\n')
  appendFileSync(join(root, 'README.md'), '\n## Changes\n\nTry committing from the phone.\n')
  writeFileSync(join(root, 'src/new-file.ts'), 'export const fresh = 1\n')
  rmSync(join(root, 'many/file-0.txt'))
  writeFileSync(
    join(root, 'data/unknown.bin'),
    Uint8Array.from({ length: 4096 }, (_, i) => (i * 7) % 256),
  )

  let pushFails = false
  const counts = (staged: boolean) =>
    new Map(
      git('diff', '--numstat', ...(staged ? ['--cached'] : []))
        .split('\n')
        .filter(Boolean)
        .map((l) => l.split('\t'))
        .map(([a, r, path]) => [path!, a === '-' ? {} : { added: Number(a), removed: Number(r) }] as const),
    )
  const show = (ref: string) => {
    try {
      return git('show', ref)
    } catch {
      // The file does not exist on that side.
      return ''
    }
  }
  const merging = () => existsSync(join(root, '.git/MERGE_HEAD'))
  let conflicts = 0
  return {
    failPush: (on) => {
      pushFails = on
    },
    /** Edits the same line differently on another branch so the merge stops on a conflict. Uncommitted changes go into a stash. */
    makeConflict: () => {
      const other = `other-${++conflicts}`
      const edit = (who: string) => {
        writeFileSync(join(root, 'src/clash.ts'), `export const who = '${who}'\n`)
        git('add', 'src/clash.ts')
        git('commit', '-q', '-m', `feat: ${who} edits`)
      }
      git('stash', '-q', '-u')
      edit('base')
      git('switch', '-q', '-c', other)
      edit('theirs')
      git('switch', '-q', '-')
      edit('ours')
      try {
        git('merge', other)
      } catch {
        // Stopping on a conflict is the goal.
      }
    },
    resolve: async (_c, _wt, path, fix) => {
      if (fix === 'delete') git('rm', '-q', '--', path)
      else git('add', '--', path)
    },
    discard: async (_c, _wt, a) => {
      const kept: string[] = []
      for (const path of a.paths) {
        const tracked = git('ls-files', '--', path).trim() !== ''
        if (tracked) git('restore', '--worktree', '--', path)
        else rmSync(join(root, path))
      }
      for (const path of a.stagedPaths) {
        // For a file that still has unstaged edits, only unstage it.
        const dirty = git('diff', '--name-only', '--', path).trim() !== ''
        const added = git('ls-tree', 'HEAD', '--', path).trim() === ''
        git('restore', '--staged', '--', path)
        if (dirty) kept.push(path)
        else if (added) rmSync(join(root, path))
        else git('restore', '--worktree', '--', path)
      }
      return { kept }
    },
    status: async () => {
      const staged = counts(true)
      const unstaged = counts(false)
      const changes: GitChange[] = []
      for (const line of git('status', '--porcelain=v1', '-uall').split('\n').filter(Boolean)) {
        const [x, y] = [line[0]!, line[1]!]
        const path = line.slice(3)
        if (x === '?') changes.push({ path, status: 'U', area: 'untracked' })
        else if (x === 'U' || y === 'U' || (x === y && (x === 'A' || x === 'D')))
          // For a file deleted on one side, choose to keep or delete it; for the rest, edit and then mark as resolved.
          changes.push({
            path,
            status: 'M',
            area: 'unstaged',
            conflict: x === 'D' || y === 'D' ? ['keep', 'delete'] : ['resolved'],
          })
        else {
          if (x !== ' ') changes.push({ path, status: x as GitChangeStatus, area: 'staged', ...staged.get(path) })
          if (y !== ' ') changes.push({ path, status: y as GitChangeStatus, area: 'unstaged', ...unstaged.get(path) })
        }
      }
      // A new branch has no remote branch.
      let upstream: number[] | undefined
      try {
        upstream = git('rev-list', '--left-right', '--count', '@{u}...HEAD').trim().split('\t').map(Number)
      } catch {
        upstream = undefined
      }
      return {
        branch: git('branch', '--show-current').trim(),
        head: git('rev-parse', 'HEAD').trim(),
        hasUpstream: upstream !== undefined,
        ahead: upstream?.[1] ?? 0,
        behind: upstream?.[0] ?? 0,
        changes,
        ...(merging() ? { operation: 'merge', run: git('rev-parse', 'MERGE_HEAD').trim() } : { operation: 'unknown' }),
      }
    },
    history: async (_c, _wt, o) => {
      const rows = git('log', `-n${o.limit + 1}`, '--format=%H%x00%h%x00%P%x00%s%x00%B%x00%ct%x00%D%x1e')
        .split('\x1e')
        .map((r) => r.replace(/^\n/, '').split('\0'))
        .filter((r) => r.length === 7)
      return {
        hasMore: rows.length > o.limit,
        commits: rows.slice(0, o.limit).map(([id, shortId, parents, subject, message, time, refs]) => ({
          id: id!,
          shortId: shortId!,
          parents: parents!.split(' ').filter(Boolean),
          subject: subject!,
          message: message!,
          time: Number(time) * 1000,
          refs: refs!
            .split(', ')
            .filter(Boolean)
            .map((name) =>
              name.startsWith('HEAD -> ')
                ? { name: name.slice(8), kind: 'local' as const }
                : { name, kind: name.startsWith('origin/') ? ('remote' as const) : ('local' as const) },
            ),
        })),
      }
    },
    branches: async () => {
      const current = git('branch', '--show-current').trim()
      const list = (args: string[]) =>
        git('branch', ...args, '--format=%(refname:short)')
          .split('\n')
          .filter(Boolean)
      return [
        ...list([]).map((name) => ({ name, kind: 'local' as const, current: name === current })),
        ...list(['-r']).map((name) => ({ name, kind: 'remote' as const, current: false })),
      ]
    },
    diff: async (_c, _wt, path, staged) => {
      const worktree = () => {
        try {
          return readFileSync(join(root, path))
        } catch {
          return Buffer.alloc(0)
        }
      }
      if (!staged && worktree().includes(0)) return { kind: 'binary', tooLarge: false }
      return staged
        ? { kind: 'text', original: show(`HEAD:${path}`), modified: show(`:${path}`) }
        : { kind: 'text', original: show(`:${path}`), modified: worktree().toString('utf8') }
    },
    act: async (_c, _wt, a) => {
      const fail = (method: string, e: unknown): never => {
        throw new OrcaRpcError(method, 'git_failed', String((e as { stderr?: string }).stderr ?? e).trim())
      }
      if (a.op === 'stage') git('add', '-A', '--', ...a.paths)
      else if (a.op === 'unstage') git('restore', '--staged', '--', ...a.paths)
      else if (a.op === 'commit') {
        try {
          git('commit', '-q', '-m', a.message)
        } catch (e) {
          fail('git.commit', e)
        }
      } else if (a.op === 'push') {
        if (pushFails) fail('git.push', 'remote: Permission denied')
        git('push', '-q', '-u', 'origin', 'HEAD')
      } else if (a.op === 'pull') git('pull', '-q', '--rebase', '--autostash')
      else if (a.op === 'switch') {
        try {
          if (a.kind === 'new') git('switch', '-q', '-c', a.name)
          else if (a.kind === 'remote') git('switch', '-q', '--track', a.name)
          else git('switch', '-q', a.name)
        } catch (e) {
          fail('git.switchBranch', e)
        }
      } else if (a.op === 'continue') {
        try {
          git('commit', '-q', '--no-edit')
        } catch (e) {
          fail('git.continueConflictOperation', e)
        }
      } else if (a.op === 'abort') git('merge', '--abort')
      else throw new OrcaRpcError(`git.${a.op}`, 'unsupported', 'The test server does not have this action.')
      return { ok: true }
    },
  }
}

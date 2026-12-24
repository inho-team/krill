// 시험용 서버의 git. 시험 파일 폴더를 진짜 저장소로 만들고 git 명령으로 답한다.
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OrcaGit } from '@pitter/orca-client'
import type { GitChange, GitChangeStatus } from '@pitter/protocol'
// 앱은 이 꾸러미에 기대지 않아 타입만 이름으로 가져오고 값은 경로로 가져온다.
import { OrcaRpcError } from '../../../packages/orca-client/src/errors.js'

/** 커밋한 뒤 몇 파일을 고쳐 담은 것, 담지 않은 것, 새 파일이 다 있게 한다. */
export function sampleGit(
  root: string,
): Pick<OrcaGit, 'status' | 'diff' | 'act' | 'history' | 'branches'> & { failPush(on: boolean): void } {
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=시험', '-c', 'user.email=test@example.invalid', ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  const origin = mkdtempSync(join(tmpdir(), 'pitter-origin-'))
  execFileSync('git', ['init', '--bare', '-q', '-b', 'main', origin])
  git('init', '-q', '-b', 'feat/desktop-tabs')
  git('add', '-A')
  git('commit', '-q', '-m', '시험 저장소를 만든다')
  git('remote', 'add', 'origin', origin)
  // 기록과 브랜치 화면에 볼 것이 있게 한다.
  for (let i = 1; i <= 60; i++)
    git('commit', '-q', '--allow-empty', '-m', `chore: 시험 커밋 ${i}\n\n${i}번째 본문이다.`)
  git('branch', 'fix/typo')
  git('push', '-q', '-u', 'origin', 'feat/desktop-tabs')
  git('push', '-q', 'origin', 'feat/desktop-tabs:refs/heads/release')
  git('fetch', '-q', 'origin')

  const app = join(root, 'src/app.ts')
  writeFileSync(app, readFileSync(app, 'utf8').replace('port: 47843', 'port: 47999'))
  git('add', 'src/app.ts')
  appendFileSync(app, '\n// 담지 않은 줄\nexport const later = true\n')
  appendFileSync(join(root, 'README.md'), '\n## 변경\n\n폰에서 커밋해 본다.\n')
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
      // 그쪽에는 파일이 없다.
      return ''
    }
  }
  return {
    failPush: (on) => {
      pushFails = on
    },
    status: async () => {
      const staged = counts(true)
      const unstaged = counts(false)
      const changes: GitChange[] = []
      for (const line of git('status', '--porcelain=v1', '-uall').split('\n').filter(Boolean)) {
        const [x, y] = [line[0]!, line[1]!]
        const path = line.slice(3)
        if (x === '?') changes.push({ path, status: 'U', area: 'untracked' })
        else {
          if (x !== ' ') changes.push({ path, status: x as GitChangeStatus, area: 'staged', ...staged.get(path) })
          if (y !== ' ') changes.push({ path, status: y as GitChangeStatus, area: 'unstaged', ...unstaged.get(path) })
        }
      }
      // 새 브랜치는 원격 브랜치가 없다.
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
        operation: 'unknown',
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
      } else throw new OrcaRpcError(`git.${a.op}`, 'unsupported', '시험용 서버에는 없는 동작이다.')
      return { ok: true }
    },
  }
}

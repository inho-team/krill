import type { DiffEncodingOptions, FileEntry, GitBranch, GitChange, GitCommit, GitStatus } from '@pitter/protocol'
import type { PitterClient } from './client.js'

// 화면 확인용 가짜 git(?mock=1). 시안 4.4절 표의 커밋·브랜치·변경을 그대로 쓴다.
const hex = (s: string) => s.padEnd(40, '0')
const min = 60_000
const now = Date.now()
const commit = (
  short: string,
  subject: string,
  parents: string[],
  ago: number,
  refs: GitCommit['refs'] = [],
): GitCommit => ({
  id: hex(short),
  shortId: short,
  parents: parents.map(hex),
  subject,
  message: subject,
  time: now - ago,
  refs,
})

/** 앞뒤가 긴 파일의 가운데 두 곳이 바뀐 비교. */
const sampleDiff = (path: string) => {
  const lines = Array.from({ length: 60 }, (_, i) => `- step ${i + 1}: check the release build`)
  if (path.endsWith('.ts')) return { original: '', modified: lines.map((l) => `// ${l}`).join('\n') + '\n' }
  const changed = lines.flatMap((l, i) =>
    i === 20
      ? [`${l} on Windows and macOS, then compare the checksum with the one in the release notes`]
      : i === 45
        ? [l, '- new: tell the team']
        : [l],
  )
  return { original: lines.join('\n') + '\n', modified: changed.join('\n') + '\n' }
}

function legacyDiff(encoding?: DiffEncodingOptions) {
  const bytes = new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb])
  const decoder = new TextDecoder(
    encoding?.fileEncoding === 'euckr' || encoding?.guessFileEncoding ? 'euc-kr' : 'utf-8',
  )
  return { kind: 'text' as const, original: '', modified: decoder.decode(bytes) + '\n' }
}

export function createMockGit(legacy = false, spacedPath = false): Pick<PitterClient, 'git' | 'files'> {
  let commits: GitCommit[] = [
    commit('a1b2c3d', 'docs(pitter): tidy release notes table', ['4d8675b'], 0, [
      { name: 'release-0.3.1-result', kind: 'head' },
    ]),
    commit('4d8675b', 'docs(pitter): record 0.3.1 release and Mac mini install results', ['83fb63d'], 12 * min, [
      { name: 'origin/release-0.3.1-result', kind: 'remote' },
    ]),
    commit('83fb63d', 'Merge PR #50 feat/pitter-desktop-workspace', ['e3fa6b8', 'f4ba8ff'], 60 * min, [
      { name: 'main', kind: 'local' },
      { name: 'origin/main', kind: 'remote' },
    ]),
    commit('e3fa6b8', 'Merge PR #49 chore/release-0.3.1', ['051488c', '7f8ec9a'], 120 * min, [
      { name: 'v0.3.1', kind: 'tag' },
    ]),
    commit('f4ba8ff', 'test(desktop): use Windows absolute paths in space path test', ['051488c'], 125 * min, [
      { name: 'feat/pitter-desktop-workspace', kind: 'local' },
    ]),
    commit('7f8ec9a', 'fix(release): use non-Spectre MSVC runtime', ['051488c'], 180 * min, [
      { name: 'chore/release-0.3.1', kind: 'local' },
    ]),
    commit('051488c', 'fix(release): remove duplicate windows-app job', ['c1d5356'], 190 * min),
    commit('c1d5356', 'fix(release): find MSVC runtime DLLs recursively', ['2c705e2'], 240 * min),
    commit('2c705e2', 'fix(desktop): rename input selects the full name', ['4e06a30'], 300 * min),
    commit('4e06a30', 'docs(pitter): record desktop 3a final review fixes', [], 26 * 60 * min),
  ]
  let changes: GitChange[] = [
    { path: 'docs/release/0.3.1.md', status: 'M', area: 'staged', added: 42, removed: 0 },
    { path: 'docs/install/mac-mini.md', status: 'A', area: 'staged', added: 88 },
  ]
  let ahead = 1
  let branch = 'docs/release-0.3.1-result'
  const branches = (): GitBranch[] => [
    ...['docs/release-0.3.1-result', 'main', 'feat/pitter-desktop-workspace', 'chore/release-0.3.1'].map(
      (name): GitBranch => ({ name, kind: 'local', current: name === branch }),
    ),
    { name: 'origin/feat/desktop-tabs', kind: 'remote', current: false },
  ]
  /** 가짜 cherry-pick은 두 파일에서 충돌로 멈춘다. */
  let operation: GitStatus['operation'] = 'unknown'
  let before: GitChange[] = []
  const status = (): GitStatus => ({
    branch,
    head: commits[0]!.id,
    upstreamName: 'origin/release-0.3.1-result',
    hasUpstream: true,
    ahead,
    behind: 0,
    operation,
    ...(operation === 'unknown' ? {} : { run: 'mock-run' }),
    changes,
  })
  const tree: Record<string, FileEntry[]> = {
    '': [
      { name: 'crates', dir: true, link: false },
      { name: 'docs', dir: true, link: false },
      { name: 'Cargo.toml', dir: false, link: false },
      { name: 'target', dir: true, link: false },
      { name: '.env', dir: false, link: false },
    ],
    crates: ['pitter-core', 'pitter-daemon', 'pitter-ide'].map((name) => ({ name, dir: true, link: false })),
    docs: [
      { name: 'release', dir: true, link: false },
      { name: 'install', dir: true, link: false },
    ],
    target: [{ name: 'debug.log', dir: false, link: false }],
    'docs/release': [{ name: '0.3.1.md', dir: false, link: false }],
    'docs/install': [
      { name: 'mac-mini.md', dir: false, link: false },
      ...(spacedPath ? [{ name: 'mac mini.md', dir: false, link: false }] : []),
    ],
  }
  const disk: Record<string, string> = {}
  const textOf = (path: string) =>
    disk[path] ?? (path.endsWith('.toml') ? '[workspace]\nmembers = ["crates/*"]\n' : `# ${path}\n`)
  const split = (path: string) => {
    const at = path.lastIndexOf('/')
    return { dir: path.slice(0, Math.max(at, 0)), name: path.slice(at + 1) }
  }
  const entry = (path: string) => tree[split(path).dir]?.find((e) => e.name === split(path).name)
  const put = (path: string, isDir: boolean): void => {
    const { dir, name } = split(path)
    if (dir && !entry(dir)) put(dir, true)
    tree[dir] = [...(tree[dir] ?? []), { name, dir: isDir, link: false }]
  }
  const take = (path: string) => {
    const { dir, name } = split(path)
    tree[dir] = (tree[dir] ?? []).filter((e) => e.name !== name)
  }
  const allFiles = (dir = ''): string[] =>
    (tree[dir] ?? []).flatMap((e) => {
      const path = dir ? `${dir}/${e.name}` : e.name
      return e.dir ? allFiles(path) : [path]
    })
  /** 이 파일은 처음 저장할 때 에이전트가 먼저 고쳐 둔 것처럼 군다. */
  let agentEdits = 'docs/install/mac-mini.md'
  return {
    git: {
      status: async () => status(),
      history: async () => ({ commits, hasMore: false }),
      branches: async () => branches(),
      commitDraft: async () => ({
        kind: 'ready',
        title: 'docs: update release notes',
        description: 'Document the release and Mac mini setup.',
        agent: 'Codex',
      }),
      blame: async (_h, _w, path, known) =>
        path !== 'Cargo.toml'
          ? { kind: 'untracked' }
          : known
            ? { kind: 'unchanged' }
            : {
                kind: 'ready',
                headOid: 'a'.repeat(40),
                headText: '[workspace]\nmembers = ["crates/*"]\n',
                commits: [
                  {
                    oid: 'a'.repeat(40),
                    author: 'Alex',
                    authorEmail: 'alex@example.org',
                    authorTime: Date.now() - 3600000,
                    summary: 'Add workspace',
                  },
                ],
                ranges: [1, 2, 0],
              },
      diff: async (_h, _w, path, _staged, encoding) =>
        legacy
          ? legacyDiff(encoding)
          : {
              kind: 'text',
              original: path.endsWith('mac-mini.md') ? '' : '# 0.3.1\n\n- Windows build\n',
              modified: '# 0.3.1\n\n- Windows build\n- Mac mini install\n',
            },
      compare: async (_h, _w, selected, upstream) => {
        const base = selected || upstream || 'main'
        return base.endsWith('desktop-tabs')
          ? { state: 'blocked', base, reason: 'no-merge-base' }
          : {
              state: 'ready',
              base,
              mergeBase: hex('83fb63d'),
              head: commits[0]!.id,
              files: [
                { path: 'docs/release/0.3.1.md', status: 'M', added: 3, removed: 1 },
                { path: 'packages/server/src/release/really-long-folder-name/notes.ts', status: 'A', added: 120 },
                { path: 'docs/install.md', oldPath: 'docs/setup.md', status: 'R', added: 0, removed: 0 },
              ],
            }
      },
      compareDiff: async (_h, _w, { path }, encoding) =>
        legacy ? legacyDiff(encoding) : { kind: 'text', ...sampleDiff(path) },
      ignored: async (_h, _w, paths) => paths.filter((p) => /(^|\/)(target|\.env)$/.test(p)),
      discardable: async () => ({ files: changes.map((c) => ({ ...c, token: 't' })) }),
      discard: async (_h, a) => {
        changes = changes.filter((c) => !a.files.some((f) => f.path === c.path && f.area === c.area))
        return { state: 'discarded', kept: [] }
      },
      resolve: async (_h, a) => {
        if (a.fix === 'resolved' && !a.force && textOf(a.path).includes('<<<<<<<')) return { state: 'markers' }
        changes = changes.map(({ conflict, ...c }) =>
          c.path === a.path ? { ...c, area: 'staged' } : { ...c, ...(conflict ? { conflict } : {}) },
        )
        return { state: 'resolved' }
      },
      act: async (_h, _w, a) => {
        if (a.op === 'stage')
          changes = changes.map((c) => (a.paths.includes(c.path) ? { ...c, area: 'staged' as const } : c))
        if (a.op === 'unstage')
          changes = changes.map((c) => (a.paths.includes(c.path) ? { ...c, area: 'unstaged' as const } : c))
        if (a.op === 'commit') {
          const id = Math.random().toString(16).slice(2, 9)
          commits = [
            commit(id, a.message.split('\n')[0]!, [commits[0]!.shortId], 0, [{ name: branch, kind: 'head' }]),
            ...commits.map((c) => ({ ...c, refs: c.refs.filter((r) => r.kind !== 'head') })),
          ]
          changes = changes.filter((c) => c.area !== 'staged')
          ahead = a.push ? 0 : ahead + 1
        }
        if (a.op === 'push') ahead = 0
        if (a.op === 'cherryPick') {
          before = changes
          operation = 'cherry-pick'
          disk['Cargo.toml'] =
            '[workspace]\n<<<<<<< HEAD\nmembers = ["crates/*"]\n=======\nmembers = ["packages/*"]\n>>>>>>> 83fb63d\n'
          changes = [
            { path: 'Cargo.toml', status: 'M', area: 'unstaged', conflict: ['resolved'] },
            { path: 'docs/release/0.3.1.md', status: 'M', area: 'unstaged', conflict: ['keep', 'delete'] },
          ]
          return { ok: true, note: 'conflicted' }
        }
        if (a.op === 'continue' || a.op === 'abort') {
          operation = 'unknown'
          changes = a.op === 'abort' ? before : []
          if (a.op === 'abort') delete disk['Cargo.toml']
        }
        if (a.op === 'switch') branch = a.name.replace(/^origin\//, '')
        return { ok: true }
      },
    },
    files: {
      list: async (_h, _w, path) => tree[path] ?? [],
      read: async (_h, _w, path) => {
        const content = textOf(path)
        return { path, content, truncated: false, size: content.length, version: content }
      },
      format: async () => ({ kind: 'skipped' }),
      write: async (_h, a) => {
        if (a.path === agentEdits) {
          agentEdits = ''
          disk[a.path] = `${textOf(a.path)}\n- agent: install with the signed build\n`
        }
        if (textOf(a.path) !== a.version) return { state: 'conflict', reason: 'changed' }
        disk[a.path] = a.content
        return { state: 'saved', version: a.content }
      },
      create: async (_h, { path }) => {
        if (entry(path)) return { state: 'exists' }
        put(path, false)
        disk[path] = ''
        return { state: 'done' }
      },
      rename: async (_h, { from, to }) => {
        if (entry(to)) return { state: 'exists' }
        const [old, text] = [entry(from)!, textOf(from)]
        take(from)
        put(to, old.dir)
        if (!old.dir) disk[to] = text
        for (const dir of Object.keys(tree).filter((d) => d === from || d.startsWith(`${from}/`))) {
          tree[to + dir.slice(from.length)] = tree[dir]!
          delete tree[dir]
        }
        return { state: 'done' }
      },
      remove: async (_h, { path }) => {
        take(path)
        return { state: 'done' }
      },
      find: async (_h, _w, query) => {
        const files = allFiles().filter((f) => f.toLowerCase().includes(query.toLowerCase()))
        return { files: files.map((path) => ({ path, binary: false })), truncated: false }
      },
      search: async (_h, a) => {
        const files = allFiles().flatMap((path) => {
          const matches = textOf(path)
            .split('\n')
            .flatMap((line, i) => {
              const at = line.toLowerCase().indexOf(a.query.toLowerCase())
              const end = at + a.query.length
              return at < 0
                ? []
                : [{ line: i + 1, before: line.slice(0, at), match: line.slice(at, end), after: line.slice(end) }]
            })
          return matches.length ? [{ path, matches }] : []
        })
        const total = files.reduce((n, f) => n + f.matches.length, 0)
        return { files, total, truncated: a.query === 'docs' }
      },
    },
  }
}
